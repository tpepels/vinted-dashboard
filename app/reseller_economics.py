"""Integer-money calculators shared by sourcing, bundles and reporting."""
from decimal import Decimal, ROUND_CEILING
from collections import defaultdict
from datetime import datetime, timezone
from statistics import median


def fee_cents(price, fee_bps):
    return (price * fee_bps + 5000) // 10000


def ceil_ratio(n, d):
    return -(-n // d)


def calculate_deal(values):
    """All amounts in minor currency units, percentages in basis points."""
    purchase = values.get("purchase_cents", 0)
    additional = sum(values.get(key, 0) for key in (
        "purchase_shipping_cents", "buyer_protection_cents", "restoration_cents",
        "authentication_cents", "packaging_cents", "seller_shipping_cents", "fixed_fee_cents"))
    price = values.get("sale_cents", 0)
    rate = values.get("fee_bps", 0)
    fees = fee_cents(price, rate)
    investment = purchase + additional
    profit = price - fees - investment
    target = values.get("target_profit_cents", 0)
    roi_bps = values.get("target_roi_bps", 0)
    # ROI = profit / investment, excluding percentage selling fee from investment.
    available = price - fees
    max_investment = min(available - target, available * 10000 // (10000 + roi_bps))
    max_purchase = max_investment - additional
    break_even = ceil_ratio(investment * 10000, 10000 - rate)
    # Integer rounding of marketplace fees can allow a lower exact break-even.
    while break_even > 0 and break_even - 1 - fee_cents(break_even - 1, rate) >= investment:
        break_even -= 1
    minutes = values.get("labour_minutes", 0)
    return {
        "investment_cents": investment, "total_cost_cents": investment + fees,
        "fee_cents": fees + values.get("fixed_fee_cents", 0),
        "profit_cents": profit, "roi_pct": round(profit * 100 / investment, 1) if investment else None,
        "break_even_cents": break_even,
        "max_purchase_cents": max_purchase if max_purchase >= 0 else None,
        "target_feasible": max_purchase >= 0, "meets_target": profit >= target and (not roi_bps or investment == 0 or profit * 10000 >= investment * roi_bps),
        "profit_per_hour_cents": round(profit * 60 / minutes) if minutes else None,
    }


def cost_allocation(entries, units):
    """Allocate explicitly recorded per-batch costs to the number of sold units."""
    from fractions import Fraction
    amounts = sum((Fraction(e["amount_cents"], e["units"]) * units for e in entries), Fraction())
    minutes = sum((Fraction(e.get("minutes", 0), e["units"]) * units for e in entries), Fraction())
    return round(amounts), round(minutes)


def bundle_totals(items, discount_bps, offer_cents, fee_bps, fixed_cents, target_profit_cents):
    known_ask = all(row["ask_cents"] is not None for row in items)
    known_cost = all(row["cost_cents"] is not None for row in items)
    asking = sum(row["ask_cents"] * row["quantity"] for row in items) if known_ask else None
    cost = sum(row["cost_cents"] * row["quantity"] for row in items) if known_cost else None
    price = offer_cents if offer_cents is not None else (
        asking - fee_cents(asking, discount_bps) if asking is not None else None)
    if price is None or cost is None:
        return {"asking_cents": asking, "cost_cents": cost, "offer_cents": price,
                "profit_cents": None, "minimum_offer_cents": None, "break_even_cents": None}
    result = calculate_deal({"purchase_cents":cost,"sale_cents":price,"fee_bps":fee_bps,
                             "fixed_fee_cents":fixed_cents,"target_profit_cents":target_profit_cents})
    minimum = calculate_deal({"purchase_cents":cost+target_profit_cents,"sale_cents":price,
                              "fee_bps":fee_bps,"fixed_fee_cents":fixed_cents})["break_even_cents"]
    return {**result,"asking_cents":asking,"cost_cents":cost,"offer_cents":price,"minimum_offer_cents":minimum}


def group_finance(rows, key):
    groups = defaultdict(list)
    for row in rows:
        groups[(row["currency"], row.get(key) or "Unknown")].append(row)
    result=[]
    for (currency, label), values in sorted(groups.items()):
        complete = [row for row in values if row["profit_cents"] is not None]
        profit = sum(row["profit_cents"] for row in complete)
        timed = [row for row in complete if row["minutes"] > 0]
        minutes = sum(row["minutes"] for row in timed)
        ages=[row["days_to_sale"] for row in values if row["days_to_sale"] is not None]
        result.append({"currency":currency,"label":label,"orders":len(values),"complete":len(complete),
                       "revenue_cents":sum(row["revenue_cents"] for row in values if row["revenue_cents"] is not None),
                       "profit_cents":profit if complete else None,
                       "profit_per_item_cents":round(profit/sum(row["units"] for row in complete)) if complete else None,
                       "profit_per_hour_cents":round(sum(row["profit_cents"] for row in timed)*60/minutes) if minutes else None,
                       "median_days_to_sale":round(median(ages),1) if ages else None})
    return result



def sale_financial_inputs(sale, item, item_expenses, order_expenses):
    """One reviewable snapshot. Unknown or estimated quantities never become actuals."""
    import hashlib
    import json
    from app.sale_costs import sale_acquisition_cost, sale_book_quantity
    from app.stock_policy import sale_counts_as_sold
    quantity, quantity_source = sale_book_quantity(sale)
    acquisition, cost_source = sale_acquisition_cost(sale, item)
    currency = sale.currency or "EUR"
    expenses = item_expenses + order_expenses
    mismatch = any(e["currency"] != currency for e in expenses)
    units = quantity or 1
    extra, minutes = cost_allocation(item_expenses, units)
    extra += sum(e["amount_cents"] for e in order_expenses)
    minutes += sum(e.get("minutes", 0) for e in order_expenses)
    estimated = bool(cost_source and cost_source.startswith(("default", "estimated"))) or quantity_source not in {"manual", "marketplace"}
    known = sale.total_cents is not None and acquisition is not None and not mismatch and quantity is not None
    ready = bool(known and not estimated and sale.is_closed and sale_counts_as_sold(sale))
    details = {"sale_id": str(sale.id), "item_id": str(sale.inventory_item_id), "revenue_cents": sale.total_cents,
               "currency": currency, "units": quantity, "quantity_source": quantity_source,
               "acquisition_cents": acquisition, "cost_source": cost_source, "additional_cents": None if mismatch else extra,
               "minutes": minutes, "estimated": estimated, "ready": ready,
               "known_margin_cents": sale.total_cents-acquisition-extra if known else None,
               "status": sale.status, "lifecycle_status": sale.lifecycle_status, "closed": sale.is_closed,
               "expenses": sorted(json.dumps(e, sort_keys=True) for e in expenses)}
    fingerprint = hashlib.sha256(json.dumps(details, sort_keys=True).encode()).hexdigest()
    return {**details, "fingerprint": fingerprint}


def review_matches(review, financial):
    return bool(financial["ready"] and review.get("complete") and review.get("fingerprint") == financial["fingerprint"])
