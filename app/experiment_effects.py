"""Randomized paired experiment effects and asking-price response.

Only complete, matured randomized blocks enter the effect calculation.
Assignment-level sale outcomes remain intention-to-treat. Elasticity is a
finite 10% asking-price policy contrast, not a demand curve or a paid-price
estimate. No result authorizes price changes.
"""
from collections import defaultdict
from datetime import datetime, timedelta
from math import comb, log, sqrt
from sqlalchemy import select
from app import learning_data
from app.learning_models import LearningObservation

MIN_PAIRS = 20
ALPHA = .05
FINGERPRINTS = ("title", "description", "photos", "cover_photo")


def target_price(old, treatment):
    if type(old) is not int or old <= 0:
        return None
    return (old * 90 + 50) // 100 if treatment else old


def _at(value):
    return datetime.fromisoformat(value)


def price_audit(group, points, created, deadline, now):
    item = group["items"][0]
    baseline = item.get("baseline") or {}
    old = baseline.get("price_cents")
    target = target_price(old, group["arm"] == "treatment")
    issues, unknown_fingerprints, changed = [], set(), set()
    observed = None
    confirmation = group.get("confirmation")
    if target is None or (group["arm"] == "treatment" and target >= old):
        issues.append("invalid_assigned_price")
    if not confirmation:
        issues.append("unconfirmed_assignment")
    else:
        proof = confirmation.get("observations") or []
        if len(proof) == 1 and confirmation.get("listing_ids") == [item.get("listing_id")]:
            observed = proof[0]
        if not observed:
            issues.append("missing_confirmation_evidence")
    anchor = _at(observed["at"]) if observed else None
    if anchor and (anchor < created or anchor > min(now, deadline) or anchor-created > timedelta(hours=24)):
        issues.append("price_not_observed_within_24h")
    if observed and (observed.get("status") != "active" or observed.get("price_cents") != target):
        issues.append("confirmation_price_mismatch")
    checked = 0
    proof_present = False
    baseline_fingerprints = baseline.get("fingerprints") or {}
    for p in points:
        at = _at(p["at"])
        if not created <= at <= min(now, deadline) or p.get("status") != "active":
            continue
        if observed and p.get("id") == observed.get("id") and at == anchor:
            proof_present = True
        allowed = {target} if anchor and at >= anchor or group["arm"] == "control" else {old, target}
        if p.get("price_cents") is None or p["price_cents"] not in allowed:
            issues.append("observed_price_deviation")
        if anchor and at >= anchor:
            checked += 1
        fingerprints = p.get("fingerprints") or {}
        for field in FINGERPRINTS:
            before, after = baseline_fingerprints.get(field), fingerprints.get(field)
            if not before or not after:
                unknown_fingerprints.add(field)
            elif before != after:
                changed.add(field)
    if observed and not proof_present:
        issues.append("confirmation_snapshot_missing")
    if changed:
        issues.append("other_content_changed")
    if not checked:
        issues.append("no_checked_active_observations")
    return {"status": "adherent" if not issues else "unverified_or_deviated",
            "baseline_cents": old, "target_cents": target,
            "delay_hours": round((anchor-created).total_seconds()/3600, 2) if anchor else None,
            "checked_observations": checked, "issues": sorted(set(issues)),
            "changed_fingerprints": sorted(changed), "unobserved_fingerprints": sorted(unknown_fingerprints)}


def pairs(rows):
    # Assignment order is frozen by assign(): adjacent groups are one block.
    if not rows or len(rows) % 2:
        return None
    blocks, items = [], set()
    for i in range(0, len(rows), 2):
        a, b = rows[i:i+2]
        if {a.get("arm"), b.get("arm")} != {"control", "treatment"} or a.get("stratum") != b.get("stratum"):
            return None
        if len(a.get("item_ids", [])) != len(b.get("item_ids", [])) or not a.get("item_ids"):
            return None
        for g in (a, b):
            ids = g["item_ids"]
            if len(set(ids)) != len(ids) or set(ids) & items:
                return None
            items.update(ids)
        blocks.append((a,b) if a["arm"] == "control" else (b,a))
    return blocks


def paired_effect(rows, matured, stopped=False):
    blocks = pairs(rows)
    report = {"status": "awaiting_followup", "pairs": len(blocks or []),
              "complete_pairs": sum(a["outcome"] in (0,1) and b["outcome"] in (0,1) for a,b in blocks or []),
              "minimum_pairs": MIN_PAIRS, "risk_difference": None, "confidence_bounds": None,
              "randomization_p": None}
    if blocks is None:
        return {**report, "status": "invalid_assignment_structure"}
    if stopped:
        return {**report, "status": "stopped_early"}
    if not matured:
        return report
    if report["complete_pairs"] != len(blocks):
        return {**report, "status": "incomplete_outcomes"}
    if len(blocks) < MIN_PAIRS:
        return {**report, "status": "insufficient_pairs"}
    differences = [b["outcome"]-a["outcome"] for a,b in blocks]
    n = len(blocks)
    estimate = sum(differences)/n
    # Independent randomized blocks, bounded pair difference [-1,1].
    # Distribution-free Hoeffding interval; deliberately conservative at small n.
    radius = sqrt(2*log(2/ALPHA)/n)
    positive, negative = differences.count(1), differences.count(-1)
    discordant = positive+negative
    p = min(1., 2*sum(comb(discordant,k) for k in range(min(positive,negative)+1))/(2**discordant))
    return {**report, "status": "estimated", "risk_difference": round(estimate,6),
            "confidence_bounds": [round(max(-1,estimate-radius),6),round(min(1,estimate+radius),6)],
            "randomization_p": round(p,6), "discordant_pairs": discordant,
            "control_rate": sum(a["outcome"] for a,_ in blocks)/n,
            "treatment_rate": sum(b["outcome"] for _,b in blocks)/n}


