"""Local operational tasks. Marketplace order status remains authoritative."""
from datetime import datetime, timedelta, timezone
from sqlalchemy import select
from app import models
from app.product_models import SellerWorkflowState
from app.reseller_models import SourcingAssessment
from app.stock_policy import sale_counts_as_sold
from app.sale_costs import sale_book_quantity
from app.stock_relations import is_physical


def states_for(session, workspace_id):
    return {row.task_key: row.data for row in session.execute(
        select(SellerWorkflowState).where(SellerWorkflowState.workspace_id == workspace_id)
    ).scalars()}


def shipping_rows(session, workspace_id, states, include_closed=False):
    query=select(models.Sale).where(models.Sale.workspace_id==workspace_id,models.Sale.direction=="sell")
    if not include_closed:
        query=query.where(models.Sale.is_closed.is_(False))
    orders=session.execute(query.order_by(models.Sale.occurred_at.desc())).scalars().all()
    ids = {order.inventory_item_id for order in orders if order.inventory_item_id}
    external_ids = {row["item_id"] for order in orders
                    for row in (order.extra or {}).get("order_contents", [])
                    if isinstance(row, dict) and row.get("item_id")}
    listings = {}
    if external_ids:
        for listing in session.execute(select(models.ChannelListing).where(
            models.ChannelListing.workspace_id == workspace_id,
            models.ChannelListing.external_id.in_(external_ids),
        )).scalars():
            listings[(listing.channel, listing.channel_account_id, listing.external_id)] = listing
            if listing.inventory_item_id:
                ids.add(listing.inventory_item_id)
    items = {item.id: item for item in session.execute(select(models.InventoryItem).where(
        models.InventoryItem.workspace_id == workspace_id, models.InventoryItem.id.in_(ids)
    )).scalars()} if ids else {}
    result = []
    for order in orders:
        if not sale_counts_as_sold(order):
            continue
        item = items.get(order.inventory_item_id)
        local = states.get("shipping:" + str(order.id), {})
        remote = (order.lifecycle_status or order.status or "").lower().replace("-", "_").replace(" ", "_")
        remote_sent = remote in {"shipped", "in_transit", "delivered", "dispatched", "awaiting_pickup", "ready_for_pickup"}
        ready = remote in {"paid", "awaiting_shipment", "awaiting_shipping", "to_ship", "ready_to_ship", "payment_received"}
        stage = local.get("stage", "pending")
        quantity, quantity_source = sale_book_quantity(order)
        contents = []
        for entry in (order.extra or {}).get("order_contents", []):
            if not isinstance(entry, dict) or type(entry.get("quantity")) is not int:
                continue
            listing = listings.get((order.channel, order.channel_account_id, entry.get("item_id")))
            stock = items.get(listing.inventory_item_id) if listing else None
            contents.append({"title": stock.title if stock else entry.get("title") or (listing.title if listing else "Unknown item"),
                             "item_id": entry.get("item_id"), "quantity": entry["quantity"],
                             "sku": stock.sku if stock else None, "location": stock.location if stock else None})
        if not contents and item and quantity == 1 and quantity_source in {"manual", "marketplace"}:
            contents.append({"title": item.title, "item_id": None, "quantity": 1,
                             "sku": item.sku, "location": item.location})
        contents_complete = bool(contents and quantity is not None
                                 and quantity_source in {"manual", "marketplace"}
                                 and sum(row["quantity"] for row in contents) == quantity)
        result.append({
            "contents": contents, "contents_complete": contents_complete,
            "id": str(order.id), "title": order.title or (item.title if item else "Order"),
            "order_id": order.external_order_id, "channel": order.channel, "status": order.status,
            "lifecycle_status": order.lifecycle_status, "stage": stage,
            "remote_sent": remote_sent, "ready": ready, "closed": bool(order.is_closed), "quantity": quantity, "quantity_source": quantity_source, "sku": item.sku if item else None,
            "location": item.location if item else None, "category": item.category if item else None,
            "occurred_at": order.occurred_at.isoformat() if order.occurred_at else None,
            "deadline": local.get("deadline"), "carrier": local.get("carrier"),
            "tracking": local.get("tracking"), "note": local.get("note"),
        })
    return sorted(result, key=lambda x: (x["remote_sent"] or x["stage"]=="dispatched", x["deadline"] or "9999", x["occurred_at"] or ""))


def preparation_stage(states, item_id):
    return (states.get("prep:" + str(item_id)) or {}).get("stage", "inspect")


def validate_preparation_stage(stage, tasks):
    if stage in {"photograph", "ready"} and any(not task.get("done") for task in tasks):
        raise ValueError("Complete the repair checklist first")


def preparation_rows(session, workspace_id, states):
    active = set(session.execute(select(models.ChannelListing.inventory_item_id).where(
        models.ChannelListing.workspace_id == workspace_id, models.ChannelListing.status == "active",
        models.ChannelListing.inventory_item_id.is_not(None),
    )).scalars())
    items = session.execute(select(models.InventoryItem).where(
        models.InventoryItem.workspace_id == workspace_id, models.InventoryItem.status == "active",
        models.InventoryItem.quantity > 0,
    ).order_by(models.InventoryItem.title)).scalars()
    result = []
    for item in items:
        if item.id in active or not is_physical(item):
            continue
        local = states.get("prep:" + str(item.id), {})
        result.append({"id": str(item.id), "title": item.title, "sku": item.sku,
                       "category": item.category, "location": item.location, "quantity": item.quantity,
                       "stage": preparation_stage(states, item.id), "note": local.get("note")})
    return result


