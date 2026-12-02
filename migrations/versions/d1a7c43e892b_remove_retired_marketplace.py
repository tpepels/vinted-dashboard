"""Permanently remove retired marketplace data from the dashboard.

Revision ID: d1a7c43e892b
Revises: ce82a91f4b10
"""
from alembic import op
import sqlalchemy as sa
from types import SimpleNamespace
import uuid

revision = "d1a7c43e892b"
down_revision = "ce82a91f4b10"
branch_labels = None
depends_on = None

CHANNEL = "biblio"


def identity(value):
    try:
        return str(uuid.UUID(str(value)))
    except (ValueError, TypeError, AttributeError):
        return str(value)


def purge(connection):
    metadata = sa.MetaData()
    metadata.reflect(bind=connection)
    tables = metadata.tables
    def t(name):
        return tables[name]
    def rows(name, predicate):
        return connection.execute(sa.select(t(name)).where(predicate)).mappings().all()
    def delete(name, predicate):
        connection.execute(t(name).delete().where(predicate))
    def ids(name, predicate):
        return {r["id"] for r in rows(name, predicate)}

    accounts = t("channel_accounts")
    account_ids = ids("channel_accounts", accounts.c.channel == CHANNEL)
    listings = t("channel_listings")
    sales = t("sales")
    listing_filter = sa.or_(listings.c.channel == CHANNEL, listings.c.channel_account_id.in_(account_ids))
    sale_filter = sa.or_(sales.c.channel == CHANNEL, sales.c.channel_account_id.in_(account_ids))
    listing_rows = rows("channel_listings", listing_filter)
    sale_rows = rows("sales", sale_filter)
    listing_ids = {r["id"] for r in listing_rows}
    sale_ids = {r["id"] for r in sale_rows}
    candidate_items = {r["inventory_item_id"] for r in listing_rows + sale_rows if r["inventory_item_id"]}
    stock = t("inventory_items")
    for row in connection.execute(sa.select(stock)).mappings():
        if (row["attributes"] or {}).get("connector_import_channel") == CHANNEL:
            candidate_items.add(row["id"])

    # Retain independent physical stock, other marketplace relations and
    # acquisition records. A marketplace-only imported placeholder is not
    # independent stock and can be removed with its retired listing.
    keep = set()
    for name in ("channel_listings", "sales"):
        table = t(name)
        for row in rows(name, table.c.inventory_item_id.in_(candidate_items)):
            if row["id"] not in (listing_ids if name == "channel_listings" else sale_ids):
                keep.add(row["inventory_item_id"])
    source = t("reseller_sourcing")
    keep.update(r["inventory_id"] for r in rows("reseller_sourcing", source.c.inventory_id.in_(candidate_items)))
    expenses = t("reseller_expenses")
    keep.update(r["item_id"] for r in rows("reseller_expenses", expenses.c.item_id.in_(candidate_items)))
    for row in rows("inventory_items", stock.c.id.in_(candidate_items)):
        if (row["attributes"] or {}).get("stock_authority") == "physical":
            keep.add(row["id"])
    # A retired listing or sale alone is not proof that the stock was
    # imported from that channel. Older manually created items may have
    # neither a stock-authority marker nor surviving marketplace relations.
    imported = set()
    for row in rows("inventory_items", stock.c.id.in_(candidate_items)):
        attrs = row["attributes"] or {}
        if attrs.get("connector_import_channel") == CHANNEL:
            imported.add(row["id"])
    # The pre-workspace importer used channel-prefixed synthetic SKUs for
    # standalone rows; require the matching retired listing as evidence.
    legacy_skus = {
        (r["inventory_item_id"], CHANNEL.upper() + "-" + str(r["external_id"]))
        for r in listing_rows if r["inventory_item_id"] and r["channel"] == CHANNEL
    }
    for row in rows("inventory_items", stock.c.id.in_(candidate_items)):
        if (row["id"], row["sku"]) in legacy_skus:
            imported.add(row["id"])
    remove_items = imported - keep
    keep = candidate_items - remove_items

    actions = t("cross_channel_actions")
    action_filter = sa.or_(actions.c.channel == CHANNEL, actions.c.channel_listing_id.in_(listing_ids),
                           actions.c.trigger_sale_id.in_(sale_ids), actions.c.inventory_item_id.in_(remove_items))
    action_ids = ids("cross_channel_actions", action_filter)
    ops = t("marketplace_operations")
    op_filter = sa.or_(ops.c.channel == CHANNEL, ops.c.job_type == CHANNEL + "_sync",
                       ops.c.channel_listing_id.in_(listing_ids), ops.c.inventory_item_id.in_(remove_items))
    op_rows = rows("marketplace_operations", op_filter)
    op_ids = {r["id"] for r in op_rows}
    job_ids = {r["job_id"] for r in op_rows if r["job_id"]}
    # Some cross-channel operations are attributed to the surviving channel,
    # but their triggering sale or action is being deleted.
    action_strings = {identity(v) for v in action_ids}
    for row in connection.execute(sa.select(ops)).mappings():
        if identity((row["job_payload"] or {}).get("action_id", "")) in action_strings:
            op_ids.add(row["id"])
            if row["job_id"]:
                job_ids.add(row["job_id"])
    jobs = t("background_jobs")
    for row in connection.execute(sa.select(jobs)).mappings():
        payload = row["payload"] or {}
        if row["job_type"] == CHANNEL + "_sync" or identity(payload.get("action_id", "")) in action_strings or identity(payload.get("operation_id", "")) in {identity(v) for v in op_ids}:
            job_ids.add(row["id"])

    delete("marketplace_operations", ops.c.id.in_(op_ids))
    delete("cross_channel_actions", action_filter)
    delete("background_jobs", jobs.c.id.in_(job_ids))
    for name, column in (("listing_snapshots", "channel_listing_id"), ("favorite_events", "channel_listing_id"),
                         ("market_research", "channel_listing_id"), ("listing_interventions", "listing_id")):
        delete(name, t(name).c[column].in_(listing_ids))
    delete("reseller_sale_reviews", t("reseller_sale_reviews").c.sale_id.in_(sale_ids))
    delete("reseller_expenses", sa.or_(expenses.c.sale_id.in_(sale_ids), expenses.c.item_id.in_(remove_items)))
    workflows = t("seller_workflow_states")
    task_keys = (["shipping:" + identity(v) for v in sale_ids] +
                 ["prep:" + identity(v) for v in remove_items] +
                 ["snooze:prep:" + identity(v) for v in remove_items] +
                 ["snooze:listing:" + identity(v) for v in listing_ids])
    delete("seller_workflow_states", workflows.c.task_key.in_(task_keys))
    delete("channel_listings", listings.c.id.in_(listing_ids))
    delete("sales", sales.c.id.in_(sale_ids))
    for name in ("reseller_restoration_photos", "reseller_restorations"):
        delete(name, t(name).c.item_id.in_(remove_items))
    delete("inventory_items", stock.c.id.in_(remove_items))
    runs = t("connector_sync_runs")
    delete("connector_sync_runs", sa.or_(runs.c.channel == CHANNEL, runs.c.channel_account_id.in_(account_ids)))
    favourites = t("vinted_favourites")
    favourite_ids = ids("vinted_favourites", favourites.c.channel_account_id.in_(account_ids))
    connection.execute(source.update().where(source.c.favourite_id.in_(favourite_ids)).values(favourite_id=None))
    for name in ("profile_observations", "vinted_favourites"):
        delete(name, t(name).c.channel_account_id.in_(account_ids))
    credentials = t("connector_credentials")
    delete("connector_credentials", credentials.c.channel == CHANNEL)
    delete("channel_accounts", accounts.c.id.in_(account_ids))

    # Strip retired integration keys from surviving structured settings and
    # references, without deleting descriptions containing ordinary book terms.
    removed = {form for v in account_ids | listing_ids | sale_ids | action_ids | op_ids | job_ids | remove_items for form in (str(v), identity(v))}
    def scrub(value):
        if isinstance(value, dict):
            return {k: scrub(v) for k, v in value.items()
                    if not (str(k).lower().startswith(CHANNEL + "_") or str(k).lower() == CHANNEL
                            or (isinstance(v, str) and (v.lower() == CHANNEL or v in removed)))}
        if isinstance(value, list):
            return [scrub(v) for v in value if not (isinstance(v, str) and (v.lower() == CHANNEL or v in removed))]
        return value

    # Preserve the last physically counted quantity, not the historical sale
    # which has just been erased. A later sync must not resurrect sold stock.
    from app.stock_policy import sale_counts_as_sold
    from app.sale_costs import sale_book_quantity
    affected_stock = {r["inventory_item_id"] for r in sale_rows if r["inventory_item_id"]} & keep
    for row in rows("inventory_items", stock.c.id.in_(candidate_items)):
        attrs = scrub(row["attributes"] or {})
        if (row["attributes"] or {}).get("connector_import_channel") == CHANNEL:
            for key in ("connector_import_channel", "connector_import_external_id", "connector_import_sku", "connector_import_placeholder"):
                attrs.pop(key, None)
        if row["id"] in affected_stock and attrs.get("stock_authority") == "physical":
            consuming = 0
            for order in rows("sales", sales.c.inventory_item_id == row["id"]):
                obj = SimpleNamespace(**order)
                if sale_counts_as_sold(obj):
                    consuming += sale_book_quantity(obj)[0] or 1
            attrs["stock_base_quantity"] = int(row["quantity"] or 0) + consuming
        if attrs != row["attributes"]:
            connection.execute(stock.update().where(stock.c.id == row["id"]).values(attributes=attrs))
    for name, column in (("workspaces", "settings"), ("mapping_presets", "options"), ("mapping_presets", "mapping"),
                         ("import_jobs", "options"), ("import_jobs", "summary"), ("export_jobs", "options")):
        table = t(name)
        for row in connection.execute(sa.select(table.c.id, table.c[column])).mappings():
            original = row[column]
            cleaned = scrub(original)
            if cleaned != original:
                connection.execute(table.update().where(table.c.id == row["id"]).values({column: cleaned}))


def upgrade():
    purge(op.get_bind())


def downgrade():
    # Irreversible data removal, no schema change. Restoring deleted records
    # requires a pre-upgrade database backup, never fabricated replacement data.
    pass
