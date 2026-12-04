from datetime import datetime,timedelta,timezone
from app.valuation_calibration import calibrate,predict

START=datetime(2024,1,1,tzinfo=timezone.utc)
END=START+timedelta(days=730)

def row(i,day,price,model="tracy",condition="good"):
    return {"group":str(i),"identity":("bag","chloé",model),"currency":"EUR","condition":condition,
            "known_at":START+timedelta(days=day),"price_cents":price}

def source(model="Tracy",condition="Good"):
    return {"category":"bag","brand":"Chloé","model":model,"condition":condition,"deal":{"currency":"EUR"}}

def test_temporal_calibration_and_heldout_gate():
    records=[row(i,100+i,10000) for i in range(10)]
    records += [row(100+i,400+i,12000 if i%2 else 8000) for i in range(25)]
    records += [row(200+i,600+i,11000) for i in range(25)]
    records.append(row(0,610,1000000))
    model=calibrate(records,START,END)
    p=predict(model,source())
    assert p["status"]=="tested_interval"
    assert p["training_count"]==10 and p["test_count"]==25
    assert p["low_cents"]<=8000 and p["high_cents"]>=12000
    assert p["test_coverage"]==1
    assert predict(model,source("Unknown"))["status"]=="insufficient_evidence"
    assert predict(model,source(condition="Fair"))["status"]=="insufficient_evidence"
    shifted=[{**r,"price_cents":50000} if r["known_at"]>=START+timedelta(days=600) else r for r in records]
    assert predict(calibrate(shifted,START,END),source())["status"]=="insufficient_evidence"


def test_recent_capture_history_does_not_require_years_of_empty_training():
    rows=[row(i,630+i,10000) for i in range(10)]
    rows += [row(100+i,680+i//2,11000) for i in range(25)]
    rows += [row(200+i,710+i//2,10500) for i in range(25)]
    p=predict(calibrate(rows,START,END),source())
    assert p["status"]=="tested_interval"
    assert p["training_count"]==10
