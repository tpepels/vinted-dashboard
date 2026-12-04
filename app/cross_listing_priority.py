"""Read-only, evidence-based cross-list preparation priorities. No demand or fee claims."""
from collections import defaultdict
from sqlalchemy import select
from app import models
from app.reseller_models import RestorationPhoto, RestorationRecord, ExpenseRecord, SourcingAssessment
from app.reseller_economics import effective_ask, stock_economics, fee_cents
from app.stock_relations import is_physical

DESTINATIONS = ("vestiaire", "depop", "ebay", "etsy", "shopify", "woocommerce", "wix", "bigcommerce", "squarespace")

def report(session, ws, channel, currency, fee_bps, fixed_cents, minimum_profit):
    listings = defaultdict(list)
    for row in session.execute(select(models.ChannelListing).where(models.ChannelListing.workspace_id==ws)).scalars():
        listings[row.inventory_item_id].append(row)
    photos = defaultdict(int)
    for item_id, in session.execute(select(RestorationPhoto.item_id).where(
        RestorationPhoto.workspace_id==ws, RestorationPhoto.phase=="listing")):
        photos[item_id] += 1
    restores = {row.item_id:row.data for row in session.execute(select(RestorationRecord).where(
        RestorationRecord.workspace_id==ws)).scalars()}
    sources = defaultdict(list)
    for row in session.scalars(select(SourcingAssessment).where(
            SourcingAssessment.workspace_id==ws,SourcingAssessment.inventory_id.is_not(None))):
        sources[row.inventory_id].append(row.data)
    expenses = defaultdict(list)
    for row in session.execute(select(ExpenseRecord).where(ExpenseRecord.workspace_id==ws)).scalars():
        if row.item_id and row.data.get("scope")=="item":
            expenses[row.item_id].append(row.data)
    rows = []
    for item in session.execute(select(models.InventoryItem).where(models.InventoryItem.workspace_id==ws,
            models.InventoryItem.status=="active",models.InventoryItem.quantity>0)).scalars():
        if not is_physical(item) or (item.currency or "EUR")!=currency:
            continue
        attrs=item.attributes or {}
        reasons=[]; blocked=False
        existing=[x for x in listings[item.id] if x.channel==channel]
        draft=attrs.get("vestiaire_draft") or {} if channel=="vestiaire" else {}
        if any(x.status=="active" for x in existing):
            status="listed"; reasons.append("Existing live listing")
        elif draft.get("status")=="submitted":
            status="submitted"; reasons.append("Awaiting marketplace review")
        else:
            status="ready"
            if channel in {"vestiaire","depop"} and item.category not in {"bag","clothing"}:
                reasons.append("Fashion suitability not established"); blocked=True
            if channel=="etsy":
                reasons.append("Verify vintage, handmade or supply eligibility")
            if existing:
                reasons.append("Review existing destination reference before creating another")
            if not photos[item.id]:
                reasons.append("No local listing photos")
            if not item.condition and not attrs.get("condition") and not restores.get(item.id,{}).get("condition"):
                reasons.append("Condition needs review")
            if channel=="vestiaire":
                if not attrs.get("brand"):
                    reasons.append("Brand not recorded")
                auth=restores.get(item.id,{}).get("authenticity")
                if item.category=="bag" and auth!="verified":
                    reasons.append("Authentication needs review")
                    if auth=="suspect":blocked=True
        price,_=effective_ask(item,listings[item.id])
        assessments=sources[item.id]
        source=assessments[0] if len(assessments)==1 else None
        econ=stock_economics(item,expenses[item.id],restores.get(item.id),source,price=price)
        investment=econ.get("actual_investment_cents")
        planned=econ.get("planned_remaining_cents")
        if len(assessments)>1 or (source and (source.get("deal") or {}).get("currency")!=currency):
            planned=None
            reasons.append("Resolve multiple sourcing assessments or mismatched cost currency")
        profit=None if price is None or investment is None or planned is None else price-fee_cents(price,fee_bps)-fixed_cents-investment-planned
        if status=="ready":
            if profit is None or econ["estimated"]:reasons.append("Cost or asking-price evidence incomplete")
            elif profit<minimum_profit:reasons.append("Below required profit");blocked=True
            if price is None or price<=0:blocked=True
            status="excluded" if blocked else "review" if reasons else "ready"
        rows.append({"item_id":str(item.id),"title":item.title,"sku":item.sku,"category":item.category,
            "status":status,"reasons":reasons,"price_cents":price,"profit_cents":profit,
            "estimated_cost":econ["estimated"],"photo_count":photos[item.id],"currency":currency})
    order={"ready":0,"review":1,"submitted":2,"listed":3,"excluded":4}
    rows.sort(key=lambda row:(order[row["status"]],row["profit_cents"] is None,-(row["profit_cents"] or 0),row["title"],row["item_id"]))
    return {"channel":channel,"currency":currency,"fee_bps":fee_bps,"fixed_cents":fixed_cents,
            "minimum_profit_cents":minimum_profit,"rows":rows}
