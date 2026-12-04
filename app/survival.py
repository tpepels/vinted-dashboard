"""Versioned landmark Kaplan–Meier model for detected listing sales.

Each row starts at an observed active listing in a continuous observation run.
A gap, removal or end of observation right-censors the row at its last active
snapshot. A sold snapshot within a continuous run is a detected event; its
timestamp is not asserted to be the transaction time. Model inputs are only
available-at-anchor observations. No marketplace requests.
"""
from bisect import bisect_left, bisect_right
from collections import Counter, defaultdict
from datetime import datetime, timedelta
from math import exp, log, sqrt

from app.learning_data import HORIZONS, MAX_FOLLOWUP_GAP, iso, stable_digest

VERSION = "landmark_km_v1"
LANDMARKS = (0, 7, 30, 90, 180)
MIN_COHORT = 30
MIN_RISK = 10
MIN_EVENTS = 3
MIN_VALIDATION = 20
MAX_LIVE_STALENESS = timedelta(days=3)


def _at(point):
    return datetime.fromisoformat(point["at"])


def _available(point):
    return max(_at(point), datetime.fromisoformat(point.get("recorded_at") or point["at"]))


def _days(start, end):
    return max(0.0, (end - start).total_seconds() / 86400)


def landmark(days):
    return LANDMARKS[bisect_right(LANDMARKS, days) - 1]


def observation_runs(events, cutoff):
    """Split at missing continuity; never count unseen intervals as exposure."""
    listings = defaultdict(list)
    for e in events:
        if e["type"] == "listing_observation" and _available(e) <= cutoff:
            listings[e["listing_id"]].append(e)
    result = {}
    for listing_id, points in listings.items():
        runs, active = [], []
        previous = None
        for point in sorted(points, key=lambda p: (p["at"], p["event_id"])):
            if point["status"] is None:
                continue
            if previous is not None and _at(point) - _at(previous) > MAX_FOLLOWUP_GAP:
                if active:
                    runs.append((active, None, "observation_gap"))
                active = []
            if point["status"] == "active":
                active.append(point)
            elif active:
                sold = point if point["status"] == "sold" else None
                runs.append((active, sold, "sold_observed" if sold else "non_active_status"))
                active = []
            previous = point
        if active:
            runs.append((active, None, "last_active_observation"))
        result[listing_id] = runs
    return result


def _features(point):
    return {"channel": point["channel"], "price_cents": point.get("price_cents"),
            "currency": point.get("currency"), "views": point.get("views"),
            "favourites": point.get("favourites"), "attributes": point.get("attributes") or {}}


def _row(anchor, active, sold, reason, age):
    return {"listing_id": anchor["listing_id"], "group_id": anchor["group_id"],
            "anchor_at": anchor["at"], "anchor_event_id": anchor["event_id"],
            "available_at": iso(_available(anchor)), "landmark": landmark(age),
            "observed_age_days": age, "features": _features(anchor),
            "duration": _days(_at(anchor), _at(sold or active[-1])),
            "last_active": _days(_at(anchor), _at(active[-1])),
            "event": sold is not None, "reason": reason}


def training_rows(runs):
    """First timely landmark per run, then one physical group per channel/bin."""
    rows = []
    for episodes in runs.values():
        for active, sold, reason in episodes:
            used = set()
            prefix_available = _available(active[0])
            for point in active:
                prefix_available = max(prefix_available, _available(point))
                if prefix_available > _available(point):
                    continue
                age = _days(_at(active[0]), _at(point))
                bucket = landmark(age)
                if bucket in used or _available(point) > _at(point) + timedelta(days=1):
                    continue
                used.add(bucket)
                rows.append(_row(point, active, sold, reason, age))
    return sorted(rows, key=lambda r: (r["anchor_at"], r["listing_id"], r["anchor_event_id"]))


def _base(row):
    return (row["features"]["channel"], row["landmark"])


def _unique(rows):
    seen = set()
    result = []
    for row in rows:
        key = (*_base(row), row["group_id"])
        if key not in seen:
            seen.add(key)
            result.append(row)
    return result


