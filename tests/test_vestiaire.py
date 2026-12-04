from __future__ import annotations

import io
import zipfile

from fastapi.testclient import TestClient
from sqlalchemy import select
from app import db, entry, models, vestiaire
from app.constants import Channel
from app.product_models import CrossChannelAction
from app.connectors.base import Capability, CONNECTORS


def register(email):
    client = TestClient(entry.app)
    r = client.post("/api/auth/register", json={"email": email,
        "password": "a-long-test-password", "workspace_name": email})
    assert r.status_code == 200, r.text
    return client, {"X-CSRF-Token": r.json()["csrf_token"]}


def make_item(workspace, sku, category="clothing"):
    with db.session_scope() as s:
        item = models.InventoryItem(workspace_id=workspace, sku=sku, title="Designer bag",
            category=category, quantity=1, currency="EUR", attributes={})
        s.add(item)
        s.flush()
        source = models.ChannelListing(workspace_id=workspace, inventory_item_id=item.id,
            channel=Channel.VINTED, external_id=sku, title="Designer bag",
            status="active", quantity=1, price_cents=5000, currency="EUR",
            extra={"metadata":{"brand":"Chloé","description":"Leather bag","category":"Bags",
                    "condition":"Good","material":"Leather"},
                "image_urls":["https://images1.vinted.net/one.jpg","https://images2.vinted.net/two.jpg"]})
        s.add(source)
        s.flush()
        return item.id, source.id


def test_vestiaire_manual_workflow(monkeypatch):
    client, headers = register("vestiaire@example.test")
    with db.session_scope() as s:
        workspace = s.execute(select(models.Membership)).scalar_one().workspace_id
    item, source = make_item(workspace, "100")
    other_item, other_source = make_item(workspace, "101")
    root = f"/api/app/inventory/{item}"
    def action(name, **values):
        return client.post(root+"/vestiaire", headers=headers,
            json={"action":name,"source_listing_id":str(source),**values})
    preview = client.get(root+"/cross-list", params={"source_listing_id":str(source)})
    assert preview.status_code == 200, preview.text
    dest = next(r for r in preview.json()["destinations"] if r["channel"]=="vestiaire")
    assert dest["action"] == "vestiaire" and not dest["writable"]
    assert dest["manual"]["draft"]["brand"] == "Chloé"
    assert dest["manual"]["draft"]["source_category"] == "Bags"
    assert Capability.CREATE_LISTING not in CONNECTORS[Channel.VESTIAIRE].capabilities
    assert client.post(root+"/cross-list/vestiaire",headers=headers,json={}).status_code == 400
    assert action("submitted").status_code == 400
    r = action("draft",category="Bags",condition="Good condition",price_cents=9000)
    assert r.status_code == 200, r.text
    assert r.json()["draft"]["price_cents"] == 9000
    monkeypatch.setattr(vestiaire,"_photo",lambda u: ("jpg",b"photo") if "one.jpg" in u else None)
    export = client.get(root+"/vestiaire/photos.zip")
    assert export.status_code == 200
    assert export.headers["X-Photos-Available"] == "1"
    with zipfile.ZipFile(io.BytesIO(export.content)) as z:
        assert set(z.namelist()) == {"listing.json","listing.txt","README.txt","photos/01.jpg"}
        assert b"90.00 EUR" in z.read("listing.txt")
    submitted = action("submitted")
    assert submitted.status_code == 200
    assert action("draft").status_code == 400
    assert action("submitted").json()["draft"]["submitted_at"] == submitted.json()["draft"]["submitted_at"]
    with db.session_scope() as s:
        assert not s.execute(select(models.ChannelListing).where(models.ChannelListing.channel=="vestiaire")).scalars().all()
    assert action("active",external_id="123",url="https://evil.example/123").status_code == 400
    live = action("active",external_id="123",url="https://www.vestiairecollective.com/bag-123.shtml")
    assert live.status_code == 200, live.text
    assert live.json()["listing"]["status"] == "active"
    assert action("active",external_id="124").status_code == 400
    dup = client.post(f"/api/app/inventory/{other_item}/vestiaire",headers=headers,
        json={"action":"active","source_listing_id":str(other_source),"category":"Bags",
            "condition":"Good condition","external_id":"123","price_cents":5000})
    assert dup.status_code == 400
    ordered = action("ordered",order_reference="ORDER-1",sale_cents=8000)
    assert ordered.status_code == 200, ordered.text
    assert ordered.json()["orders"][0]["closed"] is False
    assert action("ordered",order_reference="ORDER-1",sale_cents=8000).status_code == 200
    with db.session_scope() as s:
        assert s.get(models.InventoryItem,item).quantity == 0
        assert s.execute(select(models.Sale)).scalar_one().is_closed is False
    sale = action("settled",order_reference="ORDER-1",sale_cents=8000)
    assert sale.status_code == 200, sale.text
    assert sale.json()["orders"][0]["closed"] is True
    assert action("ordered",order_reference="ORDER-1",sale_cents=8000).status_code == 400
    assert action("sold",order_reference="ORDER-1",sale_cents=8000).status_code == 200
    with db.session_scope() as s:
        assert s.get(models.InventoryItem,item).quantity == 0
        assert len(s.execute(select(models.Sale)).scalars().all()) == 1
        closure = s.execute(select(CrossChannelAction)).scalar_one()
        assert closure.channel == "vinted" and closure.mode == "manual"
    cancelled = action("cancelled",order_reference="ORDER-1")
    assert cancelled.status_code == 200, cancelled.text
    with db.session_scope() as s:
        assert s.get(models.InventoryItem,item).quantity == 1
        assert s.execute(select(models.Sale)).scalar_one().lifecycle_status == "cancelled"
    assert action("active",external_id="123").status_code == 200
    assert action("ended").status_code == 200
    other, other_headers = register("vestiaire-other@example.test")
    assert other.get(root+"/vestiaire/photos.zip").status_code == 404
    assert other.post(root+"/vestiaire",headers=other_headers,json={"action":"draft"}).status_code == 404
    assert client.post(root+"/vestiaire",json={"action":"draft"}).status_code == 403


