"""Reseller tools: workspace-scoped records and calculations."""
from __future__ import annotations

import base64
import csv
import hashlib
import io
import json
import re
import unicodedata
import uuid
from collections import defaultdict
from datetime import date as Date, datetime, timedelta, timezone
from typing import Annotated, Literal
from urllib.parse import urlsplit

from fastapi import APIRouter, Depends, File, Form, HTTPException, Response, UploadFile
from pydantic import BaseModel, Field, StrictInt, model_validator
from sqlalchemy import select, update
from PIL import Image, ImageOps

from app import db, models, photo_library, cross_listing_priority, model_registry, selling_experiments, valuation_calibration
from app.learning_models import SellingExperiment
from app.auth import RequestContext, require_context, require_write_context
from app.book_costs import effective_item_cost
from app import book_bundles, inventory_ageing, learning_data, purchasing_intelligence as purchasing, survival, publication_planning as publication
from app.constants import KNOWN_ITEM_CATEGORIES
from app.category_fields import CATEGORY_FIELDS, validate_custom_name, rename_custom_attribute, rename_custom_preferences
from app.vinted_favourites import serialize_favourite
from app.product_models import SellerWorkflowState, ListingIntervention
from app.reseller_models import RestorationPhoto, SourcingAssessment, ExpenseRecord, SaleFinancialReview
from app.photo_api import list_photo_summaries
from app.reseller_repository import MODELS, records as domain_records, get_record, find_key, write_payload, lock_workspace as _lock
from app.reseller_economics import calculate_deal, bundle_totals, cost_allocation, group_finance, sale_financial_inputs, review_matches, stock_economics, effective_ask
from app.seller_workflows import states_for, preparation_stage, validate_preparation_stage
from app.sale_costs import sale_acquisition_cost, sale_book_quantity
from app.stock_policy import sale_counts_as_sold
from app.reseller_purchases import acquisition_cash_match, reconcile_existing_purchases, usable_purchase
from app.stock_relations import record_physical_quantity, is_physical
from app.vinted_analytics import listing_started_at, sale_time

router = APIRouter(prefix="/api/app/reseller")
Money = Annotated[StrictInt, Field(ge=0, le=100_000_000)]
Text = Annotated[str, Field(max_length=1000)]
Currency = Annotated[str, Field(pattern=r"^[A-Z]{3}$")]
Units = Annotated[StrictInt, Field(ge=1, le=10000)]
Percent = Annotated[StrictInt, Field(ge=0, le=9900)]


class Deal(BaseModel):
    currency: Currency = "EUR"
    purchase_cents: Money = 0
    purchase_shipping_cents: Money = 0
    buyer_protection_cents: Money = 0
    restoration_cents: Money = 0
    authentication_cents: Money = 0
    packaging_cents: Money = 0
    seller_shipping_cents: Money = 0
    fixed_fee_cents: Money = 0
    sale_cents: Money = 0
    fee_bps: Percent = 0
    target_profit_cents: Money = 0
    target_roi_bps: Annotated[StrictInt, Field(ge=0, le=100000)] = 0
    labour_minutes: Annotated[StrictInt, Field(ge=0, le=100000)] = 0


class Comparable(BaseModel):
    kind: Literal["sold", "asking"]
    price_cents: Money
    currency: Currency = "EUR"
    url: Annotated[str, Field(max_length=1000)] = ""
    date: Date | None = None
    note: Text = ""


class SourceInput(BaseModel):
    favourite_id: uuid.UUID | None = None
    title: Annotated[str, Field(min_length=1, max_length=500)]
    category: str = "bag"
    brand: Annotated[str, Field(max_length=200)] = ""
    model: Annotated[str, Field(max_length=200)] = ""
    isbn: Annotated[str, Field(max_length=100)] = ""
    item_fields: dict[str, Text] = Field(default_factory=dict)
    condition: Text = ""
    seller: Text = ""
    url: Annotated[str, Field(max_length=1000)] = ""
    status: Literal["watch", "review", "pass", "bought"] = "watch"
    difficulty: Literal["unknown", "easy", "moderate", "difficult", "specialist"] = "unknown"
    authenticity: Literal["unknown", "review", "verified", "suspect"] = "unknown"
    expected_days: Annotated[StrictInt, Field(ge=0, le=3650)] | None = None
    sale_probability_90_bps: Annotated[StrictInt, Field(ge=0, le=10000)] | None = None
    labour_hour_cents: Money = 0
    note: Text = ""
    deal: Deal = Field(default_factory=Deal)
    comparables: list[Comparable] = Field(default_factory=list, max_length=30)


class PurchasePlanInput(BaseModel):
    month: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    currency: Currency = "EUR"
    budget_cents: Money | None = None
    unrecorded_cents: Money = 0
    candidate_ids: list[uuid.UUID] | None = Field(default=None,max_length=100)
    allow_manual_prices: bool = False
    allow_manual_probability: bool = False
    objective: Literal["realized_profit","cash_recovery"] = "realized_profit"


class CatalogInput(BaseModel):
    brand: Annotated[str, Field(min_length=1, max_length=200)]
    model: Annotated[str, Field(min_length=1, max_length=200)]
    material: Text = ""
    wishlist: bool = False
    currency: Currency = "EUR"
    max_buy_cents: Money | None = None
    resale_low_cents: Money | None = None
    resale_high_cents: Money | None = None
    difficulty: Literal["unknown", "easy", "moderate", "difficult", "specialist"] = "unknown"
    authentication: Text = ""
    techniques: Text = ""
    notes: Text = ""
    reference_url: Annotated[str, Field(max_length=1000)] = ""

    @model_validator(mode="after")
    def check_range(self):
        if self.resale_low_cents is not None and self.resale_high_cents is not None and self.resale_low_cents > self.resale_high_cents:
            raise ValueError("Resale range is reversed")
        return self


class RepairTask(BaseModel):
    id: uuid.UUID = Field(default_factory=uuid.uuid4)
    defect: Annotated[str, Field(min_length=1, max_length=200)]
    technique: Text = ""
    products: Text = ""
    done: bool = False
    result: Text = ""


class RestorationInput(BaseModel):
    stage: Literal["inspect", "restore", "photograph", "ready"] = "inspect"
    inspection: Text = ""
    authenticity: Literal["unknown", "review", "verified", "suspect"] = "unknown"
    authentication_notes: Text = ""
    target_price_cents: Money | None = None
    planned_cost_cents: Money | None = None
    tasks: list[RepairTask] = Field(default_factory=list, max_length=40)


class ExpenseInput(BaseModel):
    scope: Literal["item", "sale", "overhead", "acquisition"]
    subject_id: uuid.UUID | None = None
    category: Literal["restoration", "authentication", "purchase_shipping", "packaging", "seller_shipping", "platform_fee", "supplies", "other", "acquisition"]
    amount_cents: Money
    currency: Currency = "EUR"
    units: Units = 1
    minutes: Annotated[StrictInt, Field(ge=0, le=100000)] = 0
    date: Date
    note: Text = ""


class BudgetInput(BaseModel):
    month: Annotated[str, Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$")]
    currency: Currency = "EUR"
    amount_cents: Money


class ReviewInput(BaseModel):
    complete: bool
    revenue_cents: Money | None = None
    settlement_date: Date | None = None


class BundleItem(BaseModel):
    id: uuid.UUID
    quantity: Units = 1


class BundleInput(BaseModel):
    items: list[BundleItem] = Field(min_length=1, max_length=100)
    discount_bps: Annotated[StrictInt, Field(ge=0, le=10000)] = 0
    offer_cents: Money | None = None
    fee_bps: Percent = 0
    fixed_cents: Money = 0
    target_profit_cents: Money = 0


class PublicationPlanInput(BaseModel):
    mode: Literal["publish","relist"] = "publish"
    original_listing_id: uuid.UUID | None = None
    title: Annotated[str, Field(max_length=100)]
    description: Annotated[str, Field(max_length=5000)]
    price_cents: Money | None = None
    scheduled_at: datetime | None = None
    photo_digest: Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]
    reviewed: bool = False
    revision: str | None = None


class PublicationCompletion(BaseModel):
    listing_id: uuid.UUID
    revision: str
    confirm: bool = False


class PublicationCancel(BaseModel):
    revision: str
    confirm: bool = False


class BookDiscoveryInput(BaseModel):
    currency: Annotated[str, Field(pattern=r"^[A-Z]{3}$")] = "EUR"
    max_unit_cents: Money = 1000
    min_age_days: Annotated[StrictInt, Field(ge=0, le=3650)] = 0
    size: Annotated[StrictInt, Field(ge=2, le=10)] = 4
    discount_bps: Annotated[StrictInt, Field(ge=0, le=10000)] = 1000
    fee_bps: Percent = 0
    fixed_cents: Money = 0
    target_profit_cents: Money = 0
    allow_estimates: bool = False


class PurchaseInput(BaseModel):
    sku: Annotated[str, Field(min_length=1, max_length=100)]
    purchase_cents: Money
    purchase_shipping_cents: Money = 0
    buyer_protection_cents: Money = 0
    date: Date
    location: Annotated[str, Field(max_length=200)] = ""
    record_cash: bool = False


def _now():
    return datetime.now(timezone.utc)


def _owned(session, model, identity, workspace_id):
    obj = session.get(model, identity)
    if obj is None or obj.workspace_id != workspace_id:
        raise HTTPException(404, "Record not found")
    return obj


def _records(session, workspace_id, kinds, subject=None):
    return domain_records(session,workspace_id,kinds,[subject] if subject is not None else None)


def _owned_record(session,workspace_id,identity,kinds=None):
    row=get_record(session,workspace_id,identity,kinds)
    if row is None:raise HTTPException(404,"Record not found")
    return row


def _serialize(row):
    return {"id":str(row.id),"kind":row.kind,"subject_id":str(row.subject_id) if row.subject_id else None,
            "created_at":row.created_at.isoformat(),"updated_at":row.updated_at.isoformat(),**row.data}


def _save(session, workspace_id, kind, data, *, record_id=None, subject=None, key=None):
    if record_id:
        row = _owned_record(session,workspace_id,record_id,[kind])
    elif key:
        row = find_key(session,workspace_id,kind,key)
    else:
        row = None
    if row is None:
        row = MODELS[kind](workspace_id=workspace_id)
        session.add(row)
    write_payload(row,kind,data,subject,key)
    row.updated_at = _now()
    session.flush()
    return row


