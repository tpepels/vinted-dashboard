"""Learning data contracts: provenance, censoring, temporal splits and isolation."""
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi.testclient import TestClient
from app import db, entry, learning_data as learning, models
from app.product_models import ListingIntervention
from app.reseller_models import ExpenseRecord
from app.learning_models import LearningObservation
from app.learning_capture import payload_for
from sqlalchemy import select
import pytest

ORIGIN = datetime(2025, 1, 1, tzinfo=timezone.utc)


def observation(identifier, day, status="active", group=None, price=1000, recorded_day=None, **extra):
    at = learning.iso(ORIGIN + timedelta(days=day))
    return {"event_id": f"{identifier}:{day}", "type": "listing_observation",
            "listing_id": identifier, "group_id": group or identifier,
            "at": at, "recorded_at": learning.iso(ORIGIN + timedelta(days=recorded_day)) if recorded_day is not None else at,
            "channel": "vinted", "status": status, "price_cents": price,
            "currency": "EUR", "views": None, "favourites": 0, "attributes": {}, **extra}


def test_censoring_and_anchor_features():
    points = [
        observation("sold", 0), observation("sold", 5, "sold", price=500),
        observation("active", 0), observation("active", 10), observation("active", 20),
        observation("active", 30, price=700),
        observation("removed", 0), observation("removed", 3, "ended"),
        observation("gap", 0), observation("gap", 30),
        observation("late", 0), observation("late", 12), observation("late", 24),
        observation("late", 35, "sold"), observation("unknown", 0),
        observation("not_active", 0, "sold"),
    ]
    dataset = learning.build_dataset(points, ORIGIN, ORIGIN+timedelta(days=100), 30)
    rows = {r["listing_id"]: r for r in dataset["examples"]}
    assert rows["sold"]["outcome"] == 1
    assert rows["sold"]["features"]["price_cents"] == 1000
    assert rows["sold"]["features"]["views"] is None
    assert rows["sold"]["features"]["favourites"] == 0
    assert rows["active"]["outcome"] == 0
    for identifier, reason in (("removed", "non_active_status"), ("gap", "observation_gap"),
                               ("late", "sale_interval_crosses_horizon"), ("unknown", "insufficient_followup")):
        assert rows[identifier]["outcome"] is None
        assert rows[identifier]["outcome_reason"] == reason
    assert "not_active" not in rows
    assert dataset["manifest"]["labelled"] == 2
    assert dataset["manifest"]["censored"] == 4
    assert dataset["manifest"]["evaluation"]["status"] == "insufficient_data"
    assert dataset == learning.build_dataset(points, ORIGIN, ORIGIN+timedelta(days=100), 30)


def test_temporal_group_isolation_and_recording_lag():
    points = [
        observation("train", 0), observation("train", 5, "sold"),
        observation("late_label", 0), observation("late_label", 5, "sold", recorded_day=65),
        observation("overlap", 0, group="same"), observation("overlap", 5, "sold", group="same"),
        observation("test", 70, group="same"), observation("test", 75, "sold", group="same"),
        observation("late_features", 70, recorded_day=78), observation("late_features", 75, "sold"),
    ]
    rows = learning.training_examples(points, 7)
    train, validation = learning.chronological_split(rows, ORIGIN+timedelta(days=60))
    assert [r["listing_id"] for r in train] == ["train"]
    assert [r["listing_id"] for r in validation] == ["test"]
    assert {r["group_id"] for r in train}.isdisjoint(r["group_id"] for r in validation)


def test_evaluate_baselines_only_on_holdout():
    points = []
    for start in (0, 70):
        for i in range(24):
            ident = f"{start}-{i}"
            points.extend((observation(ident, start),
                           observation(ident, start+7, "sold" if i % 2 else "active")))
    report = learning.build_dataset(points, ORIGIN, ORIGIN+timedelta(days=100), 7)["manifest"]
    evaluation = report["evaluation"]
    assert evaluation["status"] == "evaluated"
    assert evaluation["train"] == evaluation["validation"] == 24
    assert evaluation["train_positive"] == evaluation["validation_positive"] == 12
    assert len(evaluation["models"]) == 2
    for result in evaluation["models"]:
        assert result["brier"] == .25
        assert result["mean_prediction"] == result["observed_rate"] == .5
        assert .69 < result["log_loss"] < .70


