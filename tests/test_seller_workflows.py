from datetime import datetime, timedelta, timezone
from app.seller_workflows import favourite_price_change, visible_tasks

def test_favourite_price_changes_are_currency_safe():
    now=datetime.now(timezone.utc)
    change=favourite_price_change(1000,"EUR",800,"EUR",now,{})
    assert change["before"]==1000 and change["after"]==800
    assert favourite_price_change(800,"EUR",800,"EUR",now,{"_price_change":change})==change
    assert favourite_price_change(800,"EUR",800,"USD",now,{"_price_change":change}) is None

def test_snooze_never_hides_shipping_or_conflict():
    now=datetime.now(timezone.utc)
    tasks=[{"kind":"listing","id":"a"},{"kind":"shipping","id":"b"},{"kind":"stock_action","id":"c"}]
    states={"snooze:"+x["id"]:{"until":(now+timedelta(days=1)).isoformat()} for x in tasks}
    assert [x["id"] for x in visible_tasks(tasks,states,now)]==["b","c"]
    assert len(visible_tasks(tasks,states,now+timedelta(days=2)))==3
