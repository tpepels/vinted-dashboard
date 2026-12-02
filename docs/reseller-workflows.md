# Reseller workflows
## Category-aware stock and views
The existing inventory item and explicit marketplace relations remain authoritative.
A bag category and bag-specific master fields complement the existing book fields.
Vinted imports use explicit bag taxonomy; older provisional clothing imports
are reclassified on a subsequent sync only when supported by that taxonomy.
Confirmed physical stock and explicitly selected categories are not silently changed
from clothing to bags. Use bulk category edit to correct older confirmed records.

Inventory, Listings, Sales and Favourites have category filters and column controls.
Title/selection remain pinned for responsive cards and Actions cannot be hidden.
Category columns, custom stock fields, column order/visibility and named saved views
are stored per browser, user and workspace. Named views retain their filter values.
The existing column resize system is retained with distinct keys for different
layouts. The custom field values and bag/book metadata are stored against the
master item in the workspace database. Listing and favourite values are read-only;
stock category fields and location can be edited directly in the table.
No additional marketplace requests are made for these functions.
Category and custom stock fields can also be updated or cleared on selected items through bulk edit.

## Listing review
Analytics → Listings: local recommendations use actual observed counters, posting age and recent coverage. Optional review price is 5% lower, never below recorded acquisition cost in the same currency; check other costs and comparables independently. No automatic marketplace edits. Listing history records detected price/content changes and seller-confirmed interventions; before/after rates require at least three observed days on each side and flag overlapping edits. Legacy content coverage is incomplete.

## Operational workflows
Sales → Shipping lists all open seller orders, with local stage, deadline, carrier, tracking, notes, SKU and location. Dispatch requires explicit confirmation and never mutates marketplace status. Inventory → Preparation tracks confirmed physical stock not actively listed; bags can enter restoration, then photography and ready-to-list. Today derives per-order, preparation, listing review and recent favourite-price-drop tasks from local observations, with 24-hour snooze for non-critical opportunities. These tasks and mobile-friendly cards reuse the current browser interface and database. Camera scanning still requires a secure browser context; no native companion app or marketplace shipping-label API is added.

## Integrated tools
Inventory: selected stock opens Bundle / offer; stock rows open costs or restoration; Stock checks includes duplicate groups. Sourcing: Listings → Sourcing retains the favourites table, with Assess on each row, a saved shortlist, and brand/model library. Analytics → Profit & cash flow provides cost review, actual vs estimated margin, capital, budgets, recorded cash movements and CSV. One contextual dialog houses detailed edits. Financial currency is kept separate; all recorded marketplace amounts must be verified against actual statements for accounting. Defect photos are compressed and stored in the workspace database. Manual comparable evidence is distinguished from asking prices. All purchasing, repair and cost records are workspace scoped.
