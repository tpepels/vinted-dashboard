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
