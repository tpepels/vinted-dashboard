# Development roadmap

Work in sequence. A phase is complete only after implementation, integration and
acceptance tests pass. Use existing navigation and canonical workspace data.
No automatic marketplace writes; no additional marketplace requests for training.
Use local models where practical, honest uncertainty and time-separated evaluation.

| Phase | Scope | Status |
| --- | --- | --- |
| 0 | Existing corrections, CI, deployment verification, shared UI consolidation | Main CI green (3426); local deployment and architectural consolidation open |
| 1 | Historical event store, training datasets, model evaluation infrastructure | CI #3445 passed on learning-data-foundation (draft PR #127); not merged |
| 2 | Photo management, image embeddings, OCR, automatic categorisation | CI #3495 passed; actual deployment and pretrained-model verification open |
| 3 | Bulk book management and intelligent bundle discovery | CI #3501 passed; real inventory acceptance outstanding |
| 4 | Inventory ageing, survival analysis and sale probability | CI #3509 passed after UI identifier correction; real inventory acceptance outstanding |
| 5 | Purchasing assistant, resale valuation and purchasing budget optimization | CI #3515 passed; real data acceptance pending |
| 6 | Intelligent listing generation, publication planning and relisting | CI #3521 passed; actual-data acceptance outstanding |
| 7 | Vestiaire workflow and cross-listing recommendations | CI #3531 passed; real-data acceptance pending |
| 8 | Controlled selling experiments, automated retraining and outcome evaluation | Integrated; CI and longitudinal acceptance pending |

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


## Phase 2 implementation

- One existing item-photo table stores distinct listing and defect photos.
  The migration preserves all repair photos, and refuses downgrade while new
  listing images exist. Upgrades must retain the database backup.
- Inventory → Stock details → Listing photos: multi-file upload, exact
  prepared-image deduplication, order/cover selection, rotation and percentage
  cropping, reset to the original prepared image, deletion and ordered ZIP.
  Original raw files are not retained; prepared images are capped at 1600 px
  and metadata is stripped except the camera-local capture timestamp.
- Inventory → Import photo batches: conservative capture-order grouping using
  EXIF time breaks and appearance vectors, preview thumbnails, explicit
  per-group and per-image assignment to existing stock or skip, atomic import.
  Missing timestamps are not interpreted as evidence that images belong together.
- CPU appearance vectors are computed on upload. ISBN barcode evidence is
  extracted automatically; local Tesseract OCR supports English, Portuguese,
  Dutch and French in the container. Recognised text and ISBNs remain local.
- Optional pretrained ResNet-18 embeddings run locally using ONNX Runtime,
  identified by a model SHA-256. A compatible CUDA provider is preferred
  when available; the standard container includes CPU runtime and falls back
  to appearance vectors if no compatible pretrained model is configured.
  Do not compare scores from different models or treat them as probabilities.
- Similar-stock search and category proposals use ISBN evidence or agreement
  among visually similar, explicitly user-categorised items. Category changes
  require seller confirmation and use the canonical inventory patch API.
- Background index rebuild uses the existing worker queue, exposes model and
  OCR coverage, skips unchanged indexed photos and avoids replacing concurrent
  edits. OCR is opt-in for bulk rebuild. Indexing performs no remote requests.
- Vestiaire preview and manual ZIP prefer the ordered local listing photos
  when available (first 12), without fetching remote images. Existing remote
  source export remains the fallback.
- Scope limits: batch import max 30 photos and 64 MB, max 8 MB/photo,
  max 30 listing photos/item, max 20,000 indexed photos/workspace. These are
  explicit bounds, not silent truncation. Grouping and appearance/semantic
  proposals require review; there is no trained bag-model identification
  classifier or calibrated category accuracy claim yet.

### Provision optional pretrained weights

The application does not download pretrained weights. On an administrator's
machine with Python and compatible PyTorch/torchvision wheels, prepare the
official ResNet-18 ImageNet feature extractor once:

