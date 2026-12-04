from app.book_bundles import discover, edition_groups, edition_isbn


def row(i, **updates):
    return {"id": str(i), "title": f"Book {i}", "isbn": None, "author": "Writer",
            "language": "Dutch", "currency": "EUR", "available": 2, "quantity": 1,
            "age_days": 90, "ask_cents": 400, "cost_cents": 100,
            "estimated": False, **updates}


def suggest(rows, **updates):
    return discover(rows, **{"max_unit_cents": 500, "min_age_days": 30, "size": 4,
                              "discount_bps": 1000, "fee_bps": 1000, "fixed_cents": 100,
                              "target_profit_cents": 100, **updates})


def test_valid_isbn_identity_and_copies():
    assert edition_isbn("0-306-40615-2") == edition_isbn("978-0-306-40615-7")
    assert edition_isbn("9780306406158") is None
    isbn = edition_isbn("0306406152")
    groups = edition_groups([row(1, isbn=isbn), row(2, isbn=isbn), row(3)])
    assert groups[0]["copies"] == 4


def test_bundle_constraints_and_duplicate_editions():
    isbn = edition_isbn("0306406152")
    rows = [row(1, isbn=isbn), row(2, isbn=isbn), row(3),
            row(4, age_days=None), row(5, currency="USD"), row(6, cost_cents=None),
            row(7, estimated=True), row(8, ask_cents=600), row(9, language="French")]
    result = suggest(rows)
    assert len(result) == 1
    assert {r["id"] for r in result[0]["items"]} == {"1", "3"}
    assert result[0]["profit_cents"] == 348
    assert len(result[0]["reasons"]) == 2
    assert suggest(rows, target_profit_cents=10000) == []
    assert suggest(rows, min_age_days=0, allow_estimates=True)


def test_deterministic_order_and_missing_evidence():
    rows = [row(i, age_days=i*10) for i in range(1, 10)]
    assert suggest(rows) == suggest(list(reversed(rows)))
    assert not suggest([row(1, language="", author=""), row(2, language="", author="")])


def test_discovery_api_and_bulk_copies(monkeypatch):
    from fastapi.testclient import TestClient
    from app import entry, db, models
    from uuid import UUID
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)

    def register(email):
        client = TestClient(entry.app)
        response = client.post("/api/auth/register", json={
            "email": email, "password": "a-long-test-password", "workspace_name": email})
        assert response.status_code == 200, response.text
        return client, {"X-CSRF-Token": response.json()["csrf_token"]}

    client, headers = register("book-bundles-owner@example.test")
    other, other_headers = register("book-bundles-other@example.test")
    ids = []
    for n, isbn in enumerate(["0306406152", "9780140328721"]):
        response = client.post("/api/app/inventory", headers=headers, json={
            "sku": f"B-{n}", "title": f"Book {n}", "category": "book", "quantity": 2,
            "currency": "EUR", "cost_cents": 100,
            "attributes": {"author": "Writer", "language": "Dutch", "isbn": isbn,
                           "default_price_cents": 400}})
        assert response.status_code == 200, response.text
        ids.append(response.json()["item"]["id"])
    path = "/api/app/reseller/books/discover"
    response = client.post(path, headers=headers, json={})
    assert response.status_code == 200, response.text
    data = response.json()
    assert data["physical_books"] == 2 and data["candidate_count"] == 1
    assert data["missing_age"] == 2
    assert len(data["edition_groups"]) == 2
    assert other.post(path, headers=other_headers, json={}).json()["physical_books"] == 0
    assert client.post(path, headers=headers, json={"min_age_days": 1}).json()["candidate_count"] == 0
    bulk = "/api/app/inventory/bulk"
    assert other.post(bulk, headers=other_headers, json={"item_ids": ids, "quantity": 3}).status_code == 404
    assert client.post(bulk, headers=headers, json={"item_ids": ids, "quantity": 3,
                                                    "status": "sold"}).status_code == 422
    response = client.post(bulk, headers=headers, json={"item_ids": ids, "quantity": 3})
    assert response.status_code == 200, response.text
    with db.session_scope() as session:
        for i in ids:
            item = session.get(models.InventoryItem, UUID(i))
            assert item.quantity == 3
            assert item.attributes["stock_base_quantity"] == 3
    response = client.post("/api/app/reseller/bundle", headers=headers, json={
        "items": [{"id": i, "quantity": 1} for i in ids]})
    assert response.status_code == 200, response.text
    assert response.json()["profit_cents"] == 600
