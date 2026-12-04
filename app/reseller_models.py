"""Reseller domain records. Financial amounts and ownership are relational.

Flexible assessments/checklists remain structured JSON; stock and order
relationships, money, budget periods and financial review identities do not.
"""
from __future__ import annotations

import base64
import uuid
from datetime import date, datetime, timezone
from typing import Any

from sqlalchemy import Boolean, CheckConstraint, Date, ForeignKey, Integer, LargeBinary, String, Text, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base, JSONVariant, UTCDateTime


def _now():
    return datetime.now(timezone.utc)


def _uuid(value):
    return uuid.UUID(str(value)) if value else None


class DomainRow:
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False, index=True)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=_now)
    updated_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False, default=_now)


class SourcingAssessment(DomainRow, Base):
    __tablename__ = "reseller_sourcing"
    __table_args__ = (UniqueConstraint("workspace_id", "favourite_id", name="uq_reseller_sourcing_favourite"),)
    kind = "source"
    favourite_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("vinted_favourites.id", ondelete="SET NULL"), nullable=True)
    inventory_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("inventory_items.id", ondelete="RESTRICT"), nullable=True, index=True)
    assessment: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False, default=dict)

    @property
    def subject_id(self):
        return self.favourite_id

    @subject_id.setter
    def subject_id(self, value):
        self.favourite_id = _uuid(value)

    @property
    def record_key(self):
        return str(self.favourite_id) if self.favourite_id else None

    @property
    def data(self):
        result = {**(self.assessment or {}), "favourite_id": str(self.favourite_id) if self.favourite_id else None}
        if self.inventory_id:
            result["inventory_id"] = str(self.inventory_id)
        return result

    @data.setter
    def data(self, value):
        self.favourite_id = _uuid(value.get("favourite_id", self.favourite_id))
        self.inventory_id = _uuid(value.get("inventory_id"))
        self.assessment = {k:v for k,v in value.items() if k not in {"favourite_id","inventory_id"}}


class BrandModelRecord(DomainRow, Base):
    __tablename__ = "reseller_brand_models"
    __table_args__ = (UniqueConstraint("workspace_id","record_key", name="uq_reseller_brand_model"),)
    kind = "catalog"
    subject_id = None
    record_key: Mapped[str] = mapped_column(String(64), nullable=False)
    data: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False, default=dict)


class RestorationRecord(DomainRow, Base):
    __tablename__ = "reseller_restorations"
    __table_args__ = (UniqueConstraint("workspace_id","item_id", name="uq_reseller_restoration_item"),)
    kind = "restoration"
    item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False)
    data: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False, default=dict)

    @property
    def subject_id(self):
        return self.item_id

    @subject_id.setter
    def subject_id(self, value):
        self.item_id = _uuid(value)

    @property
    def record_key(self):
        return str(self.item_id)


class RestorationPhoto(DomainRow, Base):
    __tablename__ = "reseller_restoration_photos"
    kind = "photo"
    item_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("inventory_items.id", ondelete="CASCADE"), nullable=False, index=True)
    image: Mapped[bytes] = mapped_column(LargeBinary, nullable=False, deferred=True)
    label: Mapped[str] = mapped_column(String(200), nullable=False, default="")
    phase: Mapped[str] = mapped_column(String(20), nullable=False, default="before")
    task_id: Mapped[str | None] = mapped_column(String(36), nullable=True)
    position: Mapped[int] = mapped_column(Integer, nullable=False, default=0, server_default="0")
    analysis: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False, default=dict, server_default="{}")
    original_image: Mapped[bytes | None] = mapped_column(LargeBinary, nullable=True, deferred=True)
    __table_args__ = (CheckConstraint("phase in ('before','during','after','listing')", name="ck_restoration_photo_phase"),)

    @property
    def subject_id(self):
        return self.item_id

    @subject_id.setter
    def subject_id(self, value):
        self.item_id = _uuid(value)

    @property
    def record_key(self):
        return self.label or None

    @property
    def data(self):
        return {"jpeg":base64.b64encode(self.image).decode(),"label":self.label,"phase":self.phase,"task_id":self.task_id}

    @data.setter
    def data(self, value):
        self.image = base64.b64decode(value["jpeg"], validate=True)
        self.label = value.get("label") or ""
        self.phase = value.get("phase") or "before"
        self.task_id = value.get("task_id")


