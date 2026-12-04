"""Fixed visual-reference rules, validation isolation and photo-label lifecycle."""
from copy import deepcopy
import pytest
from app import photo_recognition as recognition, photo_library as library
from test_photo_library import setup_client, stock, files, picture, path, BASE


def data(item, label, axis, index, *, digest=None, defect="scratch"):
    vector = [0.] * 512
    vector[axis] = 1.
    sha = digest or f"{item}-{index}"
    return {"sha256": sha, "semantic": {"status": "complete", "version": "test-version", "vector": vector},
            "reviewed_reference": {"sha256": sha, "brand": "Brand", "model": label, "defect": defect}}


def corpus():
    return [(f"{axis}-{i}", f"stock-{axis}-{i}",
             data(f"stock-{axis}-{i}", f"Model {axis}", axis, i,
                  defect="scratch" if axis == 0 else "stain"))
            for axis in (0, 1) for i in range(7)]


def test_gated_reference_matches_and_abstention():
    rows = corpus()
    query = data("query", "Unlabelled", 0, 1)
    query.pop("reviewed_reference")
    identity = recognition.evaluate(rows, "query", query, "identity")
    assert identity["status"] == "suggested"
    assert identity["suggestion"]["label"] == {"brand": "Brand", "model": "Model 0"}
    assert identity["suggestion"]["support"] == 7
    assert all(v["accepted"] and v["precision"] == 1 for v in identity["validation"])
    assert recognition.evaluate(rows, "query", query, "defect")["suggestion"]["label"]["defect"] == "scratch"
    assert recognition.evaluate(rows[:3] + rows[7:10], "query", query, "identity")["suggestion"] is None
    query["semantic"]["version"] = "different-model"
    assert recognition.evaluate(rows, "query", query, "identity")["suggestion"] is None
    query["semantic"]["status"] = "unavailable"
    assert recognition.evaluate(rows, "query", query, "identity")["status"] == "model_unavailable"


def test_stock_duplicate_conflict_and_digest_isolation():
    rows = corpus()
    rows.append(("repeat", rows[0][1], deepcopy(rows[0][2])))
    result = recognition.evaluate(rows, rows[0][1], rows[0][2], "identity")
    assert result["references"] == 13
    duplicate = deepcopy(rows[1][2])
    rows.append(("duplicate", "other-stock", duplicate))
    result = recognition.evaluate(rows, "query", data("query", "X", 0, 0), "identity")
    assert result["references"] == 13  # two cross-stock copies excluded, repeat collapsed
    conflict = data(rows[2][1], "Different model", 0, 1)
    rows.append(("conflict", rows[2][1], conflict))
    result = recognition.evaluate(rows, "query", data("query", "X", 0, 0), "identity")
    assert result["references"] == 12
    assert recognition.retain_reference(rows[0][2], {"sha256": "changed"}) == {"sha256": "changed"}


def test_reference_api_review_isolation_reanalysis_and_edit(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check", lambda *a, **k: None)
    monkeypatch.setattr(library.photo_embeddings, "embedding", lambda image: {
        "status": "complete", "version": "test-version", "vector": [1.] + [0.] * 511})
    monkeypatch.setattr(library, "read_text", lambda blob: {"status": "complete", "text": "", "isbn": []})
    owner, headers = setup_client("recognition-owner@example.test")
    foreign, foreign_headers = setup_client("recognition-other@example.test")
    bag = stock(owner, headers, "recognition-bag", "bag")
    photo = owner.post(path(bag), headers=headers, files=files(picture())).json()["photos"][0]
    base = BASE + "/items/" + bag + "/photos/" + photo["id"]
    payload = {"sha256": photo["sha256"], "brand": "Brand", "model": "Model", "defect": "scratch", "confirm": True}
    assert owner.put(base+"/reference", headers=headers, json={**payload, "confirm": False}).status_code == 422
    assert owner.put(base+"/reference", headers=headers, json={**payload, "model": ""}).status_code == 422
    assert foreign.put(base+"/reference", headers=foreign_headers, json=payload).status_code == 404
    assert foreign.get(base+"/recognition").status_code == 404
    assert owner.put(base+"/reference", headers=headers, json=payload).status_code == 200
    assert owner.get(base+"/recognition").json()["reference"]["model"] == "Model"
    assert owner.put(base+"/reference", headers=headers, json=payload).status_code == 409
    assert owner.post(base+"/recognition/prepare", headers=headers).status_code == 200
    assert owner.post(path(bag)+"/"+photo["id"]+"/analyze", headers=headers).status_code == 200
    result = owner.get(base+"/recognition").json()
    assert result["reference"]["defect"] == "scratch" and result["identity"]["suggestion"] is None
    assert owner.put(path(bag)+"/"+photo["id"]+"/edit", headers=headers,
                     json={"sha256": photo["sha256"], "rotation": 90}).status_code == 200
    assert owner.get(base+"/recognition").json()["reference"] == {}
    assert owner.put(base+"/reference", headers=headers, json=payload).status_code == 409
    repair = owner.post(BASE+"/items/"+bag+"/photos", headers=headers,
                        files={"photo": ("defect.jpg", picture("blue"), "image/jpeg")},
                        data={"phase": "before", "label": "Scratch"})
    assert repair.status_code == 200, repair.text
    repair_base = BASE+"/items/"+bag+"/photos/"+repair.json()["id"]
    prepared = owner.post(repair_base+"/recognition/prepare", headers=headers)
    assert prepared.status_code == 200, prepared.text
    assert owner.put(repair_base+"/reference", headers=headers,
                     json={**payload, "sha256": prepared.json()["sha256"]}).status_code == 200
    ref = owner.get(repair_base+"/recognition").json()["reference"]
    assert ref["defect"] == "scratch"
    from app import photo_index, db
    from app.reseller_models import RestorationPhoto
    from uuid import UUID
    with db.session_scope() as session:
        ws = session.get(RestorationPhoto, UUID(repair.json()["id"])).workspace_id
    monkeypatch.setattr(library.photo_embeddings, "model_info", lambda: {
        "status": "complete", "version": "new-version"})
    monkeypatch.setattr(library.photo_embeddings, "embedding", lambda image: {
        "status": "complete", "version": "new-version", "vector": [1.] + [0.] * 511})
    assert photo_index.rebuild(ws)["updated"] == 2
    coverage = owner.get(BASE+"/photo-index").json()
    assert coverage["repair_total"] == 1 and coverage["semantic_indexed"] == 2
    assert owner.get(repair_base+"/recognition").json()["reference"] == ref
    assert owner.put(repair_base+"/reference", headers=headers, json={
        "sha256": prepared.json()["sha256"], "reviewed_at": ref["reviewed_at"], "confirm": True}).status_code == 200
    assert owner.get(repair_base+"/recognition").json()["reference"] == {}
