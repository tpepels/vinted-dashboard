"""Local sourcing evidence, explicit scenarios, and exact bounded budget planning."""
from collections import defaultdict
from datetime import datetime, timedelta
from statistics import median
import re
import unicodedata

from sqlalchemy import select
from app import models
from app.book_bundles import edition_isbn
from app.reseller_economics import calculate_deal, fee_cents
from app.sale_costs import sale_book_quantity
from app.stock_policy import sale_counts_as_sold
from app.vinted_analytics import listing_started_at

MAX_CANDIDATES = 100
MAX_FRONTIER = 100000


def norm(v):
    return " ".join(re.sub(r"[^\w]+"," ",unicodedata.normalize("NFKC",str(v or "")).casefold()).split())


def identity(category, attrs):
    if category=="book":
        isbn=edition_isbn(attrs.get("isbn"))
        return ("book",isbn) if isbn else None
    brand,model=norm(attrs.get("brand")),norm(attrs.get("model"))
    return (category,brand,model) if category and brand and model else None


def completed_sales(session, ws, end):
    """Gross recorded marketplace order amounts; no reviewed net revenue or asks."""
    items={r.id:r for r in session.scalars(select(models.InventoryItem).where(models.InventoryItem.workspace_id==ws))}
    listings=defaultdict(list)
    for r in session.scalars(select(models.ChannelListing).where(models.ChannelListing.workspace_id==ws)):
        listings[r.inventory_item_id].append(r)
    result=defaultdict(list)
    for sale in session.scalars(select(models.Sale).where(models.Sale.workspace_id==ws,
                models.Sale.direction=="sell",models.Sale.is_closed.is_(True),
                models.Sale.occurred_at>=end-timedelta(days=730),models.Sale.occurred_at<=end,
                models.Sale.total_cents>0)):
        item=items.get(sale.inventory_item_id)
        if not item or not sale_counts_as_sold(sale) or not sale.currency:
            continue
        key=identity(item.category,item.attributes or {})
        if not key:
            continue
        qty,source=sale_book_quantity(sale)
        # Exclude bundles and uncertain quantities, rather than invent a unit price.
        # Non-book single-item orders still need explicit quantity evidence.
        if qty!=1 or source not in {"marketplace","manual"}:
            continue
        start=[d for l in listings[item.id] if l.channel==sale.channel
               and (d:=listing_started_at(l)) and d<=sale.occurred_at]
        days=round((sale.occurred_at-start[0]).total_seconds()/86400,1) if len(start)==1 else None
        result[(key,sale.currency)].append({"id":str(sale.id),"item_id":str(item.id),
            "date":sale.occurred_at.isoformat(),"price_cents":sale.total_cents,
            "condition":norm(item.condition or (item.attributes or {}).get("condition")),
            "channel":sale.channel,"days":days})
    return result


