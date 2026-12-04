from datetime import datetime, timedelta, timezone
from app import survival

START = datetime(2026,1,1,tzinfo=timezone.utc)


def observation(i, day, status="active", group=None, recorded=None):
    at = START + timedelta(days=day)
    return {"type":"listing_observation","event_id":f"{i}:{day}","listing_id":str(i),
            "group_id":str(group if group is not None else i),"at":at.isoformat(),
            "recorded_at":(START+timedelta(days=recorded if recorded is not None else day)).isoformat(),
            "status":status,"channel":"vinted","price_cents":1000,"currency":"EUR",
            "views":10,"favourites":1,"attributes":{"category":"book"}}


def test_gaps_right_censor_and_continuous_run():
    events = [observation(1,0),observation(1,7),observation(1,30,"sold"),
              observation(2,0),observation(2,7,"sold"),
              observation(3,0),observation(3,21),observation(3,28)]
    rows = survival.training_rows(survival.observation_runs(events,START+timedelta(days=40)))
    first = next(r for r in rows if r["listing_id"]=="1" and r["landmark"]==0)
    assert first["duration"] == 7 and not first["event"] and first["reason"]=="observation_gap"
    sold = next(r for r in rows if r["listing_id"]=="2")
    assert sold["duration"]==7 and sold["event"]
    assert survival._label(first,30) is None
    assert survival._label(sold,7)==1
    assert survival._label(sold,3) is None
    assert any(r["listing_id"]=="3" and r["anchor_at"]==observation(3,21)["at"] for r in rows)


def test_km_probability_interval_and_support():
    rows = [{"duration":5,"event":True}]*10 + [{"duration":10,"event":False}]*10 + [
        {"duration":20,"event":True}]*10 + [{"duration":100,"event":False}]*30
    curve = survival.Curve(rows)
    p = curve.estimate(7)
    assert abs(p["probability"] - 1/6) < 1e-5
    assert p["low"] < p["probability"] < p["high"]
    assert curve.estimate(30)["probability"] >= p["probability"]
    assert curve.estimate(101) is None
    assert curve.median() is None
    assert survival.Curve(rows[:10]).estimate(7) is None


def test_temporal_group_holdout_and_late_recording():
    events = [observation(1,0,group="same"),observation(1,7,"sold",group="same"),
              observation(2,50,group="same"),observation(2,57,"sold",group="same"),
              observation(3,0),observation(3,7,"sold",recorded=50),
              observation(4,50,recorded=60),observation(4,57,"sold")]
    train, val = survival.split_rows(events,START+timedelta(days=40),START+timedelta(days=70))
    assert {r["group_id"] for r in train}.isdisjoint({r["group_id"] for r in val})
    assert all(r["group_id"]!="same" for r in train)
    assert all(not r["event"] for r in train)
    assert all(r["listing_id"]!="4" for r in val)


def test_small_data_no_predictions_and_staleness():
    events = [observation(1,0),observation(1,7),observation(1,14)]
    model = survival.SurvivalModel(events,START,START+timedelta(days=16))
    assert model.predict(1)["status"]=="insufficient_validation"
    assert model.predict(100)["status"]=="no_continuous_active_history"
    model = survival.SurvivalModel(events,START,START+timedelta(days=30))
    assert model.predict(1)["status"]=="stale_observation"


def test_validated_model_with_monotone_probabilities():
    events = []
    # Identical historical and held-out event distributions. Each group is
    # unique; ongoing listings have dense observations through 100 days.
    for offset, prefix in [(0,"train"),(220,"validation")]:
        for i in range(80):
            listing = f"{prefix}-{i}"
            stop = 5 if i<12 else 20 if i<24 else 60 if i<36 else 100
            for day in range(0,stop,5):
                events.append(observation(listing,offset+day))
            events.append(observation(listing,offset+stop,"sold" if i<36 else "active"))
    events.extend([observation("current",320),observation("current",325)])
    model=survival.SurvivalModel(events,START,START+timedelta(days=326))
    # Split = 228.2: validation anchors after day 220 will use later
    # landmarks, so anchor-zero validation requires an earlier split.
    model=survival.SurvivalModel(events,START-timedelta(days=70),START+timedelta(days=326))
    prediction=model.predict("current")
    assert prediction["status"]=="estimated",model.report()
    p=prediction["probabilities"]
    assert p["7"]["probability"] <= p["30"]["probability"] <= p["90"]["probability"]
    assert p["7"]["sample"] >= 30


def test_late_prefix_cannot_supply_landmark_exposure():
    events=[observation(1,0,recorded=20),observation(1,7),observation(1,14),observation(1,21)]
    rows=survival.training_rows(survival.observation_runs(events,START+timedelta(days=30)))
    assert len(rows)==1 and rows[0]["anchor_at"]==observation(1,21)["at"]
