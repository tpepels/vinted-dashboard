"""Separate reseller domain tables, preserving identities and payloads.

Revision ID: ce82a91f4b10
Revises: ab41e65d207c
"""
from alembic import op
import sqlalchemy as sa
from app.db import UTCDateTime, JSONVariant
import base64
import uuid
from datetime import date

revision="ce82a91f4b10"
down_revision="ab41e65d207c"
branch_labels=None
depends_on=None


def common():
    return [
        sa.Column("id",sa.Uuid(),primary_key=True),
        sa.Column("workspace_id",sa.Uuid(),sa.ForeignKey("workspaces.id",ondelete="CASCADE"),nullable=False),
        sa.Column("created_at",UTCDateTime(),nullable=False),
        sa.Column("updated_at",UTCDateTime(),nullable=False),
    ]


def fk(name,table,nullable=True,delete="CASCADE"):
    return sa.Column(name,sa.Uuid(),sa.ForeignKey(table+".id",ondelete=delete),nullable=nullable)


def make(name,*columns,indexes=()):
    table=op.create_table(name,*common(),*columns)
    for col in ("workspace_id",*indexes):
        op.create_index("ix_"+name+"_"+col,name,[col])
    return table


def _uid(value):
    return uuid.UUID(str(value)) if value else None


def upgrade():
    source=make("reseller_sourcing",fk("favourite_id","vinted_favourites",delete="SET NULL"),
        fk("inventory_id","inventory_items",delete="RESTRICT"),sa.Column("assessment",JSONVariant,nullable=False),
        sa.UniqueConstraint("workspace_id","favourite_id",name="uq_reseller_sourcing_favourite"),indexes=("inventory_id",))
    catalog=make("reseller_brand_models",sa.Column("record_key",sa.String(64),nullable=False),
        sa.Column("data",JSONVariant,nullable=False),sa.UniqueConstraint("workspace_id","record_key",name="uq_reseller_brand_model"))
    restore=make("reseller_restorations",fk("item_id","inventory_items",False),sa.Column("data",JSONVariant,nullable=False),
        sa.UniqueConstraint("workspace_id","item_id",name="uq_reseller_restoration_item"))
    photos=make("reseller_restoration_photos",fk("item_id","inventory_items",False),
        sa.Column("image",sa.LargeBinary(),nullable=False),sa.Column("label",sa.String(200),nullable=False),
        sa.Column("phase",sa.String(20),nullable=False),sa.Column("task_id",sa.String(36)),
        sa.CheckConstraint("phase in ('before','during','after')",name="ck_restoration_photo_phase"),indexes=("item_id",))
    expense=make("reseller_expenses",fk("item_id","inventory_items",delete="RESTRICT"),fk("sale_id","sales",delete="RESTRICT"),
        fk("source_id","reseller_sourcing",delete="RESTRICT"),sa.Column("scope",sa.String(20),nullable=False),
        sa.Column("category",sa.String(30),nullable=False),sa.Column("amount_cents",sa.Integer(),nullable=False),
        sa.Column("currency",sa.String(3),nullable=False),sa.Column("units",sa.Integer(),nullable=False),
        sa.Column("minutes",sa.Integer(),nullable=False),sa.Column("incurred_on",sa.Date(),nullable=False),
        sa.Column("note",sa.Text(),nullable=False),
        sa.CheckConstraint("(scope in ('item','acquisition') and item_id is not null and sale_id is null) or "
                           "(scope = 'sale' and sale_id is not null and item_id is null) or "
                           "(scope = 'overhead' and item_id is null and sale_id is null)",name="ck_reseller_expense_subject"),
        sa.CheckConstraint("amount_cents >= 0 and units > 0 and minutes >= 0",name="ck_reseller_expense_amount"),
        sa.CheckConstraint("(scope = 'acquisition' and category = 'acquisition') or (scope <> 'acquisition' and category <> 'acquisition')",name="ck_reseller_expense_acquisition"),
        sa.UniqueConstraint("workspace_id","source_id",name="uq_reseller_expense_source"),indexes=("item_id","sale_id","incurred_on"))
    budget=make("reseller_budgets",sa.Column("month",sa.String(7),nullable=False),sa.Column("currency",sa.String(3),nullable=False),
        sa.Column("amount_cents",sa.Integer(),nullable=False),sa.UniqueConstraint("workspace_id","month","currency",name="uq_reseller_budget_month"),
        sa.CheckConstraint("amount_cents >= 0",name="ck_reseller_budget_amount"))
    review=make("reseller_sale_reviews",fk("sale_id","sales",False),sa.Column("complete",sa.Boolean(),nullable=False),
        sa.Column("fingerprint",sa.String(64)),sa.Column("revenue_cents",sa.Integer()),sa.Column("settlement_date",sa.Date()),
        sa.UniqueConstraint("workspace_id","sale_id",name="uq_reseller_review_sale"),
        sa.CheckConstraint("revenue_cents is null or revenue_cents >= 0",name="ck_reseller_review_revenue"))
    bind=op.get_bind()
    old=sa.Table("reseller_records",sa.MetaData(),
        sa.Column("id",sa.Uuid(),primary_key=True),sa.Column("workspace_id",sa.Uuid()),sa.Column("subject_id",sa.Uuid()),
        sa.Column("created_at",UTCDateTime()),sa.Column("updated_at",UTCDateTime()),sa.Column("data",JSONVariant),
        autoload_with=bind)
    tables={"source":source,"catalog":catalog,"restoration":restore,"photo":photos,"expense":expense,"budget":budget,"sale_review":review}
    # Source records must exist before their acquisition expenses. Refuse an
    # unrecognized/orphaned payload rather than silently dropping a record.
    for kind,table in tables.items():
        for row in bind.execute(sa.select(old).where(old.c.kind==kind)).mappings():
            data=dict(row["data"]);subject=row["subject_id"];key=row["record_key"]
            values={k:row[k] for k in ("id","workspace_id","created_at","updated_at")}
            if kind=="source":
                values.update(favourite_id=subject,inventory_id=_uid(data.pop("inventory_id",None)))
                data.pop("favourite_id",None);values["assessment"]=data
            elif kind=="catalog":values.update(record_key=key,data=data)
            elif kind=="restoration":data.pop("stage",None);values.update(item_id=subject,data=data)
            elif kind=="photo":values.update(item_id=subject,image=base64.b64decode(data["jpeg"],validate=True),
                label=data.get("label") or key or "",phase=data.get("phase") or "before",task_id=data.get("task_id"))
            elif kind=="expense":
                scope=data["scope"]
                values.update(item_id=subject if scope in {"item","acquisition"} else None,sale_id=subject if scope=="sale" else None,
                    source_id=_uid(key.removeprefix("source:")) if key else None,scope=scope,category=data["category"],
                    amount_cents=data["amount_cents"],currency=data["currency"],units=data["units"],minutes=data.get("minutes",0),
                    incurred_on=date.fromisoformat(data["date"]),note=data.get("note") or "")
            elif kind=="budget":values.update(month=data["month"],currency=data["currency"],amount_cents=data["amount_cents"])
            elif kind=="sale_review":values.update(sale_id=subject,complete=bool(data.get("complete") and data.get("fingerprint")),
                fingerprint=data.get("fingerprint"),revenue_cents=data.get("revenue_cents"),
                settlement_date=date.fromisoformat(data["settlement_date"]) if data.get("settlement_date") else None)
            bind.execute(table.insert().values(**values))
    unknown=bind.execute(sa.select(sa.func.count()).select_from(old).where(old.c.kind.not_in(list(tables)))).scalar_one()
    if unknown:raise RuntimeError("Unknown reseller record kinds; migration aborted")
    op.drop_table("reseller_records")


