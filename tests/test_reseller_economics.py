from app.reseller_economics import calculate_deal, bundle_totals, cost_allocation, group_finance

def test_deal_maximum_purchase_and_break_even():
    result=calculate_deal({"purchase_cents":10000,"purchase_shipping_cents":500,"restoration_cents":2500,
        "sale_cents":30000,"fee_bps":1000,"target_profit_cents":10000,"labour_minutes":120})
    assert result["profit_cents"]==14000
    assert result["max_purchase_cents"]==14000
    assert result["break_even_cents"]==14444
    assert result["profit_per_hour_cents"]==7000

def test_missing_cost_prevents_bundle_profit():
    result=bundle_totals([{"quantity":1,"ask_cents":1000,"cost_cents":None}],1500,None,0,0,0)
    assert result["offer_cents"]==850 and result["profit_cents"] is None

def test_bundles_and_batch_allocation():
    assert cost_allocation([{"amount_cents":1200,"units":3,"minutes":60}],2)==(800,40)
    result=bundle_totals([{"quantity":2,"ask_cents":1000,"cost_cents":250}],1500,None,1000,100,300)
    assert result["offer_cents"]==1700 and result["profit_cents"]==930
    assert result["minimum_offer_cents"]==1000


def test_bundle_uses_exact_batch_cost_even_when_unit_rounds():
    rows=[{"ask_cents":100,"cost_cents":33,"total_cost_cents":100,"quantity":3}]
    result=bundle_totals(rows,0,None,0,0,0)
    assert result["cost_cents"]==100
    assert result["profit_cents"]==200
