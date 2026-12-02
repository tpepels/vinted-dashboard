from __future__ import annotations

import json
import time
from pathlib import Path

from fastapi.testclient import TestClient
from sqlalchemy import select

from app import db, entry, models


REPO_ROOT = Path(__file__).resolve().parents[1]


def _register(client: TestClient, email: str) -> str:
    response = client.post(
        "/api/auth/register",
        json={
            "email": email,
            "password": "a-long-test-password",
            "workspace_name": email,
        },
    )
    assert response.status_code == 200, response.text
    return response.json()["csrf_token"]


def _bridge(client: TestClient, csrf: str) -> dict[str, str]:
    pairing = client.post(
        "/api/app/extension/pairings",
        headers={"X-CSRF-Token": csrf},
    )
    assert pairing.status_code == 200, pairing.text
    paired = TestClient(entry.app).post(
        "/api/extension/pair",
        json={
            "code": pairing.json()["code"],
            "extension_version": "3.4.23",
        },
    )
    assert paired.status_code == 200, paired.text
    return {"Authorization": "Bearer " + paired.json()["token"]}


def _snapshot(
    timestamp: float,
    *,
    favourites: list[dict] | None = None,
    complete: bool = False,
) -> dict:
    return {
        "collected_at": timestamp,
        "current_user": {"id": "123", "username": "buyer"},
        "listings": [],
        "notifications": [],
        "orders": [],
        "favourites": list(favourites or []),
        "favourites_complete": complete,
        "market_results": [],
        "extension_version": "3.4.23",
    }


def _favourite(item_id: str = "9001", title: str = "Sézane bag") -> dict:
    return {
        "id": item_id,
        "title": title,
        "seller": "seller-name",
        "price_cents": 3500,
        "currency": "EUR",
        "status": "active",
        "vinted_url": f"https://www.vinted.pt/items/{item_id}-sezane-bag",
        "image_url": "https://images.example.test/bag.webp",
        "favourites": 17,
        "metadata": {
            "brand": "Sézane",
            "category": "Women > Bags",
            "size": "One size",
            "condition": "Good",
            "color": "Black",
            "material": "Leather",
            "description": "Black leather shoulder bag",
        },
    }


def test_bridge_sync_persists_lists_and_safely_retires_vinted_favourites():
    client = TestClient(entry.app)
    csrf = _register(client, "favourites@example.test")
    auth = _bridge(client, csrf)

    first = TestClient(entry.app).post(
        "/api/extension/browser-sync",
        headers=auth,
        json=_snapshot(1_900_000_000, favourites=[_favourite()], complete=True),
    )
    assert first.status_code == 200, first.text
    assert first.json()["favourites_synced"] == 1

    visible = client.get("/api/app/vinted-favourites")
    assert visible.status_code == 200, visible.text
    assert visible.json()["count"] == 1
    row = visible.json()["favourites"][0]
    assert row["external_id"] == "9001"
    assert row["title"] == "Sézane bag"
    assert row["seller"] == "seller-name"
    assert row["price_cents"] == 3500
    assert row["url"] == "https://www.vinted.pt/items/9001-sezane-bag"
    assert row["favourites"] == 17
    assert row["metadata"]["brand"] == "Sézane"
    assert row["metadata"]["material"] == "Leather"

    # A failed or unsupported optional favourites request must not be
    # interpreted as "the account has no favourites".
    partial = TestClient(entry.app).post(
        "/api/extension/browser-sync",
        headers=auth,
        json=_snapshot(1_900_000_100, favourites=[], complete=False),
    )
    assert partial.status_code == 200, partial.text
    assert client.get("/api/app/vinted-favourites").json()["count"] == 1

    # A completed empty pagination result is authoritative.
    empty = TestClient(entry.app).post(
        "/api/extension/browser-sync",
        headers=auth,
        json=_snapshot(1_900_000_200, favourites=[], complete=True),
    )
    assert empty.status_code == 200, empty.text
    assert client.get("/api/app/vinted-favourites").json()["favourites"] == []

    with db.session_scope() as session:
        stored = session.execute(select(models.VintedFavourite)).scalar_one()
        assert stored.removed_at is not None
        first_seen = stored.first_seen_at

    # Re-favouriting the same marketplace item restores the existing record
    # rather than duplicating history.
    restored = TestClient(entry.app).post(
        "/api/extension/browser-sync",
        headers=auth,
        json=_snapshot(
            1_900_000_300,
            favourites=[_favourite(title="Sézane bag updated")],
            complete=True,
        ),
    )
    assert restored.status_code == 200, restored.text
    rows = client.get("/api/app/vinted-favourites").json()["favourites"]
    assert [row["title"] for row in rows] == ["Sézane bag updated"]
    with db.session_scope() as session:
        stored = session.execute(select(models.VintedFavourite)).scalar_one()
        assert stored.removed_at is None
        assert stored.first_seen_at == first_seen


