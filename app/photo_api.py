"""Item photo-library API. Shared storage with repair photos, explicit role.

All writes use the same workspace lock as reseller mutations. Images are
local, bounded and normalized; no remote fetching or external inference.
"""
from __future__ import annotations

import base64
import io
import json
import uuid
import zipfile
from datetime import datetime, timezone
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field, StrictInt, model_validator
from sqlalchemy import select, update
from PIL import Image, UnidentifiedImageError
from starlette.concurrency import run_in_threadpool

from app import db, models, photo_library as library, photo_index, photo_recognition
from app.auth import RequestContext, require_context, require_write_context
from app.reseller_models import RestorationPhoto
from app.reseller_repository import lock_workspace as _lock

router = APIRouter(prefix="/api/app/reseller")
Photo = RestorationPhoto


def _now():
    return datetime.now(timezone.utc)


def _item(session, ws, item_id):
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != ws:
        raise HTTPException(404, "Stock item not found")
    return item


def _photos(session, ws, item_id):
    _item(session, ws, item_id)
    return list(session.scalars(select(Photo).where(Photo.workspace_id == ws,
                                                    Photo.item_id == item_id,
                                                    Photo.phase == "listing")
                                .order_by(Photo.position, Photo.created_at, Photo.id)))


def _photo(session, ws, item_id, photo_id):
    _item(session, ws, item_id)
    row = session.get(Photo, photo_id)
    if row is None or row.workspace_id != ws or row.item_id != item_id or row.phase != "listing":
        raise HTTPException(404, "Listing photo not found")
    return row


def photo_summary(row):
    data = row.analysis or {}
    return {"id": str(row.id), "label": row.label, "position": row.position,
            "width": data.get("width"), "height": data.get("height"),
            "sha256": data.get("sha256"), "capture_time_local": data.get("capture_time_local"),
            "quality": data.get("quality"), "embedding_version": data.get("embedding_version"),
            "ocr": data.get("ocr"), "barcode_isbn": data.get("barcode_isbn",[]),
            "semantic_status": (data.get("semantic") or {}).get("status","not_configured"),
            "semantic_version": (data.get("semantic") or {}).get("version"),
            "url": f"/api/app/reseller/photos/{row.id}?v={data.get('sha256','')}"}


def list_photo_summaries(session, ws, item_id):
    return [photo_summary(row) for row in _photos(session, ws, item_id)]


