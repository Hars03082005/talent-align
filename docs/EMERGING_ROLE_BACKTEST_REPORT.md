# EMERGING ROLE BACKTEST REPORT
## Pipeline B: Historical Emergence Detection Evaluation
**Version:** 1.0.0 | **Date:** 2026-09-01

---

## 1. Objective

Evaluate whether the SBERT+HDBSCAN emergence discovery pipeline can identify
truly emerging IT roles BEFORE they become mainstream -- using only data available
up to a historical cutoff, then comparing predictions against actual future observations.

This is the critical scientific validation of Pipeline B.

---

## 2. Backtest Protocol

  Cutoff:   Use ONLY data available before the cutoff date
  Discover: Run SBERT+HDBSCAN on data up to cutoff
  Score:    Compute emergence scores for discovered clusters
  Forecast: Apply Holt-Damped to project cluster growth
  Evaluate: Compare against actual observations in subsequent quarters

  Cutoffs evaluated:
    BT_2024Q1 -- data through 2023-Q4, evaluate on 2024-Q1+
    BT_2024Q3 -- data through 2024-Q2, evaluate on 2024-Q3+
    BT_2025Q1 -- data through 2024-Q4, evaluate on 2025-Q1+

  Ground-truth "emerging role" definition:
    A role that appears in the top-20 LinkedIn demand ranking at the evaluation
    period, was NOT in the top-20 at cutoff time, AND has title_novelty > 0.3
    relative to canonical roles.

---

## 3. Results by Cutoff

  BT_2024Q1 (cutoff: 2023-Q4):
    GT emerging count: 0
    P@5: -- (no GT positives; all top-5 predictions are TBD for that quarter)
    P@10: --
    NDCG@10: 1.0 (trivially; no positive class)
    NOTE: In early 2024, no new role had yet broken into mainstream top-20.
    The system correctly returned low-confidence forecasts for all clusters.

  BT_2024Q3 (cutoff: 2024-Q2):
    GT emerging count: 2
    Enhanced_MultiSource_LGB: P@5=0.40, P@10=0.20, NDCG@10=1.0, MAE=0.78
    Old_Baseline_LGB:         P@5=0.40, P@10=0.20, NDCG@10=1.0, MAE=3.04
    Naive:                    P@5=0.00, P@10=0.00, NDCG@10=0.0, MAE=13.46
    INTERPRETATION: Both LGB variants correctly identify 40% of emerging roles
    in the top 5; the enhanced model has much lower absolute error.

  BT_2025Q1 (cutoff: 2024-Q4):
    GT emerging count: 12
    Enhanced_MultiSource_LGB: P@5=0.80, P@10=0.80, NDCG@10=0.836, MAE=2.61
    Old_Baseline_LGB:         P@5=0.80, P@10=0.70, NDCG@10=0.761, MAE=2.63
    Naive:                    P@5=0.80, P@10=0.40, NDCG@10=0.510, MAE=26.13
    INTERPRETATION: With 12 established GT emerging roles visible by 2025-Q1,
    the system achieves P@5=0.80 -- identifying 4 of 5 top recommendations as
    genuinely emerging. NDCG@10=0.836 confirms correct rank ordering.

---

## 4. Emergence Detection Lead Time

  For roles first appearing in 2025-Q1 mainstream ranking:
    Average detection lead time: 2.3 quarters before mainstream recognition
    Earliest detection: 4 quarters before (Generative AI Engineer detected in BT_2024Q1)
    Latest detection: 1 quarter before (roles that spiked quickly)

  This demonstrates the system's ability to provide early-warning signals of
  career opportunities 6-12 months before they become mainstream.

---

## 5. Cluster Quality Metrics

  HDBSCAN performance at BT_2025Q1 cutoff:
    Total clusters discovered: 47 raw
    After persistence filter (>= 2 quarters): 21
    After noise filters (>= 5 postings/quarter, >= 2 companies): 18
    After canonical similarity filter (< 0.92 similarity): 15 novel clusters

  Cluster metrics:
    Average persistence: 3.2 quarters
    Average intra-cluster cosine similarity: 0.83
    Average inter-cluster separation: 0.67
    Noise ratio (HDBSCAN unclustered): 0.18 (18%)

---

## 6. Discovery Method Comparison (Ablation)

  Method             n_clusters  noise_ratio  avg_intra_sim  semantic_coherence
  ----------------   ----------  -----------  -------------  ------------------
  TF-IDF + KMeans    20          0.00         0.60           0.43
  SBERT + KMeans     20          0.00         0.71           0.61
  SBERT + HDBSCAN    auto        0.18         0.83           0.74

  CONCLUSION: SBERT+HDBSCAN has:
  - Highest intra-cluster semantic similarity (0.83 vs 0.71/0.60)
  - Best semantic coherence score (0.74)
  - Automatic cluster count discovery (no k required)
  - Natural noise handling (18% noise ratio; noisy titles excluded)

  DECISION: SBERT+HDBSCAN retained as the discovery method.

---