def inventory_financial_fields(session,workspace_id,items,serialized):
    """Attach shared stock economics to every category, not just bags."""
    ids=[item.id for item in items]
    records=domain_records(session,workspace_id,["expense","restoration"],ids)
    by_item,_=_expense_map([r for r in records if r.kind=="expense"])
    restorations={r.subject_id:r.data for r in records if r.kind=="restoration"}
    sources={str(r.inventory_id):r.data for r in session.execute(select(SourcingAssessment).where(
        SourcingAssessment.workspace_id==workspace_id,SourcingAssessment.inventory_id.in_(ids)
    )).scalars()} if ids else {}
    stages=states_for(session,workspace_id)
    for item,row in zip(items,serialized):
        restoration=restorations.get(item.id,{})
        target=restoration.get("target_price_cents")
        if target is None:target=row.get("effective_ask_cents")
        economics=stock_economics(item,by_item[item.id],restoration,sources.get(str(item.id)),price=target)
        row["reseller_fields"]={**economics,"restoration_stage":preparation_stage(stages,item.id),
            "repair_cost_cents":economics["repair_cents"],"target_price_cents":target}
        row["potential_margin_cents"]=economics["expected_profit_cents"]


def _safe_url(value):
    if value:
        try:
            u=urlsplit(value)
            if u.scheme not in {"https","http"} or not u.hostname or u.username or u.password:
                raise ValueError()
        except ValueError:
            raise HTTPException(422,"Enter a valid website URL")
    return value


def _norm(value):
    return " ".join(re.sub(r"[^\w]+"," ",unicodedata.normalize("NFKC",str(value or "")).casefold()).split())


def _catalog_key(brand, model):
    return hashlib.sha256((_norm(brand)+"\0"+_norm(model)).encode()).hexdigest()


def _expense_map(records):
    by_item=defaultdict(list)
    by_sale=defaultdict(list)
    for record in records:
        if record.data["scope"]=="item": by_item[record.subject_id].append(record.data)
        if record.data["scope"]=="sale": by_sale[record.subject_id].append(record.data)
    return by_item,by_sale


def _unit_extras(item, expenses):
    relevant=[e for e in expenses if e["currency"]==(item.currency or "EUR")]
    if len(relevant)!=len(expenses):
        return None,None
    return cost_allocation(relevant,1)


class TableLayout(BaseModel):
    order: list[str] = Field(default_factory=list,max_length=150)
    hidden: list[str] = Field(default_factory=list,max_length=150)
    shown: list[str] = Field(default_factory=list,max_length=150)
    customNames: list[Annotated[str,Field(min_length=1,max_length=48)]] = Field(default_factory=list,max_length=50)
    widths: dict[str, Annotated[StrictInt,Field(ge=48,le=1200)]] = Field(default_factory=dict)

    @model_validator(mode="after")
    def validate_custom_fields(self):
        names=[validate_custom_name(name) for name in self.customNames]
        if names!=self.customNames or len(set(names))!=len(names):
            raise ValueError("Custom field names must be distinct and trimmed")
        for key in [*self.order,*self.hidden,*self.shown,*self.widths]:
            if key.startswith("attr:custom:"):
                name=key.removeprefix("attr:custom:")
                if validate_custom_name(name)!=name:
                    raise ValueError("Invalid custom field column")
        return self


class SavedTableView(BaseModel):
    category: str = ""
    filters: dict[str,str] = Field(default_factory=dict)
    layout: TableLayout = Field(default_factory=TableLayout)
    widths: dict[str,Annotated[StrictInt,Field(ge=48,le=1200)]] = Field(default_factory=dict)


class TablePreferences(BaseModel):
    category: str = ""
    activeView: str = ""
    layouts: dict[str,TableLayout] = Field(default_factory=dict)
    views: dict[str,SavedTableView] = Field(default_factory=dict)


@router.put("/table-preferences/{kind}")
def save_table_preferences(kind: Literal["inventory","listing","favourite","sales"], payload: TablePreferences, context: RequestContext = Depends(require_write_context)):
    value=payload.model_dump(mode="json")
    if len(payload.views)>50 or len(payload.layouts)>30 or len(json.dumps(value))>150000:
        raise HTTPException(422,"Table preferences exceed storage limits")
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        workspace=session.get(models.Workspace,ws)
        settings=dict(workspace.settings or {})
        all_views=dict(settings.get("reseller_table_preferences") or {})
        personal=dict(all_views.get(str(context.user.id)) or {})
        personal[kind]=value
        all_views[str(context.user.id)]=personal
        settings["reseller_table_preferences"]=all_views
        workspace.settings=settings
        return {"saved":True}


class CustomFieldChange(BaseModel):
    name: str = Field(min_length=1, max_length=48)
    replacement: str | None = Field(default=None, max_length=48)
    confirm: bool = False


@router.post("/custom-fields/change")
def change_custom_field(payload: CustomFieldChange, context: RequestContext = Depends(require_write_context)):
    if not payload.confirm:
        raise HTTPException(422, "Confirm the workspace-wide field change")
    try:
        old = validate_custom_name(payload.name)
        new = validate_custom_name(payload.replacement) if payload.replacement is not None else None
    except ValueError as exc:
        raise HTTPException(422, str(exc)) from exc
    if old == new:
        raise HTTPException(422, "Enter a different field name")
    with db.session_scope() as session:
        ws = context.workspace.id
        _lock(session, ws)
        workspace = session.get(models.Workspace, ws)
        settings = dict(workspace.settings or {})
        preferences = settings.get("reseller_table_preferences") or {}
        rewritten = rename_custom_preferences(preferences, old, new)
        items = session.execute(select(models.InventoryItem).where(
            models.InventoryItem.workspace_id == ws
        ).with_for_update()).scalars()
        changes = []
        for item in items:
            try:
                attrs = rename_custom_attribute(item.attributes, old, new)
            except ValueError as exc:
                raise HTTPException(409, f"{item.sku}: {exc}") from exc
            if attrs is not None:
                changes.append((item, attrs))
        if not changes and rewritten == preferences:
            raise HTTPException(404, "Custom field not found")
        for item, attrs in changes:
            item.attributes = attrs
        settings["reseller_table_preferences"] = rewritten
        workspace.settings = settings
        return {"updated_items": len(changes),
                "preferences": rewritten.get(str(context.user.id), {})}


@router.post("/calculate")
def deal_calculator(payload: Deal, context: RequestContext = Depends(require_context)):
    return calculate_deal(payload.model_dump())


def _purchase_model(session, ws, now):
    since=now-timedelta(days=365)
    try:
        from app.model_registry import inference
        return inference(session,ws,learning_data.read_events(session,ws,since,now),since,now)
    except learning_data.LearningDataLimit:
        return None


def _purchase_scenario(data, history, model, today, calibrated=None):
    valuation=purchasing.valuation(data,history,today)
    if calibrated is not None:valuation["calibration"]=valuation_calibration.predict(calibrated,data)
    deal=data["deal"]
    price=deal.get("sale_cents") or valuation.get("suggested_sale_cents")
    features={"channel":"vinted","price_cents":price,"currency":deal["currency"],
              "views":None,"favourites":None,"attributes":{"category":data["category"],
              "brand":data.get("brand"),"model":data.get("model"),"condition":data.get("condition")}}
    forecast=model.initial_observation_scenario(features) if model and price else None
    return {"valuation":valuation,"scenario":purchasing.scenario(data,valuation,forecast)}


@router.post("/purchase-intelligence/estimate")
def purchase_estimate(payload: SourceInput,context: RequestContext=Depends(require_context)):
    if payload.category not in KNOWN_ITEM_CATEGORIES:
        raise HTTPException(422,"Unknown category")
    now=_now();data=payload.model_dump(mode="json")
    with db.session_scope() as session:
        ws=context.workspace.id
        if payload.favourite_id:
            _owned(session,models.VintedFavourite,payload.favourite_id,ws)
        try:
            calibrated=valuation_calibration.calibrate(valuation_calibration.read_sales(session,ws,now),now-timedelta(days=730),now)
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        return _purchase_scenario(data,purchasing.completed_sales(session,ws,now),
                                  _purchase_model(session,ws,now),now.date(),calibrated)