```bash
python -m venv .photo-model-env
. .photo-model-env/bin/activate
pip install torch torchvision --index-url https://download.pytorch.org/whl/cpu
pip install onnx onnxruntime
python scripts/prepare_photo_model.py --output data/models/resnet18-embedding.onnx
```

The script verifies ONNX output against the original PyTorch network before
installing the file and prints its SHA-256. For the media-stack installation,
place the file in the actual volume mounted at `/app/data/models`. Set
`PHOTO_EMBEDDING_MODEL` to an administrator-owned local model path if
different; `PHOTO_EMBEDDING_DEVICE=cpu` forces CPU. The normal image includes
CPU ONNX Runtime. CUDA requires an administrator-provisioned compatible GPU
runtime/container configuration; it is not assumed to be available.

Then open **Inventory → Import photo batches → Local photo index & OCR** and
select **Rebuild index**. Existing stored listing photos are reprocessed using
the configured model. Refresh coverage to check progress. Legacy remote
photo URLs are not automatically downloaded.

Model provisioning and real pretrained-model accuracy on the user's inventory
require local validation. CI tests real ONNX execution using a small
deterministic graph and actual local OCR; it does not download the pretrained
weights.

## Phase 3 development

Inventory → Book bundles proposes alternatives from confirmed, available physical
book stock, using validated edition ISBNs, author, genre, series, language,
known Vinted listing age and explicit price/profit constraints. Unknown costs
are excluded; estimated acquisition costs require opt-in. Candidate generation
is a bounded deterministic heuristic, not a trained conversion model. Review
quantities and financial assumptions in the existing bundle calculator, then
copy the editable manual draft. No marketplace publication or stock reservation
is performed. Alternatives may overlap. The existing bulk editor supports a
confirmed count of remaining physical book copies through the canonical stock
baseline function; ISBN groups never merge inventory records automatically.

The discovery form applies monetary thresholds in a selected currency and includes
coverage, review and quote-invalidation tests in the existing five-viewport
browser suite. Actual browser CI and real stock acceptance remain outstanding.

## Phase 4 development

Inventory → Stock checks → Stock ageing; Listings → Listing statistics → Sale
probability & ageing; Analytics → Learning data & model validation → Survival
validation reuse one contextual report. Holding age is based on a recorded
purchase date or an unambiguous linked paid purchase order, never on creation
or first-seen time. Known publication age and continuous observation tenure
are separate fields. Confirmed physical stock capital is grouped by currency
and estimated costs are separate. Missing dates and unlinked listings are
visible, with manual action suggestions.

The local landmark Kaplan–Meier model learns from sold and unsold continuous
observation runs. Gaps over 14 days, non-active status and follow-up ending
are right-censored at the last active observation. Forecasts concern detected
sold status, not paid orders or exact transaction times. Fixed observed-tenure
buckets and point-in-time category, price, brand, condition and engagement
cohorts avoid retroactive current metadata. Training cutoff, physical-group
holdout, inverse censoring weights and temporal validation compare a fixed
baseline, pooled KM and hierarchical KM. Minimum cohort/risk/validation
counts and calibration gates suppress unsupported forecasts. A single chosen
hierarchy per marketplace/tenure ensures monotone 7/30/90-day probabilities;
pointwise Greenwood intervals and median time within the validated horizon
are shown when supported. Stale observations (over three days) receive no
forecast. All recommendations are advisory.

Limitations: observation-time probabilities depend on sync cadence and the
independent-censoring assumption; the held-out segment is used for model
selection and is not an independent final test. Purchase age is record-level,
not per-copy acquisition history. Model construction occurs on demand; durable
model registry and scheduled retraining belong to Phase 8. Real account
coverage, CI, deployment and operational performance still require verification.

## Phase 5 development

