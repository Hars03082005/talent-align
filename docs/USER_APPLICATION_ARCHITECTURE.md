# USER APPLICATION ARCHITECTURE: PROACTIVE IT CAREER FORECASTER

**Project:** Proactive IT Role & Skill Emergence Forecaster (Capstone Upgrade)  
**Version:** 2.0 User-Facing Integration  
**Date:** 2026-09-01  

---

## 1. Executive Summary

This document describes the unified architecture integrating the standalone **BAIO Career Recommendation System** prototype (`initial implementation-20260831T100857Z-1-001/`) into the **Proactive IT Role & Skill Emergence Forecaster** (`capstoneee/`).

The result is a coherent, end-to-end user-facing product that transforms offline ML predictions into actionable, personalized career guidance.

---

## 2. Comparison: What Was Preserved vs. What Was Upgraded

| Subsystem | Initial Implementation | Upgraded Unified System |
|---|---|---|
| **Role Sourcing** | Static `Dataset1.csv` (10 hardcoded roles) | Machine-readable `data/role_catalog/emerging_roles.json` generated from Pipeline A (LightGBM) & Pipeline B (HDBSCAN) (60 roles) |
| **Questionnaire Engine** | 20-question, 3-phase adaptive state machine | Preserved 100% of adaptive branching + question weights; extended to output rich multi-dimensional user profile |
| **BAIO Scoring** | $[B, A, I, O]$ weights accumulated per answer | Preserved 100%; $[B, A, I, O]$ vector is integrated as the foundation of personal fit |
| **Matching Algorithm** | Cosine similarity on BAIO traits alone | 6-component transparent scoring engine (BAIO fit, interest, work style, skill overlap, future demand, emergence signal) |
| **Output Metrics** | Single cosine match score | Three distinct scores: **Personal Match %**, **Future Potential %**, **Current Readiness %** |
| **Explainability** | None (black-box match score) | "Why this role?" (strengths) and "What may be challenging?" (skill gaps) |
| **Skill Analysis** | None | 3-bucket gap analysis: *Already Have*, *Need to Learn*, *Optional / Frontier* |
| **Learning Path** | None | Rule-based staged learning roadmap with portfolio projects (explicitly labeled as rule-based) |
| **Frontend UI** | Single-page basic Streamlit quiz | Modern 8-page Streamlit application with interactive navigation, score cards, comparison matrix, and market explorer |
| **Backend API** | 3 basic endpoints (`/start`, `/next`, `/result`) | 10 REST endpoints with full schemas (`/roles/*`, `/assessment/*`, `/recommendations`, `/skill-gap`, `/roadmap`) |

---

## 3. High-Level Data Flow

```
+-------------------------------------------------------------------------+
|                        ML PREDICTION ARTIFACTS                          |
|  • Pipeline A 6M/12M Forecasts (step1_enhanced/outputs/)                |
|  • Pipeline B Discovered Clusters (data/outputs/)                       |
|  • Role-Skill Matrix (step1_enhanced/outputs/role_skill_matrix.csv)     |
|  • SHAP TreeExplainer Local Drivers (data/outputs/role_explanations.json)|
+-------------------------------------------------------------------------+
                                    │
                                    ▼
                 [scripts/build_role_catalog.py]
                                    │
                                    ▼
       [data/role_catalog/emerging_roles.json] (Canonical Catalog)
                                    │
          ┌─────────────────────────┴─────────────────────────┐
          ▼                                                   ▼
[FastAPI Backend / backend/main.py]                 [Streamlit / frontend/app.py]
  • GET  /roles/catalog                               • Page 1: Landing Page
  • GET  /roles/emerging                              • Page 2: Basic Info
  • GET  /roles/{role_id}                             • Page 3: Adaptive Questionnaire
  • POST /assessment/start                            • Page 4: Career Archetype
  • POST /assessment/next                             • Page 5: Top 5 Matches
  • POST /assessment/complete                         • Page 6: Role Details & Gap
  • POST /recommendations                             • Page 7: Role Comparison
  • POST /skill-gap                                   • Page 8: Emerging Explorer
  • POST /roadmap
```

---

## 4. Separation of Scientific Concerns

The system strictly enforces the separation between empirical ML prediction, heuristic personalization, and deterministic roadmapping:

1. **Forecasting (Machine Learning - Offline)**:
   - *Question Answered*: "What roles and skills are growing in the macroeconomic market?"
   - *Mechanism*: LightGBM walk-forward time-series models + SBERT/HDBSCAN quarterly clustering.
   - *Output*: Growth %, emergence scores, confidence intervals, SHAP drivers.

2. **Personalization (Multi-Factor Scoring - Online)**:
   - *Question Answered*: "Which future roles best align with this specific user's traits and passions?"
   - *Mechanism*: Configurable 6-component scoring formula in `config/recommendation_config.yaml`.
   - *Output*: Top 5 personalized roles with Personal Match % and Future Potential %.

3. **Skill Gap Analysis (Deterministic Set Operations - Online)**:
   - *Question Answered*: "What specific competencies does the user already possess vs. lack?"
   - *Mechanism*: Set intersections between declared user skills and empirical role-skill matrix.
   - *Output*: *Already Have*, *Need to Learn*, and *Optional / Frontier*.

4. **Roadmap Generation (Rule-Based Staging - Online)**:
   - *Question Answered*: "In what logical sequence should the user master their skill gaps?"
   - *Mechanism*: Dependency ordering from `roadmap_stage_order` config.
   - *Output*: Staged progression milestones and suggested capstone projects.
## Hosted candidate workspace and Copilot

