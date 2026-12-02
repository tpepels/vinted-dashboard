from datetime import datetime, timedelta, timezone
from uuid import UUID
from fastapi.testclient import TestClient
from app import db, entry, models

NOW = datetime.now(timezone.utc)

def register(email):
    client = TestClient(entry.app)
    response = client.post("/api/auth/register", json={"email":email,
        "password":"a-long-test-password", "workspace_name":email})
    assert response.status_code == 200, response.text
    return client, {"X-CSRF-Token":response.json()["csrf_token"]}

def add_item(client, headers, sku, category):
    response = client.post("/api/app/inventory", headers=headers, json={
        "sku":sku, "title":sku, "category":category, "location":"Shelf A1", "quantity":1, "currency":"EUR"
    })
    assert response.status_code == 200, response.text
    return UUID(response.json()["item"]["id"])

def test_preparation_shipping_and_intervention_workflow(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, headers = register("workflow-owner@example.test")
    other, other_headers = register("workflow-other@example.test")
    bag = add_item(client, headers, "BAG-1", "bag")
    book = add_item(client, headers, "BOOK-1", "book")
    listed = add_item(client, headers, "LISTED", "book")
    with db.session_scope() as session:
        workspace_id = session.get(models.InventoryItem, bag).workspace_id
        sale = models.Sale(workspace_id=workspace_id, inventory_item_id=book, channel="vinted",
            external_order_id="ORDER-1", direction="sell", title="Book order",
            status="paid", lifecycle_status="paid", is_closed=False, occurred_at=NOW-timedelta(days=45))
        cancelled = models.Sale(workspace_id=workspace_id, channel="vinted", external_order_id="CANCEL-1",
            direction="sell", status="cancelled", lifecycle_status="cancelled", is_closed=False, occurred_at=NOW)
        listing = models.ChannelListing(workspace_id=workspace_id, inventory_item_id=listed,
            channel="vinted", external_id="LISTED", title="Listed book", price_cents=1500,
            currency="EUR", status="active", quantity=1, first_seen_at=NOW-timedelta(days=100),
            last_seen_at=NOW, extra={"listed_at":(NOW-timedelta(days=100)).isoformat()})
        session.add_all([sale,cancelled,listing])
        session.flush()
        sale_id, listing_id = str(sale.id), str(listing.id)
    data = client.get("/api/app/workflows").json()
    assert [r["id"] for r in data["shipping"]] == [sale_id]
    assert data["shipping"][0]["location"] == "Shelf A1"
    assert str(bag) in {r["id"] for r in data["preparation"]}
    assert str(listed) not in {r["id"] for r in data["preparation"]}
    assert other.get("/api/app/workflows").json() == {"shipping":[], "preparation":[]}
    ship = "/api/app/workflows/shipping/" + sale_id
    prep = "/api/app/workflows/prep/" + str(bag)
    assert other.put(ship, headers=other_headers, json={"stage":"packed"}).status_code == 404
    assert client.put(ship, headers=headers, json={"stage":"dispatched"}).status_code == 422
    assert client.put(ship, headers=headers, json={"stage":"packed","deadline":"2026-12-30","carrier":"CTT"}).status_code == 200
    assert client.put(prep, headers=headers, json={"stage":"restore","note":"Clean leather"}).status_code == 200
    assert client.put("/api/app/workflows/prep/"+str(book), headers=headers, json={"stage":"restore"}).status_code == 422
    task_id = "prep:"+str(bag)
    today = client.get("/api/app/today").json()["work_queue"]
    assert any(r["id"] == "shipping:"+sale_id for r in today)
    assert any(r["id"] == task_id and r["label"] == "Restore bag" for r in today)
    assert client.put("/api/app/workflows/snooze/"+task_id,headers=headers,json={"days":1}).status_code == 200
    assert not any(r["id"]==task_id for r in client.get("/api/app/today").json()["work_queue"])
    assert client.put(ship, headers=headers, json={"stage":"dispatched","confirm":True,"tracking":"123"}).status_code == 200
    assert not any(r["id"]=="shipping:"+sale_id for r in client.get("/api/app/today").json()["work_queue"])
    with db.session_scope() as session:
        sale=session.get(models.Sale,UUID(sale_id))
        assert sale.status=="paid" and not sale.is_closed
    path="/api/app/listings/"+listing_id+"/interventions"
    assert other.post(path, headers=other_headers, json={"kind":"photos"}).status_code==404
    assert client.post(path, headers=headers, json={"kind":"photos","note":"New cover photo"}).status_code==200
    hist=client.get("/api/app/listings/"+listing_id+"/history").json()
    assert hist["changes"][0]["source"]=="manual" and hist["changes"][0]["note"]=="New cover photo"
    assert other.get("/api/app/listings/"+listing_id+"/history").status_code==404

def test_inventory_category_inline_and_bulk_preserve_identity(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, headers = register("workflow-inventory@example.test")
    item=add_item(client,headers,"BAG-2","bag")
    field="/api/app/inventory/"+str(item)+"/field"
    assert client.patch(field, headers=headers,json={"field":"model","value":"Grace"}).status_code==200
    response=client.post("/api/app/inventory/bulk",headers=headers,json={"item_ids":[str(item)],
        "attribute_fields":{"custom:Restoration":"Cleaned"}})
    assert response.status_code==200,response.text
    with db.session_scope() as session:
        stored=session.get(models.InventoryItem,item)
        assert stored.sku=="BAG-2" and stored.category=="bag"
        assert stored.attributes["model"]=="Grace"
        assert stored.attributes["custom_fields"]["Restoration"]=="Cleaned"


def test_restoration_stage_is_shared_and_unfinished_repairs_block_ready(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, headers = register("canonical-repair@example.test")
    bag = add_item(client, headers, "RESTORE-1", "bag")
    restoration = "/api/app/reseller/items/"+str(bag)+"/restoration"
    prep = "/api/app/workflows/prep/"+str(bag)
    assert client.put(restoration,headers=headers,json={"stage":"restore","tasks":[{"defect":"Edge","done":False}]}).status_code==200
    assert client.put(prep,headers=headers,json={"stage":"ready"}).status_code==422
    assert client.put(restoration,headers=headers,json={"stage":"restore","tasks":[{"defect":"Edge","done":True}]}).status_code==200
    assert client.put(prep,headers=headers,json={"stage":"ready"}).status_code==200
    detail=client.get("/api/app/reseller/items/"+str(bag)).json()
    assert detail["restoration"]["stage"]=="ready"
    inventory=client.get("/api/app/inventory").json()["items"]
    assert next(i for i in inventory if i["id"]==str(bag))["reseller_fields"]["restoration_stage"]=="ready"


def test_table_preferences_are_personal_and_persisted(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, headers = register("table-prefs-owner@example.test")
    other, _ = register("table-prefs-other@example.test")
    path="/api/app/reseller/table-preferences/inventory"
    response=client.put(path,headers=headers,json={"category":"bag","layouts":{"bag":{"hidden":["base:Category"],"customNames":["Leather grade"]}}})
    assert response.status_code==200,response.text
    me=client.get("/api/auth/me").json()
    assert me["workspace"]["settings"]["reseller_table_preferences"][me["user"]["id"]]["inventory"]["category"]=="bag"
    assert not other.get("/api/auth/me").json()["workspace"]["settings"].get("reseller_table_preferences")


def test_shipping_batch_is_atomic_and_preserves_tracking(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, headers=register("batch-shipping@example.test")
    item=add_item(client,headers,"SHIP-1","book")
    with db.session_scope() as session:
        ws=session.get(models.InventoryItem,item).workspace_id
        sale=models.Sale(workspace_id=ws,inventory_item_id=item,channel="vinted",external_order_id="BATCH1",direction="sell",status="paid",lifecycle_status="paid",is_closed=False,occurred_at=NOW)
        session.add(sale);session.flush();identity=str(sale.id)
    assert client.put("/api/app/workflows/shipping/"+identity,headers=headers,json={"stage":"pending","carrier":"CTT","tracking":"123"}).status_code==200
    response=client.post("/api/app/workflows/shipping/batch",headers=headers,json={"ids":[identity,"00000000-0000-4000-8000-000000000001"],"stage":"packed","confirm":True})
    assert response.status_code==404
    assert client.get("/api/app/workflows").json()["shipping"][0]["stage"]=="pending"
    assert client.post("/api/app/workflows/shipping/batch",headers=headers,json={"ids":[identity],"stage":"packed","confirm":True}).status_code==200
    row=client.get("/api/app/workflows").json()["shipping"][0]
    assert (row["stage"],row["carrier"],row["tracking"])==("packed","CTT","123")


def test_custom_field_rename_remove_and_conflict(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, headers=register("custom-rename-owner@example.test")
    other, other_headers=register("custom-rename-other@example.test")
    item=add_item(client,headers,"CUSTOM-1","bag")
    foreign=add_item(other,other_headers,"CUSTOM-2","bag")
    for actor,token,identity in [(client,headers,item),(other,other_headers,foreign)]:
        assert actor.patch("/api/app/inventory/"+str(identity)+"/field",headers=token,json={"field":"custom:Grade","value":"A"}).status_code==200
    path="/api/app/reseller/table-preferences/inventory"
    assert client.put(path,headers=headers,json={"category":"bag","layouts":{"bag":{"customNames":["Grade"],"shown":["attr:custom:Grade"],"widths":{"attr:custom:Grade":120}}}}).status_code==200
    change="/api/app/reseller/custom-fields/change"
    assert client.post(change,headers=headers,json={"name":"Grade","replacement":"Condition grade"}).status_code==422
    assert client.post(change,headers=headers,json={"name":"Grade","replacement":"Condition grade","confirm":True}).status_code==200
    assert client.patch("/api/app/inventory/"+str(item)+"/field",headers=headers,json={"field":"custom:Conflict","value":"B"}).status_code==200
    assert client.post(change,headers=headers,json={"name":"Condition grade","replacement":"Conflict","confirm":True}).status_code==409
    with db.session_scope() as session:
        assert session.get(models.InventoryItem,item).attributes["custom_fields"]=={"Condition grade":"A","Conflict":"B"}
        assert session.get(models.InventoryItem,foreign).attributes["custom_fields"]=={"Grade":"A"}
    me=client.get("/api/auth/me").json()
    layout=me["workspace"]["settings"]["reseller_table_preferences"][me["user"]["id"]]["inventory"]["layouts"]["bag"]
    assert layout["shown"]==["attr:custom:Condition grade"]
    assert layout["widths"]=={"attr:custom:Condition grade":120}
    assert client.post(change,headers=headers,json={"name":"Condition grade","confirm":True}).status_code==200
    with db.session_scope() as session:
        assert session.get(models.InventoryItem,item).attributes["custom_fields"]=={"Conflict":"B"}


def test_explicit_purchase_reconciliation_is_workspace_scoped(monkeypatch):
    from app.reseller_models import SourcingAssessment
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client,headers=register("manual-purchase-owner@example.test")
    other,other_headers=register("manual-purchase-other@example.test")
    item=add_item(client,headers,"PURCHASE-1","bag")
    foreign=add_item(other,other_headers,"PURCHASE-2","bag")
    with db.session_scope() as session:
        ws=session.get(models.InventoryItem,item).workspace_id
        other_ws=session.get(models.InventoryItem,foreign).workspace_id
        source=SourcingAssessment(workspace_id=ws,inventory_id=item,assessment={"status":"purchased"})
        sales=[models.Sale(workspace_id=w,channel="vinted",external_order_id=oid,direction="buy",status="completed",lifecycle_status="completed",is_closed=True,currency="EUR",total_cents=5000,occurred_at=NOW)
               for w,oid in [(ws,"BUY-1"),(ws,"BUY-2"),(other_ws,"BUY-3")]]
        session.add_all([source,*sales]);session.flush()
        source_id=str(source.id); ids=[str(s.id) for s in sales]
    path="/api/app/reseller/sourcing/"+source_id+"/purchase-links"
    assert other.get(path).status_code==404
    assert {r["id"] for r in client.get(path).json()["candidates"]}==set(ids[:2])
    assert client.put(path,headers=headers,json={"sale_id":ids[0]}).status_code==422
    assert client.put(path,headers=headers,json={"sale_id":ids[2],"confirm":True}).status_code==404
    for identity in ids[:2]:
        assert client.put(path,headers=headers,json={"sale_id":identity,"confirm":True}).status_code==200
    with db.session_scope() as session:
        assert not session.get(models.Sale,UUID(ids[0])).extra.get("reseller_source_id")
        assert session.get(models.Sale,UUID(ids[1])).extra["reseller_source_id"]==source_id
        assert session.get(models.Sale,UUID(ids[2])).inventory_item_id is None


def test_shipping_bundle_contents_and_batch_selection(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client,headers=register("bundle-shipping@example.test")
    first=add_item(client,headers,"PACK-1","book")
    second=add_item(client,headers,"PACK-2","book")
    with db.session_scope() as session:
        ws=session.get(models.InventoryItem,first).workspace_id
        session.add_all([models.ChannelListing(workspace_id=ws,inventory_item_id=i,channel="vinted",external_id=k,title=k)
                         for i,k in [(first,"L1"),(second,"L2")]])
        orders=[models.Sale(workspace_id=ws,channel="vinted",external_order_id=k,direction="sell",status="paid",lifecycle_status="paid",is_closed=False,occurred_at=NOW,
            extra={"quantity":2,"order_contents":[{"item_id":"L1","title":"A","quantity":1},{"item_id":"L2","title":"B","quantity":1}]} if k=="BUNDLE" else {"quantity":2}) for k in ["BUNDLE","UNKNOWN"]]
        session.add_all(orders);session.flush();ids=[str(o.id) for o in orders]
    rows={r["id"]:r for r in client.get("/api/app/workflows").json()["shipping"]}
    assert rows[ids[0]]["contents_complete"]
    assert [r["sku"] for r in rows[ids[0]]["contents"]]==["PACK-1","PACK-2"]
    assert not rows[ids[1]]["contents_complete"]
    assert client.post("/api/app/workflows/shipping/batch",headers=headers,json={"ids":ids,"stage":"packed","confirm":True}).status_code==200
    assert all(r["stage"]=="packed" for r in client.get("/api/app/workflows").json()["shipping"])
