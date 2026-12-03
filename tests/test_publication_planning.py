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