def test_vinted_favourites_endpoint_is_workspace_scoped():
    alice = TestClient(entry.app)
    bob = TestClient(entry.app)
    alice_auth = _bridge(alice, _register(alice, "favourite-alice@example.test"))
    _register(bob, "favourite-bob@example.test")

    synced = TestClient(entry.app).post(
        "/api/extension/browser-sync",
        headers=alice_auth,
        json=_snapshot(1_900_000_000, favourites=[_favourite()], complete=True),
    )
    assert synced.status_code == 200, synced.text

    assert alice.get("/api/app/vinted-favourites").json()["count"] == 1
    assert bob.get("/api/app/vinted-favourites").json()["favourites"] == []


def test_chrome_bridge_collects_favourites_as_optional_complete_dataset():
    content = (REPO_ROOT / "app" / "extension" / "content.js").read_text(
        encoding="utf-8"
    )
    background = (REPO_ROOT / "app" / "extension" / "background.js").read_text(
        encoding="utf-8"
    )
    manifest = json.loads(
        (REPO_ROOT / "app" / "extension" / "manifest.json").read_text(
            encoding="utf-8"
        )
    )

    assert "/items/favourites" in content
    assert 'include_sold:"true"' in content
    assert "favourites_complete:favouritesComplete" in content
    assert 'traceBridge("favourites.failed"' in content
    assert "const BRIDGE_CONTENT_PROTOCOL=22;" in content
    assert "const CONTENT_PROTOCOL=22;" in background
    assert manifest["version"] == "3.4.27"


def test_product_ui_has_copyable_vinted_favourites_table():
    html = (REPO_ROOT / "app" / "product_static" / "index.html").read_text(
        encoding="utf-8"
    )
    app_js = (REPO_ROOT / "app" / "product_static" / "app.js").read_text(
        encoding="utf-8"
    )

    for marker in (
        'data-workspace-tab="favourites"',
        'id="favourite-search"',
        'id="favourites-copy"',
        'id="favourites-refresh"',
        'id="favourites-table"',
    ):
        assert marker in html

    assert 'api("/api/app/vinted-favourites")' in app_js
    assert "function renderVintedFavourites()" in app_js
    assert "function favouritesAsTsv(rows)" in app_js
    assert '"URL"' in app_js
    assert 'class="favourite-url"' in app_js
    assert "copyTextCompat(favouritesAsTsv(rows))" in app_js


def test_partial_count_mismatch_imports_all_received_and_keeps_old_rows():
    client = TestClient(entry.app)
    auth = _bridge(client, _register(client, "favourite-count@example.test"))
    bridge = TestClient(entry.app)
    old = bridge.post("/api/extension/browser-sync", headers=auth,
                      json=_snapshot(1_900_000_000, favourites=[_favourite("99999")], complete=True))
    assert old.status_code == 200
    rows = [_favourite(str(10000+i)) for i in range(102)]
    payload = _snapshot(1_900_000_100, favourites=rows, complete=False)
    payload.update(favourites_reported=100, favourites_state="partial")
    result = bridge.post("/api/extension/browser-sync", headers=auth, json=payload)
    assert result.status_code == 200, result.text
    assert result.json()["favourites_synced"] == 102
    body = client.get("/api/app/vinted-favourites").json()
    assert body["count"] == 103
    assert body["sync"]["state"] == "partial"
    assert body["sync"]["received"] == 102 and body["sync"]["reported"] == 100
    # Even a contradictory complete flag cannot remove old rows.
    payload["favourites_complete"] = True
    assert bridge.post("/api/extension/browser-sync", headers=auth, json=payload).status_code == 200
    assert client.get("/api/app/vinted-favourites").json()["count"] == 103