@router.post("/purchase-intelligence/plan")
def purchase_plan(payload:PurchasePlanInput,context:RequestContext=Depends(require_context)):
    import calendar
    now=_now()
    start=Date.fromisoformat(payload.month+"-01")
    end=start.replace(day=calendar.monthrange(start.year,start.month)[1])
    with db.session_scope() as session:
        ws=context.workspace.id
        finance=_financial_report(session,ws,start,end)
        month=next((m for m in finance["months"] if m["month"]==payload.month and m["currency"]==payload.currency),{})
        saved_budget=month.get("budget_cents")
        budget=payload.budget_cents if payload.budget_cents is not None else saved_budget
        if budget is None:
            raise HTTPException(422,"Set a monthly budget or enter a planning budget")
        spent=month.get("sourcing_cents",0)
        remaining=max(0,budget-spent-payload.unrecorded_cents)
        sources=_records(session,ws,["source"])
        if payload.candidate_ids is not None:
            wanted=set(payload.candidate_ids)
            if not wanted <= {r.id for r in sources}:raise HTTPException(404,"Candidate not found")
            sources=[r for r in sources if r.id in wanted]
        candidates=[];eligible=[];identities={}
        history=purchasing.completed_sales(session,ws,now)
        model=_purchase_model(session,ws,now)
        for row in sorted(sources,key=lambda r:str(r.id)):
            data=_serialize(row)
            deal=dict(data["deal"])
            if data.get("inventory_id") or data["status"] not in {"watch","review"} or deal["currency"]!=payload.currency:
                continue
            reason=None;identity=None
            if row.subject_id:
                fav=_owned(session,models.VintedFavourite,row.subject_id,ws)
                identity=("vinted",fav.external_id)
                if fav.removed_at or str(fav.status or "").casefold() not in {"active","available"}:
                    reason="favourite_unavailable"
                elif fav.currency!=payload.currency or fav.price_cents is None:
                    reason="missing_current_price"
                elif now-fav.last_seen_at>timedelta(days=3):
                    reason="stale_favourite"
                else:
                    deal["purchase_cents"]=fav.price_cents
            if identity is None and data.get("url"):
                url=urlsplit(data["url"]);match=re.search(r"/items/(\d+)",url.path)
                identity=("vinted",match.group(1)) if match and (url.hostname or "").startswith(("www.vinted.","vinted.")) else ("url",url.netloc.lower(),url.path.rstrip("/"))
            result=_purchase_scenario({**data,"deal":deal},history,model,now.date())
            s=result["scenario"]
            value=s.get("expected_realized_profit_90_cents" if payload.objective=="realized_profit" else "expected_cash_90_cents")
            cost=s.get("investment_cents")
            if not reason:
                if data["category"]=="bag" and data.get("authenticity")!="verified":reason="authentication_review"
                elif s["status"]!="scenario":reason="missing_resale_price"
                elif s["price_source"]=="manual" and not payload.allow_manual_prices:reason="manual_price_assumption"
                elif s.get("probability_source")=="manual" and not payload.allow_manual_probability:reason="manual_probability_assumption"
                elif value is None:reason="missing_probability"
                elif value<=0:reason="nonpositive_objective"
                elif cost is None or cost>remaining:reason="over_budget"
            ident=str(row.id)
            record={"id":ident,"title":data["title"],"reason":reason,**s}
            candidates.append(record)
            if reason is None:
                if identity is not None:identities[ident]=identity
                eligible.append({"id":ident,"cost_cents":cost,"value_cents":value,"group":identity})
        try:
            plan=purchasing.optimize(eligible,remaining)
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        selected=set(plan["selected_ids"])
        selected_groups={identities[i] for i in selected if i in identities}
        for candidate in candidates:
            ident=candidate["id"]
            if ident not in selected and identities.get(ident) in selected_groups:
                candidate["reason"]="duplicate_candidate"
        return {"currency":payload.currency,"month":payload.month,"budget_cents":budget,
                "recorded_sourcing_cents":spent,"unrecorded_cents":payload.unrecorded_cents,
                "available_cents":remaining,"unknown_date_orders":finance["unknown_date_orders"],
                "unresolved_acquisitions":len(finance["unresolved_acquisitions"]),
                "objective":payload.objective,"candidates":candidates,**plan}


@router.get("/purchase-intelligence/price-drops")
def purchase_price_drops(context:RequestContext=Depends(require_context)):
    now=_now()
    with db.session_scope() as session:
        ws=context.workspace.id
        sources={r.subject_id:r for r in _records(session,ws,["source"]) if r.subject_id}
        rows=[]
        for fav in session.scalars(select(models.VintedFavourite).where(
                models.VintedFavourite.workspace_id==ws,models.VintedFavourite.removed_at.is_(None))):
            if str(fav.status or "").casefold() not in {"active","available"} or now-fav.last_seen_at>timedelta(days=3):
                continue
            data=serialize_favourite(fav);p=data.get("price_change") or {}
            if not isinstance(p,dict):continue
            before,after=p.get("before"),p.get("after")
            if type(before) is not int or type(after) is not int or before<=after or after!=fav.price_cents or p.get("currency")!=fav.currency:
                continue
            try:
                at=datetime.fromisoformat(p["at"].replace("Z","+00:00"))
                if not at.tzinfo or not timedelta(0)<=now-at<=timedelta(days=30):continue
            except (ValueError,TypeError,KeyError,AttributeError):continue
            source=sources.get(fav.id)
            if source and source.data.get("status") in {"bought","pass"}:continue
            ceiling=calculate_deal(source.data["deal"])["max_purchase_cents"] if source and source.data["deal"]["currency"]==fav.currency and source.data["deal"].get("sale_cents") else None
            rows.append({"id":str(fav.id),"source_id":str(source.id) if source else None,
                         "title":fav.title,"url":fav.url,"currency":fav.currency,
                         "before_cents":before,"price_cents":after,"drop_bps":round((before-after)*10000/before),
                         "observed_at":p["at"],"max_purchase_cents":ceiling,
                         "within_ceiling":after<=ceiling if ceiling is not None else None})
        return {"rows":sorted(rows,key=lambda r:(r["within_ceiling"] is not True,-r["drop_bps"],r["id"]))}


def _source_details(session, ws, row, favourite=None):
    data = _serialize(row)
    data["calculation"] = calculate_deal(data["deal"])
    if favourite is None and row.subject_id:
        favourite = _owned(session, models.VintedFavourite, row.subject_id, ws)
    if favourite:
        data["favourite"] = {**serialize_favourite(favourite), "removed": favourite.removed_at is not None}
        if favourite.currency == data["deal"]["currency"] and favourite.price_cents is not None:
            data["current_calculation"] = calculate_deal({**data["deal"], "purchase_cents": favourite.price_cents})
    if data.get("brand") and data.get("model"):
        catalog_row = find_key(session, ws, "catalog", _catalog_key(data["brand"], data["model"]))
        if catalog_row:
            data["catalog"] = _serialize(catalog_row)
    return data