def favourite_price_change(old_price, old_currency, new_price, new_currency, observed, metadata):
    """Preserve the latest comparable change, without inventing currency conversions."""
    previous = (metadata or {}).get("_price_change")
    if old_price is None or new_price is None or not old_currency or old_currency != new_currency:
        return None if new_currency and old_currency and new_currency != old_currency else previous
    if old_price == new_price:
        return previous
    return {"before": old_price, "after": new_price, "currency": new_currency, "at": observed.isoformat()}


def operational_tasks(session, workspace_id, states, shipping, prep, now):
    tasks = []
    for row in shipping:
        if row["stage"] == "dispatched" or row["remote_sent"]:
            continue
        stage = row["stage"]
        label = "Dispatch package" if stage == "packed" else "Pack order" if row["ready"] else "Verify order / pack"
        priority = 110 if row["deadline"] and row["deadline"] <= now.date().isoformat() else 100
        tasks.append({"id":"shipping:"+row["id"], "kind":"shipping", "priority":priority,
                      "title":row["title"], "label":label, "view":"sales", "target_id":row["id"],
                      "next_stage":"dispatched" if stage=="packed" else "packed" if row["ready"] else None,
                      "detail":" · ".join(filter(None,[row["channel"], row["location"], row["status"], row["deadline"]]))})
    pending_publications={key.split(":",1)[1] for key,data in states.items()
                          if key.startswith("publication:") and data.get("status") in {"draft","ready","scheduled"}}
    for row in prep:
        if row["id"] in pending_publications:continue
        label = {"inspect":"Inspect item", "restore":"Restore bag", "photograph":"Take photos", "ready":"Prepare listing"}[row["stage"]]
        tasks.append({"id":"prep:"+row["id"],"kind":"prep","priority":65,"title":row["title"],
                      "label":label,"view":"inventory","target_id":row["id"],
                      "next_stage": "photograph" if row["stage"]=="inspect" and row["category"]!="bag" else "ready" if row["stage"]=="photograph" else None,
                      "detail":" · ".join(filter(None,[row["category"],row["sku"],row["location"]]))})
    for key,data in states.items():
        if not key.startswith("publication:") or data.get("status") not in {"draft","ready","scheduled"}:
            continue
        try:
            import uuid
            item=session.get(models.InventoryItem,uuid.UUID(key.split(":",1)[1]))
            if not item or item.workspace_id!=workspace_id or item.status!="active" or item.quantity<=0:continue
            at=datetime.fromisoformat(data["scheduled_at"]) if data.get("scheduled_at") else None
        except (ValueError,TypeError):continue
        if at and at>now:continue
        tasks.append({"id":key,"kind":"publication","priority":85 if at else 65,
                      "title":item.title,"label":"Review publication plan","view":"listings","target_id":str(item.id),
                      "detail":"Scheduled manual publication" if at else "Local listing draft"})
    for item in session.execute(select(models.InventoryItem).where(
        models.InventoryItem.workspace_id == workspace_id)).scalars():
        draft = (item.attributes or {}).get("vestiaire_draft") or {}
        if draft.get("status") != "submitted":
            continue
        try:
            submitted = datetime.fromisoformat(draft.get("submitted_at") or draft["updated_at"])
            overdue = submitted.tzinfo is not None and submitted <= now-timedelta(days=7)
        except (ValueError, KeyError, TypeError):
            overdue = True
        if overdue or item.quantity <= 0:
            tasks.append({"id":"vestiaire:"+str(item.id),"kind":"vestiaire",
                          "priority":100 if item.quantity<=0 else 70,"title":item.title,
                          "label":"Review Vestiaire submission","view":"inventory","target_id":str(item.id),
                          "detail":"Stock unavailable; withdraw submission manually" if item.quantity<=0 else "Check pending marketplace review"})
    favourites = session.execute(select(models.VintedFavourite).where(
        models.VintedFavourite.workspace_id == workspace_id, models.VintedFavourite.removed_at.is_(None)
    )).scalars()
    for fav in favourites:
        change = (fav.metadata_json or {}).get("_price_change") or {}
        if fav.status not in {"active", "available", None} or not change:
            continue
        try:
            when = datetime.fromisoformat(change["at"])
            if when.tzinfo is None or when > now or when < now-timedelta(days=14) or change["after"] >= change["before"] or fav.price_cents != change["after"]:
                continue
        except (ValueError, KeyError, TypeError):
            continue
        tasks.append({"id":"drop:"+str(fav.id)+":"+change["at"],"kind":"price_drop","priority":55,
                      "title":fav.title,"label":"Assess price drop","url":fav.url,"view":"sourcing","target_id":str(fav.id),
                      "detail":f'{change["before"]/100:.2f} → {change["after"]/100:.2f} {change["currency"]}'})
    for record in session.execute(select(SourcingAssessment).where(
        SourcingAssessment.workspace_id==workspace_id
    )).scalars():
        data=record.data
        if data.get("status")=="review":
            tasks.append({"id":"source:"+str(record.id),"kind":"source","priority":55,
                "title":data.get("title","Candidate"),"label":"Assess purchase","view":"sourcing","target_id":str(record.id),
                "detail":" · ".join(filter(None,[data.get("brand"),data.get("model"),"Shortlist"]))})
    return tasks


def visible_tasks(tasks, states, now):
    visible = []
    for task in tasks:
        # Never snooze a shipping deadline, reconciliation or connector failure.
        if task["kind"]=="price_drop":
            if states.get("dismiss:"+task["id"]):
                continue
            task["can_dismiss"]=True
        if task["kind"] in {"listing", "prep", "price_drop", "source"}:
            local = states.get("snooze:" + task["id"], {})
            try:
                until = datetime.fromisoformat(local["until"]) if local.get("until") else None
                if until and until.tzinfo and until > now:
                    continue
            except (TypeError, ValueError):
                pass
            task["can_snooze"] = True
        visible.append(task)
    return visible
