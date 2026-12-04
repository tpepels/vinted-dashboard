"""Local scheduled retraining, immutable model artifacts and reviewed activation."""
from datetime import datetime, timedelta, timezone
import uuid
from sqlalchemy import select
from app import db, models, learning_data, survival
from app.learning_models import LearningModelVersion
from app.product_models import SellerWorkflowState, BackgroundJob
from app.reseller_repository import lock_workspace

POLICY="learning-training-policy"
MAX_AGE=timedelta(days=30)
MONITOR_WINDOW=timedelta(days=180)
MONITOR_MIN=20

def now_utc():
    return datetime.now(timezone.utc)

def policy(session, ws):
    row=session.get(SellerWorkflowState,(ws,POLICY))
    return dict(row.data) if row else None

def save_policy(session,ws,data):
    row=session.get(SellerWorkflowState,(ws,POLICY))
    if row is None:
        row=SellerWorkflowState(workspace_id=ws,task_key=POLICY)
        session.add(row)
    row.data=data
    row.updated_at=now_utc()

def artifact(model):
    return {"version":survival.VERSION,
            "fit_groups":sorted({learning_data.stable_digest(p["group_id"]) for episodes in model.runs.values() for active,sold,_ in episodes for p in active+([sold] if sold else [])}),
            "curves":[{"base":list(base),"cohort":list(cohort),"n":curve.n,"times":curve.times,
                       "steps":curve.steps} for (base,cohort),curve in sorted(model.curves.items(),key=lambda x:repr(x[0]))],
            "gates":[{"base":list(base),"method":method,"horizons":sorted(h)} for base,(method,h) in sorted(model.gates.items())]}

def eligible(report):
    return any(g["validated_horizons"] for g in report["groups"])

def restore(row,events,since,end):
    a=row.artifact
    if a.get("version")!=survival.VERSION or learning_data.stable_digest(a)!=row.digest:
        raise ValueError("Incompatible or damaged fitted model")
    m=survival.SurvivalModel.__new__(survival.SurvivalModel)
    m.since,m.end=since,end
    m.runs=survival.observation_runs(events,end)
    m.curves={}
    for c in a["curves"]:
        curve=survival.Curve.__new__(survival.Curve)
        curve.n,curve.times,curve.steps=c["n"],c["times"],c["steps"]
        m.curves[(tuple(c["base"]),tuple(c["cohort"]))]=curve
    m.gates={tuple(g["base"]):(g["method"],set(g["horizons"])) for g in a["gates"]}
    stale=end-row.created_at>MAX_AGE
    if stale:m.gates={}
    m.registry_report={**row.report,"registry_version_id":str(row.id),"registry_status":"expired" if stale else "active",
                       "inference_as_of":learning_data.iso(end)}
    return m

def inference(session,ws,events,since,end):
    p=policy(session,ws)
    if p is None:
        return survival.SurvivalModel(events,since,end)
    ident=p.get("active_id")
    row=session.get(LearningModelVersion,uuid.UUID(ident)) if ident else None
    if row and row.workspace_id==ws and eligible(row.report):
        try:
            model=restore(row,events,since,end)
            health=(p.get("monitoring") or {}).get(str(row.id),{})
            if health.get("status")=="degraded" and model.registry_report["registry_status"]=="active":
                for report in health["groups"]:
                    if report["status"]=="degraded":
                        key=(report["channel"],report["landmark"])
                        method,horizons=model.gates.get(key,("global",set()))
                        model.gates[key]=(method,horizons-{str(report["horizon"])})
                model.registry_report["registry_status"]="degraded"
            model.registry_report["groups"]=[{**g,"validated_horizons":sorted(model.gates.get(
                (g["channel"],g["landmark"]),("global",set()))[1])} for g in model.registry_report["groups"]]
            return model
        except ValueError:pass
    # Explicit registry mode with no accepted version: do not silently fit and serve.
    m=survival.SurvivalModel([],since,end)
    m.runs=survival.observation_runs(events,end)
    m.registry_report={**m.report(),"registry_status":"no_active_model"}
    return m