def register(email):
    client = TestClient(entry.app)
    response = client.post("/api/auth/register", json={
        "email": email, "password": "a-long-test-password", "workspace_name": email,
    })
    assert response.status_code == 200, response.text
    return client, UUID(client.get("/api/auth/me").json()["workspace"]["id"])


def test_learning_api_isolation_and_export(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, workspace = register("learning-owner@example.test")
    other, foreign = register("learning-foreign@example.test")
    now = datetime.now(timezone.utc)
    cutoff = now-timedelta(days=1)
    with db.session_scope() as session:
        item = models.InventoryItem(workspace_id=workspace, sku="LEARNING", title="Private title",
                                    category="bag", cost_cents=9999, currency="USD")
        session.add(item)
        session.flush()
        for ws, ident, link in ((workspace, "owner", item.id), (foreign, "foreign", None)):
            listing = models.ChannelListing(workspace_id=ws, inventory_item_id=link, channel="vinted",
                external_id=ident, title=ident, price_cents=9999, currency="USD", status="sold")
            session.add(listing)
            session.flush()
            for days, status, price in ((12, "active", 1500), (5, "sold", 1200)):
                captured = now-timedelta(days=days)
                session.add(models.ListingSnapshot(channel_listing_id=listing.id, captured_at=captured,
                    created_at=captured, status=status, price_cents=price, views=10, favourites=0,
                    raw={"metadata": {"brand": "Observed brand", "description": "private text"}, "currency": "EUR"}))
            if ws == workspace:
                own_id = str(listing.id)
                # Backfilled after the cutoff: must not change this as-of report.
                session.add(models.ListingSnapshot(channel_listing_id=listing.id,
                    captured_at=now-timedelta(days=13), created_at=now,
                    status="active", price_cents=4444))
                session.add(ListingIntervention(workspace_id=ws, listing_id=listing.id,
                    happened_at=now-timedelta(days=8), kind="price", note="private note", price_cents=1200))
                expense = ExpenseRecord(workspace_id=ws,item_id=item.id,scope="item",category="restoration",
                    amount_cents=100,currency="EUR",units=1,minutes=15,incurred_on=(now-timedelta(days=9)).date(),
                    created_at=now-timedelta(days=9),updated_at=now-timedelta(days=9),note="private expense")
                session.add(expense)
                session.flush()
                # Simulate the migration's latest historical revision. The
                # transactionally captured new revision is after the cutoff.
                session.add(LearningObservation(workspace_id=ws,source_kind="expense_observation",
                    source_id=expense.id,observed_at=now-timedelta(days=9),
                    payload={**payload_for(expense),"origin":"legacy_latest"}))
    params = {"days": 90, "horizon": 7, "as_of": cutoff.isoformat()}
    report = client.get("/api/app/learning/report", params=params)
    assert report.status_code == 200, report.text
    export = client.get("/api/app/learning/export", params=params)
    assert export.status_code == 200, export.text
    assert export.headers["cache-control"] == "no-store"
    assert "attachment" in export.headers["content-disposition"]
    data = export.json()
    assert data["manifest"] == report.json()
    assert client.get("/api/app/learning/export",params={**params,"digest":"wrong"}).status_code == 409
    assert client.get("/api/app/learning/export",params={**params,"digest":report.json()["event_digest"]}).status_code == 200
    assert data["manifest"]["event_digest"] == learning.stable_digest(data["events"])
    assert data["manifest"]["dataset_digest"] == learning.stable_digest(data["examples"])
    assert {e["listing_id"] for e in data["events"] if "listing_id" in e} == {own_id}
    assert data["manifest"]["event_counts"]["listing_change"] == 2
    assert data["manifest"]["event_counts"]["expense_observation"] == 1
    assert data["examples"][0]["features"]["price_cents"] == 1500
    assert data["examples"][0]["features"]["currency"] == "EUR"
    assert data["examples"][0]["outcome"] == 1
    assert "private" not in export.text
    assert other.get("/api/app/learning/report",params=params).json()["examples"] == 1
    assert other.get("/api/app/learning/export",params=params).json()["examples"][0]["listing_id"] != own_id
    assert TestClient(entry.app).get("/api/app/learning/report").status_code in (401,403)
    assert client.get("/api/app/learning/report",params={"horizon": 9}).status_code == 422
    assert client.get("/api/app/learning/report",params={"as_of":"2025-01-01"}).status_code == 422
    monkeypatch.setattr(learning,"MAX_EVENTS",1)
    assert client.get("/api/app/learning/report",params=params).status_code == 422

def test_journal_preserves_revisions_and_rollback(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    _, workspace = register("learning-journal@example.test")
    with db.session_scope() as session:
        sale = models.Sale(workspace_id=workspace,channel="vinted",direction="sell",
                           external_order_id="test",status="paid",total_cents=2000,currency="EUR",
                           title="private title",counterparty="private counterparty")
        session.add(sale)
        session.flush()
        sale_id = sale.id
    def records(session):
        return list(session.scalars(select(LearningObservation).where(
            LearningObservation.workspace_id==workspace,
            LearningObservation.source_id==sale_id).order_by(LearningObservation.observed_at)))
    with db.session_scope() as session:
        assert len(records(session)) == 1
        sale = session.get(models.Sale,sale_id)
        sale.status="completed"
        sale.is_closed=True
    with db.session_scope() as session:
        history=records(session)
        assert [r.payload["status"] for r in history] == ["paid","completed"]
        assert "title" not in history[0].payload and "counterparty" not in history[0].payload
        session.get(models.Sale,sale_id).last_seen_at=datetime.now(timezone.utc)
    with pytest.raises(RuntimeError):
        with db.session_scope() as session:
            assert len(records(session)) == 2, "Unchanged repeat sync must not grow the journal"
            session.get(models.Sale,sale_id).status="refunded"
            session.flush()
            assert len(records(session)) == 3
            raise RuntimeError("Rollback")
    with db.session_scope() as session:
        assert len(records(session)) == 2
        session.delete(session.get(models.Sale,sale_id))
    with db.session_scope() as session:
        assert not records(session), "Explicit deletion must clear derived evidence"


def test_quantity_only_revision_is_captured(monkeypatch):
    from app.sale_costs import record_sale_book_quantity
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    _, ws=register("learning-quantity@example.test")
    with db.session_scope() as session:
        item=models.InventoryItem(workspace_id=ws,sku="Q",title="Private title",category="book",condition="Good",attributes={"isbn":"0306406152"})
        session.add(item);session.flush()
        sale=models.Sale(workspace_id=ws,inventory_item_id=item.id,channel="vinted",direction="sell",external_order_id="quantity",status="completed",is_closed=True,total_cents=2000,currency="EUR",extra={"quantity":2})
        session.add(sale);session.flush();ident=sale.id
    with db.session_scope() as session:
        record_sale_book_quantity(session.get(models.Sale,ident),1,"test")
    with db.session_scope() as session:
        rows=list(session.scalars(select(LearningObservation).where(LearningObservation.source_id==ident).order_by(LearningObservation.observed_at)))
        assert [r.payload["valuation_quantity"] for r in rows]==[2,1]
        assert rows[-1].payload["valuation_identity"]["isbn"]=="0306406152"
        assert rows[-1].payload["valuation_quantity_source"]=="manual"
        sale=session.get(models.Sale,ident)
        sale.extra={**sale.extra,"irrelevant":True}
    with db.session_scope() as session:
        assert len(list(session.scalars(select(LearningObservation).where(LearningObservation.source_id==ident))))==2