def split_rows(events, split_at, end):
    # Train outcomes only from evidence actually recorded before the split.
    # Hold out an entire physical item, including relisted or cross-listed IDs.
    full = training_rows(observation_runs(events, end))
    validation = _unique([r for r in full if datetime.fromisoformat(r["anchor_at"]) >= split_at])
    held = {r["group_id"] for r in validation}
    train = _unique([r for r in training_rows(observation_runs(events, split_at))
                     if datetime.fromisoformat(r["anchor_at"]) < split_at and r["group_id"] not in held])
    return train, validation


class Curve:
    def __init__(self, rows, censor=False):
        self.n = len(rows)
        counts = defaultdict(lambda: [0, 0])
        for r in rows:
            # For the reverse KM, observed sales are censored observations and
            # loss to follow-up is the event. Same-time events precede censoring.
            event = not r["event"] if censor else r["event"]
            counts[r["duration"]][0 if event else 1] += 1
        self.times = sorted(counts)
        self.steps = []
        risk, survival, greenwood, events = self.n, 1.0, 0.0, 0
        for t in self.times:
            d, c = counts[t]
            if d:
                survival *= (risk - d) / risk
                events += d
                if risk > d:
                    greenwood += d / (risk * (risk - d))
            self.steps.append((risk, survival, greenwood, events, risk-d-c))
            risk -= d+c

    def survival(self, at, before=False):
        i = (bisect_left if before else bisect_right)(self.times, at) - 1
        return self.steps[i][1] if i >= 0 else 1.0

    def estimate(self, horizon):
        i = bisect_right(self.times, horizon) - 1
        j = bisect_left(self.times, horizon)
        risk = self.steps[j][0] if j < len(self.steps) else 0
        if self.n < MIN_COHORT or risk < MIN_RISK or i < 0:
            return None
        _, s, variance, events, _ = self.steps[i]
        if events < MIN_EVENTS or not 0 < s < 1:
            return None
        # Pointwise 95% log-log Greenwood interval. No extrapolation where
        # support disappears; no artificial interval for all/zero events.
        centre = log(-log(s))
        se = sqrt(variance) / abs(log(s))
        low_s = exp(-exp(centre + 1.96 * se))
        high_s = exp(-exp(centre - 1.96 * se))
        return {"probability": round(1-s, 6), "low": round(1-high_s, 6),
                "high": round(1-low_s, 6), "sample": self.n,
                "at_risk": risk, "events": events}

    def median(self, max_days=90):
        for t, (risk, s, _, events, _) in zip(self.times, self.steps):
            if t > max_days or risk < MIN_RISK:
                return None
            if s <= .5 and events >= MIN_EVENTS:
                return round(t, 1)
        return None


def _norm(value):
    return " ".join(str(value or "").casefold().split())


def cohorts(row):
    """Fixed hierarchy; only known point-in-time predictors can refine a group."""
    f = row["features"]
    a = f["attributes"]
    category, brand, condition = (_norm(a.get(k)) for k in ("category", "brand", "condition"))
    currency, price = f["currency"], f["price_cents"]
    band = None
    if currency == "EUR" and type(price) is int:
        band = bisect_right((1000, 3000, 8000, 15000), price)
    fav, views = f["favourites"], f["views"]
    demand = ("favourites" if fav and fav > 0 else "viewed" if views and views > 0 else
              "no_engagement" if views == 0 and fav == 0 else None)
    if category and band is not None and demand:
        yield ("category_price_engagement", category, band, demand)
    if category and brand and condition:
        yield ("category_brand_condition", category, brand, condition)
    if category and band is not None:
        yield ("category_price", category, band)
    if category and brand:
        yield ("category_brand", category, brand)
    if category and condition:
        yield ("category_condition", category, condition)
    if category:
        yield ("category", category)
    yield ("all",)


def _label(row, horizon):
    if row["event"] and row["duration"] <= horizon:
        return 1
    if row["last_active"] >= horizon:
        return 0
    return None


