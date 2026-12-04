from datetime import datetime, timedelta, timezone
from copy import deepcopy
import pytest
from app import experiment_effects as fx

START=datetime(2026,1,1,tzinfo=timezone.utc)
END=START+timedelta(days=7)


def row(i,arm,outcome):
    item=f"{i}-{arm}"
    old=1000
    target=fx.target_price(old,arm=="treatment")
    return {"arm":arm,"stratum":"book/EUR/4","item_ids":[item],
            "items":[{"id":item,"currency":"EUR","listing_id":item,"baseline":{"price_cents":old}}],
            "outcome":outcome,"price_audit":{"status":"adherent","target_cents":target,"baseline_cents":old}}


def trial():
    return [g for i in range(40) for g in (row(i,"control",int(i<10)),row(i,"treatment",int(i<30)))]


def test_paired_randomization_and_price_response():
    rows=trial()
    effect=fx.paired_effect(rows,True)
    assert effect["status"]=="estimated" and effect["pairs"]==40
    assert effect["risk_difference"]==.5
    assert effect["randomization_p"]<.00001
    assert effect["confidence_bounds"][0]<.5<effect["confidence_bounds"][1]
    result=fx.price_response(rows,effect)
    assert result["status"]=="estimated"
    assert result["elasticity"]==pytest.approx(-9.5)
    assert result["confidence_bounds"][0]<result["elasticity"]<result["confidence_bounds"][1]
    rows[0]["price_audit"]["status"]="unverified_or_deviated"
    assert fx.price_response(rows,effect)["status"]=="protocol_deviations"
    rows[0]["outcome"]=None
    assert fx.paired_effect(rows,True)["status"]=="incomplete_outcomes"
    assert fx.paired_effect(trial()[:10],True)["status"]=="insufficient_pairs"
    assert fx.paired_effect(trial(),False)["status"]=="awaiting_followup"
    assert fx.paired_effect(trial(),True,True)["status"]=="stopped_early"
    rows=trial();rows[1]["stratum"]="different"
    assert fx.paired_effect(rows,True)["status"]=="invalid_assignment_structure"


def test_all_zero_outcomes_do_not_create_certain_elasticity():
    rows=trial()
    for g in rows:g["outcome"]=0
    effect=fx.paired_effect(rows,True)
    assert effect["confidence_bounds"][0]<0<effect["confidence_bounds"][1]
    assert effect["randomization_p"]==1
    assert fx.price_response(rows,effect)["status"]=="insufficient_sales"


def test_observed_price_audit_and_cointerventions():
    group=row(0,"treatment",1)
    fingerprints={"title":"a","description":"b","photos":"c","cover_photo":"d"}
    group["items"][0]["baseline"]["fingerprints"]=fingerprints
    proof={"id":1,"at":(START+timedelta(hours=1)).isoformat(),"status":"active","price_cents":900,"fingerprints":fingerprints}
    later={**proof,"id":2,"at":(START+timedelta(days=2)).isoformat()}
    group["confirmation"]={"listing_ids":[group["items"][0]["listing_id"]],"observations":[proof]}
    good=fx.price_audit(group,[proof,later],START,END,END)
    assert good["status"]=="adherent" and good["checked_observations"]==2
    changed={**later,"price_cents":850,"fingerprints":{**fingerprints,"description":"changed"}}
    audit=fx.price_audit(group,[proof,changed],START,END,END)
    assert audit["status"]=="unverified_or_deviated"
    assert audit["issues"]==["observed_price_deviation","other_content_changed"]
    assert fx.price_audit(group,[later],START,END,END)["issues"]==["confirmation_snapshot_missing"]
    late={**proof,"at":(START+timedelta(days=2)).isoformat()}
    group["confirmation"]["observations"]=[late]
    assert "price_not_observed_within_24h" in fx.price_audit(group,[late],START,END,END)["issues"]
    assert fx.target_price(1,True)==1


def test_recorded_proceeds_never_substitute_asking_prices():
    rows=[row(0,"control",1),row(0,"treatment",0),row(1,"control",1),row(1,"treatment",1)]
    captured={"origin":"captured","direction":"sell","channel":"vinted","reported_order_at":(START+timedelta(days=1)).isoformat(),
              "_observed_at":(START+timedelta(days=2)).isoformat(),
              "closed":True,"counts_as_sold":True,"valuation_quantity":1,"valuation_quantity_source":"marketplace",
              "currency":"EUR","total_cents":700}
    orders={"order-good":{**captured,"group_id":"0-control"},
            "order-bundle":{**captured,"group_id":"1-control","valuation_quantity":2},
            "order-foreign":{**captured,"group_id":"1-treatment","currency":"GBP"}}
    result=fx.recorded_proceeds(rows,orders,START,END)
    assert rows[0]["recorded_proceeds"]["amount_cents"]==700
    assert rows[1]["recorded_proceeds"]["status"]=="no_sale_observed"
    assert rows[2]["recorded_proceeds"]["status"]=="unknown"
    assert rows[3]["recorded_proceeds"]["status"]=="unknown"
    assert all(r["mean_per_assignment_cents"] is None for r in result)
    assert sum(r["gross_recorded_cents"] for r in result)==700


def test_captured_orders_are_scoped_and_latest_known_revision():
    from app import db, models
    from app.learning_models import LearningObservation
    import uuid
    with db.session_scope() as session:
        owner=models.Workspace(name="Trial owner",slug="trial-owner")
        foreign=models.Workspace(name="Foreign workspace",slug="trial-foreign")
        session.add_all([owner,foreign]);session.flush()
        source=uuid.uuid4()
        for ws,ident,day,payload in [
            (owner,source,2,{"total_cents":700}),
            (owner,source,4,{"total_cents":800}),
            (owner,source,8,{"total_cents":900}),
            (foreign,uuid.uuid4(),3,{"total_cents":999}),
        ]:
            session.add(LearningObservation(workspace_id=ws.id,source_kind="order_observation",
                        source_id=ident,observed_at=START+timedelta(days=day),payload=payload))
        session.flush()
        result=fx.captured_orders(session,owner.id,START,END)
        assert result=={str(source):{"total_cents":800,"_observed_at":(START+timedelta(days=4)).isoformat()}}
