# Reseller branch correction tracker (temporary)

PR #125; remove this file in the final pre-merge commit. Do not mark a phase complete until implementation, integration and regression verification are complete. No merge or deployment while blockers remain.

| Phase | Scope | Status |
|---|---|---|
| R0 | Canonical restoration state; financial review fingerprints; known quantities; acquisition reconciliation; workspace isolation | Implemented in part; manual purchase reconciliation remains |
| R1 | Shared economics; typed relational records and migrations; workspace lifecycle; precise caching; modular UI | Core refactor committed; further query and UI lifecycle work open |
| R2 | Nine clear destinations, icon navigation, deep links, compact width/height layout | Implementation committed; browser verification open |
| R3 | Category defaults and shared views; dirty forms; sourcing shortlist; repair workflow; compact batch shipping; actionable Today; bundle defaults | Substantial implementation committed; remaining interactions open |
| R4 | Catalog integration; complete purchase metadata; comparables; repricing assumptions; duplicate evidence; consistent financial report and settlement | Substantial implementation committed; reconciliation and consistency checks open |
| R5 | End-to-end and responsive browser tests, migrations, regressions, performance, final CI and review | In progress; release blocked |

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

- CI 46902627966 (f79898c2): Python 670 passed, 39 skipped; responsive tables, category tables, listing feed cache and listed frontend checks passed. Revenue browser harness failed with duplicate `$` declaration due to replacement-string interpolation of inline JS. Fixed harness to use callback replacement, added nine-icon assertion, and normalized moved legacy tab URLs and default tab history. New CI needed for the purchase reconciliation and these changes.

- Follow-up: browser regression now inlines category_tables.js, app.js and reseller_tools.js in production order, with the mocked API installed before all modules. Cash-ledger exclusion now requires a unique explicitly linked source purchase, matching stock/workspace/currency/amount and a known closed order date; unresolved acquisition records remain visible and are disclosed in Finances. Added focused regression coverage for different sources on merged stock, conflicts and ambiguous links; removed unused restoration query from finance. CI, full integration tests and explicit manual purchase resolution remain open.

## Remaining acceptance blockers
- Explicit resolution of ambiguous/manual purchases; precise cash reconciliation for batches with multiple acquisitions; regression tests for purchase arrival order and conflicts.
- Custom-field definition rename/removal and validation across layouts, stronger dirty-form transition coverage, full multi-item shipping contents and batch interaction checks, grouped before/after repair photo presentation, and remaining finance/sourcing refresh and catalog interaction tests.
- Review all query scopes, reduce broad expense/report fetches and redundant workflow requests; test workspace isolation, migration downgrade with data, and performance.
- Browser walkthrough for all nine pages, deep links/back navigation, full purchasing-to-sale workflow, and the requested 1280×720, 1024×600, 768×1024, 390×844 viewports. No release or merge until all phases are verified.