def _weighted_metrics(labels, predictions, weights):
    total = sum(weights)
    if not total:
        return None
    mean = sum(p*w for p,w in zip(predictions, weights))/total
    observed = sum(y*w for y,w in zip(labels, weights))/total
    brier = sum(w*(p-y)**2 for p,y,w in zip(predictions,labels,weights))/total
    bins = []
    for b in range(5):
        indexes = [i for i,p in enumerate(predictions) if min(4,int(p*5)) == b]
        weight = sum(weights[i] for i in indexes)
        if weight:
            bins.append({"bin": b, "count": len(indexes),
                         "predicted": round(sum(predictions[i]*weights[i] for i in indexes)/weight, 6),
                         "observed": round(sum(labels[i]*weights[i] for i in indexes)/weight, 6)})
    return {"brier": round(brier,6), "predicted": round(mean,6),
            "observed": round(observed,6), "calibration_gap": round(abs(mean-observed),6),
            "calibration": bins}


class SurvivalModel:
    def __init__(self, events, since, end):
        self.since, self.end = since, end
        self.split = since + (end-since)*.7
        self.train, self.validation = split_rows(events, self.split, end)
        self.runs = observation_runs(events, end)
        self.digest = stable_digest([VERSION, iso(since), iso(end), events])
        by_cohort, by_base, held = defaultdict(list), defaultdict(list), defaultdict(list)
        for row in self.train:
            key = _base(row)
            by_base[key].append(row)
            for cohort in cohorts(row):
                by_cohort[(key,cohort)].append(row)
        for row in self.validation:
            held[_base(row)].append(row)
        self.curves = {k:Curve(rows) for k,rows in by_cohort.items() if len(rows) >= MIN_COHORT}
        self.gates = {}
        self.reports = []
        for key in sorted(set(by_base)|set(held)):
            train, val = by_base[key], held[key]
            censor = Curve(train, censor=True)
            metrics = {str(h):self._evaluate(key, train, val, censor, h) for h in HORIZONS}
            global_pass = {h for h,m in metrics.items() if m["global_pass"]}
            strat_pass = {h for h,m in metrics.items() if m["stratified_pass"]}
            # One selected hierarchy per landmark, not one cohort per horizon.
            # This preserves monotone 7/30/90 day predictions.
            comparable = global_pass & strat_pass
            improves = bool(comparable) and all(metrics[h]["stratified"]["brier"] <= metrics[h]["global"]["brier"]
                         for h in comparable) and any(metrics[h]["stratified"]["brier"] + .005 <= metrics[h]["global"]["brier"]
                         for h in comparable)
            use_strat = bool(strat_pass) and global_pass <= strat_pass and (strat_pass > global_pass or improves)
            model = "stratified" if use_strat else "global"
            passed = strat_pass if use_strat else global_pass
            self.gates[key] = (model, passed)
            self.reports.append({"channel":key[0],"landmark":key[1],"train":len(train),
                                 "validation":len(val),"model":model if passed else None,
                                 "validated_horizons":sorted(int(h) for h in passed),"metrics":metrics})

    def _choose(self, row, stratified):
        base = _base(row)
        for cohort in cohorts(row) if stratified else (("all",),):
            curve = self.curves.get((base,cohort))
            if curve and any(curve.estimate(h) is not None for h in HORIZONS):
                return curve, cohort[0]
        return None, None

    def _evaluate(self, key, train, val, censor, horizon):
        train_labels = [y for r in train if (y:=_label(r,horizon)) is not None]
        baseline = (sum(train_labels)+1)/(len(train_labels)+2)
        labels, global_pred, strat_pred, weights = [],[],[],[]
        eligible = sum(_label(r,horizon) is not None for r in val)
        for row in val:
            y = _label(row,horizon)
            if y is None:
                continue
            # IPCW uses reverse KM fitted only to training follow-up. Omit
            # unsupported weights and report the resulting coverage.
            g = censor.survival(row["duration"] if y else horizon, before=True)
            if g < .1:
                continue
            global_curve,_ = self._choose(row,False)
            strat_curve,_ = self._choose(row,True)
            a = global_curve.estimate(horizon) if global_curve else None
            b = strat_curve.estimate(horizon) if strat_curve else None
            if a is None:
                continue
            labels.append(y); weights.append(1/g)
            global_pred.append(a["probability"])
            # A selected fine cohort must have support at the horizon. For
            # evaluation, missing estimates cannot improve the score.
            strat_pred.append(b["probability"] if b else None)
        base_metrics = _weighted_metrics(labels,[baseline]*len(labels),weights)
        global_metrics = _weighted_metrics(labels,global_pred,weights)
        idx = [i for i,p in enumerate(strat_pred) if p is not None]
        strat_metrics = _weighted_metrics([labels[i] for i in idx],[strat_pred[i] for i in idx],[weights[i] for i in idx])
        # Comparison on the same labels; disallow dropping difficult rows to
        # claim improvement. A stricter rule is appropriate at this scale.
        def passed(metrics, ys, count):
            return bool(metrics and base_metrics and count >= MIN_VALIDATION
                        and len(val) and count/len(val) >= .6 and sum(ys) >= MIN_EVENTS
                        and len(ys)-sum(ys) >= MIN_EVENTS and len(train_labels) >= MIN_COHORT
                        and metrics["brier"] <= base_metrics["brier"]+.01
                        and metrics["calibration_gap"] <= .15)
        global_pass = passed(global_metrics,labels,len(labels))
        strat_pass = len(idx)==len(labels) and passed(strat_metrics,labels,len(labels))
        return {"eligible":eligible,"censored":len(val)-eligible,"scored":len(labels),
                "stratified_scored":len(idx),"positives":sum(labels),"baseline":base_metrics,
                "global":global_metrics,"stratified":strat_metrics,
                "global_pass":global_pass,"stratified_pass":strat_pass}

    def predict(self, listing_id):
        episodes = self.runs.get(str(listing_id),[])
        if not episodes or episodes[-1][2]!="last_active_observation":
            return {"status":"no_continuous_active_history"}
        active,_,_ = episodes[-1]
        point = active[-1]
        age = _days(_at(active[0]), _at(point))
        row = _row(point, active, None, "last_active_observation", age)
        base = {"observed_at":point["at"],"observed_age_days":round(age,1),
                "landmark":row["landmark"],"probabilities":{}}
        if self.end-_at(point)>MAX_LIVE_STALENESS:
            return {**base,"status":"stale_observation"}
        model,passed = self.gates.get(_base(row),("global",set()))
        if not passed:
            return {**base,"status":"insufficient_validation"}
        curve,cohort = self._choose(row,model=="stratified")
        if not curve:
            return {**base,"status":"insufficient_cohort"}
        estimates = {str(h):curve.estimate(h) for h in HORIZONS if str(h) in passed}
        estimates = {h:e for h,e in estimates.items() if e is not None}
        return {**base,"status":"estimated" if estimates else "insufficient_cohort",
                "model":model,"cohort":cohort,"probabilities":estimates,
                "median_days":curve.median() if "90" in estimates else None}

    def initial_observation_scenario(self, features):
        """Conditional forecast for a comparable first active observation.

        This does not predict publication-to-sale time or the outcome of an
        unlisted purchase. Features must describe the proposed listing.
        """
        row={"landmark":0,"features":features}
        method,passed=self.gates.get(_base(row),("global",set()))
        if "90" not in passed:
            return None
        curve,cohort=self._choose(row,method=="stratified")
        p=curve.estimate(90) if curve else None
        return {**p,"cohort":cohort,"method":method,"median_days":curve.median()} if p else None

    def report(self):
        if hasattr(self,"registry_report"):
            return self.registry_report
        return {"version":VERSION,"since":iso(self.since),"as_of":iso(self.end),
                "split_at":iso(self.split),"event_digest":self.digest,
                "train":len(self.train),"validation":len(self.validation),
                "train_events":sum(r["event"] for r in self.train),
                "train_censored":sum(not r["event"] for r in self.train),
                "validation_events":sum(r["event"] for r in self.validation),
                "groups":self.reports,
                "target":"detected_sold_status_from_active_observation",
                "max_gap_days":MAX_FOLLOWUP_GAP.days,"max_live_staleness_days":MAX_LIVE_STALENESS.days}
