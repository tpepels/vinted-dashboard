from datetime import datetime, timedelta, timezone
from uuid import UUID
from fastapi.testclient import TestClient
from app import db, entry, models


def test_ageing_separates_purchase_and_publication_and_hides_other_workspace(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)

    def register(email):
        client=TestClient(entry.app)
        r=client.post("/api/auth/register",json={"email":email,
            "password":"a-long-test-password","workspace_name":email})
        assert r.status_code==200,r.text
        return client,{"X-CSRF-Token":r.json()["csrf_token"]}

    client,h=register("ageing-owner@example.test")
    other,_=register("ageing-other@example.test")
    now=datetime.now(timezone.utc)
    ids=[]
    for n in range(2):
        r=client.post("/api/app/inventory",headers=h,json={
            "sku":f"AGE-{n}","title":f"Book {n}","category":"book","quantity":2,
            "currency":"EUR","cost_cents":100,
            "attributes":{"purchase_date":(now.date()-timedelta(days=120)).isoformat()} if n==0 else {}})
        assert r.status_code==200,r.text
        ids.append(UUID(r.json()["item"]["id"]))
    with db.session_scope() as session:
        ws=session.get(models.InventoryItem,ids[0]).workspace_id
        for n in range(2):
            listing=models.ChannelListing(workspace_id=ws,inventory_item_id=ids[n],
                channel="vinted",external_id=f"AGE-L-{n}",title=f"Book {n}",status="active",
                price_cents=500,currency="EUR",
                extra={"listed_at":(now-timedelta(days=40)).isoformat()} if n==0 else {
                    "listed_at":(now-timedelta(days=200)).isoformat(),"listed_at_source":"first_seen"})
            session.add(listing)
    path="/api/app/reseller/ageing"
    response=client.get(path)
    assert response.status_code==200,response.text
    data=response.json()
    assert data["coverage"]["purchase_dates"]==1
    assert data["coverage"]["publication_dates"]==1
    assert data["coverage"]["predictions"]==0
    assert data["stocks"][0]["holding_age_days"]==120
    assert data["stocks"][1]["holding_age_days"] is None
    assert data["listings"][0]["listing_age_days"]==40
    assert data["listings"][1]["listing_age_days"] is None
    assert data["capital"][0]["known_cents"]==400
    assert other.get(path).json()["coverage"]["stock_records"]==0
    assert client.get(path+"?days=1").status_code==422
