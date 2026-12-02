"""Evidence-based, local-only listing review and intervention measurement."""
from __future__ import annotations

import hashlib
import json
from datetime import date, timedelta
from statistics import median
from collections import defaultdict
from app.reseller_economics import calculate_deal, cost_allocation
from urllib.parse import urlsplit


def content_fingerprints(row, metadata):
    """Fingerprint only observed content; never treat missing fields as edits."""
    def digest(value):
        return hashlib.sha256(json.dumps(value, ensure_ascii=False).encode()).hexdigest()

    result = {}
    if row.get("title"):
        result["title"] = digest(" ".join(str(row["title"]).split()))
    if "description" in metadata and metadata["description"] is not None:
        result["description"] = digest(" ".join(str(metadata["description"]).split()))
    photo_urls = row.get("image_urls") or []
    cover = row.get("image_url") or (photo_urls[0] if photo_urls else None)
    if cover:
        result["cover_photo"] = digest(urlsplit(str(cover)).path)
    if row.get("detail_complete") and photo_urls:
        photos = [urlsplit(str(url)).path for url in photo_urls if url]
        if photos:
            result["photos"] = digest(photos)
    return result


def comparable_key(category, attrs):
    """Match only explicitly recorded product identifiers."""
    def norm(value):
        return " ".join(str(value or "").casefold().split())
    if category == "bag":
        brand, model = norm(attrs.get("brand")), norm(attrs.get("model"))
        return ("bag", brand, model) if brand and model else None
    if category == "book":
        isbn = "".join(c for c in str(attrs.get("isbn") or "") if c.isdigit() or c in "Xx").upper()
        return ("book", isbn) if len(isbn) in (10, 13) else None
    return None


def recorded_comparables(records, now):
    """Use dated, linked evidence; keep asking and sold observations separate."""
    grouped = defaultdict(dict)
    for record in records:
        source = record.data
        key = comparable_key(source.get("category"), source)
        if key is None:
            continue
        for c in source.get("comparables") or []:
            try:
                observed = date.fromisoformat(c.get("date") or "")
                url = urlsplit(c.get("url") or "")
                identity = (url.hostname, url.path.rstrip("/"))
                price = c.get("price_cents")
                if (url.scheme not in ("http", "https") or not url.hostname or not url.path
                        or not now.date()-timedelta(days=365) <= observed <= now.date()
                        or type(price) is not int or price <= 0 or c.get("kind") not in ("sold", "asking")):
                    continue
                group = grouped[(key, c.get("currency"), c["kind"])]
                if identity not in group or observed > group[identity][0]:
                    group[identity] = (observed, price)
            except (TypeError, ValueError):
                continue
    return {key: {"count":len(values), "median_cents":round(median(v[1] for v in values.values()))}
            for key, values in grouped.items() if values}


def price_floor(item, listing_currency, expenses, sources):
    """Recorded unit acquisition and expenses plus the linked sourcing fee/target assumptions."""
    if item is None or item.cost_cents is None or item.cost_cents < 0 or not item.currency or item.currency != listing_currency:
        return None
    if any(e.get("currency") != listing_currency for e in expenses):
        return None
    extra, _ = cost_allocation(expenses, 1)
    source = next((s for s in sources if s.get("inventory_id") == str(item.id)), None)
    deal = (source or {}).get("deal") or {}
    if deal and deal.get("currency") != listing_currency:
        return None
    # Fixed selling fees are additional; other actual expenses are already included.
    # Avoid adding the same fee twice if it has been recorded against stock.
    fixed = 0 if any(e.get("category") == "platform_fee" for e in expenses) else deal.get("fixed_fee_cents", 0)
    rate = 0 if any(e.get("category") == "platform_fee" for e in expenses) else deal.get("fee_bps", 0)
    return calculate_deal({"purchase_cents":item.cost_cents + extra + deal.get("target_profit_cents",0),
                           "fixed_fee_cents":fixed,"fee_bps":rate})["break_even_cents"]


