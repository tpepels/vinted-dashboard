from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from app.listing_performance import recommendation, content_fingerprints, change_history
from app.strategy import DEFAULT_STRATEGY

NOW = datetime.now(timezone.utc)

def point(days, views, favs, price=1000, raw=None):
    return SimpleNamespace(captured_at=NOW-timedelta(days=days), views=views,
                           favourites=favs, price_cents=price, raw=raw or {})

def test_recommendations_require_observations_and_respect_cost():
    assert recommendation(100, None, None, DEFAULT_STRATEGY, 1000, 500, True, NOW)["kind"] == "insufficient"
    assert recommendation(100, point(0, None, 0), None, DEFAULT_STRATEGY, 1000, 500, True, NOW)["priority"] == 0
    row = recommendation(100, point(0, 100, 8), point(7, 95, 8), DEFAULT_STRATEGY, 1000, 980, True, NOW)
    assert row["kind"] == "price" and row["suggested_price_cents"] == 980
    assert recommendation(100, point(0, 100, 8), None, DEFAULT_STRATEGY, 1000, 500, False, NOW)["suggested_price_cents"] is None
    assert recommendation(30, point(0, 3, 0), None, DEFAULT_STRATEGY, 1000, 500, True, NOW)["kind"] == "exposure"

def test_content_observation_and_change_comparison():
    partial = content_fingerprints({"image_urls":["https://a/b?token=1"]}, {})
    assert "photos" not in partial and "cover_photo" in partial
    a = content_fingerprints({"detail_complete":True,"image_urls":["https://a/b?token=1"]}, {"description":"a"})
    b = content_fingerprints({"detail_complete":True,"image_urls":["https://a/b?token=2"]}, {"description":"b"})
    assert a["photos"] == b["photos"] and a["description"] != b["description"]
    points = [point(14, 0, 0), point(8, 12, 3), point(7, 13, 3, 900), point(0, 41, 5, 900)]
    events = change_history(points, [], NOW-timedelta(days=30))
    assert len(events)==1 and events[0]["kind"]=="price"
    assert events[0]["comparison"]["views_before_per_day"]==2
    assert events[0]["comparison"]["views_after_per_day"]==4


def test_price_review_uses_recorded_sold_evidence_and_profit_floor():
    from app.listing_performance import price_floor, recorded_comparables
    item = SimpleNamespace(id="stock", cost_cents=5000, currency="EUR")
    expenses = [{"currency":"EUR","amount_cents":2000,"units":1,"category":"restoration"}]
    sources = [{"inventory_id":"stock","deal":{"currency":"EUR","fee_bps":1000,"target_profit_cents":1000}}]
    floor = price_floor(item,"EUR",expenses,sources)
    assert floor == 8889
    assert price_floor(item,"USD",expenses,sources) is None
    comps = [{"kind":"sold","price_cents":v,"currency":"EUR","date":NOW.date().isoformat(),
              "url":f"https://example.com/items/{i}"} for i,v in enumerate([7000,8000,9000])]
    source=SimpleNamespace(data={"category":"bag","brand":"A.P.C.","model":"Grace","comparables":comps+[comps[0]]})
    market=recorded_comparables([source], NOW)
    sold=market[(("bag","a.p.c.","grace"),"EUR","sold")]
    assert sold == {"count":3,"median_cents":8000}
    row=recommendation(20,point(0,100,2),None,DEFAULT_STRATEGY,12000,floor,True,NOW,{"sold":sold})
    assert row["suggested_price_cents"] == floor
