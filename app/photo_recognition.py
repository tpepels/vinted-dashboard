"""Workspace-local, seller-labelled visual reference recognition.

The same physical stock item and exact duplicate images never cross the
validation/reference boundary. ResNet embeddings are compared only within
the same version. No model or defect claim is applied to inventory.
"""
from collections import Counter, defaultdict
import math
import unicodedata

DEFECTS = ("scratch", "stain", "discoloration", "edge_wear", "handle_wear",
           "hardware_wear", "tear", "peeling", "no_visible_defect", "other")
REFERENCE_KEY = "reviewed_reference"
MAX_REFERENCES = 600
MIN_SIMILARITY = .85
MIN_MARGIN = .025
MIN_CLASS_REFERENCES = 3
MIN_VALIDATION_PREDICTIONS = 5


def reference(data):
    data = data or {}
    value = data.get(REFERENCE_KEY)
    if isinstance(value, dict) and value.get("sha256") == data.get("sha256"):
        return value
    return {}


def retain_reference(current, updated):
    """Only keep labels when the exact prepared image has not changed."""
    label = reference(current)
    if label and label.get("sha256") == updated.get("sha256"):
        updated[REFERENCE_KEY] = label
    return updated


def normalized(value):
    return " ".join(unicodedata.normalize("NFKC", value).casefold().split())


def vector(data, version):
    import numpy as np
    semantic = (data or {}).get("semantic") or {}
    v = semantic.get("vector")
    if (not version or semantic.get("version") != version or
            semantic.get("status") != "complete" or not isinstance(v, list) or len(v) != 512):
        return None
    if not all(type(x) in (float, int) and math.isfinite(x) for x in v):
        return None
    a = np.asarray(v, dtype=np.float64)
    norm = np.linalg.norm(a)
    return a / norm if math.isfinite(norm) and norm > 0 else None


def _samples(rows, version, kind):
    """One deterministic example per stock/label; remove conflicting identities."""
    samples, identities, digest_items = [], defaultdict(set), defaultdict(set)
    for photo_id, item_id, data in rows:
        data = data or {}
        digest = data.get("sha256")
        if digest:
            digest_items[digest].add(str(item_id))
        review = reference(data)
        if not review:
            continue
        if kind == "identity":
            brand, model = review.get("brand"), review.get("model")
            if not isinstance(brand, str) or not isinstance(model, str) or not brand.strip() or not model.strip():
                continue
            key = (normalized(brand), normalized(model))
            label = {"brand": brand, "model": model}
            identities[str(item_id)].add(key)
        else:
            defect = review.get("defect")
            if defect not in DEFECTS:
                continue
            key, label = (defect,), {"defect": defect}
        v = vector(data, version)
        if v is not None and digest:
            samples.append({"photo_id": str(photo_id), "item_id": str(item_id),
                            "digest": digest, "key": key, "label": label, "vector": v})
    unique = {}
    for sample in sorted(samples, key=lambda x: x["photo_id"]):
        item, key = sample["item_id"], sample["key"]
        if len(digest_items[sample["digest"]]) > 1 or (kind == "identity" and len(identities[item]) > 1):
            continue
        unique.setdefault((item, key), sample)
    if len(unique) > MAX_REFERENCES:
        raise ValueError(f"Recognition exceeds {MAX_REFERENCES} independent stock/label references")
    return list(unique.values())


def _classify(samples, scores, excluded_item, excluded_digest):
    counts, nearest = defaultdict(set), {}
    for s, score in zip(samples, scores):
        if s["item_id"] == excluded_item or s["digest"] == excluded_digest:
            continue
        counts[s["key"]].add(s["item_id"])
        old = nearest.get(s["item_id"])
        if old is None or score > old[0]:
            nearest[s["item_id"]] = (float(score), s)
    ranked = sorted(nearest.values(), key=lambda x: (-x[0], x[1]["photo_id"]))
    if len(ranked) < 3:
        return None
    score, best = ranked[0]
    key = best["key"]
    # Two distinct agreeing nearest items; an independently represented rival
    # class and a fixed margin. Unrepresented labels remain unknown.
    if (score < MIN_SIMILARITY or ranked[1][0] < MIN_SIMILARITY or
            ranked[1][1]["key"] != key or len(counts[key]) < MIN_CLASS_REFERENCES):
        return None
    rivals = [float(v) for s, v in zip(samples, scores)
              if s["item_id"] != excluded_item and s["digest"] != excluded_digest
              and s["key"] != key]
    if not rivals or score - max(rivals) < MIN_MARGIN:
        return None
    return {"key": key, "label": best["label"], "similarity": round(score, 5),
            "margin": round(score-max(rivals), 5), "support": len(counts[key]),
            "evidence": [{"photo_id": s["photo_id"], "item_id": s["item_id"],
                          "similarity": round(v, 5)} for v, s in ranked[:2]]}


def evaluate(rows, source_item, source, kind):
    import numpy as np
    version = ((source or {}).get("semantic") or {}).get("version")
    target = vector(source, version)
    if target is None:
        return {"status": "model_unavailable", "references": 0, "validation": [], "suggestion": None}
    samples = _samples(rows, version, kind)
    # The target stock and same prepared image are excluded even from
    # validation; otherwise its reviewed labels could influence its own gate.
    samples = [s for s in samples if s["item_id"] != str(source_item) and s["digest"] != source.get("sha256")]
    if not samples:
        return {"status": "insufficient_references", "references": 0, "validation": [], "suggestion": None}
    vectors = np.stack([s["vector"] for s in samples])
    matrix = vectors @ vectors.T
    truth, predicted, correct = defaultdict(set), defaultdict(set), defaultdict(set)
    for i, sample in enumerate(samples):
        truth[sample["key"]].add(sample["item_id"])
        prediction = _classify(samples, matrix[i], sample["item_id"], sample["digest"])
        if prediction:
            key = prediction["key"]
            predicted[key].add(sample["item_id"])
            if key == sample["key"]:
                correct[key].add(sample["item_id"])
    # A stock with conflicting predictions for a defect can contribute only
    # once per class. Any incorrect prediction for that class on the stock
    # prevents counting that stock as a correct validation outcome.
    if kind == "defect":
        incorrect = defaultdict(set)
        for i, sample in enumerate(samples):
            prediction = _classify(samples, matrix[i], sample["item_id"], sample["digest"])
            if prediction and prediction["key"] != sample["key"]:
                incorrect[prediction["key"]].add(sample["item_id"])
        for key in correct:
            correct[key] -= incorrect[key]
    validation, gates = [], set()
    for key in sorted(truth):
        n, p, c = len(truth[key]), len(predicted[key]), len(correct[key])
        precision, recall = c / p if p else 0, c / n
        accepted = p >= MIN_VALIDATION_PREDICTIONS and precision >= .8 and recall >= .5
        if accepted:
            gates.add(key)
        validation.append({"label": next(s["label"] for s in samples if s["key"] == key),
                           "stock": n, "predicted_stock": p, "correct_stock": c,
                           "precision": round(precision, 4), "recall": round(recall, 4), "accepted": accepted})
    prediction = _classify(samples, vectors @ target, str(source_item), source.get("sha256"))
    if prediction and prediction["key"] in gates:
        prediction.pop("key")
        status = "suggested"
    else:
        prediction = None
        status = "no_reliable_match" if gates else "insufficient_validation"
    return {"status": status, "references": len(samples), "validation": validation,
            "suggestion": prediction, "embedding_version": version}