Sourcing → Shortlist provides a local evidence report, monthly budget optimizer
and recent observed price drops. Completed local single-item orders with exact
ISBN or brand/model and matching recorded condition are separated from manual
sold claims and asking prices. At least five distinct stock records are required
for a descriptive median estimate; observed ranges are not calibrated market
prediction intervals. The existing calculator supports manual probability and
hourly labour assumptions; an optional validated first-active-observation
survival scenario is used when available. Budget optimization is exact within
explicit candidate/frontier limits, uses total planned cash costs, recorded
monthly sourcing expenditure and additional user-entered commitments. Manual
price/probability assumptions require explicit opt-in. No purchases are executed.
Real-data validation, external independently verified comparables and calibrated
resale prediction uncertainty are outstanding.

## Phase 6 development

Stock details → Prepare listing and Listings → Listing review → Publication
planner use a local factual draft generated from recorded item attributes and
ordered photos. Draft checks surface missing attributes, ISBN conflicts, photo
coverage and descriptive exposure/detail indicators; no unverified model or
defect claims are generated. Seller-reviewed plans persist in existing workflow
state, with photo digest and optimistic revision checks, and due plans enter
Today. The seller publishes manually. Completion requires an active synced
replacement linked to the exact physical item, a previously inactive/ended
original for relists and no competing active Vinted listing. Completion and
cancellation archive plans; confirmed actions enter the intervention history.
Publication timing uses exact observed timestamps, 24/72-hour counter windows,
chronological group-deduplicated validation, and an explicitly observational
recommendation gate. Low visibility is compared against earlier observations
in the same recorded marketplace category. No extra marketplace calls or
automatic edits. Actual-data model coverage and acceptance remain open.

## Phase 7 development

Listings → Listing review → Cross-list priorities ranks confirmed physical stock by preparation readiness and estimated profit using user-entered fees and costs. Fashion/category suitability is conservative; actual destination eligibility, fees and demand require seller review. Existing destination references and pending Vestiaire submissions are surfaced. Vestiaire order confirmation reserves shared stock, with separate settlement and cancellation; transitions and submission timestamps persist. Pending submissions appear in Today after seven days or when stock is no longer available. No remote Vestiaire writes or automatic publication. Existing local photo export is retained.

## Phase 8 development

Analytics → Stock & listings → Learning data & model validation exposes selling experiments and the model registry. Experiments freeze a seed, protocol, matched block assignments, baseline observations and outcome deadline. Price, cover, description, retain/relist, timing and book-bundle experiments require user confirmation and fresh synced evidence; bundle composition is explicitly seller-confirmed. Follow-up is calculated from stored observations; unknown outcomes are retained and displayed as bounds, not treated as failures. No changes are sent to marketplaces. Optional scheduled survival-model training persists versioned fitted curves, evaluation reports and digests. The user activates or rolls back validated versions; expired or unaccepted versions suppress predictions. CI, prospective outcome evaluation and production data verification remain outstanding.

Phase 8 follow-up: frozen model artifacts record historical stock-group hashes. Scheduled and manual retraining also evaluate activated versions against subsequent matured anchors from disjoint stock groups. Complete-case Brier/calibration diagnostics and missing-label Brier bounds are recorded; a calibration gap above 20 percentage points on at least 20 known, non-single-class outcomes and 60% coverage suppresses the affected cohort/horizon. This is diagnostic monitoring, not a fully censoring-adjusted independent trial. Monitoring retains a 180-day window. Early-stopped experiments freeze follow-up at stopping time, and current cross-listed stock is excluded at assignment.

## Resale valuation calibration extension

Order revisions capture the local recorded category, exact product identity, condition and explicit single-item quantity when available. Legacy revisions without these facts are excluded. The tested interval uses a fixed chronological 50/25/25 split over 730 days, exact-identity training medians, pooled log-price residuals in the same category/currency/condition, a finite-sample 80% target radius, and at least 20 calibration and 20 later test orders with at least 80% test coverage. Each physical group appears only once. Descriptive local medians and manual sold/asking records remain separate. Current final order state is checked against captured evidence; this is retrospective chronological calibration, not proof of future coverage. Sparse datasets correctly produce no interval.