@router.get("/sourcing/favourite/{favourite_id}")
def source_for_favourite(favourite_id: uuid.UUID, context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        ws = context.workspace.id
        favourite = _owned(session, models.VintedFavourite, favourite_id, ws)
        row = find_key(session, ws, "source", str(favourite_id))
        return {"source": _source_details(session, ws, row, favourite) if row else None}


@router.get("/sourcing/{record_id}")
def source_details(record_id: uuid.UUID, context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        ws = context.workspace.id
        return _source_details(session, ws, _owned_record(session, ws, record_id, ["source"]))


@router.get("/sourcing")
def source_list(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        sources=_records(session,context.workspace.id,["source"])
        fav_ids={row.subject_id for row in sources if row.subject_id}
        favs={r.id:r for r in session.execute(select(models.VintedFavourite).where(
            models.VintedFavourite.workspace_id==context.workspace.id,models.VintedFavourite.id.in_(fav_ids))).scalars()} if fav_ids else {}
        return {"sources": [_source_details(session, context.workspace.id, row, favs.get(row.subject_id)) for row in sources]}


@router.post("/sourcing")
@router.put("/sourcing/{record_id}")
def save_source(payload: SourceInput, record_id: uuid.UUID | None = None, context: RequestContext = Depends(require_write_context)):
    if payload.category not in KNOWN_ITEM_CATEGORIES:
        raise HTTPException(422,"Unknown category")
    allowed = set(CATEGORY_FIELDS.get(payload.category, ()))
    if set(payload.item_fields) - allowed:
        raise HTTPException(422, "Invalid category-specific fields")
    _safe_url(payload.url)
    for comp in payload.comparables: _safe_url(comp.url)
    with db.session_scope() as session:
        _lock(session,context.workspace.id)
        previous=_owned_record(session,context.workspace.id,record_id,["source"]) if record_id else None
        if previous and previous.kind!="source": raise HTTPException(404,"Record not found")
        if previous and previous.data.get("inventory_id"):
            raise HTTPException(409,"This candidate has already been purchased")
        if payload.status=="bought":
            raise HTTPException(422,"Use Record purchase to create stock")
        if payload.favourite_id:
            _owned(session,models.VintedFavourite,payload.favourite_id,context.workspace.id)
            if previous is None:
                existing=find_key(session,context.workspace.id,"source",str(payload.favourite_id))
                if existing and existing.data.get("inventory_id"):
                    raise HTTPException(409,"This favourite was already purchased")
        if previous and previous.subject_id!=payload.favourite_id: raise HTTPException(422,"The linked favourite cannot change")
        key=str(payload.favourite_id) if payload.favourite_id else None
        record=_save(session,context.workspace.id,"source",payload.model_dump(mode="json"),record_id=record_id,subject=payload.favourite_id,key=key)
        return _serialize(record)


@router.post("/sourcing/{record_id}/purchase")
def convert_source(record_id: uuid.UUID,payload: PurchaseInput,context: RequestContext = Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        row=_owned_record(session,ws,record_id,["source"])
        if row.kind!="source": raise HTTPException(404,"Candidate not found")
        if row.data.get("inventory_id"): return {"inventory_id":row.data["inventory_id"],"already_recorded":True}
        if payload.date>_now().date():raise HTTPException(422,"Purchase date cannot be in the future")
        sku=payload.sku.strip()
        if not sku or session.execute(select(models.InventoryItem.id).where(models.InventoryItem.workspace_id==ws,models.InventoryItem.sku==sku)).scalar_one_or_none():
            raise HTTPException(409,"Enter a unique SKU")
        data=row.data
        cost=payload.purchase_cents+payload.purchase_shipping_cents+payload.buyer_protection_cents
        attrs={"brand":data["brand"],"model":data["model"],"source_record_id":str(row.id),"purchase_date":payload.date.isoformat(),
               "default_price_cents":data["deal"]["sale_cents"] or None,"category_user_selected":True}
        if row.subject_id:
            favourite=_owned(session,models.VintedFavourite,row.subject_id,ws)
            metadata=favourite.metadata_json or {}
            for field in CATEGORY_FIELDS.get(data["category"], ()):
                if metadata.get(field) not in (None, ""):
                    attrs[field]=metadata[field]
            attrs["source_url"]=favourite.url
        attrs.update({k:v for k,v in data.get("item_fields",{}).items() if v})
        for field in ("brand","model","isbn"):
            if data.get(field):
                attrs[field]=data[field]
        item=models.InventoryItem(workspace_id=ws,sku=sku,title=data["title"],category=data["category"],quantity=1,
            cost_cents=cost,currency=data["deal"]["currency"],location=payload.location or None,status="active",attributes=attrs)
        session.add(item);session.flush()
        record_physical_quantity(session,item,1)
        if data.get("condition"):
            item.condition=data["condition"][:100]
            item.attributes={**item.attributes,"condition":data["condition"]}
        if item.category=="bag":
            plan=RestorationInput(inspection=data.get("note",""),authenticity=data.get("authenticity","unknown"),
                                  planned_cost_cents=data["deal"].get("restoration_cents"),
                                  target_price_cents=data["deal"].get("sale_cents") or None)
            _save(session,ws,"restoration",plan.model_dump(mode="json",exclude={"stage"}),subject=item.id,key=str(item.id))
        if payload.record_cash:
            expense=ExpenseInput(scope="acquisition",subject_id=item.id,category="acquisition",amount_cents=cost,
                                 currency=item.currency,date=payload.date,note="Sourcing purchase")
            _save(session,ws,"expense",expense.model_dump(mode="json"),subject=item.id,key="source:"+str(row.id))
        row.data={**data,"status":"bought","inventory_id":str(item.id),"actual_purchase":payload.model_dump(mode="json")}
        row.updated_at=_now()
        session.flush()
        reconcile_existing_purchases(session,row)
        return {"inventory_id":str(item.id),"already_recorded":False}


class PurchaseLinkInput(BaseModel):
    sale_id: uuid.UUID
    confirm: bool = False


@router.get("/sourcing/{record_id}/purchase-links")
def source_purchase_links(record_id: uuid.UUID, q: str = "", context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        source=_owned_record(session,ws,record_id,["source"])
        if source.inventory_id is None:
            raise HTTPException(422,"Record the purchase first")
        item=_owned(session,models.InventoryItem,source.inventory_id,ws)
        rows=session.execute(select(models.Sale).where(
            models.Sale.workspace_id==ws,models.Sale.direction=="buy",
            models.Sale.currency==item.currency
        ).order_by(models.Sale.occurred_at.desc())).scalars()
        query=q.strip().casefold()
        linked=[];candidates=[]
        for sale in rows:
            extra=sale.extra or {}
            owner=extra.get("reseller_source_id")
            if owner==str(source.id):
                linked.append(str(sale.id))
            if not usable_purchase(sale) or owner not in (None,"",str(source.id)):
                continue
            if sale.inventory_item_id not in (None,item.id):
                continue
            if query and query not in " ".join(str(v or "") for v in (sale.title,sale.external_order_id,sale.channel,sale.counterparty)).casefold() and owner!=str(source.id):
                continue
            candidates.append({"id":str(sale.id),"title":sale.title or sale.external_order_id,
                "order_id":sale.external_order_id,"channel":sale.channel,"amount_cents":sale.total_cents,
                "currency":sale.currency,"date":sale.occurred_at.isoformat() if sale.occurred_at else None,
                "status":sale.status,"linked":owner==str(source.id)})
        candidates.sort(key=lambda r:not r["linked"])
        return {"linked":linked,"candidates":candidates[:100],"truncated":len(candidates)>100}


@router.put("/sourcing/{record_id}/purchase-links")
def link_source_purchase(record_id: uuid.UUID, payload: PurchaseLinkInput, context: RequestContext = Depends(require_write_context)):
    if not payload.confirm:
        raise HTTPException(422,"Confirm the selected marketplace purchase")
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        source=_owned_record(session,ws,record_id,["source"])
        if source.inventory_id is None:
            raise HTTPException(422,"Record the purchase first")
        item=_owned(session,models.InventoryItem,source.inventory_id,ws)
        sale=_owned(session,models.Sale,payload.sale_id,ws)
        owner=(sale.extra or {}).get("reseller_source_id")
        if not usable_purchase(sale) or sale.currency!=item.currency:
            raise HTTPException(422,"Select a valid purchase in the stock currency")
        if owner not in (None,"",str(source.id)) or sale.inventory_item_id not in (None,item.id):
            raise HTTPException(409,"This purchase already belongs to another acquisition or stock item")
        # Replace only source attribution. An existing stock relation may have
        # been established independently, so never detach it on this action.
        for previous in session.execute(select(models.Sale).where(
            models.Sale.workspace_id==ws,models.Sale.direction=="buy",
            models.Sale.extra["reseller_source_id"].as_string()==str(source.id),
            models.Sale.id!=sale.id
        )).scalars():
            extra=dict(previous.extra or {})
            extra.pop("reseller_source_id",None)
            extra.pop("reseller_source_link_mode",None)
            previous.extra=extra
        sale.inventory_item_id=item.id
        sale.extra={**(sale.extra or {}),"reseller_source_id":str(source.id),"reseller_source_link_mode":"manual"}
        source.data={**source.data,"manual_purchase_id":str(sale.id)}
        source.updated_at=_now()
        return {"purchase_id":str(sale.id),"inventory_id":str(item.id)}


@router.get("/catalog")
def catalog(context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        rows=_records(session,context.workspace.id,["catalog"])
        items=session.execute(select(models.InventoryItem).where(models.InventoryItem.workspace_id==context.workspace.id,models.InventoryItem.category=="bag")).scalars().all()
        observed=defaultdict(lambda:{"stock":0,"sold":0,"asks":[]})
        for item in items:
            attrs=item.attributes or {}
            brand,model=attrs.get("brand"),attrs.get("model")
            if brand and model:
                key=_catalog_key(brand,model)
                entry=observed[key]
                entry["brand"],entry["model"]=brand,model
                entry["stock"]+=max(0,item.quantity) if item.status=="active" else 0
                entry["sold"]+=int(item.status=="sold")
        result=[]
        for row in rows:
            data=_serialize(row)
            data["observed"]=observed.pop(row.record_key,{"stock":0,"sold":0})
            result.append(data)
        return {"catalog":result,"observed":[v for v in observed.values()]}


@router.get("/catalog/lookup")
def catalog_lookup(brand: str, model: str, context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        row=find_key(session,context.workspace.id,"catalog",_catalog_key(brand,model))
        return {"record":_serialize(row) if row else None}


@router.post("/catalog")
@router.put("/catalog/{record_id}")
def save_catalog(payload: CatalogInput,record_id: uuid.UUID | None = None,context: RequestContext = Depends(require_write_context)):
    _safe_url(payload.reference_url)
    if not payload.brand.strip() or not payload.model.strip(): raise HTTPException(422,"Brand and model are required")
    with db.session_scope() as session:
        _lock(session,context.workspace.id)
        key=_catalog_key(payload.brand,payload.model)
        existing=find_key(session,context.workspace.id,"catalog",key)
        if record_id and existing and existing.id!=record_id:
            raise HTTPException(409,"This brand and model already exists")
        row=_save(session,context.workspace.id,"catalog",payload.model_dump(mode="json"),record_id=record_id,key=key)
        return _serialize(row)


@router.get("/items/{item_id}")
def item_tools(item_id: uuid.UUID,context: RequestContext = Depends(require_context)):
    with db.session_scope() as session:
        item=_owned(session,models.InventoryItem,item_id,context.workspace.id)
        rows=_records(session,context.workspace.id,["restoration","expense"],item.id)
        photos=session.execute(select(RestorationPhoto.id,RestorationPhoto.created_at,RestorationPhoto.label,RestorationPhoto.phase,RestorationPhoto.task_id).where(
            RestorationPhoto.workspace_id==context.workspace.id,RestorationPhoto.item_id==item.id,RestorationPhoto.phase!="listing")).all()
        expenses=[_serialize(row) for row in rows if row.kind=="expense" and row.data["scope"] in {"item","acquisition"}]
        item_expenses=[e for e in expenses if e["scope"]=="item"]
        extras,minutes=_unit_extras(item,item_expenses)
        restore=next((_serialize(row) for row in rows if row.kind=="restoration"),None)
        if item.category=="bag":
            restore={**(restore or {}),"stage":preparation_stage(states_for(session,context.workspace.id),item.id)}
        cost,_=effective_item_cost(item,item.workspace.settings)
        return {"item":{"id":str(item.id),"title":item.title,"sku":item.sku,"category":item.category,
            "currency":item.currency or "EUR","cost_cents":cost,"quantity":item.quantity,"attributes":item.attributes},
            "restoration":restore,"expenses":expenses,"extra_unit_cents":extras,"minutes_per_unit":minutes,
            "photos":[{"id":str(p.id),"date":p.created_at.isoformat(),"label":p.label,"phase":p.phase,"task_id":p.task_id} for p in photos],
            "listing_photos":list_photo_summaries(session,context.workspace.id,item.id)}


@router.put("/items/{item_id}/restoration")
def save_restoration(item_id:uuid.UUID,payload:RestorationInput,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        item=_owned(session,models.InventoryItem,item_id,ws)
        if item.category!="bag": raise HTTPException(422,"Restoration is available for bags")
        try:
            validate_preparation_stage(payload.stage,[t.model_dump() for t in payload.tasks])
        except ValueError as exc:
            raise HTTPException(422,str(exc)) from exc
        task_ids=[str(task.id) for task in payload.tasks]
        if len(set(task_ids))!=len(task_ids):
            raise HTTPException(422,"Duplicate repair task")
        linked=set(session.execute(select(RestorationPhoto.task_id).where(RestorationPhoto.item_id==item.id,RestorationPhoto.workspace_id==ws,RestorationPhoto.task_id.is_not(None))).scalars())
        if linked-set(task_ids):
            raise HTTPException(409,"Remove linked photos before deleting a repair task")
        row=_save(session,ws,"restoration",payload.model_dump(mode="json",exclude={"stage"}),subject=item.id,key=str(item.id))
        state=session.get(SellerWorkflowState,(ws,"prep:"+str(item.id)))
        if state is None:
            state=SellerWorkflowState(workspace_id=ws,task_key="prep:"+str(item.id),data={})
            session.add(state)
        state.data={**(state.data or {}),"stage":payload.stage}
        state.updated_at=_now()
        return {**_serialize(row),"stage":payload.stage}


@router.post("/items/{item_id}/photos")
async def add_photo(item_id:uuid.UUID,photo:UploadFile=File(...),label: str=Form("",max_length=200),phase: Literal["before","during","after"]=Form("before"),task_id: str=Form(""),context:RequestContext=Depends(require_write_context)):
    blob=await photo.read(8*1024*1024+1)
    if not blob or len(blob)>8*1024*1024: raise HTTPException(413,"Photo limit is 8 MB")
    try:
        normalized, captured = photo_library.prepare(blob)
    except Exception as exc:
        raise HTTPException(422,"Use a supported image under 30 megapixels") from exc
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        item=_owned(session,models.InventoryItem,item_id,ws)
        if item.category!="bag": raise HTTPException(422,"Defect photos are available for bags")
        count=len(session.execute(select(RestorationPhoto.id).where(RestorationPhoto.workspace_id==ws,RestorationPhoto.item_id==item.id,RestorationPhoto.phase!="listing")).all())
        if count>=20: raise HTTPException(422,"Maximum 20 defect photos per bag")
        if task_id:
            restoration=find_key(session,ws,"restoration",str(item.id))
            if not restoration or task_id not in {str(t.get("id")) for t in restoration.data.get("tasks",[])}:
                raise HTTPException(422,"Select a saved repair task")
        row=_save(session,ws,"photo",{"jpeg":base64.b64encode(normalized).decode(),"label":label,"phase":phase,"task_id":task_id or None},subject=item.id)
        return {"id":str(row.id)}


@router.get("/photos/{record_id}")
def get_photo(record_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        row=_owned_record(session,context.workspace.id,record_id,["photo"])
        if row.kind!="photo": raise HTTPException(404,"Photo not found")
        _owned(session,models.InventoryItem,row.subject_id,context.workspace.id)
        return Response(row.image,media_type="image/jpeg",headers={"Cache-Control":"private, no-store"})


@router.post("/expenses")
@router.put("/expenses/{record_id}")
def save_expense(payload:ExpenseInput,record_id:uuid.UUID|None=None,context:RequestContext=Depends(require_write_context)):
    if payload.date>_now().date(): raise HTTPException(422,"Expense date cannot be in the future")
    if (payload.scope=="acquisition")!=(payload.category=="acquisition"): raise HTTPException(422,"Acquisition cash entries require the acquisition category")
    if payload.scope!="item" and payload.units!=1: raise HTTPException(422,"Batch units apply to stock costs")
    if payload.scope=="overhead" and payload.subject_id: raise HTTPException(422,"Overhead has no item or order")
    if payload.scope in {"item","sale","acquisition"} and payload.subject_id is None: raise HTTPException(422,"Select an item or order")
    with db.session_scope() as session:
        ws=context.workspace.id
        _lock(session,ws)
        if payload.subject_id:
            obj=_owned(session,models.Sale if payload.scope=="sale" else models.InventoryItem,payload.subject_id,ws)
            if (obj.currency or "EUR")!=payload.currency: raise HTTPException(422,"Currency must match the item or order")
            if payload.scope=="sale" and obj.direction!="sell": raise HTTPException(422,"Select a seller order")
            if payload.scope=="acquisition":
                linked_purchase=session.execute(select(models.Sale.id).where(models.Sale.workspace_id==ws,
                    models.Sale.inventory_item_id==payload.subject_id,models.Sale.direction=="buy")).first()
                if linked_purchase:raise HTTPException(409,"A marketplace purchase is already linked to this stock item")
        if record_id:
            existing=_owned_record(session,ws,record_id,["expense"])
            if existing.kind!="expense":raise HTTPException(404,"Expense not found")
            if existing.record_key:raise HTTPException(409,"Purchase cash entries are linked to their source record")
            if existing.subject_id!=payload.subject_id or existing.data["scope"]!=payload.scope:raise HTTPException(422,"Expense scope cannot change")
        row=_save(session,ws,"expense",payload.model_dump(mode="json"),record_id=record_id,subject=payload.subject_id)
        # Re-review affected sales after editing costs; an old confirmation is no longer sufficient.
        if payload.scope=="sale":
            for review in _records(session,ws,["sale_review"],payload.subject_id):review.data={**review.data,"complete":False}
        elif payload.scope=="item":
            related=session.execute(select(models.Sale.id).where(models.Sale.workspace_id==ws,models.Sale.inventory_item_id==payload.subject_id)).scalars().all()
            if related:
                for review in domain_records(session,ws,["sale_review"],related):review.data={**review.data,"complete":False}
        return _serialize(row)


def _sale_snapshot(session, workspace_id, sale, item, review=None):
    subjects=[sale.id]+([item.id] if item is not None else [])
    expenses=domain_records(session,workspace_id,["expense"],subjects)
    by_item,by_sale=_expense_map(expenses)
    return sale_financial_inputs(sale,item,by_item[sale.inventory_item_id],by_sale[sale.id],review)


@router.get("/sales/{sale_id}")
def sale_tools(sale_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        sale=_owned(session,models.Sale,sale_id,context.workspace.id)
        if sale.direction!="sell":raise HTTPException(422,"Select a seller order")
        item=session.get(models.InventoryItem,sale.inventory_item_id) if sale.inventory_item_id else None
        if item and item.workspace_id!=context.workspace.id:item=None
        records=_records(session,context.workspace.id,["expense","sale_review"],sale.id)
        review=next((r.data for r in records if r.kind=="sale_review"),{})
        financial=_sale_snapshot(session,context.workspace.id,sale,item,review)
        cost,source=financial["acquisition_cents"],financial["cost_source"]
        return {"sale":{"id":str(sale.id),"title":sale.title or sale.external_order_id,"currency":sale.currency or "EUR",
                        "amount_cents":sale.total_cents,"acquisition_cents":cost,"cost_source":source},
                "expenses":[_serialize(r) for r in records if r.kind=="expense" and r.data["scope"]=="sale"],
                "financial":financial,"review":review,"reviewed":review_matches(review,financial)}


@router.get("/subjects")
def expense_subjects(context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        items=session.execute(select(models.InventoryItem.id,models.InventoryItem.title,models.InventoryItem.sku,models.InventoryItem.currency).where(models.InventoryItem.workspace_id==ws).order_by(models.InventoryItem.title)).all()
        sales=session.execute(select(models.Sale.id,models.Sale.title,models.Sale.external_order_id,models.Sale.currency).where(models.Sale.workspace_id==ws,models.Sale.direction=="sell").order_by(models.Sale.occurred_at.desc())).all()
        return {"items":[{"id":str(i.id),"title":i.title,"sku":i.sku,"currency":i.currency or "EUR"} for i in items],
                "sales":[{"id":str(s.id),"title":s.title or s.external_order_id,"currency":s.currency or "EUR"} for s in sales]}


@router.put("/sales/{sale_id}/review")
def save_sale_review(sale_id:uuid.UUID,payload:ReviewInput,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        sale=_owned(session,models.Sale,sale_id,ws)
        if sale.direction!="sell":raise HTTPException(422,"Select a seller order")
        item=session.get(models.InventoryItem,sale.inventory_item_id) if sale.inventory_item_id else None
        if item and item.workspace_id!=ws:item=None
        if payload.settlement_date and payload.settlement_date>_now().date():
            raise HTTPException(422,"Settlement date cannot be in the future")
        review=payload.model_dump(mode="json")
        financial=_sale_snapshot(session,ws,sale,item,review)
        if payload.complete and not financial["ready"]:
            raise HTTPException(422,"Confirm order quantity, actual acquisition cost and completed sale before reviewing")
        data={**review,"fingerprint":financial["fingerprint"] if payload.complete else None}
        return _serialize(_save(session,ws,"sale_review",data,subject=sale_id,key=str(sale_id)))


@router.post("/budgets")
def save_budget(payload:BudgetInput,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        return _serialize(_save(session,ws,"budget",payload.model_dump(),key=payload.month+":"+payload.currency))


@router.delete("/records/{record_id}")
def delete_record(record_id:uuid.UUID,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        row=_owned_record(session,ws,record_id)
        if row.kind not in {"expense","source","catalog","photo","budget"}: raise HTTPException(422,"Record cannot be deleted")
        if row.kind=="source" and row.data.get("inventory_id") or row.kind=="expense" and row.record_key:
            raise HTTPException(409,"This record belongs to a recorded purchase")
        if row.kind=="photo":
            _owned(session,models.InventoryItem,row.subject_id,ws)
        if row.kind=="expense":
            scope=row.data["scope"]
            related=[row.subject_id] if scope=="sale" else session.execute(select(models.Sale.id).where(
                models.Sale.workspace_id==ws,models.Sale.inventory_item_id==row.subject_id)).scalars().all() if scope=="item" else []
            if related:
                for review in domain_records(session,ws,["sale_review"],related):
                    review.data={**review.data,"complete":False}
        session.delete(row)
        return {"ok":True}


def _ask(item,listings):
    return effective_ask(item,listings)[0]


def _publication_record(session,ws,item_id):
    return session.get(SellerWorkflowState,(ws,"publication:"+str(item_id)))


def _publication_listings(session,ws,item_id):
    return list(session.scalars(select(models.ChannelListing).where(models.ChannelListing.workspace_id==ws,
                          models.ChannelListing.inventory_item_id==item_id,models.ChannelListing.channel=="vinted")))


def _publication_listing(r):
    return {"id":str(r.id),"title":r.title,"status":r.status,"url":r.url,
            "external_id":r.external_id,"price_cents":r.price_cents,"currency":r.currency,
            "first_seen_at":r.first_seen_at.isoformat() if r.first_seen_at else None,
            "favourites":(r.extra or {}).get("favourites"),
            "dashboard_removed":bool((r.extra or {}).get("dashboard_removed"))}


def _publication_preview(session,ws,item_id,original=None):
    item=_owned(session,models.InventoryItem,item_id,ws)
    listings=_publication_listings(session,ws,item_id)
    photos=list_photo_summaries(session,ws,item_id)
    row=_publication_record(session,ws,item_id)
    plan=dict(row.data) if row else None
    if plan and plan["status"] in {"completed","cancelled"}:
        plan=None
    if original and not any(l.id==original for l in listings):
        raise HTTPException(404,"Original listing is not linked to this stock")
    if plan and original and plan.get("original_listing_id")!=str(original):
        raise HTTPException(409,"This stock already has a different open publication plan")
    draft=plan or publication.generate(item,listings,photos)
    quality=publication.quality(item,draft,photos)
    active=[l for l in listings if l.status=="active" and not (l.extra or {}).get("dashboard_removed")]
    suggestions=[]
    for l in active:
        started=listing_started_at(l)
        age=(_now()-started).days if started and started<=_now() else None
        suggestions.append({**_publication_listing(l),"age_days":age})
    return {"item":{"id":str(item.id),"sku":item.sku,"title":item.title,"category":item.category,
                    "currency":item.currency or "EUR","quantity":item.quantity},
            "draft":draft,"quality":quality,"photos":photos,
            "listings":[_publication_listing(l) for l in listings],
            "active_listings":suggestions,"plan":plan,"revision":row.updated_at.isoformat() if row else None,
            "original_listing_id":plan.get("original_listing_id") if plan else str(original) if original else None}


@router.get("/publication/items/{item_id}")
def publication_preview(item_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:return _publication_preview(session,context.workspace.id,item_id)


@router.get("/publication/listings/{listing_id}")
def publication_listing_preview(listing_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        listing=_owned(session,models.ChannelListing,listing_id,ws)
        if listing.channel!="vinted" or not listing.inventory_item_id:
            raise HTTPException(422,"Link the Vinted listing to physical stock first")
        return _publication_preview(session,ws,listing.inventory_item_id,listing_id)


@router.get("/publication/plans")
def publication_plans(context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        states=states_for(session,ws)
        items={str(r.id):r for r in session.scalars(select(models.InventoryItem).where(models.InventoryItem.workspace_id==ws))}
        active={str(x) for x in session.scalars(select(models.ChannelListing.inventory_item_id).where(
            models.ChannelListing.workspace_id==ws,models.ChannelListing.channel=="vinted",
            models.ChannelListing.status=="active",models.ChannelListing.inventory_item_id.is_not(None)))}
        rows=[]
        for key,data in states.items():
            if not key.startswith("publication:"):continue
            item=items.get(key.split(":",1)[1])
            if not item:continue
            rows.append({**data,"item_id":str(item.id),"stock_title":item.title,"sku":item.sku,
                         "stock_available":item.status=="active" and item.quantity>0 and is_physical(item)})
        planned={r["item_id"] for r in rows if r["status"] in {"draft","ready","scheduled"}}
        available=[{"id":i,"title":r.title,"sku":r.sku,"category":r.category}
                   for i,r in items.items() if r.status=="active" and r.quantity>0 and is_physical(r) and i not in active and i not in planned]
        history=[data for key,data in states.items() if key.startswith("publication-history:")]
        return {"plans":sorted(rows,key=lambda r:(r.get("scheduled_at") or "9999",r["item_id"])),
                "unlisted":sorted(available,key=lambda r:(r["title"].casefold(),r["id"])),
                "history":sorted(history,key=lambda r:r.get("finished_at",""),reverse=True)[:100]}


@router.get("/publication/timing")
def publication_timing(days:int=365,timezone_name:str="UTC",category:str|None=None,context:RequestContext=Depends(require_context)):
    from zoneinfo import ZoneInfoNotFoundError
    if not 30<=days<=730 or len(timezone_name)>100:
        raise HTTPException(422,"Choose a 30–730 day history and valid timezone")
    now=_now()
    try:
        with db.session_scope() as session:
            return publication.timing_report(session,context.workspace.id,now-timedelta(days=days),now,timezone_name,category)
    except (ValueError,ZoneInfoNotFoundError) as exc:
        raise HTTPException(422,str(exc)) from exc


@router.put("/publication/items/{item_id}")
def save_publication_plan(item_id:uuid.UUID,payload:PublicationPlanInput,context:RequestContext=Depends(require_write_context)):
    now=_now()
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        item=_owned(session,models.InventoryItem,item_id,ws)
        if not is_physical(item) or item.quantity<=0 or item.status!="active":
            raise HTTPException(422,"Confirm available physical stock")
        row=_publication_record(session,ws,item_id)
        if payload.revision!=(row.updated_at.isoformat() if row else None):
            raise HTTPException(409,"Plan changed. Reopen the draft.")
        previous=row.data if row and row.data["status"] in {"draft","ready","scheduled"} else None
        listings=_publication_listings(session,ws,item_id)
        active=[l for l in listings if l.status=="active" and not (l.extra or {}).get("dashboard_removed")]
        old_id=str(payload.original_listing_id) if payload.original_listing_id else None
        if previous and (previous["mode"]!=payload.mode or previous.get("original_listing_id")!=old_id):
            raise HTTPException(409,"Cancel the open plan before changing its original listing")
        if payload.mode=="relist":
            original=next((l for l in listings if l.id==payload.original_listing_id),None)
            if original is None:raise HTTPException(404,"Original listing is not linked to this stock")
            if not previous and (original not in active or len(active)!=1):
                raise HTTPException(422,"Select the single active original listing")
            if original.status=="sold":raise HTTPException(409,"Original listing is sold")
        elif old_id is not None or (not previous and active):
            raise HTTPException(409,"Existing active listing; use reviewed relisting instead")
        photos=list_photo_summaries(session,ws,item_id)
        if payload.photo_digest!=publication.photo_digest(photos):
            raise HTTPException(409,"Photo order or content changed. Reopen and review.")
        data=payload.model_dump(mode="json",exclude={"revision"})
        data.update({"title":payload.title.strip(),"description":payload.description.strip(),
                     "currency":item.currency or "EUR","item_id":str(item.id),
                     "plan_id":previous["plan_id"] if previous else str(uuid.uuid4()),
                     "created_at":previous["created_at"] if previous else now.isoformat(),
                     "stock_title":item.title,"sku":item.sku})
        if payload.scheduled_at and (payload.scheduled_at.tzinfo is None or
            not payload.reviewed or (payload.scheduled_at<now and (not previous or previous.get("scheduled_at")!=data["scheduled_at"]))):
            raise HTTPException(422,"Review the draft and use a future timezone-aware schedule")
        quality=publication.quality(item,data,photos)
        if payload.reviewed and any(c["blocking"] for c in quality["checks"]):
            raise HTTPException(422,"Resolve blocking draft checks before marking reviewed")
        data["status"]="scheduled" if payload.scheduled_at else "ready" if payload.reviewed else "draft"
        if row is None:
            row=SellerWorkflowState(workspace_id=ws,task_key="publication:"+str(item_id))
            session.add(row)
        row.data=data;row.updated_at=now;session.flush()
        return {"plan":data,"quality":quality,"revision":row.updated_at.isoformat()}


def _archive_publication(session,ws,row,data,now):
    row.data=data;row.updated_at=now
    key="publication-history:"+data["plan_id"]
    archive=session.get(SellerWorkflowState,(ws,key))
    if archive is None:
        session.add(SellerWorkflowState(workspace_id=ws,task_key=key,data=data,updated_at=now))


@router.post("/publication/items/{item_id}/complete")
def complete_publication_plan(item_id:uuid.UUID,payload:PublicationCompletion,context:RequestContext=Depends(require_write_context)):
    if not payload.confirm:raise HTTPException(422,"Confirm manual publication and stock linkage")
    now=_now()
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        item=_owned(session,models.InventoryItem,item_id,ws)
        row=_publication_record(session,ws,item_id)
        if row is None:raise HTTPException(404,"Publication plan not found")
        plan=row.data
        if plan["status"]=="completed" and plan.get("new_listing_id")==str(payload.listing_id):
            return {"plan":plan,"already_completed":True}
        if payload.revision!=row.updated_at.isoformat() or plan["status"] not in {"ready","scheduled"}:
            raise HTTPException(409,"Review and reopen the saved plan first")
        if not is_physical(item) or item.quantity<=0 or item.status!="active":
            raise HTTPException(409,"Physical stock is unavailable")
        listings=_publication_listings(session,ws,item_id)
        new=next((l for l in listings if l.id==payload.listing_id),None)
        original=next((l for l in listings if str(l.id)==plan.get("original_listing_id")),None)
        if not new or new.status!="active" or (new.extra or {}).get("dashboard_removed") or new is original:
            raise HTTPException(422,"Sync and link the new active Vinted listing to the same physical stock")
        created=datetime.fromisoformat(plan["created_at"])
        if not new.first_seen_at or new.first_seen_at<created:
            raise HTTPException(422,"Replacement must be observed after the plan was created")
        if plan["mode"]=="relist" and (original is None or original.status not in {"inactive","ended"}):
            raise HTTPException(409,"Sync removal of the original listing before recording the replacement")
        if any(l.id!=new.id and l.status=="active" and not (l.extra or {}).get("dashboard_removed") for l in listings):
            raise HTTPException(409,"Another active Vinted listing still refers to this stock")
        photos=list_photo_summaries(session,ws,item_id)
        if publication.photo_digest(photos)!=plan["photo_digest"]:
            raise HTTPException(409,"Photo set changed; review and save the plan again")
        event=ListingIntervention(workspace_id=ws,listing_id=new.id,kind="relist" if original else "publication",
                                  happened_at=now,note="Seller confirmed manual publication; plan "+plan["plan_id"]+
                                  ("; original "+str(original.id) if original else ""),price_cents=new.price_cents)
        session.add(event);session.flush()
        finished={**plan,"status":"completed","finished_at":now.isoformat(),
                  "new_listing_id":str(new.id),"intervention_id":str(event.id)}
        _archive_publication(session,ws,row,finished,now)
        return {"plan":finished,"already_completed":False}


@router.post("/publication/items/{item_id}/cancel")
def cancel_publication_plan(item_id:uuid.UUID,payload:PublicationCancel,context:RequestContext=Depends(require_write_context)):
    if not payload.confirm:raise HTTPException(422,"Confirm cancellation")
    now=_now()
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws);_owned(session,models.InventoryItem,item_id,ws)
        row=_publication_record(session,ws,item_id)
        if not row:raise HTTPException(404,"Publication plan not found")
        if payload.revision!=row.updated_at.isoformat() or row.data["status"] not in {"draft","ready","scheduled"}:
            raise HTTPException(409,"Plan changed or already finished")
        data={**row.data,"status":"cancelled","finished_at":now.isoformat()}
        _archive_publication(session,ws,row,data,now)
        return {"plan":data}


class TrainingPolicyInput(BaseModel):
    enabled: bool = False
    days: Annotated[StrictInt, Field(ge=90,le=730)] = 365
    interval_days: Annotated[StrictInt, Field(ge=1,le=30)] = 7

class ModelActivation(BaseModel):
    version_id: uuid.UUID | None = None
    confirm: bool = False

class ExperimentInput(BaseModel):
    kind: Literal["price","cover","description","relist","timing","bundle"]
    title: Annotated[str, Field(min_length=1,max_length=150)]
    item_ids: list[uuid.UUID] = Field(min_length=2,max_length=200)
    horizon_days: Literal[7,30,90] = 30
    timezone: Annotated[str, Field(max_length=100)] = "UTC"
    confirm: bool = False

class ExperimentConfirmation(BaseModel):
    listing_ids: list[uuid.UUID] = Field(min_length=1,max_length=2)
    confirm: bool = False

@router.get("/learning/models")
def model_status(context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:return model_registry.status(session,context.workspace.id)

@router.put("/learning/policy")
def model_policy(payload:TrainingPolicyInput,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        previous=model_registry.policy(session,ws) or {}
        model_registry.save_policy(session,ws,{**previous,**payload.model_dump(),
            "next_at":learning_data.iso(_now()) if payload.enabled else None})
    return {"saved":True}

@router.post("/learning/train")
def train_model(payload:TrainingPolicyInput,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws)
        job=model_registry.queue_locked(session,ws,{"days":payload.days,"scheduled":False},_now())
        return {"job_id":str(job.id),"status":job.status}

@router.post("/learning/activate")
def activate_model(payload:ModelActivation,context:RequestContext=Depends(require_write_context)):
    if not payload.confirm:raise HTTPException(422,"Confirm model activation or rollback")
    try:
        with db.session_scope() as session:
            ws=context.workspace.id;_lock(session,ws);model_registry.activate(session,ws,payload.version_id)
    except ValueError as exc:raise HTTPException(422,str(exc)) from exc
    return {"saved":True}

@router.get("/experiments")
def experiment_list(context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        return {"protocols":selling_experiments.PROTOCOLS,"rows":[{"id":str(row.id),"title":row.data["title"],
            "kind":row.data["kind"],"status":row.data["status"],"deadline":row.data["deadline"],
            "assigned":len(row.data["assignments"])} for row in selling_experiments.experiments(session,context.workspace.id)]}

@router.get("/experiments/candidates")
def experiment_candidates(kind:Literal["price","cover","description","relist","timing","bundle"],
                          context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        return {"rows":selling_experiments.candidates(session,context.workspace.id,kind,_now())}

@router.post("/experiments")
def create_experiment(payload:ExperimentInput,context:RequestContext=Depends(require_write_context)):
    if not payload.confirm:raise HTTPException(422,"Confirm the randomized experiment protocol")
    try:
        with db.session_scope() as session:
            ws=context.workspace.id;_lock(session,ws)
            row=selling_experiments.create(session,ws,payload.kind,payload.title,[str(i) for i in payload.item_ids],
                payload.horizon_days,payload.timezone,_now())
            return {"id":str(row.id)}
    except (ValueError,KeyError) as exc:raise HTTPException(422,str(exc)) from exc

def _experiment(session,ws,ident):
    row=session.get(SellingExperiment,ident)
    if row is None or row.workspace_id!=ws:raise HTTPException(404,"Experiment not found")
    return row

@router.get("/experiments/{experiment_id}")
def experiment_details(experiment_id:uuid.UUID,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        try:return selling_experiments.details(session,ws,_experiment(session,ws,experiment_id),_now())
        except ValueError as exc:raise HTTPException(422,str(exc)) from exc

@router.post("/experiments/{experiment_id}/assignments/{assignment_id}/confirm")
def confirm_experiment(experiment_id:uuid.UUID,assignment_id:uuid.UUID,payload:ExperimentConfirmation,
                       context:RequestContext=Depends(require_write_context)):
    try:
        with db.session_scope() as session:
            ws=context.workspace.id;_lock(session,ws);row=_experiment(session,ws,experiment_id)
            selling_experiments.confirm(session,ws,row,str(assignment_id),[str(i) for i in payload.listing_ids],_now(),payload.confirm)
    except ValueError as exc:raise HTTPException(422,str(exc)) from exc
    return {"saved":True}

@router.post("/experiments/{experiment_id}/finish")
def finish_experiment(experiment_id:uuid.UUID,context:RequestContext=Depends(require_write_context)):
    with db.session_scope() as session:
        ws=context.workspace.id;_lock(session,ws);row=_experiment(session,ws,experiment_id)
        if row.data["status"]=="running":
            row.data={**row.data,"status":"finished" if _now()>=datetime.fromisoformat(row.data["deadline"]) else "stopped_early",
                      "finished_at":learning_data.iso(_now())}
    return {"saved":True}


@router.get("/cross-list/priorities")
def cross_priorities(channel: str="vestiaire", currency: Currency="EUR", fee_bps: Annotated[int, Field(ge=0,le=9900)]=0,
                     fixed_cents: Annotated[int, Field(ge=0,le=100_000_000)]=0,
                     minimum_profit_cents: Annotated[int, Field(ge=0,le=100_000_000)]=0,
                     context: RequestContext=Depends(require_context)):
    if channel not in cross_listing_priority.DESTINATIONS:
        raise HTTPException(422,"Unsupported destination")
    with db.session_scope() as session:
        return cross_listing_priority.report(session,context.workspace.id,channel,currency,
                                             fee_bps,fixed_cents,minimum_profit_cents)


@router.get("/ageing")
def ageing_report(days:int=365,context:RequestContext=Depends(require_context)):
    if not 30<=days<=730:
        raise HTTPException(422,"Choose 30–730 history days")
    end=_now()
    try:
        with db.session_scope() as session:
            return inventory_ageing.build_report(session,context.workspace.id,end-timedelta(days=days),end)
    except learning_data.LearningDataLimit as exc:
        raise HTTPException(422,str(exc)) from exc


@router.post("/books/discover")
def discover_books(payload:BookDiscoveryInput,context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        items=session.execute(select(models.InventoryItem).where(
            models.InventoryItem.workspace_id==ws,models.InventoryItem.category=="book",
            models.InventoryItem.status=="active",models.InventoryItem.quantity>0)).scalars().all()
        listings=defaultdict(list)
        for listing in session.execute(select(models.ChannelListing).where(
            models.ChannelListing.workspace_id==ws,models.ChannelListing.status=="active")).scalars():
            if not (listing.extra or {}).get("dashboard_removed"):
                listings[listing.inventory_item_id].append(listing)
        expenses,_=_expense_map(domain_records(session,ws,["expense"]))
        rows=[]
        now=_now()
        for item in items:
            if not is_physical(item):
                continue
            attrs=item.attributes or {}
            custom=attrs.get("custom_fields") or {}
            custom={str(k).casefold():v for k,v in custom.items()} if isinstance(custom,dict) else {}
            starts=[listing_started_at(l) for l in listings[item.id] if l.channel=="vinted"]
            starts=[d for d in starts if d is not None and d<=now]
            economics=stock_economics(item,expenses[item.id])
            rows.append({"id":str(item.id),"title":item.title,"sku":item.sku,
                         "isbn":book_bundles.edition_isbn(attrs.get("isbn")),
                         "author":attrs.get("author"),"language":attrs.get("language"),
                         "genre":attrs.get("genre") or custom.get("genre"),
                         "series":attrs.get("series") or custom.get("series"),
                         "currency":item.currency or "EUR","available":item.quantity,"quantity":1,
                         "age_days":(now-min(starts)).days if starts else None,
                         "ask_cents":_ask(item,listings[item.id]),
                         "cost_cents":economics["actual_investment_cents"],
                         "cost_source":economics["cost_source"],"estimated":economics["estimated"]})
        values=payload.model_dump(exclude={"currency"})
        matching=[r for r in rows if r["currency"]==payload.currency]
        candidates=book_bundles.discover(matching,**values)
        return {"physical_books":len(rows),"unconfirmed_stock":len(items)-len(rows),
                "other_currency":len(rows)-len(matching),
                "missing_isbn":sum(r["isbn"] is None for r in rows),
                "missing_age":sum(r["age_days"] is None for r in rows),
                "missing_cost":sum(r["cost_cents"] is None for r in rows),
                "edition_groups":book_bundles.edition_groups(rows),
                "candidate_count":len(candidates),"candidates":candidates[:100]}


@router.post("/bundle")
def bundle(payload:BundleInput,context:RequestContext=Depends(require_context)):
    ids=[row.id for row in payload.items]
    if len(set(ids))!=len(ids):raise HTTPException(422,"Select each stock item once")
    with db.session_scope() as session:
        ws=context.workspace.id
        items={i.id:i for i in session.execute(select(models.InventoryItem).where(models.InventoryItem.workspace_id==ws,models.InventoryItem.id.in_(ids))).scalars()}
        if len(items)!=len(ids):raise HTTPException(404,"Stock item not found")
        currencies={i.currency or "EUR" for i in items.values()}
        if len(currencies)!=1:raise HTTPException(422,"Select stock in one currency")
        listings=defaultdict(list)
        for l in session.execute(select(models.ChannelListing).where(models.ChannelListing.workspace_id==ws,models.ChannelListing.inventory_item_id.in_(ids))).scalars():
            listings[l.inventory_item_id].append(l)
        expenses,_=_expense_map(domain_records(session,ws,["expense"],ids))
        rows=[]
        for selection in payload.items:
            i=items[selection.id]
            if i.status!="active" or selection.quantity>i.quantity:raise HTTPException(422,"Selected quantity is unavailable")
            if not is_physical(i):raise HTTPException(422,"Confirm physical stock before calculating a bundle")
            unit=stock_economics(i,expenses[i.id])
            total=stock_economics(i,expenses[i.id],quantity=selection.quantity)
            rows.append({"id":str(i.id),"title":i.title,"quantity":selection.quantity,"ask_cents":_ask(i,listings[i.id]),
                         "cost_cents":unit["actual_investment_cents"],"total_cost_cents":total["actual_investment_cents"],"cost_source":unit["cost_source"]})
        return {"currency":next(iter(currencies)),"items":rows,**bundle_totals(rows,payload.discount_bps,payload.offer_cents,payload.fee_bps,payload.fixed_cents,payload.target_profit_cents)}


def _financial_report(session,ws,start,end):
    records=_records(session,ws,["expense","sale_review","budget"])
    expenses=[r for r in records if r.kind=="expense"]
    by_item,by_sale=_expense_map(expenses)
    reviewed={r.subject_id:r.data for r in records if r.kind=="sale_review"}
    items={i.id:i for i in session.execute(select(models.InventoryItem).where(models.InventoryItem.workspace_id==ws)).scalars()}
    listings=defaultdict(list)
    for l in session.execute(select(models.ChannelListing).where(models.ChannelListing.workspace_id==ws)).scalars():
        if l.inventory_item_id:listings[l.inventory_item_id].append(l)
    sales=session.execute(select(models.Sale).where(models.Sale.workspace_id==ws)).scalars().all()
    rows=[];cash=[];unknown_date=0
    purchases_by_item=defaultdict(list)
    for sale in sales:
        if sale.inventory_item_id and usable_purchase(sale):
            purchases_by_item[sale.inventory_item_id].append(sale)
    overlapping_acquisitions=[]
    unresolved_acquisitions=[]
    for sale in sales:
        if not sale.is_closed or any(token in str((sale.status or "")+" "+(sale.lifecycle_status or "")).casefold() for token in ("cancel","refund","fail")):continue
        when=sale.occurred_at
        # Actual cash ledger only uses a recorded order date.
        if when is None:
            unknown_date+=1
            continue
        curr=sale.currency or "EUR"
        review=reviewed.get(sale.id,{})
        cash_date=Date.fromisoformat(review["settlement_date"]) if review.get("settlement_date") else when.date()
        revenue=review.get("revenue_cents") if review.get("revenue_cents") is not None else sale.total_cents
        if revenue is not None and start<=cash_date<=end:
            cash.append({"date":cash_date.isoformat(),"currency":curr,"kind":"sale" if sale.direction=="sell" else "purchase",
                         "title":sale.title or sale.external_order_id,"amount_cents":revenue if sale.direction=="sell" else -revenue,
                         "date_source":"settlement" if review.get("settlement_date") else "order"})
        if not start<=when.date()<=end or not sale_counts_as_sold(sale):continue
        item=items.get(sale.inventory_item_id);attrs=item.attributes or {} if item else {}
        financial=sale_financial_inputs(sale,item,by_item[sale.inventory_item_id] if item else [],by_sale[sale.id],review)
        units=financial["units"]
        acq,cost_source=financial["acquisition_cents"],financial["cost_source"]
        extra,minutes=financial["additional_cents"],financial["minutes"]
        estimated=financial["estimated"]
        provisional=financial["known_margin_cents"]
        complete=review_matches(reviewed.get(sale.id,{}),financial)
        published=[d for l in listings.get(sale.inventory_item_id,[]) if l.channel==sale.channel and (d:=listing_started_at(l)) and d<=when]
        rows.append({"id":str(sale.id),"date":when.date().isoformat(),"title":sale.title or "Order","currency":curr,
            "category":item.category if item else "Unknown","brand":attrs.get("brand"),"author":attrs.get("author"),"publisher":attrs.get("publisher"),
            "marketplace":sale.channel,"units":units,"revenue_cents":financial["revenue_cents"],"acquisition_cents":acq,"cost_source":cost_source,
            "additional_cents":extra,"minutes":minutes,"complete":complete,"reviewed":complete,"quantity_source":financial["quantity_source"],
            "estimated":estimated,"known_margin_cents":provisional,"profit_cents":provisional if complete else None,
            "days_to_sale":round((when-max(published)).total_seconds()/86400,1) if published else None})
    for expense in expenses:
        e=expense.data
        if start.isoformat()<=e["date"]<=end.isoformat():
            if e["scope"]=="acquisition" and expense.subject_id in purchases_by_item:
                purchase=acquisition_cash_match(expense,purchases_by_item[expense.subject_id])
                detail={"id":str(expense.id),"item_id":str(expense.subject_id),"amount_cents":e["amount_cents"],"currency":e["currency"]}
                if purchase is not None:
                    overlapping_acquisitions.append({**detail,"purchase_id":str(purchase.id)})
                    continue
                if any(s.is_closed for s in purchases_by_item[expense.subject_id]):
                    unresolved_acquisitions.append(detail)
            cash.append({"date":e["date"],"currency":e["currency"],"kind":e["scope"],"title":e["note"] or e["category"],"amount_cents":-e["amount_cents"],"date_source":"expense"})
    capital=defaultdict(lambda:{"known_cents":0,"unknown_items":0,"estimated_cents":0,"items":0})
    for i in items.values():
        if i.status!="active" or i.quantity<=0:continue
        c=capital[i.currency or "EUR"];c["items"]+=1
        econ=stock_economics(i,by_item[i.id],quantity=i.quantity)
        amount=econ["actual_investment_cents"]
        if amount is None:c["unknown_items"]+=1
        elif econ["estimated"] or not is_physical(i):c["estimated_cents"]+=amount
        else:c["known_cents"]+=amount
    months=defaultdict(lambda:{"in_cents":0,"out_cents":0,"sourcing_cents":0})
    for entry in cash:
        key=(entry["date"][:7],entry["currency"]);m=months[key];amount=entry["amount_cents"]
        m["in_cents"]+=max(amount,0);m["out_cents"]+=max(-amount,0)
        if entry["kind"] in {"purchase","acquisition"}:m["sourcing_cents"]+=max(-amount,0)
    budgets={(r.data["month"],r.data["currency"]):r.data["amount_cents"] for r in records if r.kind=="budget"}
    for key in budgets:
        if start.isoformat()[:7]<=key[0]<=end.isoformat()[:7]:months[key]
    month_rows=[{"month":m,"currency":c,**v,"net_cents":v["in_cents"]-v["out_cents"],"budget_cents":budgets.get((m,c))} for (m,c),v in sorted(months.items())]
    totals=group_finance(rows,"currency")
    currencies={g["currency"] for g in totals}
    overhead_currencies={r.currency for r in expenses if r.scope=="overhead" and start<=r.incurred_on<=end}
    for currency in sorted(overhead_currencies-currencies):
        totals.append({"currency":currency,"label":currency,"orders":0,"complete":0,"revenue_cents":0,"profit_cents":0,
            "profit_per_item_cents":None,"profit_per_hour_cents":None,"median_days_to_sale":None})
    for group in totals:
        overhead=sum(r.data["amount_cents"] for r in expenses if r.data["scope"]=="overhead" and r.data["currency"]==group["currency"] and start.isoformat()<=r.data["date"]<=end.isoformat())
        group["overhead_cents"]=overhead
        group["net_after_overhead_cents"]=group["profit_cents"]-overhead if group["profit_cents"] is not None and group["complete"]==group["orders"] else None
    return {"start":start.isoformat(),"end":end.isoformat(),"sales":sorted(rows,key=lambda r:r["date"],reverse=True),
        "totals":totals,"groups":{key:group_finance(rows,key) for key in ("category","brand","author","publisher","marketplace")},
        "capital":[{"currency":c,**v} for c,v in sorted(capital.items())],"cash":sorted(cash,key=lambda r:r["date"],reverse=True),
        "months":month_rows,"expenses":[_serialize(r) for r in expenses if start.isoformat()<=r.data["date"]<=end.isoformat()],
        "unknown_date_orders":unknown_date,"overlapping_acquisitions":overlapping_acquisitions,
        "unresolved_acquisitions":unresolved_acquisitions}


def _period(start,end):
    end=end or _now().date();start=start or end-timedelta(days=89)
    if start>end or (end-start).days>3660:raise HTTPException(422,"Choose a reporting period of up to ten years")
    return start,end


@router.get("/finance")
def financial_report(start:Date|None=None,end:Date|None=None,context:RequestContext=Depends(require_context)):
    start,end=_period(start,end)
    with db.session_scope() as session:return _financial_report(session,context.workspace.id,start,end)


@router.get("/finance.csv")
def financial_csv(start:Date|None=None,end:Date|None=None,context:RequestContext=Depends(require_context)):
    start,end=_period(start,end)
    with db.session_scope() as session:report=_financial_report(session,context.workspace.id,start,end)
    out=io.StringIO();writer=csv.writer(out)
    def clean(value):
        if isinstance(value,str) and value.startswith(("=","+","-","@","\t","\r")):return "'"+value
        return value
    writer.writerow(["type","date","currency","title","category","marketplace","revenue_cents","acquisition_cents","additional_cents","net_profit_cents","cash_movement_cents","minutes","complete"])
    for row in report["sales"]:
        writer.writerow([clean(x) for x in ["sale_economics",row["date"],row["currency"],row["title"],row["category"],row["marketplace"],row["revenue_cents"],row["acquisition_cents"],row["additional_cents"],row["profit_cents"],"",row["minutes"],row["complete"]]])
    for row in report["cash"]:
        writer.writerow([clean(x) for x in [row["kind"],row["date"],row["currency"],row["title"],"","","","","","",row["amount_cents"],"",""]])
    return Response(out.getvalue(),media_type="text/csv",headers={"Content-Disposition":"attachment; filename=reseller-finance.csv"})


def duplicate_groups(items, sources=()):
    """Matching evidence only. Repeated editions/models may be distinct units."""
    index=defaultdict(list)
    for item in items:
        attrs=item.attributes or {}
        title=_norm(item.title)
        isbn=re.sub(r"[^0-9Xx]","",str(attrs.get("isbn") or ""))
        brand,model=_norm(attrs.get("brand")),_norm(attrs.get("model"))
        serial=_norm(attrs.get("serial_number"))
        keys=[]
        if isbn and len(isbn) in {10,13}:keys.append(("ISBN",isbn))
        if brand and model:keys.append(("Brand / model",brand+" / "+model))
        if brand and serial:keys.append(("Serial code",brand+" / "+serial))
        if title:keys.append(("Title",title))
        for url in (attrs.get("image_urls") or [])[:5]:
            if isinstance(url,str) and url.startswith("https://"):
                parsed=urlsplit(url)
                if len(parsed.path)>12:keys.append(("Shared photo",parsed.netloc+parsed.path))
        row={"id":str(item.id),"title":item.title,"sku":item.sku,"category":item.category,"status":item.status,"quantity":item.quantity}
        for key in set(keys):index[key].append(row)
    for source in sources:
        data=source.data
        if data.get("status") in {"pass","bought"}:continue
        keys=[("Title",_norm(data.get("title")))]
        if data.get("brand") and data.get("model"):keys.append(("Brand / model",_norm(data["brand"])+" / "+_norm(data["model"])))
        for key in keys:
            if key[1]:index[key].append({"id":str(source.id),"title":data["title"],"sku":None,"category":data["category"],"status":"candidate","quantity":None})
    return [{"reason":key[0],"type":"physical_review" if key[0] in {"Serial code","Shared photo"} else "product_match","match":key[1] if key[0]!="Shared photo" else "Same image URL","items":rows}
            for key,rows in sorted(index.items()) if len(rows)>1 and any(r["status"] in {"active","candidate"} for r in rows)]


@router.get("/duplicates")
def duplicate_report(context:RequestContext=Depends(require_context)):
    with db.session_scope() as session:
        ws=context.workspace.id
        items=session.execute(select(models.InventoryItem).where(models.InventoryItem.workspace_id==ws)).scalars().all()
        return {"groups":duplicate_groups(items,_records(session,ws,["source"]))}
