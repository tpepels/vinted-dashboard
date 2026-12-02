"""Link sourcing acquisitions to exact marketplace purchase identities.

Titles, prices and dates are deliberately insufficient for automatic linking.
"""
from sqlalchemy import select
from app import models
from app.reseller_models import SourcingAssessment


def usable_purchase(sale):
    state = ((sale.status or "") + " " + (sale.lifecycle_status or "")).lower()
    return sale.direction == "buy" and not any(t in state for t in ("cancel", "refund", "fail"))


def reconcile_sourcing_purchase(session, sale):
    if sale.channel != "vinted" or not usable_purchase(sale):
        return False
    external = str((sale.extra or {}).get("item_external_id") or "")
    if not external or not sale.channel_account_id:
        return False
    candidates = session.execute(
        select(SourcingAssessment)
        .join(models.VintedFavourite, SourcingAssessment.favourite_id == models.VintedFavourite.id)
        .where(
            SourcingAssessment.workspace_id == sale.workspace_id,
            models.VintedFavourite.workspace_id == sale.workspace_id,
            models.VintedFavourite.channel_account_id == sale.channel_account_id,
            models.VintedFavourite.external_id == external,
            SourcingAssessment.inventory_id.is_not(None),
        )
    ).scalars().all()
    if len(candidates) != 1:
        return False
    source = candidates[0]
    manual = (source.assessment or {}).get("manual_purchase_id")
    if manual:
        return manual == str(sale.id) and (sale.extra or {}).get("reseller_source_id") == str(source.id)
    item = session.get(models.InventoryItem, source.inventory_id)
    if item is None or item.workspace_id != sale.workspace_id or item.currency != sale.currency:
        return False
    if sale.inventory_item_id not in (None, item.id):
        return False
    existing = (sale.extra or {}).get("reseller_source_id")
    if existing and existing != str(source.id):
        return False
    # More than one usable purchase for one favourite is ambiguous.
    other = session.execute(select(models.Sale).where(
        models.Sale.workspace_id == sale.workspace_id,
        models.Sale.channel_account_id == sale.channel_account_id,
        models.Sale.direction == "buy",
        models.Sale.extra["item_external_id"].as_string() == external,
        models.Sale.id != sale.id,
    )).scalars().all()
    if any(usable_purchase(row) for row in other):
        # A second order can arrive after the first was automatically linked.
        # Withdraw only automatic attribution; preserve independently known
        # inventory relations and let the user resolve the purchase explicitly.
        for row in [sale, *other]:
            extra = dict(row.extra or {})
            if extra.get("reseller_source_id") == str(source.id) and extra.get("reseller_source_link_mode") != "manual":
                extra.pop("reseller_source_id", None)
                extra.pop("reseller_source_link_mode", None)
                row.extra = extra
        return False
    sale.inventory_item_id = item.id
    sale.extra = {**(sale.extra or {}), "reseller_source_id": str(source.id), "reseller_source_link_mode": "automatic"}
    return True


def reconcile_existing_purchases(session, source):
    if source.favourite_id is None:
        return
    favourite = session.get(models.VintedFavourite, source.favourite_id)
    if favourite is None or favourite.workspace_id != source.workspace_id:
        return
    purchases = session.execute(select(models.Sale).where(
        models.Sale.workspace_id == source.workspace_id,
        models.Sale.channel_account_id == favourite.channel_account_id,
        models.Sale.direction == "buy",
        models.Sale.extra["item_external_id"].as_string() == favourite.external_id,
    )).scalars()
    for sale in purchases:
        if str((sale.extra or {}).get("item_external_id") or "") == favourite.external_id:
            reconcile_sourcing_purchase(session, sale)


def acquisition_cash_match(expense, purchases):
    """Match one cash expense to one explicitly identified marketplace purchase.

    Stock identity alone is insufficient: an item can represent several
    acquisitions after a stock merge. A missing amount, date or conflicting
    currency must never cause a recorded expense to disappear.
    """
    if expense.scope != "acquisition" or expense.source_id is None:
        return None
    candidates = [
        sale for sale in purchases
        if usable_purchase(sale)
        and sale.workspace_id == expense.workspace_id
        and sale.inventory_item_id == expense.item_id
        and str((sale.extra or {}).get("reseller_source_id") or "") == str(expense.source_id)
    ]
    if len(candidates) != 1:
        return None
    sale = candidates[0]
    if (not sale.is_closed or sale.occurred_at is None
            or sale.currency != expense.currency
            or sale.total_cents is None or sale.total_cents != expense.amount_cents):
        return None
    return sale