@router.get("/items/{item_id}/listing-photos")
def listing_photos(item_id: uuid.UUID, context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        return {"photos": list_photo_summaries(session, context.workspace.id, item_id)}


def _prepare_blob(blob, include_semantic):
    image, captured = library.prepare(blob)
    return image, library.analyze(image, captured, include_semantic=include_semantic)


async def _prepare_uploads(photos, *, include_semantic=True):
    if not 1 <= len(photos) <= library.MAX_PHOTOS:
        raise HTTPException(422, "Select 1–30 photos")
    prepared = []
    total = 0
    for upload in photos:
        blob = await upload.read(library.MAX_UPLOAD + 1)
        total += len(blob)
        if len(blob) > library.MAX_UPLOAD or total > library.MAX_BATCH_BYTES:
            raise HTTPException(413, "Maximum 8 MB per photo and 64 MB per batch")
        try:
            image, data = await run_in_threadpool(_prepare_blob, blob, include_semantic)
        except (ValueError, OSError, Image.DecompressionBombError, UnidentifiedImageError) as exc:
            raise HTTPException(422, "Invalid or unsupported still image") from exc
        # The filename is only a display label; never a filesystem path.
        name = (upload.filename or "Photo").replace("\\","/").rsplit("/",1)[-1][:200]
        prepared.append((image, data, name))
    return prepared


def _store_prepared(session, ws, item_id, prepared):
    existing = _photos(session, ws, item_id)
    seen = {row.analysis.get("sha256") for row in existing if row.analysis}
    unique = []
    for image, data, name in prepared:
        if data["sha256"] not in seen:
            unique.append((image, data, name))
            seen.add(data["sha256"])
    if len(existing) + len(unique) > library.MAX_PHOTOS:
        raise HTTPException(422, "Maximum 30 listing photos per item")
    position = max((row.position for row in existing), default=-1) + 1
    for offset, (image, data, name) in enumerate(unique):
        session.add(Photo(workspace_id=ws, item_id=item_id, phase="listing",
                          image=image, label=name, position=position+offset, analysis=data))
    session.flush()
    return len(unique), len(prepared)-len(unique)


@router.post("/items/{item_id}/listing-photos")
async def upload_listing_photos(item_id: uuid.UUID, photos: Annotated[list[UploadFile], File()],
                                context: RequestContext = Depends(require_write_context)):
    ws = context.workspace.id
    with db.session_scope() as session:
        _item(session, ws, item_id)
    prepared = await _prepare_uploads(photos)
    with db.session_scope() as session:
        _lock(session, ws)
        added, duplicates = _store_prepared(session, ws, item_id, prepared)
        return {"photos": list_photo_summaries(session, ws, item_id),
                "added": added, "duplicates": duplicates}


def _batch_digest(prepared):
    return library.digest(json.dumps([(data["sha256"],name) for _,data,name in prepared],
                                     ensure_ascii=False,separators=(",",":")).encode())


@router.post("/photo-import/preview")
async def preview_import(photos: Annotated[list[UploadFile], File()],
                         context: RequestContext = Depends(require_write_context)):
    prepared=await _prepare_uploads(photos,include_semantic=False)
    groups=library.group_photos([data for _,data,_ in prepared])
    files=[]
    for index,(image,data,name) in enumerate(prepared):
        with Image.open(io.BytesIO(image)) as thumb:
            thumb.thumbnail((120,120))
            preview=base64.b64encode(library.jpeg(thumb)).decode()
        files.append({"index":index,"label":name,"capture_time_local":data.get("capture_time_local"),
                      "thumbnail":"data:image/jpeg;base64,"+preview})
    return {"digest":_batch_digest(prepared),"groups":groups,"files":files}


class BatchAssignment(BaseModel):
    digest: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    items: Annotated[list[uuid.UUID | None], Field(min_length=1,max_length=library.MAX_PHOTOS)]


@router.post("/photo-import/apply")
async def apply_import(photos: Annotated[list[UploadFile], File()],
                       assignment: Annotated[str, Form(max_length=10000)],
                       context: RequestContext = Depends(require_write_context)):
    try:
        payload=BatchAssignment.model_validate_json(assignment)
    except ValueError as exc:
        raise HTTPException(422,"Invalid photo assignments") from exc
    prepared=await _prepare_uploads(photos)
    if payload.digest!=_batch_digest(prepared) or len(payload.items)!=len(prepared):
        raise HTTPException(409,"The selected files changed. Preview the batch again.")
    if not any(payload.items):
        raise HTTPException(422,"Assign at least one photo to stock")
    groups={}
    for identifier,photo in zip(payload.items,prepared):
        if identifier is not None:
            groups.setdefault(identifier,[]).append(photo)
    ws=context.workspace.id
    with db.session_scope() as session:
        _lock(session,ws)
        # Verify every assignment before writing. Capacity errors roll back the
        # whole batch, including previously accepted groups.
        for item_id in groups:
            _item(session,ws,item_id)
        added=duplicates=0
        for item_id,values in groups.items():
            n,d=_store_prepared(session,ws,item_id,values)
            added+=n
            duplicates+=d
        return {"added":added,"duplicates":duplicates,"skipped":payload.items.count(None),
                "items":len(groups)}


class PhotoOrder(BaseModel):
    ids: Annotated[list[uuid.UUID], Field(max_length=library.MAX_PHOTOS)]


@router.put("/items/{item_id}/listing-photos/order")
def reorder(item_id: uuid.UUID, payload: PhotoOrder, context: RequestContext = Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        rows = {p.id:p for p in _photos(session,ws,item_id)}
        if len(payload.ids)!=len(rows) or set(payload.ids)!=set(rows):
            raise HTTPException(409,"Photo list changed. Reload before reordering.")
        for position, identifier in enumerate(payload.ids):
            rows[identifier].position=position
            rows[identifier].updated_at=_now()
        session.flush()
        return {"photos":list_photo_summaries(session,ws,item_id)}


class PhotoEdit(BaseModel):
    rotation: Literal[0,90,180,270] = 0
    crop: tuple[float,float,float,float] | None = None
    reset: bool = False
    sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]

    @model_validator(mode="after")
    def validate_edit(self):
        if self.reset and (self.rotation or self.crop is not None):
            raise ValueError("Reset cannot be combined with edits")
        if not self.reset and not self.rotation and self.crop is None:
            raise ValueError("Select an edit")
        return self


@router.put("/items/{item_id}/listing-photos/{photo_id}/edit")
def edit_photo(item_id:uuid.UUID,photo_id:uuid.UUID,payload:PhotoEdit,
               context:RequestContext=Depends(require_write_context)):
    ws=context.workspace.id
    with db.session_scope() as session:
        row=_photo(session,ws,item_id,photo_id)
        if (row.analysis or {}).get("sha256")!=payload.sha256:
            raise HTTPException(409,"Photo changed. Reload before editing.")
        original=row.original_image
        prior=row.image
        captured=(row.analysis or {}).get("capture_time_local")
        if payload.reset and original is None:
            return photo_summary(row)
    if payload.reset:
        result=original
    else:
        try:
            result=library.edit(prior,payload.rotation,payload.crop)
        except (ValueError,OSError,OverflowError) as exc:
            raise HTTPException(422,str(exc)) from exc
    data=library.analyze(result,captured)
    with db.session_scope() as session:
        _lock(session,ws)
        row=_photo(session,ws,item_id,photo_id)
        if (row.analysis or {}).get("sha256")!=payload.sha256:
            raise HTTPException(409,"Photo changed during editing. Reload before editing.")
        row.image=result
        row.analysis=data
        row.original_image=None if payload.reset else (original if original is not None else prior)
        row.updated_at=_now()
        return photo_summary(row)


@router.post("/items/{item_id}/listing-photos/{photo_id}/analyze")
def analyze_photo(item_id:uuid.UUID,photo_id:uuid.UUID,context:RequestContext=Depends(require_write_context)):
    ws=context.workspace.id
    with db.session_scope() as session:
        row=_photo(session,ws,item_id,photo_id)
        blob=row.image
        prior=(row.analysis or {}).get("sha256")
        captured=(row.analysis or {}).get("capture_time_local")
    data=library.analyze(blob,captured)
    data["ocr"]=library.read_text(blob)
    with db.session_scope() as session:
        _lock(session,ws)
        row=_photo(session,ws,item_id,photo_id)
        if (row.analysis or {}).get("sha256")!=prior:
            raise HTTPException(409,"Photo changed during analysis. Retry.")
        row.analysis=photo_recognition.retain_reference(row.analysis, data)
        row.updated_at=_now()
        return photo_summary(row)


@router.get("/items/{item_id}/listing-photos/{photo_id}/similar")
def similar_photos(item_id:uuid.UUID,photo_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    ws=context.workspace.id
    with db.session_scope() as session:
        source=_photo(session,ws,item_id,photo_id)
        data=source.analysis or {}
        # Read only embedding metadata (never image blobs). Bound the search
        # and report coverage rather than suggesting from a silent subset.
        stmt=(select(Photo.id,Photo.item_id,Photo.analysis,models.InventoryItem.title,
                     models.InventoryItem.category,models.InventoryItem.attributes)
              .join(models.InventoryItem,models.InventoryItem.id==Photo.item_id)
              .where(Photo.workspace_id==ws,models.InventoryItem.workspace_id==ws,
                     Photo.phase=="listing",Photo.item_id!=item_id)
              .order_by(Photo.id).limit(20001))
        rows=session.execute(stmt).all()
        if len(rows)>20000:
            raise HTTPException(422,"Photo index exceeds 20,000 images; indexed search required")
        semantic=data.get("semantic") or {}
        version=semantic.get("version")
        use_semantic=bool(version and semantic.get("status")=="complete")
        def rank(neural):
            matches={}
            indexed=0
            for identifier,other_id,analysis,title,category,attrs in rows:
                analysis=analysis or {}
                if neural:
                    candidate=analysis.get("semantic") or {}
                    if candidate.get("version")!=version:
                        continue
                    score=library.similarity(semantic.get("vector"),candidate.get("vector"),512)
                else:
                    if analysis.get("embedding_version")!=data.get("embedding_version"):
                        continue
                    score=library.similarity(data.get("embedding"),analysis.get("embedding"))
                if score is None:
                    continue
                indexed+=1
                if other_id not in matches or score>matches[other_id]["score"]:
                    matches[other_id]={"photo_id":str(identifier),"item_id":str(other_id),
                                       "title":title,"category":category,"score":score,
                                       "confirmed":bool((attrs or {}).get("category_user_selected"))}
            return sorted(matches.values(),key=lambda m:(-m["score"],m["item_id"]))[:10],indexed
        ranked,indexed=rank(use_semantic)
        if use_semantic and not indexed:
            use_semantic=False
            ranked,indexed=rank(False)
        method=version if use_semantic else library.EMBEDDING_VERSION
        evidence={"isbn": sorted(set(data.get("barcode_isbn") or []) | set((data.get("ocr") or {}).get("isbn") or []))}
        return {"method":method,"indexed_photos":indexed,"available_photos":len(rows),
                "matches":ranked,"suggestion":library.suggest_category(evidence,ranked,method)}


def export_listing_photos(session, ws, item_id):
    rows=_photos(session,ws,item_id)
    if not rows:
        raise HTTPException(422,"Upload listing photos first")
    out=io.BytesIO()
    with zipfile.ZipFile(out,"w",compression=zipfile.ZIP_STORED) as archive:
        for index,row in enumerate(rows,1):
            archive.writestr(f"{index:02d}.jpg",row.image)
    return out.getvalue()


@router.get("/items/{item_id}/listing-photos.zip")
def download_photos(item_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        data=export_listing_photos(session,context.workspace.id,item_id)
    return Response(data,media_type="application/zip",headers={
        "Content-Disposition":'attachment; filename="listing-photos.zip"',
        "Cache-Control":"private, no-store"})


@router.get("/photo-index")
def photo_index_status(context: RequestContext = Depends(require_context)):
    return photo_index.status(context.workspace.id)


class IndexRequest(BaseModel):
    include_ocr: bool = False


@router.post("/photo-index/rebuild")
def rebuild_photo_index(payload: IndexRequest, context: RequestContext = Depends(require_write_context)):
    try:
        return photo_index.queue(context.workspace.id,payload.include_ocr)
    except ValueError as exc:
        raise HTTPException(422,str(exc)) from exc


def _bag_photo(session, ws, item_id, photo_id):
    item = _item(session, ws, item_id)
    row = session.get(Photo, photo_id)
    if row is None or row.workspace_id != ws or row.item_id != item_id:
        raise HTTPException(404, "Photo not found")
    if item.category != "bag":
        raise HTTPException(422, "Visual reference recognition is available for bags")
    return row


class ReferenceReview(BaseModel):
    sha256: Annotated[str, Field(pattern=r"^[0-9a-f]{64}$")]
    brand: Annotated[str, Field(max_length=100)] = ""
    model: Annotated[str, Field(max_length=150)] = ""
    defect: Literal["", "scratch", "stain", "discoloration", "edge_wear", "handle_wear",
                    "hardware_wear", "tear", "peeling", "no_visible_defect", "other"] = ""
    confirm: bool = False
    reviewed_at: Annotated[str | None, Field(max_length=100)] = None

    @model_validator(mode="after")
    def validate_review(self):
        self.brand, self.model = self.brand.strip(), self.model.strip()
        if bool(self.brand) != bool(self.model):
            raise ValueError("Provide both a confirmed brand and model, or neither")
        if not self.confirm:
            raise ValueError("Confirm that the reference labels were independently reviewed")
        return self


@router.post("/items/{item_id}/photos/{photo_id}/recognition/prepare")
def prepare_recognition(item_id: uuid.UUID, photo_id: uuid.UUID,
                        context: RequestContext = Depends(require_write_context)):
    ws = context.workspace.id
    with db.session_scope() as session:
        row = _bag_photo(session, ws, item_id, photo_id)
        blob, prior = row.image, dict(row.analysis or {})
    data = library.analyze(blob, prior.get("capture_time_local"))
    with db.session_scope() as session:
        _lock(session, ws)
        row = _bag_photo(session, ws, item_id, photo_id)
        if library.digest(row.image) != data["sha256"]:
            raise HTTPException(409, "Photo changed during recognition preparation")
        current = row.analysis or {}
        if current.get("sha256") == data["sha256"] and current.get("ocr"):
            data["ocr"] = current["ocr"]
        row.analysis = photo_recognition.retain_reference(current, data)
        row.updated_at = _now()
        return photo_summary(row)


@router.put("/items/{item_id}/photos/{photo_id}/reference")
def review_reference(item_id: uuid.UUID, photo_id: uuid.UUID, payload: ReferenceReview,
                     context: RequestContext = Depends(require_write_context)):
    ws = context.workspace.id
    with db.session_scope() as session:
        _lock(session, ws)
        row = _bag_photo(session, ws, item_id, photo_id)
        data = dict(row.analysis or {})
        if data.get("sha256") != payload.sha256 or library.digest(row.image) != payload.sha256:
            raise HTTPException(409, "Prepare the current photo before saving labels")
        if photo_recognition.reference(data).get("reviewed_at") != payload.reviewed_at:
            raise HTTPException(409, "Reference labels changed. Reload the selected photo.")
        if payload.brand or payload.defect:
            data[photo_recognition.REFERENCE_KEY] = {
                "sha256": payload.sha256, "brand": payload.brand, "model": payload.model,
                "defect": payload.defect, "reviewed_at": _now().isoformat()}
        else:
            data.pop(photo_recognition.REFERENCE_KEY, None)
        row.analysis = data
        row.updated_at = _now()
        return {"reference": photo_recognition.reference(data)}


@router.get("/items/{item_id}/photos/{photo_id}/recognition")
def recognize_photo(item_id: uuid.UUID, photo_id: uuid.UUID,
                    context: RequestContext = Depends(require_context)):
    ws = context.workspace.id
    with db.session_scope() as session:
        row = _bag_photo(session, ws, item_id, photo_id)
        source = dict(row.analysis or {})
        photo = photo_summary(row)
        rows = session.execute(select(Photo.id, Photo.item_id, Photo.analysis)
            .join(models.InventoryItem, models.InventoryItem.id == Photo.item_id)
            .where(Photo.workspace_id == ws, models.InventoryItem.workspace_id == ws,
                   models.InventoryItem.category == "bag")
            .order_by(Photo.id).limit(photo_index.MAX_INDEX + 1)).all()
        if len(rows) > photo_index.MAX_INDEX:
            raise HTTPException(422, "Bag photo index exceeds 20,000 images")
    try:
        return {"photo": photo, "reference": photo_recognition.reference(source),
                "identity": photo_recognition.evaluate(rows, item_id, source, "identity"),
                "defect": photo_recognition.evaluate(rows, item_id, source, "defect")}
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
