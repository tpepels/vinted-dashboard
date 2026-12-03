"""Local, deterministic book bundle candidates using known evidence only."""
from collections import defaultdict
from app.stock_intake import classify_barcode
from app.reseller_economics import bundle_totals


def edition_isbn(value):
    isbn = classify_barcode(value)["isbn"]
    if isbn and len(isbn) == 10:
        prefix = "978" + isbn[:9]
        return prefix + str((-sum(int(c) * (1 if i % 2 == 0 else 3)
                                  for i, c in enumerate(prefix))) % 10)
    return isbn


def normalized(value):
    return " ".join(str(value or "").casefold().split())


def edition_groups(rows):
    groups = defaultdict(list)
    for row in rows:
        if row["isbn"]:
            groups[row["isbn"]].append(row)
    return [{"isbn": isbn, "copies": sum(r["available"] for r in items),
             "items": sorted(items, key=lambda r: r["id"])}
            for isbn, items in sorted(groups.items())]


def discover(rows, *, max_unit_cents, min_age_days, size, discount_bps,
             fee_bps, fixed_cents, target_profit_cents, allow_estimates=False):
    """Reviewable alternatives, using one copy per edition and stock record."""
    groups = defaultdict(list)
    for row in rows:
        if (row["ask_cents"] is None or row["cost_cents"] is None
                or row["ask_cents"] > max_unit_cents
                or (row["estimated"] and not allow_estimates)
                or (min_age_days and (row["age_days"] is None or row["age_days"] < min_age_days))):
            continue
        language = normalized(row.get("language"))
        for field in ("author", "genre", "series", "language"):
            if key := normalized(row.get(field)):
                groups[(row["currency"], language, field, key)].append(row)
    found = {}
    for (currency, _language, field, key), items in sorted(groups.items()):
        items.sort(key=lambda r: (-(r["age_days"] if r["age_days"] is not None else -1),
                                  r["ask_cents"], r["id"]))
        distinct = {}
        for row in items:
            identity = row["isbn"] or ("title", normalized(row["title"]), normalized(row.get("author")))
            distinct.setdefault(identity, row)
        items = list(distinct.values())
        for start in range(0, len(items), size):
            group = items[start:start + size]
            if len(group) < 2:
                continue
            totals = bundle_totals(group, discount_bps, None, fee_bps, fixed_cents, target_profit_cents)
            if totals["profit_cents"] is None or totals["profit_cents"] < target_profit_cents:
                continue
            ids = tuple(sorted(r["id"] for r in group))
            reason = {"field": field, "value": key}
            if ids in found:
                found[ids]["reasons"].append(reason)
                continue
            ages = [r["age_days"] for r in group if r["age_days"] is not None]
            found[ids] = {"items": group, "currency": currency, "reasons": [reason],
                          "oldest_age_days": max(ages) if ages else None, **totals}
    return sorted(found.values(), key=lambda r: (
        -(r["oldest_age_days"] if r["oldest_age_days"] is not None else -1),
        -r["profit_cents"], tuple(i["id"] for i in r["items"])))