def test_favourite_full_details_survive_sparse_sync_and_export(monkeypatch):
    from PIL import Image
    from app import vinted_favourites as exports
    client = TestClient(entry.app)
    csrf = _register(client, "favourite-photos@example.test")
    auth = _bridge(client, csrf)
    first = _favourite()
    urls = ["https://images1.vinted.net/t/one.webp", "https://images2.vinted.net/t/two.webp"]
    first.update(image_urls=urls, image_url=urls[0], detail_complete=True, views=37,
                 listed_at="2025-01-01T10:00:00+00:00", listed_at_source="vinted_page")
    bridge = TestClient(entry.app)
    assert bridge.post("/api/extension/browser-sync", headers=auth,
                       json=_snapshot(1_900_000_000, favourites=[first], complete=True)).status_code == 200
    sparse = {"id":"9001","title":"Sézane bag","metadata":{"brand":"Sézane"},
              "image_url":urls[0],"price_cents":3000,"currency":"EUR"}
    assert bridge.post("/api/extension/browser-sync", headers=auth,
                       json=_snapshot(1_900_000_100, favourites=[sparse], complete=True)).status_code == 200
    row = client.get("/api/app/vinted-favourites").json()["favourites"][0]
    assert row["image_urls"] == urls
    assert row["metadata"]["description"] == "Black leather shoulder bag"
    assert row["views"] == 37 and row["detail_complete"] is True
    assert row["listed_at"].startswith("2025-01-01")
    monkeypatch.setattr(exports, "download_photo", lambda url: Image.new("RGB", (120, 80), "red") if url == urls[0] else None)
    png = client.get(f"/api/app/vinted-favourites/{row['id']}/export.png")
    assert png.status_code == 200
    assert png.content.startswith(b"\x89PNG")
    assert png.headers["X-Photos-Available"] == "1"
    assert png.headers["X-Photos-Total"] == "2"
    workspace = client.get("/api/auth/me").json()["workspace"]["id"]
    extension_url = f"/api/extension/favourites/{row['id']}/export.png?workspace_id={workspace}"
    assert bridge.get(extension_url, headers=auth).status_code == 200
    assert bridge.get(extension_url).status_code == 401
    assert bridge.get(extension_url.replace(workspace, "00000000-0000-0000-0000-000000000001"), headers=auth).status_code == 403
    pdf = client.post("/api/app/vinted-favourites/export.pdf",
                      headers={"X-CSRF-Token": csrf}, json={"ids":[row["id"]]})
    assert pdf.status_code == 200, pdf.text[:100]
    assert pdf.content.startswith(b"%PDF")
    assert pdf.headers["X-Photos-Available"] == "1"
    other = TestClient(entry.app)
    other_csrf = _register(other, "favourite-photos-other@example.test")
    assert other.get(f"/api/app/vinted-favourites/{row['id']}/export.png").status_code == 404
    assert other.post("/api/app/vinted-favourites/export.pdf", headers={"X-CSRF-Token":other_csrf},
                      json={"ids":[row["id"]]}).status_code == 404


def test_photo_download_allowlist():
    from app.vinted_favourites import trusted_photo_url
    assert trusted_photo_url("https://images1.vinted.net/t/abc.webp")
    for url in ("http://images1.vinted.net/t/abc.webp", "https://localhost/a",
                "https://images1.vinted.net.evil.example/a",
                "https://images1.vinted.net@evil.example/a",
                "https://images1.vinted.net:8443/a"):
        assert not trusted_photo_url(url)


def test_favourites_checkpoint_survives_interrupted_sync_without_touching_inventory():
    client = TestClient(entry.app)
    auth = _bridge(client, _register(client, "checkpoint@example.test"))
    bridge = TestClient(entry.app)
    prior = _snapshot(time.time()-60, favourites=[_favourite("99999")], complete=True)
    prior["listings"] = [{"id": "456", "title": "My inventory", "status": "active", "price_cents": 500}]
    prior["inventory_complete"] = True
    assert bridge.post("/api/extension/browser-sync", headers=auth, json=prior).status_code == 200
    with db.session_scope() as session:
        before = session.execute(select(models.ChannelAccount)).scalar_one().last_synced_at
        before_runs = len(session.execute(select(models.ConnectorSyncRun)).scalars().all())
    identity = bridge.post("/api/extension/collection-start", headers=auth).json()
    collection = {"collection_id": identity["collection_id"], "collection_started_at": identity["started_at"]}
    rows = [_favourite(str(10000+i)) for i in range(26)]
    response = bridge.post("/api/extension/favourites-checkpoint", headers=auth,
                           json={"favourites": rows, "favourites_reported": 0, **collection})
    assert response.status_code == 200, response.text
    assert response.json()["favourites_synced"] == 26
    # No final snapshot arrives: the collected rows are already visible.
    data = client.get("/api/app/vinted-favourites").json()
    assert data["count"] == 27
    assert data["sync"]["state"] == "partial"
    assert data["sync"]["received"] == 26
    assert data["sync"]["reported"] == 0
    detail = {**rows[0], "detail_complete": True, "image_urls": ["https://images1.vinted.net/t/one.jpg"]}
    assert bridge.post("/api/extension/favourites-checkpoint", headers=auth,
                       json={"favourites": [detail], "favourites_reported": 0, "details_only": True, **collection}).status_code == 200
    data = client.get("/api/app/vinted-favourites").json()
    assert data["sync"]["received"] == 26
    assert next(row for row in data["favourites"] if row["external_id"] == "10000")["detail_complete"]
    with db.session_scope() as session:
        assert session.execute(select(models.ChannelAccount)).scalar_one().last_synced_at == before
        assert len(session.execute(select(models.ConnectorSyncRun)).scalars().all()) == before_runs
        assert session.execute(select(models.ChannelListing)).scalar_one().status == "active"
    # Checkpoint data must require a paired credential, not dashboard cookies.
    assert bridge.post("/api/extension/favourites-checkpoint", json={"favourites": rows}).status_code == 401
    other = TestClient(entry.app)
    _register(other, "checkpoint-other@example.test")
    assert other.get("/api/app/vinted-favourites").json()["count"] == 0


