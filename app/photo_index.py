"""Background maintenance of the local photo index."""
from __future__ import annotations

import shutil
import time
from datetime import datetime, timezone
from sqlalchemy import or_, select
from app import db, models, photo_embeddings, photo_library, photo_recognition
from app.product_models import BackgroundJob
from app.reseller_models import RestorationPhoto as Photo
from app.reseller_repository import lock_workspace

JOB_TYPE="photo_reindex"
MAX_INDEX=20_000


def _metadata(session, ws):
    return session.execute(select(Photo.id,Photo.analysis,Photo.phase)
        .join(models.InventoryItem,models.InventoryItem.id==Photo.item_id)
        .where(Photo.workspace_id==ws,models.InventoryItem.workspace_id==ws,
               or_(Photo.phase=="listing", models.InventoryItem.category=="bag"))
        .order_by(Photo.id).limit(MAX_INDEX+1)).all()


def _needs(data, model, include_ocr):
    data=data or {}
    return (data.get("embedding_version")!=photo_library.EMBEDDING_VERSION
        or (model.get("status")=="complete" and
            (data.get("semantic") or {}).get("version")!=model["version"])
        or (include_ocr and (data.get("ocr") or {}).get("status")!="complete"))


def status(ws):
    model=photo_embeddings.model_info()
    with db.session_scope() as session:
        rows=_metadata(session,ws)
        job=session.scalars(select(BackgroundJob).where(
            BackgroundJob.workspace_id==ws,BackgroundJob.job_type==JOB_TYPE)
            .order_by(BackgroundJob.created_at.desc(),BackgroundJob.id.desc()).limit(1)).first()
        return {"total":len(rows),"listing_total":sum(phase=="listing" for _,_,phase in rows),
                "repair_total":sum(phase!="listing" for _,_,phase in rows),
                "over_limit":len(rows)>MAX_INDEX,"model":model,
                "appearance_indexed":sum((a or {}).get("embedding_version")==photo_library.EMBEDDING_VERSION for _,a,_ in rows),
                "semantic_indexed":sum(bool(model.get("version")) and
                    ((a or {}).get("semantic") or {}).get("version")==model.get("version") for _,a,_ in rows),
                "ocr_indexed":sum(((a or {}).get("ocr") or {}).get("status")=="complete" for _,a,_ in rows),
                "ocr_available":bool(shutil.which("tesseract")),
                "job":None if job is None else {"id":str(job.id),"status":job.status,
                    "error":job.last_error if job.status=="error" else None}}


def queue(ws, include_ocr):
    if include_ocr and not shutil.which("tesseract"):
        raise ValueError("Local OCR engine unavailable")
    with db.session_scope() as session:
        lock_workspace(session,ws)
        rows=_metadata(session,ws)
        if len(rows)>MAX_INDEX:
            raise ValueError("Photo index exceeds 20,000 images")
        job=session.scalars(select(BackgroundJob).where(
            BackgroundJob.workspace_id==ws,BackgroundJob.job_type==JOB_TYPE,
            BackgroundJob.status.in_(["queued","running"]))).first()
        if job is None:
            job=BackgroundJob(workspace_id=ws,job_type=JOB_TYPE,payload={"ocr":include_ocr})
            session.add(job)
            session.flush()
        elif include_ocr and not (job.payload or {}).get("ocr"):
            if job.status=="running":
                raise ValueError("Photo indexing is already running without OCR. Request OCR indexing after it finishes.")
            job.payload={**(job.payload or {}),"ocr":True}
        return {"job_id":str(job.id),"status":job.status}


def rebuild(ws, include_ocr=False):
    model=photo_embeddings.model_info()
    if model["status"]=="unavailable":
        raise RuntimeError("Configured local image model could not be loaded")
    if include_ocr and not shutil.which("tesseract"):
        raise RuntimeError("Local OCR engine unavailable")
    with db.session_scope() as session:
        rows=_metadata(session,ws)
        if len(rows)>MAX_INDEX:
            raise RuntimeError("Photo index exceeds 20,000 images")
        targets=[identifier for identifier,data,_ in rows if _needs(data,model,include_ocr)]
    changed=skipped=failed=0
    last_heartbeat=0.0
    for index,identifier in enumerate(targets):
        # Do not keep a DB lock while reading text or running a model.
        with db.session_scope() as session:
            row=session.get(Photo,identifier)
            if row is None or row.workspace_id!=ws:
                skipped+=1
                continue
            item=session.get(models.InventoryItem,row.item_id)
            if item is None or item.workspace_id!=ws or (row.phase!="listing" and item.category!="bag"):
                skipped+=1
                continue
            blob=row.image
            prior=dict(row.analysis or {})
        data=photo_library.analyze(blob,prior.get("capture_time_local"))
        if model.get("version") and (data.get("semantic") or {}).get("version")!=model["version"]:
            failed+=1
            continue
        if (prior.get("ocr") or {}).get("status")=="complete":
            data["ocr"]=prior["ocr"]
        elif include_ocr:
            data["ocr"]=photo_library.read_text(blob)
            if data["ocr"]["status"]!="complete":
                failed+=1
        with db.session_scope() as session:
            lock_workspace(session,ws)
            row=session.get(Photo,identifier)
            if row is None or row.workspace_id!=ws:
                skipped+=1
                continue
            item=session.get(models.InventoryItem,row.item_id)
            if item is None or item.workspace_id!=ws or (row.phase!="listing" and item.category!="bag"):
                skipped+=1
                continue
            if photo_library.digest(row.image)!=data["sha256"]:
                skipped+=1
                continue
            # Keep OCR produced by a concurrent explicit analysis of the same
            # bytes; avoid reverting successful evidence with a stale result.
            current=(row.analysis or {}).get("ocr")
            if current and current.get("status")=="complete" and not (data.get("ocr") or {}).get("status")=="complete":
                data["ocr"]=current
            row.analysis=photo_recognition.retain_reference(row.analysis, data)
            row.updated_at=datetime.now(timezone.utc)
            changed+=1
        if time.monotonic()-last_heartbeat>=20:
            from app.service_status import touch
            touch("worker",detail={"photo_index_processed":index+1,"photo_index_total":len(targets)})
            last_heartbeat=time.monotonic()
    if failed:
        raise RuntimeError(f"Local photo indexing incomplete: {failed} photos could not be analyzed; retry after checking the model or OCR engine")
    return {"updated":changed,"skipped":skipped}