def downgrade():
    bind=op.get_bind()
    old=op.create_table("reseller_records",*common(),sa.Column("kind",sa.String(30),nullable=False),
        sa.Column("subject_id",sa.Uuid()),sa.Column("record_key",sa.String(200)),sa.Column("data",JSONVariant,nullable=False),
        sa.UniqueConstraint("workspace_id","kind","record_key",name="uq_reseller_record_key"))
    op.create_index("ix_reseller_records_workspace_kind_subject","reseller_records",["workspace_id","kind","subject_id"])
    names={"expense":"reseller_expenses","source":"reseller_sourcing","catalog":"reseller_brand_models",
           "restoration":"reseller_restorations","photo":"reseller_restoration_photos","budget":"reseller_budgets","sale_review":"reseller_sale_reviews"}
    for kind,name in names.items():
        table=sa.Table(name,sa.MetaData(),autoload_with=bind)
        for col in table.c:
            if col.name in {"id","workspace_id","item_id","sale_id","source_id","favourite_id","inventory_id"}:col.type=sa.Uuid()
            elif col.name in {"created_at","updated_at"}:col.type=UTCDateTime()
            elif col.name in {"data","assessment"}:col.type=JSONVariant
        for row in bind.execute(sa.select(table)).mappings():
            subject=None;key=None
            if kind=="source":
                subject=row["favourite_id"];key=str(subject) if subject else None
                data={**row["assessment"],"favourite_id":str(subject) if subject else None}
                if row["inventory_id"]:data["inventory_id"]=str(row["inventory_id"])
            elif kind=="catalog":key=row["record_key"];data=row["data"]
            elif kind=="restoration":subject=row["item_id"];key=str(subject);data=row["data"]
            elif kind=="photo":subject=row["item_id"];data={"jpeg":base64.b64encode(row["image"]).decode(),"label":row["label"],"phase":row["phase"],"task_id":row["task_id"]}
            elif kind=="expense":
                subject=row["sale_id"] if row["scope"]=="sale" else row["item_id"]
                key="source:"+str(row["source_id"]) if row["source_id"] else None
                data={k:row[k] for k in ("scope","category","amount_cents","currency","units","minutes","note")}
                data.update(subject_id=str(subject) if subject else None,date=row["incurred_on"].isoformat())
            elif kind=="budget":
                key=row["month"]+":"+row["currency"];data={k:row[k] for k in ("month","currency","amount_cents")}
            else:
                subject=row["sale_id"];key=str(subject);data={"complete":row["complete"],"fingerprint":row["fingerprint"],
                    "revenue_cents":row["revenue_cents"],"settlement_date":row["settlement_date"].isoformat() if row["settlement_date"] else None}
            bind.execute(old.insert().values(**{k:row[k] for k in ("id","workspace_id","created_at","updated_at")},
                kind=kind,subject_id=subject,record_key=key,data=data))
        op.drop_table(name)
