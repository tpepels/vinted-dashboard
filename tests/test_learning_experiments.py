from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from uuid import UUID
import pytest
from sqlalchemy import select
from fastapi.testclient import TestClient
from app import db, entry, models, model_registry, survival, selling_experiments as exp
from app.learning_data import stable_digest
from app.learning_models import LearningModelVersion
from app.product_models import ListingIntervention, BackgroundJob
from app import worker

START=datetime(2026,1,1,tzinfo=timezone.utc)

def observation(i,day,status="active"):
    at=(START+timedelta(days=day)).isoformat()
    return {"type":"listing_observation","event_id":f"{i}:{day}","listing_id":str(i),
        "group_id":str(i),"at":at,"recorded_at":at,"status":status,"channel":"vinted",
        "price_cents":1000,"currency":"EUR","views":10,"favourites":1,"attributes":{"category":"book"}}

def history():
    events=[]
    for offset,prefix in [(0,"train"),(220,"validation")]:
        for i in range(80):
            stop=5 if i<12 else 20 if i<24 else 60 if i<36 else 100
            ident=f"{prefix}-{i}"
            events.extend(observation(ident,offset+d) for d in range(0,stop,5))
            events.append(observation(ident,offset+stop,"sold" if i<36 else "active"))
    return events

def test_frozen_model_round_trip_and_prospective_monitor():
    fit_at=START+timedelta(days=326)
    model=survival.SurvivalModel(history(),START-timedelta(days=70),fit_at)
    assert model_registry.eligible(model.report())
    a=model_registry.artifact(model)
    row=SimpleNamespace(id="fitted",artifact=a,digest=stable_digest(a),created_at=fit_at,report=model.report())
    new=[]
    for i in range(40):
        ident=f"future-{i}"
        new.extend([observation(ident,330),observation(ident,335,"sold" if i<30 else "active")])
        if i>=30:new.append(observation(ident,340))
    # A reused physical group must never become an independent validation row.
    new.extend([observation("train-0",330),observation("train-0",335,"sold")])
    end=START+timedelta(days=342)
    restored=model_registry.restore(row,new,START,end)
    assert restored.curves.keys()==model.curves.keys()
    assert restored.predict("future-39")["status"] in {"estimated","insufficient_validation","insufficient_cohort"}
    report=model_registry.prospective(row,new,end)
    g=next(g for g in report["groups"] if g["channel"]=="vinted" and g["landmark"]==0 and g["horizon"]==7)
    assert g["eligible"]==40 and g["known"]==40
    assert g["status"]=="degraded"
    assert g["brier_bounds"][0]==g["brier_bounds"][1]
    stale=model_registry.restore(row,new,START,fit_at+timedelta(days=31))
    assert stale.gates=={}
    with pytest.raises(ValueError):model_registry.restore(SimpleNamespace(**{**vars(row),"digest":"bad"}),new,START,end)

def test_assignments_balanced_and_followup_censoring():
    rows=[{"id":str(i),"stratum":"book/EUR/3"} for i in range(8)]
    a=exp.assign(rows,"bundle","fixed-seed")
    assert len(a)==4 and sum(g["arm"]=="control" for g in a)==2
    assert sorted(x for g in a for x in g["item_ids"])==sorted(r["id"] for r in rows)
    b=exp.assign(list(reversed(rows)),"bundle","fixed-seed")
    assert [(g["arm"],g["item_ids"]) for g in a]==[(g["arm"],g["item_ids"]) for g in b]
    with pytest.raises(ValueError):exp.assign(rows[:3],"bundle","fixed-seed")
    def p(day,status):return {"at":(START+timedelta(days=day)).isoformat(),"status":status}
    deadline=START+timedelta(days=7)
    end=START+timedelta(days=30)
    assert exp.listing_outcome([p(0,"active"),p(5,"sold")],START,deadline,end)==(1,"sold_observed")
    assert exp.listing_outcome([p(0,"active"),p(8,"active")],START,deadline,end)==(0,"active_at_deadline")
    assert exp.listing_outcome([p(0,"active"),p(25,"sold")],START,deadline,end)[0] is None
    assert exp.listing_outcome([p(8,"active"),p(9,"active")],START,deadline,end)[0] is None
    assert exp.listing_outcome([p(1,"sold")],START,deadline,end,p(-1,"active"))==(1,"sold_observed")
    assert exp.listing_outcome([p(1,"sold")],START,deadline,end,p(-4,"active"))[0] is None
    assert [g["id"] for g in a]==[g["id"] for g in b]

def register(email):
    client=TestClient(entry.app)
    r=client.post("/api/auth/register",json={"email":email,"password":"a-long-test-password","workspace_name":email})
    assert r.status_code==200,r.text
    return client,{"X-CSRF-Token":r.json()["csrf_token"]}