Sites provides the signed-in visitor identity to the Worker. The candidate
workspace and assessment routes scope D1 reads and writes to that identity.
Apply `drizzle/0001_candidate_workspace.sql` after the saved-assessments
migration. Browser data stays on the device until the candidate chooses an
import. The workspace import keeps the account profile and application
statuses when both copies contain the same record. It combines roadmap
progress and adds browser-only jobs. Select **Save workspace to account**
to sync the profile, jobs, and progress together. A stale revision is rejected
and can be resolved by reloading the latest account state.

For the hosted Copilot, run FastAPI behind an HTTPS origin reachable from the
Worker. Set `TALENTALIGN_API_ORIGIN` in Sites. Set the same secret
`TALENTALIGN_COPILOT_TOKEN` in Sites and the FastAPI runtime. The Worker
forwards only the question and optional catalog role. The hosted chat
workflow uses the existing LangGraph tools, retrieval, and validator. The
answer includes the tools, citations, validation result, and whether
deterministic synthesis ran. The Python runtime owns inference settings
`OLLAMA_BASE_URL`, `ROUTER_MODEL`, `GENERATOR_MODEL`, and optional
`GEMINI_API_KEY`. The Site reports unavailability when the service cannot
be reached. The job explorer, role matches, gaps, and roadmaps run independently.

## Supabase staging and candidate cutover

The current public Sites release uses ChatGPT sign-in and an opaque,
Site-specific account ID for D1. In the Supabase build, the candidate identity
is the Supabase Auth user UUID. PostgREST evaluates the token and Postgres
scopes candidate table operations to `auth.uid()`. The FastAPI candidate
workflow receives no browser-supplied user ID. If the Worker is configured for
Supabase Copilot, it verifies the token against that project's Auth service
before forwarding a server-authenticated request to FastAPI.

Build settings

| Variable | Purpose |
| --- | --- |
| `VITE_CANDIDATE_STORE=supabase` | Select Supabase for the candidate UI. Leave unset for the current D1 build. |
| `VITE_SUPABASE_URL` | HTTPS URL of the Supabase project's API |
| `VITE_SUPABASE_PUBLISHABLE_KEY` | Supabase publishable browser key beginning with `sb_publishable_` |

Worker runtime settings

| Variable | Purpose |
| --- | --- |
| `SUPABASE_URL`, `SUPABASE_PUBLISHABLE_KEY` | Same project and publishable key for hosted Copilot token checks |
| `TALENTALIGN_D1_READ_ONLY=1` | Disable legacy D1 PUT requests while retaining authenticated reads |

Configure the project's Auth Site URL and redirect allowlist for the staging
origin and its exact `/jobs` callback. The email flow uses an Auth magic link
with PKCE. Configure sender delivery for the test accounts. Keep admin and
database credentials in the operator's authenticated Supabase connection or
Postgres connection profile. Keep runtime Copilot service credentials on the
Worker and FastAPI. The upload flow extracts a draft in the browser. Only the
fields and skills saved through the profile form are persisted.

### Stage and verify

1. Link an authorized Supabase staging project or branch. Apply the two
   migrations in `supabase/migrations` in timestamp order with
   `supabase db push`. Run
   `psql -X -v ON_ERROR_STOP=1 -f tests/supabase_candidate.sql` against a
   disposable database with the migrations and Auth schema installed. The test
   writes fixture rows in a transaction and rolls back.
2. Deploy a staging build with the Supabase build variables. Keep job browsing
   public. Use two separate browser profiles with the same test account, then
   switch one to a second account. Compare assessment history, profile,
   application status, saved jobs, and progress. Exercise a cancelled retake,
   browser import twice, session expiry and reauthentication, a failed save
   followed by retry, and an edit against a stale revision.
3. Preserve a D1 snapshot of `saved_assessments` and, if deployed,
   `candidate_workspace` before any cutover. The source ID is the Sites
   identity. Verify control of both identities for each mapping through
   authenticated sessions or a supported administrative identity record.
   An opaque ID or an unverified email is insufficient proof. Reconcile
   duplicate, missing, and conflicting mappings before proceeding.
4. In a private operator directory, prepare CSV exports with headers
   `source_id,payload` for `d1_assessment.csv` and `d1_workspace.csv`
   using the D1 result or state JSON. Use a header-only file where a source
   table has no rows. Prepare `d1_verified_identity.csv` with
   `source_id,target_id,verified_at,verification_ref`. The script reads those
   files from the current directory. Its default run rolls back.

   ```sh
   psql -X -f /path/to/talent-align/supabase/migrate_d1.sql
   ```

   Verify counts and inspect sample records with the owners' staging
   accounts. Resolve preserved destination workspace conflicts before
   declaring the import complete. The script preserves any existing
   destination workspace, adds missing assessment attempts idempotently,
   and leaves a newer completed attempt as the current result.
5. Rehearse rollback in staging. Keep the D1 export and last D1-capable Site
   version. If rollback is needed after Supabase writes begin, pause changes,
   export the Supabase delta with its verified identity links, and reconcile
   it to D1 before resuming D1 writes. The D1 format holds only the latest
   assessment. Retain the Supabase attempt history in its backup.
6. Apply production migrations only after the staged mapping and rollback
   checks pass. Freeze D1 writes with the runtime flag, export the final
   delta, rerun the production dry run, and apply with
   `psql -X -v apply=true -f /path/to/talent-align/supabase/migrate_d1.sql`.
   Verify counts and authenticated reads before publishing the Supabase
   build. Keep the D1 read paths and backup available during verification.

Browser-only import is opt-in after sign-in. Existing account profiles and
job statuses take precedence. Progress is combined. A revision check prevents
overwriting edits made in another session. Retakes append only on completion.
The SQL regression test verifies owner isolation and retry semantics locally.
A real Supabase Auth session and a production D1 identity mapping require
authorized project access and have yet to be verified.
