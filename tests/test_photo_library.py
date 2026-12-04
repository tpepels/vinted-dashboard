"""Photo-library ownership, edits, atomic assignment and real local processing."""
import io
import json
import shutil
import zipfile

import pytest
from fastapi.testclient import TestClient
from PIL import Image, ImageDraw, ImageFont
from app import db, entry, models, photo_library as library, vestiaire
from app.reseller_models import RestorationPhoto
from sqlalchemy import select

BASE="/api/app/reseller"


def picture(color="red",size=(100,80),captured=None):
    image=Image.new("RGB",size,color)
    ImageDraw.Draw(image).rectangle((10,10,40,40),fill="white")
    out=io.BytesIO()
    exif=image.getexif()
    if captured:
        exif[36867]=captured
    image.save(out,"JPEG",exif=exif)
    return out.getvalue()


def setup_client(email):
    client=TestClient(entry.app)
    response=client.post("/api/auth/register",json={"email":email,
        "password":"a-long-test-password","workspace_name":email})
    assert response.status_code==200,response.text
    return client,{"X-CSRF-Token":response.json()["csrf_token"]}


def stock(client,headers,sku,category="book"):
    response=client.post("/api/app/inventory",headers=headers,json={
        "sku":sku,"title":sku,"category":category,"quantity":1,"currency":"EUR"})
    assert response.status_code==200,response.text
    return response.json()["item"]["id"]


def files(*blobs):
    return [("photos",(f"{i:02d}.jpg",blob,"image/jpeg")) for i,blob in enumerate(blobs)]


def path(item):
    return BASE+"/items/"+item+"/listing-photos"


def test_processing_and_conservative_groups():
    red,at=library.prepare(picture("red",captured="2026:12:01 10:00:00"))
    blue,at2=library.prepare(picture("blue",captured="2026:12:01 10:03:00"))
    r,b=library.analyze(red,at),library.analyze(blue,at2)
    assert r["width"]==100 and r["height"]==80
    assert len(r["embedding"])==104
    assert library.similarity(r["embedding"],r["embedding"])==1
    assert library.similarity(r["embedding"],b["embedding"])<.99
    assert r["sha256"]==library.digest(red)
    assert library.group_photos([r,r,b])==[
        {"indices":[0,1],"reason":"First photo"},
        {"indices":[2],"reason":"Capture-time break"}]
    assert len(library.group_photos([r,{**b,"capture_time_local":None}]))==2
    assert library.valid_isbn("978-0-306-40615-7")=="9780306406157"
    assert library.valid_isbn("9780306406158") is None
    assert library.suggest_category({"isbn":["9780306406157"]},[])["category"]=="book"
    assert library.suggest_category({},[{"score":1,"confirmed":False,"category":"bag"}]) is None
    assert library.suggest_category({},[{"score":1,"confirmed":True,"category":"bag"}]*2)["category"]=="bag"
    edited=library.edit(red,90,(0,0,50,100))
    with Image.open(io.BytesIO(edited)) as image:
        assert image.size==(40,100)
    with pytest.raises(ValueError):
        library.edit(red,crop=(90,90,20,20))