def test_experiment_api_confirmation_and_isolation(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check",lambda *a,**k:None)
    client,h=register("experiment-owner@example.test")
    with db.session_scope() as s:
        ws=s.execute(select(models.Membership)).scalar_one().workspace_id
    other,oh=register("experiment-other@example.test")
    now=datetime.now(timezone.utc)
    clock=[now]
    monkeypatch.setattr("app.reseller_tools._now",lambda:clock[0])
    items=[]
    with db.session_scope() as s:
        for i in range(2):
            item=models.InventoryItem(workspace_id=ws,sku=f"EXP-{i}",title=f"Book {i}",category="book",
                quantity=1,currency="EUR",attributes={"stock_authority":"physical","stock_base_quantity":1})
            s.add(item);s.flush()
            l=models.ChannelListing(workspace_id=ws,inventory_item_id=item.id,channel="vinted",external_id=f"exp-{i}",
                title=item.title,status="active",currency="EUR",price_cents=1000)
            s.add(l);s.flush()
            s.add(models.ListingSnapshot(channel_listing_id=l.id,captured_at=now-timedelta(hours=1),
                created_at=now-timedelta(hours=1),price_cents=1000,status="active",views=5,favourites=0))
            items.append(str(item.id))
    base="/api/app/reseller/experiments"
    assert len(client.get(base+"/candidates?kind=price").json()["rows"])==2
    payload={"kind":"price","title":"Price trial","item_ids":items,"horizon_days":7,"timezone":"UTC","confirm":True}
    assert client.post(base,headers=h,json={**payload,"timezone":"invalid/timezone"}).status_code==422
    assert client.post(base,headers=h,json={**payload,"confirm":False}).status_code==422
    r=client.post(base,headers=h,json=payload);assert r.status_code==200,r.text
    path=base+"/"+r.json()["id"]
    assert other.get(path).status_code==404
    assert client.post(base,headers=h,json=payload).status_code==422
    data=client.get(path).json()
    assert data["risk_difference_bounds"]==[-1.0,1.0]
    assert data["paired_effect"]["status"]=="awaiting_followup"
    assert data["price_response"]["status"]=="awaiting_followup"
    assert all(g["price_audit"]["status"]=="unverified_or_deviated" for g in data["assignments"])
    group=next(g for g in data["assignments"] if g["arm"]=="treatment")
    listing=group["items"][0]["listing_id"]
    confirm_path=path+"/assignments/"+group["id"]+"/confirm"
    body={"listing_ids":[listing],"confirm":True}
    assert other.post(confirm_path,headers=oh,json=body).status_code==404
    assert client.post(confirm_path,headers=h,json=body).status_code==422
    clock[0]=now+timedelta(hours=1)
    with db.session_scope() as s:
        s.add(models.ListingSnapshot(channel_listing_id=UUID(listing),captured_at=clock[0],created_at=clock[0],
            price_cents=900,status="active",views=6,favourites=0))
    r=client.post(confirm_path,headers=h,json=body);assert r.status_code==200,r.text
    assert client.post(confirm_path,headers=h,json=body).status_code==422
    with db.session_scope() as s:
        assert len(list(s.scalars(select(ListingIntervention).where(ListingIntervention.listing_id==UUID(listing)))))==1
    assert client.post(path+"/finish",headers=h,json={}).status_code==200
    clock[0]=now+timedelta(days=8)
    with db.session_scope() as s:
        s.add(models.ListingSnapshot(channel_listing_id=UUID(listing),captured_at=now+timedelta(days=3),
            created_at=now+timedelta(days=3),price_cents=900,status="sold"))
    data=client.get(path).json()
    assert data["status"]=="stopped_early" and not data["matured"]
    assert data["paired_effect"]["status"]=="stopped_early"
    assert data["price_response"]["status"]=="stopped_early"
    assert all(g["outcome"] is None for g in data["assignments"])

def test_registry_schedule_worker_and_activation_rejection(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check",lambda *a,**k:None)
    client,h=register("registry-owner@example.test")
    with db.session_scope() as s:
        ws=s.execute(select(models.Membership)).scalar_one().workspace_id
    other,oh=register("registry-other@example.test")
    path="/api/app/reseller/learning"
    r=client.put(path+"/policy",headers=h,json={"enabled":True,"days":365,"interval_days":7})
    assert r.status_code==200,r.text
    model_registry.schedule_due();model_registry.schedule_due()
    with db.session_scope() as s:
        jobs=list(s.scalars(select(BackgroundJob).where(BackgroundJob.workspace_id==ws,BackgroundJob.job_type=="learning_train")))
        assert len(jobs)==1
        job=jobs[0]
        payload={"job_type":job.job_type,"workspace_id":str(ws),"payload":job.payload}
    result=worker.handle(payload)
    assert not result["eligible"]
    status=client.get(path+"/models").json()
    assert len(status["versions"])==1 and not status["versions"][0]["eligible"]
    assert other.get(path+"/models").json()["versions"]==[]
    assert client.post(path+"/activate",headers=h,json={"version_id":result["version_id"],"confirm":True}).status_code==422
    assert other.post(path+"/activate",headers=oh,json={"version_id":result["version_id"],"confirm":True}).status_code==422
    assert client.post(path+"/activate",headers=h,json={"version_id":None,"confirm":True}).status_code==200
    with db.session_scope() as s:
        assert model_registry.inference(s,ws,[],START,datetime.now(timezone.utc)).report()["registry_status"]=="no_active_model"
