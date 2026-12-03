"""The first listings response does not read historical snapshot JSON."""
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi.testclient import TestClient
from sqlalchemy import event

from app import db, entry, models


def register(email):
    client = TestClient(entry.app)
    response = client.post("/api/auth/register", json={
        "email": email, "password": "a-long-test-password", "workspace_name": email,
    })
    assert response.status_code == 200, response.text
    return client, UUID(client.get("/api/auth/me").json()["workspace"]["id"])


def test_fast_listing_feed_and_background_age_recovery(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)
    client, workspace = register("listing-fast-owner@example.test")
    other, other_workspace = register("listing-fast-other@example.test")
    now = datetime.now(timezone.utc)
    exact = (now - timedelta(days=100)).isoformat()

    with db.session_scope() as session:
        def listing(ws, external, extra):
            row = models.ChannelListing(workspace_id=ws, channel="vinted",
                external_id=external, title=external, price_cents=900,
                currency="EUR", extra=extra)
            session.add(row)
            session.flush()
            return row.id

        historical = listing(workspace, "historical", {})
        unknown = listing(workspace, "unknown", {"image_urls": ["javascript:alert(1)", "http://example.test/photo.jpg"]})
        known = listing(workspace, "known", {"listed_at": exact, "listed_at_source": "vinted_page",
            "image_urls": ["https://images1.vinted.net/first.jpg", "https://images1.vinted.net/second.jpg"]})
        foreign = listing(other_workspace, "foreign", {"listed_at": exact, "listed_at_source": "vinted_page"})
        session.add_all([
            models.ListingSnapshot(channel_listing_id=historical, captured_at=now-timedelta(days=1),
                raw={"listed_at": exact, "listed_at_source": "vinted_page"}, views=9, favourites=1),
            models.ListingSnapshot(channel_listing_id=historical, captured_at=now,
                raw={"description": "Unrelated latest observation"}, views=42, favourites=3),
            models.ListingSnapshot(channel_listing_id=unknown, captured_at=now, raw={}, views=5),
        ])

    statements = []
    def record(conn, cursor, statement, parameters, context, executemany):
        statements.append(statement.lower())

    def scanned_history():
        return any("listing_snapshots" in sql and "json_extract" in sql for sql in statements)

    event.listen(db.engine, "before_cursor_execute", record)
    try:
        first = client.get("/api/app/listings?recover_ages=false")
        assert first.status_code == 200, first.text
        feed = first.json()
        rows = {r["id"]: r for r in feed["listings"]}
        assert set(rows) == {str(historical), str(unknown), str(known)}
        assert feed["age_history_pending"] is True
        assert rows[str(historical)]["listed_at"] is None
        assert rows[str(historical)]["views"] == 42
        assert rows[str(historical)]["favourites"] == 3
        assert rows[str(known)]["listed_at"] == exact
        assert rows[str(known)]["image_url"] == "https://images1.vinted.net/first.jpg"
        assert "image_urls" not in rows[str(known)]
        assert rows[str(unknown)]["image_url"] is None
        assert rows[str(historical)]["image_url"] is None
        assert not scanned_history(), "Cold feed must not scan historical snapshot JSON"

        statements.clear()
        recovery = client.get("/api/app/listings?age_only=true")
        assert recovery.status_code == 200, recovery.text
        ages = {r["id"]: r for r in recovery.json()["listings"]}
        assert set(ages) == {str(historical), str(known)}
        assert ages[str(historical)]["listed_at"] == exact
        assert "price_cents" not in ages[str(historical)]
        assert "image_url" not in ages[str(known)]
        assert scanned_history()

        statements.clear()
        again = client.get("/api/app/listings?recover_ages=false").json()
        assert again["age_history_pending"] is False, "Negative results must be cached too"
        assert not scanned_history()
        assert next(r for r in again["listings"] if r["id"] == str(historical))["listed_at"] == exact

        # The existing full feed remains compatible and the lightweight age
        # response is isolated to the authenticated workspace.
        full = client.get("/api/app/listings").json()
        assert set(full) == {"listings", "count"}
        assert next(r for r in full["listings"] if r["id"] == str(historical))["listed_at"] == exact
        assert {r["id"] for r in other.get("/api/app/listings?age_only=true").json()["listings"]} == {str(foreign)}
    finally:
        event.remove(db.engine, "before_cursor_execute", record)
