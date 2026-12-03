"""Workspace-scoped access to distinct reseller domain tables."""
from sqlalchemy import or_, select, update
from app import models
from app.reseller_models import (
    SourcingAssessment, BrandModelRecord, RestorationRecord, RestorationPhoto,
    ExpenseRecord, SourcingBudget, SaleFinancialReview,
)
import uuid

def lock_workspace(session, workspace_id):
    """Serialize related inventory/reseller writes across worker and web processes."""
    session.execute(update(models.Workspace).where(models.Workspace.id == workspace_id)
                    .values(updated_at=models.Workspace.updated_at))


MODELS = {
    cls.kind:cls for cls in (SourcingAssessment, BrandModelRecord, RestorationRecord,
                            RestorationPhoto, ExpenseRecord, SourcingBudget, SaleFinancialReview)
}


def records(session, workspace_id, kinds, subjects=None):
    if subjects is not None:
        subjects=list(subjects)
        if not subjects:return []
    result=[]
    for kind in kinds:
        model=MODELS[kind]
        stmt=select(model).where(model.workspace_id==workspace_id)
        if subjects is not None:
            if kind=="expense":stmt=stmt.where(or_(model.item_id.in_(subjects),model.sale_id.in_(subjects)))
            elif kind=="source":stmt=stmt.where(model.favourite_id.in_(subjects))
            elif kind in {"restoration","photo"}:stmt=stmt.where(model.item_id.in_(subjects))
            elif kind=="sale_review":stmt=stmt.where(model.sale_id.in_(subjects))
            else:continue
        result.extend(session.execute(stmt).scalars())
    return sorted(result,key=lambda r:r.updated_at,reverse=True)


def get_record(session, workspace_id, identity, kinds=None):
    for kind in kinds or MODELS:
        model=MODELS[kind]
        row=session.get(model,identity)
        if row is not None and row.workspace_id==workspace_id:return row
    return None


def find_key(session,workspace_id,kind,key):
    model=MODELS[kind]
    stmt=select(model).where(model.workspace_id==workspace_id)
    if kind=="catalog":stmt=stmt.where(model.record_key==key)
    elif kind=="source":stmt=stmt.where(model.favourite_id==uuid.UUID(key))
    elif kind=="restoration":stmt=stmt.where(model.item_id==uuid.UUID(key))
    elif kind=="sale_review":stmt=stmt.where(model.sale_id==uuid.UUID(key))
    elif kind=="expense":stmt=stmt.where(model.source_id==uuid.UUID(key.removeprefix("source:")))
    elif kind=="budget":
        month,currency=key.split(":",1)
        stmt=stmt.where(model.month==month,model.currency==currency)
    else:return None
    return session.execute(stmt).scalar_one_or_none()


def write_payload(row,kind,data,subject,key):
    row.data=data
    if kind in {"source","restoration","photo","expense","sale_review"}:
        row.subject_id=subject
    if kind=="catalog":row.record_key=key
    if kind=="expense" and key:row.source_id=uuid.UUID(key.removeprefix("source:"))