def queue_locked(session,ws,payload,now):
    existing=session.execute(select(BackgroundJob).where(BackgroundJob.workspace_id==ws,
        BackgroundJob.job_type=="learning_train",BackgroundJob.status.in_(["queued","running"]))).scalars().first()
    if existing:return existing
    job=BackgroundJob(workspace_id=ws,job_type="learning_train",payload=payload,status="queued",available_at=now)
    session.add(job);session.flush()
    return job

def schedule_due():
    now=now_utc()
    with db.session_scope() as session:
        ids=[r.workspace_id for r in session.execute(select(SellerWorkflowState).where(
            SellerWorkflowState.task_key==POLICY)).scalars() if r.data.get("enabled")]
    for ws in ids:
        with db.session_scope() as session:
            lock_workspace(session,ws)
            p=policy(session,ws)
            if not p or not p.get("enabled"):continue
            due=datetime.fromisoformat(p["next_at"]) if p.get("next_at") else now
            if due>now:continue
            queue_locked(session,ws,{"scheduled":True,"days":p["days"]},now)
            save_policy(session,ws,{**p,"next_at":learning_data.iso(now+timedelta(days=p["interval_days"]))})

def prospective(row,events,end):
    """Score frozen coefficients on later, disjoint physical-stock anchors."""
    if "fit_groups" not in row.artifact:
        return {"status":"unavailable","reason":"fit group manifest missing","groups":[]}
    model=restore(row,events,row.created_at,end)
    # Expiration prevents serving, not retrospective monitoring.
    model.gates={tuple(g["base"]):(g["method"],set(g["horizons"])) for g in row.artifact["gates"]}
    used=set(row.artifact["fit_groups"])
    observations=survival._unique(survival.training_rows(survival.observation_runs(events,end)))
    groups=[]
    for base,(method,horizons) in sorted(model.gates.items()):
        for h in sorted(map(int,horizons)):
            eligible_rows=[r for r in observations if survival._base(r)==base
                and learning_data.stable_digest(r["group_id"]) not in used
                and datetime.fromisoformat(r["anchor_at"])>=row.created_at
                and datetime.fromisoformat(r["anchor_at"])+timedelta(days=h)<=end]
            scored=[]
            for record in eligible_rows:
                curve,_=model._choose(record,method=="stratified")
                estimate=curve.estimate(h) if curve else None
                if estimate:scored.append((survival._label(record,h),estimate["probability"]))
            known=[(y,p) for y,p in scored if y is not None]
            metrics=survival._weighted_metrics([y for y,_ in known],[p for _,p in known],[1]*len(known))
            low=sum((p-y)**2 if y is not None else min(p*p,(1-p)**2) for y,p in scored)
            high=sum((p-y)**2 if y is not None else max(p*p,(1-p)**2) for y,p in scored)
            status="insufficient_followup"
            if metrics and len(known)>=MONITOR_MIN and len(known)/max(1,len(eligible_rows))>=.6 and 0<sum(y for y,_ in known)<len(known):
                status="degraded" if metrics["calibration_gap"]>.2 else "evaluated"
            groups.append({"channel":base[0],"landmark":base[1],"horizon":h,
                           "eligible":len(eligible_rows),"scored":len(scored),"known":len(known),
                           "metrics":metrics,"brier_bounds":[round(low/len(scored),6),round(high/len(scored),6)] if scored else None,
                           "status":status})
    return {"status":"degraded" if any(g["status"]=="degraded" for g in groups) else
            "evaluated" if any(g["status"]=="evaluated" for g in groups) else "insufficient_followup",
            "as_of":learning_data.iso(end),"groups":groups}

