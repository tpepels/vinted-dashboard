from types import SimpleNamespace
from app.reseller_economics import sale_financial_inputs, review_matches


def test_review_fingerprint_changes_with_input_and_unknown_quantity():
    sale=SimpleNamespace(id="sale",inventory_item_id="item",currency="EUR",channel="vinted",title="Book",
        direction="sell",status="completed",lifecycle_status="completed",is_closed=True,total_cents=2000,
        extra={"book_quantity_override":1,"acquisition_cost_cents":500,"acquisition_cost_source":"manual_sale"})
    first=sale_financial_inputs(sale,None,[],[])
    review={"complete":True,"fingerprint":first["fingerprint"]}
    assert review_matches(review,first)
    sale.extra["acquisition_cost_cents"]=700
    assert not review_matches(review,sale_financial_inputs(sale,None,[],[]))
    sale.extra.pop("book_quantity_override")
    assert not sale_financial_inputs(sale,None,[],[])["ready"]
    sale.title="Bundle"
    unknown=sale_financial_inputs(sale,None,[],[])
    assert unknown["units"] is None and unknown["known_margin_cents"] is None


def test_acquisition_cash_requires_a_unique_explicit_matching_purchase():
    from app.reseller_purchases import acquisition_cash_match

    expense = SimpleNamespace(scope="acquisition", source_id="source-a", workspace_id="ws",
        item_id="merged-stock", currency="EUR", amount_cents=5000)
    purchase = SimpleNamespace(id="buy-a", direction="buy", status="completed",
        lifecycle_status="completed", workspace_id="ws", inventory_item_id="merged-stock",
        currency="EUR", total_cents=5000, is_closed=True, occurred_at="2026-12-01",
        extra={"reseller_source_id": "source-a"})
    other = SimpleNamespace(**{**vars(purchase), "id": "buy-b",
        "extra": {"reseller_source_id": "source-b"}})
    assert acquisition_cash_match(expense, [purchase, other]) is purchase
    assert acquisition_cash_match(expense, [other]) is None
    for changes in (
        {"source_id": None}, {"source_id": "source-c"}, {"workspace_id": "other"},
        {"currency": "USD"}, {"amount_cents": 4000}, {"scope": "item"},
    ):
        assert acquisition_cash_match(SimpleNamespace(**{**vars(expense), **changes}), [purchase]) is None
    for changes in (
        {"is_closed": False}, {"occurred_at": None}, {"total_cents": None},
        {"status": "cancelled"}, {"direction": "sell"},
    ):
        candidate = SimpleNamespace(**{**vars(purchase), **changes})
        assert acquisition_cash_match(expense, [candidate]) is None
    ambiguous = SimpleNamespace(**{**vars(purchase), "id": "buy-c"})
    assert acquisition_cash_match(expense, [purchase, ambiguous]) is None
