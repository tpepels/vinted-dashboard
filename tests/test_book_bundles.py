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
