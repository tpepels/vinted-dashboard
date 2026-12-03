from datetime import datetime,timedelta,timezone
from types import SimpleNamespace
from zoneinfo import ZoneInfo
from app.publication_planning import generate,quality,early_observations,timing_summary

START=datetime(2026,1,1,tzinfo=timezone.utc)

def test_generation_uses_recorded_facts_not_private_notes():
    item=SimpleNamespace(title="Leather bag",category="bag",attributes={"brand":"Brand","model":"Model","default_price_cents":2000,"measurements":"20 cm","stock_authority":"physical"},
                         condition="Good",notes="Private acquisition note",currency="EUR",quantity=1,status="active")
    d=generate(item,[],[])
    assert "Brand" in d["title"] and "20 cm" in d["description"]
    assert "Private" not in d["description"]
    q=quality(item,d,[])
    assert any(r["code"]=="photos" and r["blocking"] for r in q["checks"])
    assert any(r["code"]=="missing_material" for r in q["checks"])

def test_early_observations_and_unknown_time():
    p={"listing_id":"1","group_id":"item","category":"book","published":START,"status":"active","views":10,"favourites":1}
    rows=early_observations({"1":[{**p,"at":START+timedelta(hours=24)}],
                            "2":[{**p,"published":None,"at":START+timedelta(hours=24)}]},ZoneInfo("UTC"))
    assert len(rows)==1 and rows[0]["horizon"]==24 and rows[0]["slot"]=="overnight"
    assert timing_summary(rows,START,START+timedelta(days=100))[0]["recommended_slot"] is None


def test_publication_relist_completion_and_workspace_safety(monkeypatch):
    from fastapi.testclient import TestClient
    from app import entry,db,models
    from app.product_models import ListingIntervention
    from uuid import UUID
    from PIL import Image
    from io import BytesIO
    from sqlalchemy import select
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)

    def register(email):
        client=TestClient(entry.app)
        r=client.post("/api/auth/register",json={"email":email,"password":"a-long-test-password","workspace_name":email})
        assert r.status_code==200,r.text
        return client,{"X-CSRF-Token":r.json()["csrf_token"]}

    client,h=register("publication-owner@example.test")
    other,oh=register("publication-other@example.test")
    r=client.post("/api/app/inventory",headers=h,json={"sku":"PUB-1","title":"A book","category":"book",
        "quantity":1,"condition":"Good","currency":"EUR","attributes":{"default_price_cents":400}})
    assert r.status_code==200,r.text
    item=r.json()["item"]["id"]
    out=BytesIO();Image.new("RGB",(100,100),"white").save(out,"JPEG")
    base="/api/app/reseller"
    assert client.post(base+"/items/"+item+"/listing-photos",headers=h,
                       files=[("photos",("book.jpg",out.getvalue(),"image/jpeg"))]).status_code==200
    with db.session_scope() as session:
        stock=session.get(models.InventoryItem,UUID(item))
        old=models.ChannelListing(workspace_id=stock.workspace_id,inventory_item_id=stock.id,
            channel="vinted",external_id="old-pub",title="Original",status="active",currency="EUR",price_cents=400)
        session.add(old);session.flush();old_id=str(old.id)
    path=base+"/publication/items/"+item
    preview=client.get(base+"/publication/listings/"+old_id)
    assert preview.status_code==200,preview.text
    q=preview.json()
    assert other.get(path).status_code==404
    plan={"mode":"relist","original_listing_id":old_id,"title":"Reviewed book","description":"Good condition",
          "price_cents":400,"photo_digest":q["quality"]["photo_digest"],"reviewed":True}
    assert client.put(path,headers=h,json={**plan,"photo_digest":"0"*64}).status_code==409
    assert client.put(path,headers=h,json={**plan,"mode":"publish","original_listing_id":None}).status_code==409
    r=client.put(path,headers=h,json=plan)
    assert r.status_code==200,r.text
    rev=r.json()["revision"]
    assert client.put(path,headers=h,json=plan).status_code==409
    assert other.post(path+"/complete",headers=oh,json={"listing_id":old_id,"confirm":True,"revision":rev}).status_code==404
    with db.session_scope() as session:
        stock=session.get(models.InventoryItem,UUID(item))
        new=models.ChannelListing(workspace_id=stock.workspace_id,inventory_item_id=stock.id,
            channel="vinted",external_id="new-pub",title="Replacement",status="active",currency="EUR",price_cents=400,
            first_seen_at=datetime.now(timezone.utc)+timedelta(seconds=1))
        session.add(new);session.flush();new_id=str(new.id)
    complete={"listing_id":new_id,"confirm":True,"revision":rev}
    assert client.post(path+"/complete",headers=h,json=complete).status_code==409
    with db.session_scope() as session:
        session.get(models.ChannelListing,UUID(old_id)).status="inactive"
    r=client.post(path+"/complete",headers=h,json=complete)
    assert r.status_code==200,r.text
    assert r.json()["plan"]["status"]=="completed"
    assert client.post(path+"/complete",headers=h,json=complete).json()["already_completed"]
    with db.session_scope() as session:
        events=list(session.scalars(select(ListingIntervention).where(ListingIntervention.listing_id==UUID(new_id))))
        assert len(events)==1 and events[0].kind=="relist"
        assert session.get(models.InventoryItem,UUID(item)).quantity==1
    assert client.get(base+"/publication/plans").json()["history"][0]["status"]=="completed"