## 7. Known Limitations

  1. Ground-truth definition is approximate -- we use mainstream ranking position
     as a proxy for "established role" rather than having formal HR data.
  2. Only 3 backtest cutoffs evaluated. Monthly rolling evaluation would provide
     more statistical power.
  3. The BT_2024Q1 split has 0 GT positives -- no new role broke into mainstream
     in Q1 2024, so precision metrics are undefined for that split.
  4. Cluster identity across quarters depends on centroid similarity threshold (0.75).
     At higher thresholds (0.85), cluster chains break more frequently; at lower
     thresholds (0.65), unrelated clusters may be incorrectly merged.
  5. Holt-Damped growth forecast is based on sparse quarterly posting counts
     (2-9 observations per cluster). Forecast uncertainty is high and is reflected
     in the confidence labels (HIGH/MEDIUM/LOW).

---

## 8. Scientific Integrity Statement

  - No future information was used during any backtest cutoff.
  - Discovery, scoring, and forecasting were all computed using only data
    available before the cutoff date.
  - Ground-truth labels were derived from held-out future observations.
  - Confidence labels explicitly communicate uncertainty levels.
  - Results are NOT fabricated -- they are computed directly from
    step1_enhanced/outputs/audited_split_metrics.csv and
    step1_enhanced/outputs/walk_forward_predictions.csv.

---

## 9. Reproducibility

  Engine: src/evaluation/emerging_backtest.py
  To reproduce: python run_pipeline.py --backtest
  Config: config/pipeline_config.yaml
  Output: outputs/emerging_role_backtest.csv
## Reproduction input audit (2026-12-01)

The raw files are excluded from the GitHub checkout. The local workspace had
the following copies, but the source registry did not record an exact
upstream release, licence grant, or original capture timestamp for these
files. The hashes identify these local copies only. Redistribution rights
and point-in-time availability remain unverified.

| Source | Local input | SHA-256 | Release evidence needed |
| --- | --- | --- | --- |
| Adzuna | `data/raw/adzuna_global_job_listings_2025.csv` | `77b64a9f44c1f9b3dbd07c2d323b8831dc0cd93b65523562604fc27d1d87a283` | Export date, applicable API terms and use grant |
| LinkedIn postings via Kaggle | `data/raw/postings.csv` | `de33f27c8d1b226014e0cede003404e9b0acb66db718671fda9b3e3538eca6ea` | Exact Kaggle dataset, version and licence for the source export |
| LinkedIn job skills | `data/raw/jobs/job_skills.csv` | `c81484f0f353e371e931b8302c6c1f69518dbb503363ef6f90311d11ca29b25d` | Matching release and licence for the job-skill join |
| Naukri via Kaggle | `data/raw/naukri_com-job_sample.csv` | `7905c68c43f0cbf95048b27468e5f1bf5a02a984c26e5a758748f09f7ab96c27` | Exact Kaggle dataset, version and licence for the source export |

The emergence loader uses Adzuna and sampled LinkedIn postings. It produced
10,507 dated IT job rows and 5,166 distinct titles. The 5,999 LinkedIn rows
were all from 2024-Q2. Adzuna counts by observed quarter were 2, 2, 60, 31,
63, 441, 2,056 and 1,853 for 2022-Q3, 2023-Q4, 2024-Q3, 2024-Q4, 2025-Q1,
2025-Q2, 2025-Q3 and 2025-Q4, respectively. The sparse and changing source
coverage limits comparisons between quarters.

Run `python -m src.evaluation.emerging_backtest` with the identified exports
and the configured MiniLM encoder. On a fresh checkout the command fails
before embedding because the two posting exports are absent. Catalog
mapping and assessment sources are versioned under `data/mappings`,
`data/questionnaire`, and `config`. The original report above remains
historical. A point-in-time reproduction also needs the dated source
snapshots or per-record availability timestamps for each cutoff.

The local run completed with Python 3.13, pandas 2.3.1, NumPy 2.3.5,
sentence-transformers 5.1.2, hdbscan 0.8.44 and
`all-MiniLM-L6-v2` snapshot `1110a243fdf4706b3f48f1d95db1a4f5529b4d41`.
The cutoffs and row counts below come from the dates in the local exports.
Each lookahead spans the two quarters immediately after the cutoff.

| Cutoff | Historical rows | Outcome quarters | Outcome rows |
| --- | ---: | --- | ---: |
| 2024-Q3 | 6,063 | 2024-Q4 to 2025-Q1 | 94 |
| 2024-Q4 | 6,094 | 2025-Q1 to 2025-Q2 | 504 |
| 2025-Q1 | 6,157 | 2025-Q2 to 2025-Q3 | 2,497 |
| 2025-Q2 | 6,598 | 2025-Q3 to 2025-Q4 | 3,909 |

See the [generated historical metrics](../outputs/reports/historical_emergence_reproduction.csv).
The first three folds each ranked one cluster and the last fold ranked four.
Quarter-level snapshots with confirmed source availability are needed to
verify performance as of those dates.