def price_response(rows, effect):
    audits = [g.get("price_audit") or {} for g in rows]
    report = {"status": effect["status"], "adherent": sum(a.get("status")=="adherent" for a in audits),
              "assigned": len(rows), "elasticity": None, "confidence_bounds": None,
              "relative_price_change": None, "unobserved_fingerprints": sorted({
                  f for a in audits for f in a.get("unobserved_fingerprints", [])})}
    if effect["status"] != "estimated":
        return report
    if report["adherent"] != len(rows):
        return {**report, "status": "protocol_deviations"}
    blocks = pairs(rows)
    if not blocks:
        return {**report, "status": "invalid_assignment_structure"}
    ratios = [b["price_audit"]["target_cents"]/b["price_audit"]["baseline_cents"] for _,b in blocks]
    ratio = sum(ratios)/len(ratios)
    delta = 2*(ratio-1)/(ratio+1)
    if not -.2 < delta < 0:
        return {**report, "status": "invalid_price_contrast"}
    c,t = effect["control_rate"],effect["treatment_rate"]
    report["relative_price_change"] = round(delta,6)
    if (c+t)*len(blocks) < 5:
        return {**report, "status": "insufficient_sales"}
    def elasticity(control,treatment):
        return 2*(treatment-control)/(treatment+control)/delta
    # Simultaneous 95% bounds for both mean rates, transformed monotonically.
    # Both arms have n independent blocks; Bonferroni controls joint coverage.
    radius = sqrt(log(4/ALPHA)/(2*len(blocks)))
    c_low,c_high = max(0,c-radius),min(1,c+radius)
    t_low,t_high = max(0,t-radius),min(1,t+radius)
    low = elasticity(c_low,t_high) if c_low+t_high else -2/abs(delta)
    high = elasticity(c_high,t_low) if c_high+t_low else 2/abs(delta)
    return {**report, "status":"estimated","elasticity":round(elasticity(c,t),6),
            "confidence_bounds":[round(low,6),round(high,6)]}


def captured_orders(session, ws, created, now):
    """Last captured order revision known at the experiment report cutoff."""
    table = LearningObservation
    stmt = select(table).where(table.workspace_id==ws,table.source_kind=="order_observation",
        table.observed_at>=created,table.observed_at<=now).order_by(table.observed_at,table.id).limit(learning_data.MAX_EVENTS+1)
    latest = {}
    for index,row in enumerate(session.execute(stmt).scalars()):
        if index>=learning_data.MAX_EVENTS:
            raise ValueError("Experiment order observation limit exceeded")
        latest[str(row.source_id)] = {**row.payload,"_observed_at":row.observed_at.isoformat()}
    return latest


def recorded_proceeds(rows, orders, created, deadline):
    """Gross recorded Vinted order totals only, never asking-price substitutes."""
    by_item = defaultdict(list)
    for ident,p in orders.items():
        if p.get("origin")!="captured" or p.get("direction")!="sell" or p.get("channel")!="vinted":
            continue
        at=p.get("reported_order_at")
        try:
            if not at or not p.get("_observed_at") or not created<=_at(at)<=min(deadline,_at(p["_observed_at"])):
                continue
        except (ValueError,TypeError):
            continue
        by_item[p.get("group_id")].append((ident,p))
    groups=defaultdict(list)
    for row in rows:
        item=row["items"][0];currency=item["currency"]
        matches=by_item[item["id"]]
        amount=None;order_id=None;status="unknown"
        if row["outcome"]==1 and len(matches)==1:
            ident,p=matches[0]
            if (p.get("closed") and p.get("counts_as_sold") and p.get("valuation_quantity")==1
                    and p.get("valuation_quantity_source") in {"manual","marketplace"}
                    and p.get("currency")==currency and type(p.get("total_cents")) is int and p["total_cents"]>0):
                amount,order_id,status=p["total_cents"],ident,"completed_order"
        elif row["outcome"]==0 and not matches:
            amount,status=0,"no_sale_observed"
        row["recorded_proceeds"]={"status":status,"amount_cents":amount,"order_id":order_id,"currency":currency}
        groups[(currency,row["arm"])].append(row["recorded_proceeds"])
    result=[]
    for (currency,arm),values in sorted(groups.items()):
        known=[p["amount_cents"] for p in values if p["amount_cents"] is not None]
        result.append({"currency":currency,"arm":arm,"assigned":len(values),
                       "completed_orders":sum(p["status"]=="completed_order" for p in values),
                       "no_sale_observed":sum(p["status"]=="no_sale_observed" for p in values),
                       "unknown":len(values)-len(known),
                       "gross_recorded_cents":sum(known),
                       "mean_per_assignment_cents":round(sum(known)/len(values)) if len(known)==len(values) else None})
    return result
