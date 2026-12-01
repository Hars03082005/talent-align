import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from backend.ai.graph import workflow
from backend.ai.tools.ml_tools import get_role_details_and_shap, get_role_matches
from backend.ai.validator import validate_ai_response
from backend.database import SessionLocal
from backend.data_loader import load_role_catalog
from backend.db_models import AssessmentSession, User, utc_now
from backend.main import app
from scripts.train_models import measured_rows, ranking_metrics


@pytest.mark.parametrize(('query', 'agent'), [
    ('Explain the career outlook', 'Career Advisor Agent'),
    ('Review my resume', 'Resume Intelligence Agent'),
    ('Give me a learning roadmap', 'Skill Development Agent'),
    ('Find matching job openings', 'Job Intelligence Agent'),
])
def test_agent_evidence_reaches_generation_via_mcp(monkeypatch, query, agent):
    prompts = []
    calls = []
    invoke_tool = workflow.mcp_client.call_sync

    def observe_tool(name, **arguments):
        calls.append(name)
        return invoke_tool(name, **arguments)

    def generated_response(*, prompt, context):
        prompts.append(context)
        return 'Use the role evidence. [Role Catalog]'

    monkeypatch.setattr(workflow.mcp_client, 'call_sync', observe_tool)
    monkeypatch.setattr(workflow, 'classify_intent', lambda _: 'general_role_info')
    monkeypatch.setattr(workflow, 'generate_response', generated_response)
    client = TestClient(app)
    response = client.post('/ai/chat', json={'message': query, 'role_id': 'ROLE_1001'})
    assert response.status_code == 200
    result = response.json()
    assert result['active_agent'] == agent
    assert result['validation_passed']
    if agent == 'Job Intelligence Agent':
        assert calls == ['search_matching_jobs']
        assert not prompts
    else:
        assert 'search_career_knowledge' in calls
        assert prompts
        if agent == 'Career Advisor Agent':
            assert 'get_role_forecast_and_shap' in calls
            assert get_role_details_and_shap('ROLE_1001')['hype_cycle_stage'] in prompts[0]
        else:
            assert 'get_baseline_roadmap' in calls
            assert 'Retrieved evidence:' in prompts[0]
            assert 'Python' in prompts[0]
            if agent == 'Skill Development Agent':
                assert 'Stages:\n- ' in prompts[0]


def test_recommendations_can_be_computed_without_a_snapshot():
    with SessionLocal() as db:
        user = User(id='audit-no-snapshot-user', name='Synthetic candidate')
        user.set_declared_skills(['Python'])
        session = AssessmentSession(id='audit-no-snapshot-session', user_id=user.id, completed_at=utc_now())
        session.set_raw_vector([4, 3, 2, 1])
        db.add(user)
        db.flush()
        db.add(session)
        db.commit()
        matches = get_role_matches(session.id, db)
        assert matches and matches[0]['role_id']


def test_forecast_filters_unobserved_targets_and_handles_blank_rankings():
    panel = pd.DataFrame({'month': ['2024-01', '2024-07', '2024-08'], 'target_t6': [4.0, 0.0, 0.0]})
    result = measured_rows(panel, 6)
    assert result['month'].tolist() == ['2024-01']
    assert str(result.iloc[0]['outcome_month']) == '2024-07'
    precision, ndcg = ranking_metrics(np.zeros(2), np.ones(2))
    assert np.isnan(precision) and np.isnan(ndcg)


def test_validator_rejects_bogus_catalog_ids_and_cross_unit_matches():
    result = validate_ai_response(
        'Generative AI Engineer grows 34 bps with a 21% gain. Compare Data Scientist (ROLE_2001). [Role Catalog: ROLE_1001]',
        {'growth_pct_6m': 34.0, 'forecast_6m_bps': 0.34, 'row_count': 21},
    )
    assert not result.passed
    assert result.flagged_numbers == [34, 21]
    assert 'ROLE_2001' in result.flagged_roles


def test_discovery_clusters_do_not_inherit_established_role_forecasts():
    emerging = [role for role in load_role_catalog() if role['source_type'] == 'emerging_cluster']
    assert emerging
    assert any(role.get('forecast_next_quarter_postings') is not None for role in emerging)
    assert all(role.get('forecast_6m_bps') is None and role.get('growth_pct_6m') is None for role in emerging)
