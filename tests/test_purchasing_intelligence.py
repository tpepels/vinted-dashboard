from datetime import date
from app.purchasing_intelligence import identity, valuation, scenario, optimize


def test_valuation_separates_verified_local_orders_and_manual_claims():
    s={"category":"book","isbn":"0306406152","condition":"Good","deal":{"currency":"EUR"},
       "comparables":[{"kind":"asking","currency":"EUR","price_cents":9000},
                      {"kind":"sold","currency":"EUR","price_cents":2000,"url":"https://example.test/1","date":"2026-01-01"},
                      {"kind":"sold","currency":"EUR","price_cents":3000,"url":"https://example.test/1","date":"2026-01-02"}]}
    k=identity("book",{"isbn":"9780306406157"})
    history={(k,"EUR"):[{"id":str(i),"item_id":str(i),"date":"2026-01-01","condition":"good","price_cents":i*100,"days":10} for i in range(1,6)]}
    result=valuation(s,history,date(2026,12,1))
    assert result["suggested_sale_cents"]==300
    assert result["manual_asking"]["median_cents"]==9000
    assert result["manual_sold"]["count"]==1
    assert valuation({**s,"condition":"Poor"},history,date(2026,12,1))["suggested_sale_cents"] is None


def test_scenario_costs_and_unsold_cash():
    s={"deal":{"currency":"EUR","purchase_cents":6500,"purchase_shipping_cents":700,
               "restoration_cents":2000,"sale_cents":15000,"fee_bps":1000,"labour_minutes":60},
       "expected_days":45,"sale_probability_90_bps":7500,"labour_hour_cents":1000}
    r=scenario(s,{})
    assert r["investment_cents"]==9200
    assert r["profit_if_sold_cents"]==4300
    assert r["economic_profit_cents"]==3300
    assert r["expected_cash_90_cents"]==925
    assert scenario({**s,"sale_probability_90_bps":None},{})["expected_cash_90_cents"] is None


def test_exact_budget_optimizer_not_greedy():
    rows=[{"id":"a","cost_cents":60,"value_cents":80},
          {"id":"b","cost_cents":50,"value_cents":65},{"id":"c","cost_cents":50,"value_cents":65}]
    assert optimize(rows,100)=={"selected_ids":["b","c"],"spent_cents":100,"objective_cents":130,"remaining_cents":0}
    assert optimize(rows,0)["selected_ids"]==[]
