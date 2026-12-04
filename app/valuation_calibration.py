"""Time-separated calibration of exact-identity local completed-order prices."""
from collections import defaultdict
from datetime import timedelta
from math import ceil, exp, log
from statistics import median
from sqlalchemy import select
from app import models
from app.learning_models import LearningObservation
from app.purchasing_intelligence import identity, norm
from app.sale_costs import sale_book_quantity
from app.stock_policy import sale_counts_as_sold

TARGET=.8
MIN_MATCH=5
MIN_CALIBRATION=20
MIN_TEST=20

def read_sales(session,ws,end):
    journal=LearningObservation;sale=models.Sale
    start=end-timedelta(days=730)
    stmt=(select(journal,sale).join(sale,sale.id==journal.source_id).where(
        journal.workspace_id==ws,sale.workspace_id==ws,journal.source_kind=="order_observation",
        journal.observed_at>=start,journal.observed_at<=end,sale.direction=="sell",
        sale.is_closed.is_(True),sale.total_cents>0).order_by(journal.observed_at,journal.id).limit(200001))
    records=[];seen=set()
    for i,(row,current) in enumerate(session.execute(stmt)):
        if i>=200000:raise ValueError("Valuation evidence exceeds the observation limit")
        p=row.payload;attrs=p.get("valuation_identity") or {}
        if p.get("origin")!="captured" or p.get("direction")!="sell" or p.get("valuation_quantity")!=1 or not p.get("closed") or not p.get("counts_as_sold"):
            continue
        if not sale_counts_as_sold(current) or sale_book_quantity(current)[0]!=1 or sale_book_quantity(current)[1] not in {"manual","marketplace"}:
            continue
        if p.get("total_cents")!=current.total_cents or p.get("currency")!=current.currency or p.get("group_id")!=str(current.inventory_item_id):
            continue
        key=identity(attrs.get("category"),attrs);condition=norm(attrs.get("condition"))
        if not key or not condition or not current.currency or not current.occurred_at or current.occurred_at>row.observed_at:
            continue
        group=p["group_id"]
        if group in seen:continue
        seen.add(group)
        records.append({"group":group,"identity":key,"condition":condition,"currency":current.currency,
                        "known_at":row.observed_at,"price_cents":current.total_cents})
    return records

def calibrate(records,start,end):
    """Fixed chronological split, pooled relative residuals, exact training medians."""
    # Use the actual observation window, not fictitious empty pre-deployment history.
    # Bound the start by a 90-day minimum span and keep the split fractions fixed.
    first=min((r["known_at"] for r in records if start<=r["known_at"]<=end),default=start)
    start=max(start,min(first,end-timedelta(days=90)))
    split1=start+(end-start)*.5
    split2=start+(end-start)*.75
    training=defaultdict(list);cal=defaultdict(list);test=defaultdict(list)
    def key(r):return (tuple(r["identity"]),r["currency"],r["condition"])
    def pool(k):return (k[0][0],k[1],k[2])
    distinct={}
    for r in sorted(records,key=lambda r:(r["known_at"],r["group"])):
        if start<=r["known_at"]<=end and r["price_cents"]>0:
            distinct.setdefault(r["group"],r)
    for r in distinct.values():
        if r["known_at"]<split1:training[key(r)].append(r["price_cents"])
    fitted={k:round(median(v)) for k,v in training.items() if len(v)>=MIN_MATCH}
    for r in distinct.values():
        k=key(r);prediction=fitted.get(k)
        if r["known_at"]<split1 or not prediction:continue
        residual=abs(log(r["price_cents"]/prediction))
        (cal if r["known_at"]<split2 else test)[pool(k)].append(residual)
    pools={}
    for k in set(cal)|set(test):
        a,b=sorted(cal[k]),test[k];q=None;coverage=None
        if len(a)>=MIN_CALIBRATION:
            rank=ceil((len(a)+1)*TARGET)
            if rank<=len(a):
                q=a[rank-1]
                if b:coverage=sum(x<=q+1e-12 for x in b)/len(b)
        pools[k]={"calibration_count":len(a),"test_count":len(b),"test_coverage":coverage,"log_radius":q,
                  "supported":q is not None and len(b)>=MIN_TEST and coverage is not None and coverage>=TARGET}
    return {"fitted":fitted,"training_counts":{k:len(v) for k,v in training.items()},
            "pools":pools,"split1":split1.isoformat(),"split2":split2.isoformat(),"records":len(distinct)}

def predict(model,source):
    attrs={**(source.get("item_fields") or {}),"brand":source.get("brand"),"model":source.get("model"),
           "isbn":source.get("isbn") or (source.get("item_fields") or {}).get("isbn")}
    ident=identity(source.get("category"),attrs)
    key=(ident,source["deal"]["currency"],norm(source.get("condition")))
    p=model["pools"].get((ident[0],key[1],key[2]),{}) if ident else {}
    estimate=model["fitted"].get(key)
    result={"status":"insufficient_evidence","training_count":model["training_counts"].get(key,0),
            "calibration_count":p.get("calibration_count",0),"test_count":p.get("test_count",0),
            "test_coverage":p.get("test_coverage"),"target_coverage":TARGET,
            "records":model["records"],"train_end":model["split1"],"test_start":model["split2"]}
    if estimate and p.get("supported"):
        radius=p["log_radius"]
        result.update(status="tested_interval",median_cents=estimate,
                      low_cents=max(1,int(estimate*exp(-radius))),high_cents=ceil(estimate*exp(radius)))
    return result
