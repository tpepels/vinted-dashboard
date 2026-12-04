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


def test_purchase_plan_api_budget_and_workspace_isolation(monkeypatch):
    from datetime import datetime, timezone
    from fastapi.testclient import TestClient
    from app import entry
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *args, **kwargs: None)

    def register(email):
        client=TestClient(entry.app)
        r=client.post("/api/auth/register",json={"email":email,"password":"a-long-test-password","workspace_name":email})
        assert r.status_code==200,r.text
        return client,{"X-CSRF-Token":r.json()["csrf_token"]}

    client,h=register("purchase-plan-owner@example.test")
    other,oh=register("purchase-plan-other@example.test")
    source={"title":"Book","category":"book","isbn":"0306406152","condition":"Good",
            "expected_days":45,"sale_probability_90_bps":7500,"labour_hour_cents":1000,
            "deal":{"currency":"EUR","purchase_cents":4000,"sale_cents":10000,"labour_minutes":60}}
    r=client.post("/api/app/reseller/sourcing",headers=h,json=source)
    assert r.status_code==200,r.text
    candidate=r.json()["id"]
    estimate=client.post("/api/app/reseller/purchase-intelligence/estimate",headers=h,json=source)
    assert estimate.status_code==200,estimate.text
    assert estimate.json()["scenario"]["economic_profit_cents"]==5000
    month=datetime.now(timezone.utc).strftime("%Y-%m")
    plan={"month":month,"currency":"EUR","budget_cents":5000,"unrecorded_cents":500,
          "allow_manual_prices":True,"allow_manual_probability":True}
    path="/api/app/reseller/purchase-intelligence/plan"
    r=client.post(path,headers=h,json=plan)
    assert r.status_code==200,r.text
    assert r.json()["selected_ids"]==[candidate]
    assert r.json()["remaining_cents"]==500
    assert client.post(path,headers=h,json={**plan,"allow_manual_probability":False}).json()["selected_ids"]==[]
    assert other.post(path,headers=oh,json={**plan,"candidate_ids":[candidate]}).status_code==404


def test_exact_budget_optimizer_mutually_exclusive_alternatives():
    rows=[{"id":"a","cost_cents":60,"value_cents":80,"group":("vinted","same")},
          {"id":"b","cost_cents":40,"value_cents":70,"group":("vinted","same")},
          {"id":"c","cost_cents":60,"value_cents":100}]
    assert optimize(rows,100)=={"selected_ids":["b","c"],"spent_cents":100,"objective_cents":170,"remaining_cents":0}
    assert optimize(rows,200)["selected_ids"]==["a","c"]