class ExpenseRecord(DomainRow, Base):
    __tablename__ = "reseller_expenses"
    __table_args__ = (
        CheckConstraint("(scope in ('item','acquisition') and item_id is not null and sale_id is null) or "
                        "(scope = 'sale' and sale_id is not null and item_id is null) or "
                        "(scope = 'overhead' and item_id is null and sale_id is null)", name="ck_reseller_expense_subject"),
        CheckConstraint("amount_cents >= 0 and units > 0 and minutes >= 0", name="ck_reseller_expense_amount"),
        CheckConstraint("(scope = 'acquisition' and category = 'acquisition') or (scope <> 'acquisition' and category <> 'acquisition')", name="ck_reseller_expense_acquisition"),
        UniqueConstraint("workspace_id","source_id",name="uq_reseller_expense_source"),
    )
    kind = "expense"
    item_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("inventory_items.id", ondelete="RESTRICT"), nullable=True, index=True)
    sale_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("sales.id", ondelete="RESTRICT"), nullable=True, index=True)
    source_id: Mapped[uuid.UUID | None] = mapped_column(ForeignKey("reseller_sourcing.id", ondelete="RESTRICT"), nullable=True)
    scope: Mapped[str] = mapped_column(String(20), nullable=False)
    category: Mapped[str] = mapped_column(String(30), nullable=False)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    units: Mapped[int] = mapped_column(Integer, nullable=False)
    minutes: Mapped[int] = mapped_column(Integer, nullable=False)
    incurred_on: Mapped[date] = mapped_column(Date, nullable=False, index=True)
    note: Mapped[str] = mapped_column(Text, nullable=False, default="")

    @property
    def subject_id(self):
        return self.sale_id if self.scope == "sale" else self.item_id

    @subject_id.setter
    def subject_id(self, value):
        self.sale_id = _uuid(value) if self.scope=="sale" else None
        self.item_id = _uuid(value) if self.scope in {"item","acquisition"} else None

    @property
    def record_key(self):
        return "source:"+str(self.source_id) if self.source_id else None

    @property
    def data(self):
        return {"scope":self.scope,"subject_id":str(self.subject_id) if self.subject_id else None,
                "category":self.category,"amount_cents":self.amount_cents,"currency":self.currency,
                "units":self.units,"minutes":self.minutes,"date":self.incurred_on.isoformat(),"note":self.note}

    @data.setter
    def data(self, value):
        self.scope=value["scope"]
        self.subject_id=value.get("subject_id")
        self.category=value["category"]
        self.amount_cents=value["amount_cents"]
        self.currency=value["currency"]
        self.units=value["units"]
        self.minutes=value.get("minutes",0)
        self.incurred_on=date.fromisoformat(value["date"])
        self.note=value.get("note") or ""


class SourcingBudget(DomainRow, Base):
    __tablename__ = "reseller_budgets"
    __table_args__ = (UniqueConstraint("workspace_id","month","currency",name="uq_reseller_budget_month"),
                      CheckConstraint("amount_cents >= 0",name="ck_reseller_budget_amount"))
    kind = "budget"
    subject_id = None
    month: Mapped[str] = mapped_column(String(7), nullable=False)
    currency: Mapped[str] = mapped_column(String(3), nullable=False)
    amount_cents: Mapped[int] = mapped_column(Integer, nullable=False)

    @property
    def record_key(self):
        return self.month+":"+self.currency

    @property
    def data(self):
        return {"month":self.month,"currency":self.currency,"amount_cents":self.amount_cents}

    @data.setter
    def data(self, value):
        self.month=value["month"];self.currency=value["currency"];self.amount_cents=value["amount_cents"]


class SaleFinancialReview(DomainRow, Base):
    __tablename__ = "reseller_sale_reviews"
    __table_args__ = (UniqueConstraint("workspace_id","sale_id",name="uq_reseller_review_sale"),
                      CheckConstraint("revenue_cents is null or revenue_cents >= 0",name="ck_reseller_review_revenue"))
    kind = "sale_review"
    sale_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("sales.id", ondelete="CASCADE"), nullable=False)
    complete: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False)
    fingerprint: Mapped[str | None] = mapped_column(String(64), nullable=True)
    revenue_cents: Mapped[int | None] = mapped_column(Integer, nullable=True)
    settlement_date: Mapped[date | None] = mapped_column(Date, nullable=True)

    @property
    def subject_id(self):
        return self.sale_id

    @subject_id.setter
    def subject_id(self, value):
        self.sale_id=_uuid(value)

    @property
    def record_key(self):
        return str(self.sale_id)

    @property
    def data(self):
        return {"complete":self.complete,"fingerprint":self.fingerprint,"revenue_cents":self.revenue_cents,
                "settlement_date":self.settlement_date.isoformat() if self.settlement_date else None}

    @data.setter
    def data(self, value):
        self.complete=bool(value.get("complete"))
        self.fingerprint=value.get("fingerprint")
        self.revenue_cents=value.get("revenue_cents")
        self.settlement_date=date.fromisoformat(value["settlement_date"]) if value.get("settlement_date") else None