def test_listing_photos_and_defects_share_storage(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check",lambda *a,**k:None)
    owner,h=setup_client("photo-owner@example.test")
    other,oh=setup_client("photo-other@example.test")
    item=stock(owner,h,"bag-one","bag")
    foreign=stock(other,oh,"foreign-bag","bag")
    red,blue=picture("red"),picture("blue")
    p=path(item)
    result=owner.post(p,headers=h,files=files(red,blue,red))
    assert result.status_code==200,result.text
    data=result.json()
    assert data["added"]==2 and data["duplicates"]==1
    a,b=data["photos"]
    assert owner.get(a["url"]).status_code==200
    assert other.get(a["url"]).status_code==404
    assert other.get(p).status_code==404
    assert other.post(p,headers=oh,files=files(red)).status_code==404
    assert owner.post(path(foreign),headers=h,files=files(red)).status_code==404
    assert owner.post(p,headers=h,files=files(b"not an image")).status_code==422
    assert len(owner.get(p).json()["photos"])==2
    defect=owner.post(BASE+"/items/"+item+"/photos",headers=h,
        files={"photo":("defect.jpg",red,"image/jpeg")},data={"label":"Scratch","phase":"before"})
    assert defect.status_code==200,defect.text
    details=owner.get(BASE+"/items/"+item).json()
    assert len(details["photos"])==1 and details["photos"][0]["phase"]=="before"
    assert len(details["listing_photos"])==2
    result=owner.put(p+"/order",headers=h,json={"ids":[b["id"],a["id"]]})
    assert result.status_code==200,result.text
    assert [r["id"] for r in result.json()["photos"]]==[b["id"],a["id"]]
    assert owner.put(p+"/order",headers=h,json={"ids":[a["id"],a["id"]]}).status_code==409
    assert owner.put(p+"/order",headers=h,json={"ids":[a["id"],defect.json()["id"]]}).status_code==409
    original=owner.get(a["url"]).content
    edit_url=p+"/"+a["id"]+"/edit"
    edited=owner.put(edit_url,headers=h,json={"rotation":90,"crop":[0,0,50,100],"sha256":a["sha256"]})
    assert edited.status_code==200,edited.text
    changed=edited.json()
    assert changed["width"]==40 and changed["height"]==100
    assert changed["sha256"]!=a["sha256"]
    assert owner.put(edit_url,headers=h,json={"rotation":90,"sha256":a["sha256"]}).status_code==409
    restored=owner.put(edit_url,headers=h,json={"reset":True,"sha256":changed["sha256"]})
    assert restored.status_code==200,restored.text
    assert owner.get(restored.json()["url"]).content==original
    assert owner.put(p+"/"+defect.json()["id"]+"/edit",headers=h,json={"rotation":90,"sha256":a["sha256"]}).status_code==404
    downloaded=owner.get(p+".zip")
    assert downloaded.status_code==200
    with zipfile.ZipFile(io.BytesIO(downloaded.content)) as archive:
        assert archive.namelist()==["01.jpg","02.jpg"]
        assert archive.read("01.jpg")==owner.get(b["url"]).content
        assert archive.read("02.jpg")==original
    monkeypatch.setattr(library,"read_text",lambda blob:{"status":"complete","text":"book evidence","isbn":["9780306406157"]})
    analysis=owner.post(p+"/"+a["id"]+"/analyze",headers=h)
    assert analysis.status_code==200,analysis.text
    assert analysis.json()["ocr"]["isbn"]==["9780306406157"]
    similar=owner.get(p+"/"+a["id"]+"/similar").json()
    assert similar["suggestion"]["category"]=="book"
    assert owner.get(BASE+"/items/"+item).json()["item"]["category"]=="bag"
    assert other.post(p+"/"+a["id"]+"/analyze",headers=oh).status_code==404
    assert owner.delete(BASE+"/records/"+a["id"],headers=h).status_code==200
    assert owner.get(a["url"]).status_code==404


def test_batch_group_assignment_atomicity(monkeypatch):
    monkeypatch.setattr("app.product_api.rate_limiter.check",lambda *a,**k:None)
    owner,h=setup_client("photo-batch-owner@example.test")
    other,oh=setup_client("photo-batch-foreign@example.test")
    one=stock(owner,h,"one")
    two=stock(owner,h,"two")
    foreign=stock(other,oh,"foreign")
    red=picture("red",captured="2026:12:01 10:00:00")
    blue=picture("blue",captured="2026:12:01 10:03:00")
    preview=owner.post(BASE+"/photo-import/preview",headers=h,files=files(red,blue))
    assert preview.status_code==200,preview.text
    data=preview.json()
    assert [g["indices"] for g in data["groups"]]==[[0],[1]]
    assert data["files"][0]["thumbnail"].startswith("data:image/jpeg;base64,")
    def apply(ids,blobs=(red,blue),digest=data["digest"]):
        return owner.post(BASE+"/photo-import/apply",headers=h,files=files(*blobs),
            data={"assignment":json.dumps({"digest":digest,"items":ids})})
    assert apply([one,foreign]).status_code==404
    assert owner.get(path(one)).json()["photos"]==[]
    assert apply([one,two],(blue,red)).status_code==409
    assert apply([one,two],digest="a"*64).status_code==409
    assert apply([None,None]).status_code==422
    result=apply([one,two])
    assert result.status_code==200,result.text
    assert result.json()=={"added":2,"duplicates":0,"skipped":0,"items":2}
    assert apply([one,None]).json()=={"added":0,"duplicates":1,"skipped":1,"items":1}
    matches=owner.get(path(one)+"/"+owner.get(path(one)).json()["photos"][0]["id"]+"/similar").json()
    assert matches["indexed_photos"]==1
    assert matches["matches"][0]["item_id"]==two


def test_vestiaire_local_export_never_fetches_remote(monkeypatch):
    monkeypatch.setattr(vestiaire,"_photo",lambda url:pytest.fail("Unexpected remote image fetch"))
    a,b=picture("red"),picture("blue")
    data,count,total=vestiaire.export_zip({"title":"Bag","image_urls":["https://example.invalid/photo"]},[a,b])
    assert (count,total)==(2,2)
    with zipfile.ZipFile(io.BytesIO(data)) as archive:
        assert archive.read("photos/01.jpg")==a
        assert archive.read("photos/02.jpg")==b
        assert json.loads(archive.read("listing.json"))["photo_source"]=="local_stock_library"


@pytest.mark.skipif(not shutil.which("tesseract"),reason="Local OCR engine not installed")
def test_real_local_ocr():
    # The actual OCR engine must read a sufficiently large, high-contrast ISBN.
    image=Image.new("RGB",(900,240),"white")
    try:
        font=ImageFont.truetype("DejaVuSans.ttf",64)
    except OSError:
        font=ImageFont.load_default(size=64)
    ImageDraw.Draw(image).text((40,60),"9780306406157",fill="black",font=font)
    result=library.read_text(library.jpeg(image))
    assert result["status"]=="complete",result
    assert "9780306406157" in result["isbn"],result


def test_real_local_onnx_inference_and_explicit_fallback(tmp_path,monkeypatch):
    # A small deterministic ONNX graph exercises the real inference runtime
    # without downloading proprietary or pretrained weights during CI.
    onnx=pytest.importorskip("onnx")
    pytest.importorskip("onnxruntime")
    import numpy as np
    from onnx import TensorProto, helper, numpy_helper
    from app import photo_embeddings

    path=tmp_path/"features.onnx"
    monkeypatch.setenv("PHOTO_EMBEDDING_MODEL",str(path))
    monkeypatch.setenv("PHOTO_EMBEDDING_DEVICE","cpu")
    image=Image.new("RGB",(100,80),"red")
    assert photo_embeddings.embedding(image)=={"status":"not_configured"}
    assert photo_embeddings.preprocess(image).shape==(1,3,224,224)
    weight=np.tile(np.eye(3,dtype=np.float32),(1,171))[:,:512]
    graph=helper.make_graph([
        helper.make_node("GlobalAveragePool",["image"],["mean"]),
        helper.make_node("Flatten",["mean"],["flat"],axis=1),
        helper.make_node("MatMul",["flat","weight"],["embedding"]),
    ],"test-feature-contract",[
        helper.make_tensor_value_info("image",TensorProto.FLOAT,[1,3,224,224])
    ],[helper.make_tensor_value_info("embedding",TensorProto.FLOAT,[1,512])],
        [numpy_helper.from_array(weight,name="weight")])
    model=helper.make_model(graph,opset_imports=[helper.make_opsetid("",17)],ir_version=8)
    onnx.save(model,path)
    a=photo_embeddings.embedding(image)
    b=photo_embeddings.embedding(Image.new("RGB",(100,80),"blue"))
    assert a["status"]==b["status"]=="complete"
    assert a["version"]==b["version"]
    assert a["provider"]=="CPUExecutionProvider"
    assert len(a["vector"])==512
    assert library.similarity(a["vector"],a["vector"],512)==1
    assert library.similarity(a["vector"],b["vector"],512)<.99
    path.write_bytes(b"invalid model")
    assert photo_embeddings.embedding(image)=={"status":"unavailable"}
    # A failed neural model must not disable the CPU image descriptor.
    data=library.analyze(library.jpeg(image))
    assert len(data["embedding"])==104 and data["semantic"]["status"]=="unavailable"


def test_background_photo_index_uses_workspace_queue(monkeypatch):
    from app import photo_index, worker
    from app.product_models import BackgroundJob
    from uuid import UUID
    monkeypatch.setattr("app.product_api.rate_limiter.check",lambda *a,**k:None)
    monkeypatch.setattr("app.photo_embeddings.model_info",lambda:{"status":"not_configured"})
    monkeypatch.setattr("app.photo_index.shutil.which",lambda _: "/usr/bin/tesseract")
    monkeypatch.setattr(library,"read_text",lambda blob:{"status":"complete","text":"book","isbn":["9780306406157"]})
    owner,h=setup_client("photo-index-owner@example.test")
    other,oh=setup_client("photo-index-other@example.test")
    item=stock(owner,h,"index-stock")
    foreign=stock(other,oh,"index-foreign")
    assert owner.post(path(item),headers=h,files=files(picture())).status_code==200
    assert other.post(path(foreign),headers=oh,files=files(picture())).status_code==200
    before=owner.get(BASE+"/photo-index").json()
    assert before["total"]==1 and before["ocr_indexed"]==0
    job=owner.post(BASE+"/photo-index/rebuild",headers=h,json={"include_ocr":False}).json()
    again=owner.post(BASE+"/photo-index/rebuild",headers=h,json={"include_ocr":True}).json()
    assert job["job_id"]==again["job_id"] and job["status"]=="queued"
    assert other.get(BASE+"/photo-index").json()["job"] is None
    with db.session_scope() as session:
        queued=session.get(BackgroundJob,UUID(job["job_id"]))
        assert queued.payload["ocr"] is True
        ws=str(queued.workspace_id)
    result=worker.handle({"job_type":"photo_reindex","workspace_id":ws,"payload":{"ocr":True}})
    assert result["updated"]==1
    assert owner.get(BASE+"/photo-index").json()["ocr_indexed"]==1
    assert other.get(BASE+"/photo-index").json()["ocr_indexed"]==0
    assert owner.get(path(item)).json()["photos"][0]["ocr"]["isbn"]==["9780306406157"]
    assert photo_index.rebuild(UUID(ws),include_ocr=True)["updated"]==0