def test_cross_list_priorities_are_scoped_and_costed():
    client, headers = register("cross-priority@example.test")
    with db.session_scope() as s:
        workspace=s.execute(select(models.Membership)).scalar_one().workspace_id
    item,_=make_item(workspace,"200",category="bag")
    book,_=make_item(workspace,"201",category="book")
    with db.session_scope() as s:
        for ident in (item,book):
            row=s.get(models.InventoryItem,ident)
            row.cost_cents=2000
            row.attributes={"stock_authority":"physical","stock_base_quantity":1,"brand":"Chloé"}
    path="/api/app/reseller/cross-list/priorities"
    result=client.get(path,params={"fee_bps":1000,"fixed_cents":500})
    assert result.status_code==200,result.text
    rows={r["item_id"]:r for r in result.json()["rows"]}
    assert rows[str(item)]["profit_cents"]==2000
    assert rows[str(item)]["status"]=="review"
    assert rows[str(book)]["status"]=="excluded"
    from app.reseller_models import SourcingAssessment
    with db.session_scope() as s:
        source=SourcingAssessment(workspace_id=workspace,inventory_id=item,
            assessment={"deal":{"currency":"EUR","restoration_cents":1000,"authentication_cents":500,"packaging_cents":100}})
        s.add(source);s.flush();source_id=source.id
    row=next(r for r in client.get(path,params={"fee_bps":1000,"fixed_cents":500}).json()["rows"] if r["item_id"]==str(item))
    assert row["profit_cents"]==400
    with db.session_scope() as s:
        s.get(SourcingAssessment,source_id).assessment={"deal":{"currency":"USD","restoration_cents":1000}}
    row=next(r for r in client.get(path).json()["rows"] if r["item_id"]==str(item))
    assert row["profit_cents"] is None
    assert client.get(path,params={"fee_bps":10000}).status_code==422
    other,_=register("cross-priority-other@example.test")
    assert other.get(path).json()["rows"]==[]
