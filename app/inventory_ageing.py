"""Read-only inventory holding and listing ageing report, using canonical data."""
from collections import defaultdict
from datetime import date
import re

from sqlalchemy import select
from app import models, learning_data, survival
from app.reseller_economics import stock_economics
from app.reseller_repository import records
from app.reseller_purchases import usable_purchase
from app.stock_relations import is_physical
from app.vinted_analytics import listing_started_at

MAX_STOCK_ROWS = 10000


def purchase_evidence(item, purchases, today):
    """Use recorded purchase dates or an unambiguous linked paid purchase.

    The purchase/order date is not a delivery date. A stock record can
    describe several copies, so evidence is at the record level.
    """
    if not is_physical(item):
        return None, "unconfirmed_stock"
    raw = (item.attributes or {}).get("purchase_date")
    try:
        recorded = date.fromisoformat(raw) if isinstance(raw,str) else None
    except ValueError:
        recorded = None
    valid = []
    for order in purchases:
        state = ((order.status or "")+" "+(order.lifecycle_status or "")).casefold()
        tokens = set(re.findall(r"[a-z]+", state))
        settled = bool(tokens & {"paid","completed","delivered","shipped","received"})
        blocked = bool(tokens & {"unpaid","pending","awaiting","failed","cancelled","canceled","refunded","disputed"})
        if usable_purchase(order) and order.occurred_at and settled and not blocked:
            if order.occurred_at.date() <= today:
                valid.append(order.occurred_at.date())
    if recorded and recorded <= today:
        return recorded, "recorded_purchase_date"
    if len(valid)==1:
        return valid[0], "linked_purchase_order"
    return None, "multiple_purchase_orders" if len(valid)>1 else "unknown"


def _listing_row(listing, item, model, end):
    started = listing_started_at(listing)
    age = (end-started).days if started and started<=end else None
    prediction = model.predict(listing.id)
    p30 = prediction.get("probabilities",{}).get("30",{}).get("probability")
    if item is None:
        action = "match_stock"
    elif prediction["status"]=="stale_observation":
        action = "sync"
    elif (age is not None and age>=90) or (p30 is not None and p30<.15):
        action = "review_listing"
    else:
        action = "none"
    return {"id":str(listing.id),"item_id":str(item.id) if item else None,
            "title":listing.title,"channel":listing.channel,"category":item.category if item else None,
            "currency":listing.currency or "EUR","price_cents":listing.price_cents,"url":listing.url,
            "listing_age_days":age,"listed_at":learning_data.iso(started) if age is not None else None,
            "prediction":prediction,"action":action}


def build_report(session, workspace_id, since, end):
    events = learning_data.read_events(session,workspace_id,since,end)
    from app.model_registry import inference
    model = inference(session,workspace_id,events,since,end)
    items = session.execute(select(models.InventoryItem).where(
        models.InventoryItem.workspace_id==workspace_id,models.InventoryItem.status=="active",
        models.InventoryItem.quantity>0).limit(MAX_STOCK_ROWS+1)).scalars().all()
    active = session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id==workspace_id,models.ChannelListing.status=="active")
        .limit(MAX_STOCK_ROWS+1)).scalars().all()
    if len(items)>MAX_STOCK_ROWS or len(active)>MAX_STOCK_ROWS:
        raise learning_data.LearningDataLimit("Too many active records for the ageing report.")
    active = [r for r in active if not (r.extra or {}).get("dashboard_removed")]
    by_id = {i.id:i for i in items}
    listings = defaultdict(list)
    listing_rows = []
    for l in active:
        row = _listing_row(l,by_id.get(l.inventory_item_id),model,end)
        listing_rows.append(row)
        listings[l.inventory_item_id].append(row)
    purchases = defaultdict(list)
    for p in session.execute(select(models.Sale).where(
        models.Sale.workspace_id==workspace_id,models.Sale.direction=="buy",
        models.Sale.inventory_item_id.is_not(None))).scalars():
        purchases[p.inventory_item_id].append(p)
    expenses = defaultdict(list)
    for record in records(session,workspace_id,["expense"]):
        if record.data["scope"]=="item":
            expenses[record.subject_id].append(record.data)
    stocks, capital = [], defaultdict(lambda:{"known_cents":0,"estimated_cents":0,"unknown_records":0})
    for item in items:
        physical = is_physical(item)
        purchase,source = purchase_evidence(item,purchases[item.id],end.date())
        age = (end.date()-purchase).days if purchase is not None else None
        currency = item.currency or "EUR"
        economics = stock_economics(item,expenses[item.id],quantity=item.quantity) if physical else {}
        investment = economics.get("actual_investment_cents")
        estimated = economics.get("estimated",False)
        if physical:
            cap=capital[currency]
            if investment is None:
                cap["unknown_records"]+=1
            else:
                cap["estimated_cents" if estimated else "known_cents"]+=investment
        if not physical:
            action="confirm_stock"
        elif not listings[item.id]:
            action="prepare_listing"
        elif age is not None and age>=90:
            action="review_holding"
        else:
            action="none"
        stocks.append({"id":str(item.id),"sku":item.sku,"title":item.title,"category":item.category,
                       "quantity":item.quantity,"physical":physical,"currency":currency,
                       "purchase_date":purchase.isoformat() if purchase else None,"purchase_source":source,
                       "holding_age_days":age,"capital_cents":investment,"estimated_cost":estimated,
                       "active_listings":len(listings[item.id]),"action":action})
    stocks.sort(key=lambda r:(-(r["holding_age_days"] if r["holding_age_days"] is not None else -1),r["id"]))
    listing_rows.sort(key=lambda r:(-(r["listing_age_days"] if r["listing_age_days"] is not None else -1),r["id"]))
    return {"as_of":learning_data.iso(end),"stocks":stocks,"listings":listing_rows,
            "capital":[{"currency":c,**v} for c,v in sorted(capital.items())],
            "coverage":{"stock_records":len(stocks),"physical_records":sum(r["physical"] for r in stocks),
                        "purchase_dates":sum(r["holding_age_days"] is not None for r in stocks),
                        "listing_records":len(listing_rows),
                        "publication_dates":sum(r["listing_age_days"] is not None for r in listing_rows),
                        "predictions":sum(r["prediction"]["status"]=="estimated" for r in listing_rows)},
            "model":model.report()}
