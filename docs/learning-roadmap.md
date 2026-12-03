# Development roadmap

Work in sequence. A phase is complete only after implementation, integration and
acceptance tests pass. Use existing navigation and canonical workspace data.
No automatic marketplace writes; no additional marketplace requests for training.
Use local models where practical, honest uncertainty and time-separated evaluation.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Existing corrections, CI, deployment verification, shared UI consolidation | Main CI green (3426); local deployment and architectural consolidation open |
| 1 | Historical event store, training datasets, model evaluation infrastructure | Implemented on learning-data-foundation; acceptance CI pending |
| 2 | Photo management, image embeddings, OCR, automatic categorisation | Planned |
| 3 | Bulk book management and intelligent bundle discovery | Planned |
| 4 | Inventory ageing, survival analysis and sale probability | Planned |
| 5 | Purchasing assistant, resale valuation and purchasing budget optimization | Planned |
| 6 | Intelligent listing generation, publication planning and relisting | Planned |
| 7 | Vestiaire workflow and cross-listing recommendations | Planned |
| 8 | Controlled selling experiments, automated retraining and outcome evaluation | Planned |

## Phase 0 acceptance

- Full CI including browser matrix at 360, 390, 768, 1024 and 1440 px, Python,
  extension, migration and Docker.
- Verify backup, upgrade and rollback on a representative existing database.
- Consolidate shared table configuration and frontend modules without parallel
  implementations or lost functionality; validate with a realistic inventory.
- Actual deployment and data integrity checks remain separate from fixture tests.

## Phase 1 acceptance

- Read-only, workspace-scoped historical events derived from durable observations,
  interventions and orders. Preserve evidence identity, event timestamps and
  provenance; never infer exact edit dates or posting dates.
- Versioned, reproducible training examples with explicit observation anchors,
  outcome definition, horizon, missing evidence and censoring. Never use today's
  mutable price, status, metadata or counters as historical predictors.
- Chronological evaluation, label-availability embargo and physical-item grouping
  to avoid leakage. Report sample coverage, baseline metrics and insufficient data.
- Export events and datasets locally; diagnostics/report in existing Analytics.
  No external requests, no unapproved publication, no automatic recommendations
  from an unvalidated model.
- Verify workspace isolation, deterministic output, malformed/missing evidence,
  censored outcomes and train/validation isolation.

## Later phase acceptance

- Phase 2: one item photo library; import/group/order/edit/export; actual local
  embeddings and OCR with reviewed categorisation and graceful CPU fallback.
- Phase 3: ISBN identity, copies, batch stock/price actions, bundle suggestions
  with cost/profit constraints and reviewed bundle preparation.
- Phase 4: distinguish stock holding from listing age; censoring-aware time-to-sale
  models, calibration and uncertainty; actionable stock ageing.
- Phase 5: use verified sold vs asking comparables separately; costs, fees and
  labour, prediction uncertainty, budget-constrained sourcing decisions.
- Phase 6: generate reviewed listing drafts, quality checks, publication timing
  and relisting suggestions; no autonomous marketplace writes.
- Phase 7: confirmed Vestiaire draft/submission/live/sale lifecycle, source
  photos, cross-listing suitability and duplicate prevention.
- Phase 8: controlled experiment assignments, outcome measurement and reproducible
  scheduled training, versioned models, validation gates, rollback and monitoring.

See the individual implementation tests for concrete contracts.

## Phase 1 implementation

- `app.learning_data` projects canonical listing snapshots and seller
  interventions, detects observed changes, and builds versioned fixed-horizon
  datasets. First active observation is the anchor, not publication time.
- `learning_observations` retains meaningful mutable order, expense and
  financial-review revisions in the same workspace database transaction.
  Migration seeds one latest known revision per existing record, marked
  `legacy_latest`; prior unrecorded revisions cannot be reconstructed.
  Runtime source deletion purges derived observations. The journal stores
  only numeric/status facts and IDs, not customer names, titles or notes.
- Report and export endpoints are authenticated and workspace-scoped.
  Export includes schema version, source digest, dataset digest, provenance,
  partition, outcome/censoring reasons, baseline scores and coverage. If
  evidence changed after evaluation, export refuses the stale digest.
- The evaluation target is a **detected sold listing state** within the
  horizon, not confirmed payment or exact time-to-sale. Observations missing
  follow-up or interrupted by non-active status remain censored. Candidate
  predictors use anchor evidence only; later data is never substituted.
  Training requires known labels before the temporal split; evaluation
  excludes overlapping stock groups and historical features recorded late.
- Analytics → Stock & listings → Learning data & model validation exposes
  configurable horizons, baseline comparison and JSON export. No new
  navigation destination or marketplace requests.
- Current limitations: legacy snapshots may lack currency/metadata; relistings
  lacking a linked master stock identity cannot be grouped retrospectively.
  Existing intervention timestamps are seller-reported; an exact recording
  timestamp is not available for old manual events. Future direct SQL
  mutations must preserve the journal contract; runtime capture is attached
  to the canonical workspace ORM session, not migration sessions. Real
  survival/valuation models and scheduled retraining belong to later phases.