## Integration review corrections

The existing main-branch DevTools browser-test change is preserved verbatim. Quantity-only order revisions are captured without journaling unrelated extra metadata. Resale calibration splits the actual evidence window (minimum 90 days) instead of an empty pre-deployment interval. The budget optimizer treats duplicate sourcing offers as mutually exclusive alternatives and optimizes over them rather than arbitrarily discarding alternatives. Experiment follow-up incorporates frozen recent active observations, rechecks competing marketplace listings at confirmation, and retains detected sales before an unconfirmed relist. Model registry status reflects the effective enabled horizons, including expiry. Protocol changes preserve draft metadata and request confirmation before clearing selected stock.

Cross-list profitability includes remaining costs in linked sourcing assessments; incompatible currency or ambiguous assessment linkage suppresses the scenario. An OCR request upgrades a queued appearance-only index job; a running appearance-only job returns a visible error instead of silently ignoring the requested OCR. The browser test reuses Chrome's initial page and retries a failed startup once, without retrying failed interaction assertions.


## Bag visual reference recognition

Stock details → Listing photos or Defect photos → Identify / label prepares the
selected local image and displays separately gated brand/model and dominant
visible-defect suggestions. Explicit, independently reviewed labels are saved
against the exact prepared-image SHA-256, can be removed, survive same-image
reindexing, and are invalidated by edits. There are no automatic inventory,
authentication, repair or marketplace changes. Listing and repair photos share
the same reference pool. Existing repair photos are prepared on demand or through the expanded background photo index. Concurrent reference reviews use an optimistic review timestamp.

Only embeddings from the identical local ResNet model version are compared.
Reference evaluation excludes the queried stock, cross-stock exact duplicates,
conflicting identity labels, and repeated stock/label examples. A fixed nearest
reference rule requires two agreeing distinct stock records, at least three
same-class references, minimum similarity and separation from a competing
class. Leave-one-stock-out validation gates each label at five predicted stock
records, 80% precision and 50% recall. This is local cross-validation of fixed
rules, not independent future accuracy, authenticity proof or defect detection
over unphotographed surfaces. The UI shows per-class support and gate status
and suppresses unsupported suggestions. The bounded reference pool rejects
more than 600 stock/label examples rather than silently dropping training data.

No external training corpus or model weights are bundled. Actual recognition
requires the administrator-provisioned ResNet model and enough independently
labelled stock; legacy image content, nearby duplicates, and unrepresented
brands or defects are not inferred automatically. Production accuracy and
coverage remain to be established.


## Randomized paired effects and asking-price response

Experiment outcome review retains missing-outcome bounds and additionally
evaluates the frozen randomized pairs. At least twenty complete independent
blocks, a matured deadline, and no early stop are required for an
intention-to-treat risk-difference estimate. The exact paired randomization
p-value and conservative distribution-free 95% Hoeffding bounds use all
assignments, not a selected compliant subset.

Price experiments audit the assigned asking price against stored active
observations, require evidence within 24 hours, verify that the confirmation
snapshot still exists, and flag subsequent price deviations or known other
content edits. An arc elasticity estimate for the assigned relative asking-price
contrast is allowed only after the randomized effect gate, with every assignment
observationally adherent and at least five observed sales. Simultaneous
conservative arm-rate bounds are transformed to elasticity bounds. Missing
content fingerprints remain visible; neither unobserved changes nor marketplace
interference can be ruled out. This is a finite trial-specific sale-probability
response, not a fitted general demand curve or transaction-price elasticity.

The same report exposes per-currency gross recorded Vinted completed single-item
order totals using captured order revisions known by the report cutoff, matched
to the assigned stock and experiment order dates. Unknown or ambiguous amounts
are not replaced by asking prices. Means per assigned stock are withheld when
any amount is unknown; no observed sale is explicitly separate from a recorded
completed order. Gross order amounts do not establish reviewed net profit.
No automatic repricing or marketplace changes are authorized by the report.