def recommendation(age, latest, baseline, strategy, price, cost, same_currency, now, market=None):
    if latest is None or latest.captured_at < now - timedelta(days=14):
        return {"kind": "insufficient", "label": "Collect evidence", "reason": "No recent observation", "priority": 0}
    views, favs = latest.views, latest.favourites
    recent_days = (latest.captured_at - baseline.captured_at).total_seconds() / 86400 if baseline else 0
    gain = (views - baseline.views if baseline and views is not None and baseline.views is not None
            and views >= baseline.views and 3 <= recent_days <= 10 else None)
    fav_gain = (favs - baseline.favourites if baseline and favs is not None
                and baseline.favourites is not None and 3 <= recent_days <= 10 else None)
    sold = (market or {}).get("sold") or {}
    asking = (market or {}).get("asking") or {}
    evidence = {"recent_views": gain, "observed_days": round(recent_days, 1) if gain is not None else None,
                "views_known": views is not None, "favourites_known": favs is not None,
                "minimum_price_cents":cost if same_currency else None,
                "sold_comparables":sold,"asking_comparables":asking}
    def result(kind, label, reason, priority, proposed=None):
        return {**evidence, "kind": kind, "label": label, "reason": reason,
                "priority": priority, "suggested_price_cents": proposed}
    if fav_gain is not None and fav_gain >= max(1, strategy["momentum_favourites_7d"]):
        return result("momentum", "Hold price", "Recent growth in favourites; monitor before discounting.", 0)
    if age is None or views is None or favs is None:
        return result("insufficient", "Collect evidence", "Posting age or engagement counters are unknown.", 0)
    above_market = (price is not None and sold.get("count",0) >= 3 and
                    price * 100 > sold["median_cents"] * 120)
    if age >= 14 and above_market or age >= strategy["stale_days"] and favs >= strategy["high_favourites"]:
        proposed = None
        if price is not None and price > 0 and cost is not None and cost >= 0 and same_currency:
            target = min(price * 95 // 100, sold["median_cents"]) if above_market else price * 95 // 100
            candidate = max(cost, target)
            if candidate < price:
                proposed = candidate
        return result("price", "Review price / offer",
                      ("Asking price exceeds the median of recorded sold comparables by more than 20%."
                       if above_market else "Interest without a completed sale; review price and costs."), 75, proposed)
    if age >= 14 and (views <= 10 or (gain is not None and gain / recent_days < 1)):
        return result("exposure", "Improve visibility", "Little observed exposure; review title, category and first photo.", 80)
    if age >= strategy["very_stale_days"] and favs <= strategy["low_favourites"]:
        return result("refresh", "Refresh listing", "Long-running listing with little recorded interest; review photos, description and price.", 80)
    if age >= 14 and views >= 30 and favs / views < 0.02:
        return result("presentation", "Review presentation", "Views with few favourites; inspect condition disclosure, photos and price.", 60)
    return result("steady", "Monitor", "No strong review signal from available evidence.", 0)


def _rate(points, field):
    known = [(p.captured_at, getattr(p, field)) for p in points if getattr(p, field) is not None]
    if len(known) < 2:
        return None
    days = (known[-1][0] - known[0][0]).total_seconds() / 86400
    if days < 3 or (field == "views" and any(b[1] < a[1] for a, b in zip(known, known[1:]))):
        return None
    return round((known[-1][1] - known[0][1]) / days, 2)


def change_history(points, manual, since):
    """Observed change times are first detection, not exact edit times."""
    events = []
    previous = {}
    for p in points:
        values = {"price": p.price_cents, **((p.raw or {}).get("content_fingerprints") or {})}
        # Legacy metadata can establish a description baseline.
        if "description" not in values:
            values.update(content_fingerprints({}, (p.raw or {}).get("metadata") or {}))
        for kind, value in values.items():
            if value is None:
                continue
            if kind in previous and previous[kind] != value and p.captured_at >= since:
                events.append({"kind": kind, "source": "observed", "at": p.captured_at,
                               "before_price_cents": previous[kind] if kind == "price" else None,
                               "after_price_cents": value if kind == "price" else None})
            previous[kind] = value
    for m in manual:
        events.append({"kind": m.kind, "source": "manual", "at": m.happened_at,
                       "note": m.note, "after_price_cents": m.price_cents})
    events.sort(key=lambda e: e["at"])
    for event in events:
        at = event["at"]
        before = [p for p in points if at - timedelta(days=7) <= p.captured_at < at]
        after = [p for p in points if at <= p.captured_at <= at + timedelta(days=7)]
        overlap = any(other is not event and abs(other["at"] - at) <= timedelta(days=7) for other in events)
        event["comparison"] = {
            "views_before_per_day": _rate(before, "views"), "views_after_per_day": _rate(after, "views"),
            "favourites_before_per_day": _rate(before, "favourites"), "favourites_after_per_day": _rate(after, "favourites"),
            "overlapping_changes": overlap,
        }
        event["happened_at"] = at.isoformat()
    for event in events:
        del event["at"]
    return list(reversed(events))