def distribution(prices):
    prices=sorted(prices)
    if not prices:
        return {"count":0,"median_cents":None,"low_cents":None,"high_cents":None}
    n=len(prices)
    return {"count":n,"median_cents":round(median(prices)),
            "low_cents":prices[(n-1)//10],"high_cents":prices[-1-(n-1)//10]}


def valuation(source, history, today):
    deal=source["deal"]; currency=deal["currency"]
    attrs={**(source.get("item_fields") or {}),"brand":source.get("brand"),
           "model":source.get("model"),"isbn":source.get("isbn") or (source.get("item_fields") or {}).get("isbn")}
    key=identity(source.get("category"),attrs)
    condition=norm(source.get("condition"))
    # Latest distinct physical item; do not overweight repeat sale records.
    matched=history.get((key,currency),[]) if key else []
    unique={}
    for row in sorted(matched,key=lambda r:(r["date"],r["id"]),reverse=True):
        unique.setdefault(row["item_id"],row)
    matches=list(unique.values())
    same=[r for r in matches if condition and r["condition"]==condition]
    own=distribution([r["price_cents"] for r in same])
    own["other_condition_count"]=len(matches)-len(same)
    own["exact_identity"]=bool(key)
    own["condition_matched"]=bool(condition)
    # Manual sold claims are supplied by the seller, not independently verified.
    claims={"sold":[],"asking":[]}
    seen=set()
    for c in source.get("comparables") or []:
        if c.get("currency")!=currency or c.get("kind") not in claims or not c.get("price_cents"):
            continue
        if c.get("date") and c["date"]>today.isoformat():
            continue
        key=(c.get("url") or "").strip().rstrip("/")
        # Do not let identical references inflate samples; undated/no-URL
        # records can be viewed but do not count as corroborated evidence.
        if key and key in seen:
            continue
        if key:seen.add(key)
        claims[c["kind"]].append(c)
    manual={k:distribution([r["price_cents"] for r in rows]) for k,rows in claims.items()}
    for k in manual:
        manual[k]["documented_count"]=sum(bool(r.get("url") and r.get("date")) for r in claims[k])
    days=[r["days"] for r in same if r["days"] is not None]
    return {"currency":currency,"own_completed_sales":own,"manual_sold":manual["sold"],
            "manual_asking":manual["asking"],"evidence":same[:30],
            "suggested_sale_cents":own["median_cents"] if own["count"]>=5 else None,
            "observed_median_days":round(median(days),1) if len(days)>=5 else None,
            "timing_count":len(days),"status":"descriptive_estimate" if own["count"]>=5 else "insufficient_sales",
            "range_kind":"empirical observed range (not calibrated prediction interval)"}


def scenario(source, valuation_result, initial_forecast=None):
    deal=dict(source["deal"])
    sale=deal.get("sale_cents") or valuation_result.get("suggested_sale_cents")
    prob=source.get("sale_probability_90_bps")
    prob_source="manual" if prob is not None else None
    if prob is None and initial_forecast:
        prob=round(initial_forecast["probability"]*10000)
        prob_source="first_active_observation_model"
    labour_rate=source.get("labour_hour_cents") or 0
    labour=(deal.get("labour_minutes",0)*labour_rate+30)//60
    days=source.get("expected_days")
    if days is None and initial_forecast:days=initial_forecast.get("median_days")
    if days is None:days=valuation_result.get("observed_median_days")
    if not sale:
        return {"status":"missing_resale_price","labour_cents":labour}
    deal["sale_cents"]=sale
    economics=calculate_deal(deal)
    investment=economics["investment_cents"]
    acquisition=sum(deal.get(k,0) for k in ("purchase_cents","purchase_shipping_cents","buyer_protection_cents"))
    sale_net=sale-fee_cents(sale,deal["fee_bps"])
    economic_profit=economics["profit_cents"]-labour
    low=valuation_result.get("own_completed_sales",{}).get("low_cents")
    high=valuation_result.get("own_completed_sales",{}).get("high_cents")
    sensitivity=None
    if valuation_result.get("suggested_sale_cents") is not None and low is not None and high is not None:
        sensitivity={"low_profit_cents":calculate_deal({**deal,"sale_cents":low})["profit_cents"]-labour,
                     "high_profit_cents":calculate_deal({**deal,"sale_cents":high})["profit_cents"]-labour}
    # Conservative cash scenario: all planned costs committed even if unsold.
    # No assumed liquidation value for unsold inventory.
    return {"status":"scenario","sale_cents":sale,"price_source":"manual" if source["deal"].get("sale_cents") else "own_completed_sales",
            "acquisition_cents":acquisition,"investment_cents":investment,
            "profit_if_sold_cents":economics["profit_cents"],"economic_profit_cents":economic_profit,
            "labour_cents":labour,"roi_pct":round(100*economic_profit/investment,1) if investment else None,
            "expected_days":days,"days_source":"manual" if source.get("expected_days") is not None else "first_active_observation_model" if initial_forecast and initial_forecast.get("median_days") is not None else "historical_sold_only",
            "probability_90_bps":prob,"probability_source":prob_source,"initial_forecast":initial_forecast,
            "profit_per_30_days_cents":round(economic_profit*30/days) if days and days>0 else None,
            "expected_cash_90_cents":round(sale_net*prob/10000)-investment if prob is not None else None,
            "expected_realized_profit_90_cents":round(economic_profit*prob/10000) if prob is not None else None,
            "sensitivity":sensitivity}


def optimize(candidates,budget):
    """0/1 exact knapsack with dominance pruning, no silent approximation."""
    if len(candidates)>MAX_CANDIDATES:
        raise ValueError("Too many eligible candidates; narrow the shortlist to 100.")
    # Alternatives describing the same physical offer are mutually exclusive,
    # but the best alternative depends on the rest of the budget.
    groups=defaultdict(list)
    for row in sorted(candidates,key=lambda r:r["id"]):
        groups[row.get("group") or ("candidate",row["id"])].append(row)
    frontier={0:(0,())}
    for alternatives in groups.values():
        updated=dict(frontier)
        for row in alternatives:
            cost=row["cost_cents"]; value=row["value_cents"]
            if cost<0 or value<=0:continue
            for spent,(benefit,ids) in frontier.items():
                n=spent+cost; proposed=(benefit+value,tuple(sorted((*ids,row["id"]))))
                if n<=budget and (n not in updated or proposed[0]>updated[n][0] or
                                  proposed[0]==updated[n][0] and proposed[1]<updated[n][1]):
                    updated[n]=proposed
        frontier={};best=-1
        for spent,state in sorted(updated.items()):
            if state[0]>best:
                frontier[spent]=state;best=state[0]
        if len(frontier)>MAX_FRONTIER:
            raise ValueError("Budget search too large; narrow the candidate set.")
    spent,(benefit,ids)=max(frontier.items(),key=lambda r:(r[1][0],-r[0]))
    return {"selected_ids":list(ids),"spent_cents":spent,"objective_cents":benefit,
            "remaining_cents":budget-spent}