def test_newer_collection_prevents_old_detail_reactivation_and_old_final_removal():
    client = TestClient(entry.app)
    auth = _bridge(client, _register(client, "ordered-favourites@example.test"))
    bridge = TestClient(entry.app)
    def start():
        result = bridge.post("/api/extension/collection-start", headers=auth)
        assert result.status_code == 200
        body = result.json()
        return {"collection_id": body["collection_id"], "collection_started_at": body["started_at"]}
    old, new = start(), start()
    assert bridge.post("/api/extension/favourites-checkpoint", headers=auth,
                       json={"favourites": [_favourite("9001")], **old}).status_code == 200
    final = _snapshot(time.time(), favourites=[_favourite("9002")], complete=True)
    assert bridge.post("/api/extension/browser-sync", headers=auth, json={**final, **new}).status_code == 200
    for extra in ({}, {"details_only": True}):
        result = bridge.post("/api/extension/favourites-checkpoint", headers=auth,
                             json={"favourites": [_favourite("9001")], **old, **extra})
        assert result.status_code == 200
        assert result.json()["favourites_synced"] == 0
    assert bridge.post("/api/extension/browser-sync", headers=auth,
                       json={**_snapshot(time.time(), complete=True), **old}).status_code == 200
    assert [row["external_id"] for row in client.get("/api/app/vinted-favourites").json()["favourites"]] == ["9002"]
    # A legacy bridge cannot prove the start time of its collection.
    assert bridge.post("/api/extension/browser-sync", headers=auth,
                       json=_snapshot(time.time(), complete=True)).status_code == 200
    assert [row["external_id"] for row in client.get("/api/app/vinted-favourites").json()["favourites"]] == ["9002"]


def test_checkpoint_and_collection_start_obey_billing_write_lock(monkeypatch):
    client = TestClient(entry.app)
    auth = _bridge(client, _register(client, "locked-checkpoint@example.test"))
    from app import billing
    monkeypatch.setattr(billing, "workspace_can_write", lambda workspace: False)
    assert client.post("/api/extension/collection-start", headers=auth).status_code == 402
    assert client.post("/api/extension/favourites-checkpoint", headers=auth,
                       json={"favourites": [_favourite()]}).status_code == 402


def test_photo_only_sheet_preserves_every_saved_photo_in_order(monkeypatch):
    import io
    from PIL import Image
    from app import vinted_favourites as exports

    urls = [f"https://images1.vinted.net/t/photo-{i}.webp" for i in range(7)]
    colours = [(220, 10, 10), (10, 220, 10), (10, 10, 220), (220, 220, 10),
               (220, 10, 220), (10, 220, 220), (80, 90, 100)]
    seen = []
    def fetch(url):
        seen.append(url)
        index = urls.index(url)
        return Image.new("RGB", (200, 400) if index % 2 else (400, 200), colours[index])
    monkeypatch.setattr(exports, "download_photo", fetch)
    monkeypatch.setattr(exports, "item_lines", lambda *_: (_ for _ in ()).throw(
        AssertionError("PNG must not render item descriptions")))
    data, available, total = exports.export_png({
        "title": "This description must not be rasterized", "image_urls": urls + [urls[0]]
    })
    assert available == total == 7
    assert sorted(seen) == sorted(urls)
    sheet = Image.open(io.BytesIO(data))
    assert sheet.size == (1848, 1848)
    for i, colour in enumerate(colours):
        assert sheet.getpixel((312 + i % 3 * 612, 312 + i // 3 * 612)) == colour
    assert sheet.getpixel((12, 12)) == (255, 255, 255), "Landscape photo must not be cropped"

    monkeypatch.setattr(exports, "download_photo", lambda url: None if url == urls[1] else fetch(url))
    partial, available, total = exports.export_png({"image_urls": urls[:3]})
    assert (available, total) == (2, 3)
    sheet = Image.open(io.BytesIO(partial))
    assert sheet.getpixel((312, 312)) == colours[0]
    assert sheet.getpixel((924, 312)) == (240, 242, 244)
    assert sheet.getpixel((1536, 312)) == colours[2]
    single, available, total = exports.export_png({"image_urls": urls[:1]})
    assert (available, total) == (1, 1)
    assert Image.open(io.BytesIO(single)).size == (624, 624)
    empty, available, total = exports.export_png({"image_urls": []})
    assert (available, total) == (0, 0)
    assert Image.open(io.BytesIO(empty)).size == (624, 624)