def monitor(workspace_id,now):
    with db.session_scope() as session:
        p=policy(session,workspace_id) or {}
        ids={v.get("active_id") for v in p.get("activation_history",[]) if v.get("active_id")
             and datetime.fromisoformat(v["at"])>=now-MONITOR_WINDOW}
        if p.get("active_id"):ids.add(p["active_id"])
        versions=session.execute(select(LearningModelVersion).where(
            LearningModelVersion.workspace_id==workspace_id,
            LearningModelVersion.id.in_([uuid.UUID(i) for i in ids]),
            LearningModelVersion.created_at>=now-MONITOR_WINDOW)).scalars().all()
        if not versions:return
        events=learning_data.read_events(session,workspace_id,min(v.created_at for v in versions),now)
        results={str(v.id):prospective(v,[x for x in events if x["at"]>=learning_data.iso(v.created_at)],now) for v in versions}
    with db.session_scope() as session:
        lock_workspace(session,workspace_id)
        p=policy(session,workspace_id)
        if p is not None:save_policy(session,workspace_id,{**p,"monitoring":results})

def train(workspace_id,payload):
    now=now_utc();days=int(payload.get("days",365))
    if not 90<=days<=730:raise ValueError("Training history must be 90–730 days")
    since=now-timedelta(days=days)
    with db.session_scope() as session:
        p=policy(session,workspace_id)
        if payload.get("scheduled") and not (p or {}).get("enabled"):
            return {"status":"disabled"}
        events=learning_data.read_events(session,workspace_id,since,now)
    model=survival.SurvivalModel(events,since,now)
    a=artifact(model);report=model.report()
    with db.session_scope() as session:
        lock_workspace(session,workspace_id)
        if session.get(models.Workspace,workspace_id) is None:raise ValueError("Workspace removed")
        row=LearningModelVersion(workspace_id=workspace_id,created_at=now,artifact=a,report=report,
                                 digest=learning_data.stable_digest(a))
        session.add(row);session.flush()
        result={"version_id":str(row.id),"eligible":eligible(report)}
    monitor(workspace_id,now)
    return result

def status(session,ws):
    p=policy(session,ws)
    versions=session.execute(select(LearningModelVersion.id,LearningModelVersion.created_at,LearningModelVersion.report,
        LearningModelVersion.digest).where(LearningModelVersion.workspace_id==ws).order_by(
        LearningModelVersion.created_at.desc()).limit(100)).all()
    jobs=session.execute(select(BackgroundJob).where(BackgroundJob.workspace_id==ws,
        BackgroundJob.job_type=="learning_train").order_by(BackgroundJob.created_at.desc()).limit(10)).scalars()
    return {"policy":p,"versions":[{"id":str(r.id),"created_at":learning_data.iso(r.created_at),"eligible":eligible(r.report),
            "train":r.report["train"],"validation":r.report["validation"],"groups":r.report["groups"],"digest":r.digest,
            "expired":now_utc()-r.created_at>MAX_AGE} for r in versions],
            "jobs":[{"id":str(j.id),"status":j.status,"created_at":learning_data.iso(j.created_at),"error":j.last_error} for j in jobs]}

def activate(session,ws,ident):
    p=policy(session,ws) or {"enabled":False,"days":365,"interval_days":7}
    if ident:
        row=session.get(LearningModelVersion,ident)
        if row is None or row.workspace_id!=ws:raise ValueError("Model version not found")
        if not eligible(row.report) or now_utc()-row.created_at>MAX_AGE or (p.get("monitoring") or {}).get(str(row.id),{}).get("status")=="degraded":
            raise ValueError("Model lacks current validation support")
        if row.artifact.get("version")!=survival.VERSION or learning_data.stable_digest(row.artifact)!=row.digest:
            raise ValueError("Incompatible or damaged fitted model")
    history=[*p.get("activation_history",[]),{"at":learning_data.iso(now_utc()),"previous_id":p.get("active_id"),
                                             "active_id":str(ident) if ident else None}]
    save_policy(session,ws,{**p,"active_id":str(ident) if ident else None,"activation_history":history})
