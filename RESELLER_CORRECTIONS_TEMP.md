# Reseller branch correction tracker (temporary)

PR #125; remove this file in the final pre-merge commit. Do not mark a phase complete until implementation, integration and regression verification are complete. No merge or deployment while blockers remain.

| Phase | Scope | Status |
|---|---|---|
| R0 | Canonical restoration state; financial review fingerprints; known quantities; acquisition reconciliation; workspace isolation | In progress |
| R1 | Shared economics; typed relational records and migrations; workspace lifecycle; precise caching; modular UI | Open |
| R2 | Nine clear destinations, icon navigation, deep links, compact width/height layout | Open |
| R3 | Category defaults and shared views; dirty forms; sourcing shortlist; repair workflow; compact batch shipping; actionable Today; bundle defaults | Open |
| R4 | Catalog integration; complete purchase metadata; comparables; repricing assumptions; duplicate evidence; consistent financial report and settlement | Open |
| R5 | End-to-end and responsive browser tests, migrations, regressions, performance, final CI and review | Open |

## Findings ledger
- R0: split preparation/restoration stage, stale reviewed profit, unknown quantity, duplicate purchase cash, account-switch stale responses.
- R1: polymorphic JSON records, orphan/merge handling, duplicated economic calculations, frontend globals, read-only POST invalidation, keystroke requests, duplicate workflow loads, full shortlist/expense subject requests, broad report reads and full form rebuilds.
- R2: sourcing/finances misplaced, redundant listing review and reconciliation, duplicate connector shortcuts, mobile and short-height header, dual finance date controls.
- R3: category-specific defaults, persistent workspace layouts/custom fields, efficient editing, dirty form protection, catalogue-assisted assessments, before/after labelled photos and defect relationships, packing/dispatch/batch, order history and contents, direct daily tasks/dismissal, bundle preference and rounding.
- R4: stale source prices, catalogue rename identity, age provenance, expanded-details crash, finance refresh, true duplicate vs repeated edition/model, cost provenance, planned costs and fees, shared price selection, metadata transfer, readiness checklist, confirmed vs estimated sale figures and settlement.
- R5: CI, browser journey, mobile and short laptop screen sizes, performance and migration evidence.

## Log
- Baseline reviewed: 4eb9ba19924d6434d0b669498bf830dd4d460b7b. Implementation begins here. No phase verified yet.

- R0 implementation: canonical prep stage, repair completion guard, fingerprint-bound sale reviews, explicit actual quantity requirement, linked acquisition overlap exclusion with disclosure, session epoch and reseller cache reset. Added regression tests. Unlinked later imports still require explicit purchase reconciliation; full CI pending. R0 remains open.

- R2 implementation: nine primary workspaces, accessible local SVG icons, removed duplicate marketplace links, moved existing panels to Sourcing/Finances/Inventory/Settings/Listings, retained legacy route aliases, deep-link tabs, compact short-height CSS; shortlist and model library have permanent tabs. Removed calculator cache invalidation and guarded hidden favourite details. Browser verification still required; R1/R2 remain open.

- R1 implementation: replaced generic reseller storage with seven domain tables, explicit item/order/source foreign keys, typed expense amounts and periods, binary photos, and stable review identities. Migration copies IDs and payloads and refuses unknown kinds; downgrade path included. Stock reconciliation now moves relational records. Migration and regression CI not yet verified.

- Initial R1/R2 CI exposed stock merge indentation and browser tests referencing the removed Sales cost tab/Match stock sidebar. Corrected indentation, updated test navigation, and made Finances load historical sales data even when purchase suggestion API fails. Reverification pending.

- R1/R4 economics: shared currency-aware asking-price policy and stock cost/forecast calculation used by inventory, bundles, capital and repricing. Batch allocation rounds at selected quantity, minimum offer remains available without asking price, planned costs/target ROI included in price floor, estimated provenance suppresses floor. Sale reviews accept verified proceeds and settlement date; finance distinguishes order/settlement/expense date sources and overhead-only periods. Frontend fields and remaining purchase reconciliation still open. Tests pending.

- Sourcing integration: individual assessment endpoints, existing age provenance, current-price profit comparison, category-specific metadata, restoration plan on purchase, model lookup and stable edits, tagged repair photos, and verified sale amount/date controls. Pending runtime/CI validation.

- CI run 46900576496: 664 passed, 39 skipped, 4 failed; three migration primary-key reflection failures, outdated nav label test, and one headless browser failure. Corrected reflected primary key and navigation iteration ($$ rather than $), updated assertions and inlined browser script for actionable errors. Added local calculator, protected unsaved forms, independent request sequences and workspace reset. Re-run required.

- Category layout changes: server-synced per-user/workspace views, category-specific default columns (bags use investment/acquisition/expected profit instead of generic margin), cross-category custom-name reuse, backend category filter, and configurable default bundle discount. Added persistence/isolation API regression. Custom-field definition rename/removal and remaining interaction tests are still open.

- Shipping/Today: compact order rows with disclosed details, quantity provenance, closed history, direct pack/dispatch, atomic batch endpoint preserving carrier/tracking, quick preparation transitions and event-specific price-drop dismissal. Added batch rollback and data-preservation regression. Marketplace order status is never mutated. Verification pending.

- Purchase conversion and bridge ingestion now reconcile a sourced physical item against a unique exact Vinted account/item purchase, with currency and conflict checks. Condition is copied to the physical stock field. Repeated titles, ISBNs and models are displayed separately from potential physical duplicates. Explicit ambiguous/manual purchase reconciliation remains open.
