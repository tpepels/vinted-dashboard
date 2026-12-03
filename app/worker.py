"""Optional lightweight background worker."""

from __future__ import annotations

import logging
import os
import time
import uuid

from app import jobs
from app.diagnostics import setup_diagnostics


logging.basicConfig(level=os.getenv("LOG_LEVEL", "INFO"))
setup_diagnostics("worker")
logger = logging.getLogger("reseller-worker")
POLL_SECONDS = max(1, int(os.getenv("WORKER_POLL_SECONDS", "5")))
HEARTBEAT_SECONDS = max(10, int(os.getenv("WORKER_HEARTBEAT_SECONDS", "30")))


def _require_workspace(job_type: str, workspace_id: uuid.UUID | None) -> uuid.UUID:
    if workspace_id is None:
        raise RuntimeError(f"{job_type} requires a workspace")
    return workspace_id


def _check_workspace_write_access(workspace_id: uuid.UUID | None, job_type: str) -> None:
    if workspace_id is None or job_type == "noop":
        return
    from app import billing, db, models

    if not billing.BILLING_ENABLED:
        return
    with db.session_scope() as session:
        workspace = session.get(models.Workspace, workspace_id)
        if workspace is None:
            raise RuntimeError("Workspace no longer exists")
        if not billing.workspace_can_write(workspace):
            raise RuntimeError(
                "Workspace is read-only until the subscription is active or trialing"
            )


def _sync_ebay(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_ebay_workspace

    return sync_ebay_workspace(_require_workspace("ebay_sync", workspace_id))


def _sync_etsy(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_etsy_workspace

    return sync_etsy_workspace(_require_workspace("etsy_sync", workspace_id))


def _sync_woocommerce(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_woocommerce_workspace

    return sync_woocommerce_workspace(_require_workspace("woocommerce_sync", workspace_id))


def _sync_shopify(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_shopify_workspace

    return sync_shopify_workspace(_require_workspace("shopify_sync", workspace_id))


def _sync_bigcommerce(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_bigcommerce_workspace

    return sync_bigcommerce_workspace(_require_workspace("bigcommerce_sync", workspace_id))


def _sync_squarespace(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_squarespace_workspace

    return sync_squarespace_workspace(_require_workspace("squarespace_sync", workspace_id))


def _sync_wix(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_wix_workspace

    return sync_wix_workspace(_require_workspace("wix_sync", workspace_id))


def _sync_depop(_payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.connectors.hosted import sync_depop_workspace

    return sync_depop_workspace(_require_workspace("depop_sync", workspace_id))


def _cross_channel_close(payload: dict, workspace_id: uuid.UUID | None) -> dict:
    _require_workspace("cross_channel_close", workspace_id)
    action_id = payload.get("action_id")
    if not action_id:
        raise RuntimeError("cross_channel_close job is missing action_id")
    from app.cross_channel import execute_action

    return execute_action(uuid.UUID(str(action_id)))


def _store_stock_audit(payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.store_stock_audit import run
    resolved_workspace = _require_workspace("store_stock_audit", workspace_id)
    job_id = str(payload.get("job_id") or "")
    if not job_id:
        raise RuntimeError("Stock audit job ID missing")
    return run(resolved_workspace, job_id)


def _photo_reindex(payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.photo_index import rebuild
    return rebuild(_require_workspace("photo_reindex",workspace_id),bool(payload.get("ocr")))


def _learning_train(payload: dict, workspace_id: uuid.UUID | None) -> dict:
    from app.model_registry import train
    return train(_require_workspace("learning_train",workspace_id),payload)


def _noop(_payload: dict, _workspace_id: uuid.UUID | None) -> None:
    return


_JOB_HANDLERS = {
    "ebay_sync": _sync_ebay,
    "etsy_sync": _sync_etsy,
    "woocommerce_sync": _sync_woocommerce,
    "shopify_sync": _sync_shopify,
    "bigcommerce_sync": _sync_bigcommerce,
    "squarespace_sync": _sync_squarespace,
    "wix_sync": _sync_wix,
    "depop_sync": _sync_depop,
    "cross_channel_close": _cross_channel_close,
    "store_stock_audit": _store_stock_audit,
    "photo_reindex": _photo_reindex,
    "learning_train": _learning_train,
    "noop": _noop,
}


def handle(job: dict) -> dict | None:
    job_type = str(job.get("job_type") or "")
    handler = _JOB_HANDLERS.get(job_type)
    if handler is None:
        raise RuntimeError(f"Unknown background job type: {job_type}")

    workspace_id = (
        uuid.UUID(str(job["workspace_id"]))
        if job.get("workspace_id")
        else None
    )
    _check_workspace_write_access(workspace_id, job_type)
    payload = job.get("payload") or {}
    if job_type == "store_stock_audit":
        # The durable job ID ties every per-listing result to this exact run.
        payload = {**payload, "job_id": job["id"]}
    return handler(payload, workspace_id)



def run_forever() -> None:
    logger.info("worker started")
    last_heartbeat = 0.0
    while True:
        now = time.monotonic()
        if now - last_heartbeat >= HEARTBEAT_SECONDS:
            try:
                from app.service_status import touch
                touch("worker", detail={"poll_seconds": POLL_SECONDS})
                last_heartbeat = now
                from app.model_registry import schedule_due
                schedule_due()
            except Exception:
                logger.exception("worker heartbeat is not ready yet")
        try:
            job = jobs.claim_one()
        except Exception:
            logger.exception("job queue is not ready yet")
            time.sleep(POLL_SECONDS)
            continue
        if job is None:
            time.sleep(POLL_SECONDS)
            continue
        logger.info(
            "job started id=%s type=%s workspace=%s attempt=%s",
            job.get("id"),
            job.get("job_type"),
            job.get("workspace_id"),
            job.get("attempts"),
        )
        operation_id = (job.get("payload") or {}).get("operation_id")
        try:
            if operation_id:
                from app.marketplace_operations import begin_operation
                if not begin_operation(uuid.UUID(str(operation_id)), uuid.UUID(job["id"])):
                    jobs.complete(job["id"])
                    continue
            result_data = handle(job)
        except Exception as exc:
            logger.exception("job %s failed", job["id"])
            if job.get("job_type") == "cross_channel_close":
                # Do not automatically repeat uncertain remote closes.
                result = (
                    {"will_retry": False}
                    if operation_id
                    else jobs.retry(job["id"], str(exc))
                )
                if operation_id:
                    jobs.fail(job["id"], str(exc))
                action_id = (job.get("payload") or {}).get("action_id")
                if action_id:
                    try:
                        from app.cross_channel import record_action_failure
                        record_action_failure(
                            uuid.UUID(str(action_id)),
                            str(exc),
                            will_retry=bool(result.get("will_retry")),
                        )
                    except Exception:
                        logger.exception("could not record cross-channel action failure")
            else:
                jobs.fail(job["id"], str(exc))
            if operation_id:
                try:
                    from app.marketplace_operations import fail_operation
                    fail_operation(
                        uuid.UUID(str(operation_id)), str(exc),
                        will_retry=bool(result.get("will_retry")) if (
                            job.get("job_type") == "cross_channel_close"
                        ) else False,
                    )
                except Exception:
                    logger.exception("failed to persist marketplace operation failure")
        else:
            if operation_id:
                from app.marketplace_operations import complete_operation
                complete_operation(uuid.UUID(str(operation_id)), result_data)
            jobs.complete(job["id"])
            logger.info(
                "job completed id=%s type=%s workspace=%s",
                job.get("id"),
                job.get("job_type"),
                job.get("workspace_id"),
            )


if __name__ == "__main__":
    run_forever()
