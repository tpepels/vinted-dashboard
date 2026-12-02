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
