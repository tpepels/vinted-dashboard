"""Frozen, stratified randomized seller experiments with censored outcome evidence."""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from hashlib import sha256
import secrets
import uuid
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError
from sqlalchemy import select
from app import models, learning_data, experiment_effects
from app.learning_models import SellingExperiment
from app.product_models import ListingIntervention
from app.stock_relations import is_physical
from app.vinted_analytics import listing_started_at
from app.reseller_economics import effective_ask

PROTOCOLS={
    "price":("Keep asking price","Reduce asking price by 10%"),
    "cover":("Keep cover photograph","Replace cover photograph"),
    "description":("Keep description","Revise description"),
    "relist":("Retain current listing","Remove original and manually relist"),
    "timing":("Publish 06:00–11:59","Publish 18:00–23:59"),
    "bundle":("Publish two individual listings","Publish one two-item bundle"),
}
UNLISTED={"timing","bundle"}
MAX_ITEMS=200

def _iso(dt):return learning_data.iso(dt)
def _time(v):return datetime.fromisoformat(v)
def _rank(seed,value):return sha256((seed+":"+value).encode()).hexdigest()

def point(s):
    raw=s.raw if isinstance(s.raw,dict) else {}
    return {"id":s.id,"at":_iso(s.captured_at),"price_cents":s.price_cents,
            "views":s.views,"favourites":s.favourites,"status":s.status,
            "fingerprints":raw.get("content_fingerprints") if isinstance(raw.get("content_fingerprints"),dict) else {}}

def latest(session,listing_id,now):
    s=session.execute(select(models.ListingSnapshot).where(
        models.ListingSnapshot.channel_listing_id==listing_id,
        models.ListingSnapshot.captured_at<=now,models.ListingSnapshot.created_at<=now
    ).order_by(models.ListingSnapshot.captured_at.desc()).limit(1)).scalar_one_or_none()
    return point(s) if s else None

def experiments(session,ws):
    return session.execute(select(SellingExperiment).where(
        SellingExperiment.workspace_id==ws).order_by(SellingExperiment.created_at.desc())).scalars().all()

def candidates(session,ws,kind,now):
    occupied=set()
    for exp in experiments(session,ws):
        if exp.data["status"]=="running":
            occupied.update(x for group in exp.data["assignments"] for x in group["item_ids"])
    by_item=defaultdict(list);cross_listed=set()
    for l in session.execute(select(models.ChannelListing).where(
            models.ChannelListing.workspace_id==ws,models.ChannelListing.status=="active")).scalars():
        if (l.extra or {}).get("dashboard_removed"):continue
        if l.channel=="vinted":by_item[l.inventory_item_id].append(l)
        else:cross_listed.add(l.inventory_item_id)
    result=[]
    for item in session.execute(select(models.InventoryItem).where(
            models.InventoryItem.workspace_id==ws,models.InventoryItem.status=="active",
            models.InventoryItem.quantity==1)).scalars():
        if not is_physical(item) or str(item.id) in occupied or item.id in cross_listed:continue
        listings=by_item[item.id]
        if kind in UNLISTED:
            if listings or (kind=="bundle" and item.category!="book"):continue
            base=None;listing=None
        else:
            if len(listings)!=1:continue
            listing=listings[0];base=latest(session,listing.id,now)
            if not base or base["status"]!="active" or now-_time(base["at"])>timedelta(days=3):continue
            if kind=="price":
                target=experiment_effects.target_price(base["price_cents"],True)
                if target is None or target>=base["price_cents"]:continue
            key={"cover":"cover_photo","description":"description"}.get(kind)
            if key and not base["fingerprints"].get(key):continue
        ask=base["price_cents"] if base else effective_ask(item,listings)[0]
        if ask is None or ask<=0:continue
        currency=item.currency or "EUR"
        if listing and (listing.currency or "EUR")!=currency:continue
        # Power-of-two price bands in the same currency; fixed before assignment.
        band=(ask//100 or 1).bit_length()
        result.append({"id":str(item.id),"title":item.title,"sku":item.sku,
                       "category":item.category,"currency":currency,"ask_cents":ask,
                       "stratum":f"{item.category}/{currency}/{band}",
                       "listing_id":str(listing.id) if listing else None,"baseline":base})
    return sorted(result,key=lambda r:(r["stratum"],r["title"],r["id"]))

def assign(rows,kind,seed):
    strata=defaultdict(list)
    for row in rows:strata[row["stratum"]].append(row)
    width=2 if kind=="bundle" else 1
    result=[]
    for stratum,items in sorted(strata.items()):
        if len(items)%(width*2):
            raise ValueError(f"{stratum}: select a multiple of {width*2} comparable stock records")
        ranked=sorted(items,key=lambda r:_rank(seed,r["id"]))
        for offset in range(0,len(ranked),width*2):
            block=ranked[offset:offset+width*2]
            flip=int(_rank(seed,stratum+":"+str(offset)),16)%2
            for index in range(2):
                group=block[index*width:(index+1)*width]
                result.append({"id":str(uuid.uuid5(uuid.NAMESPACE_URL,seed+":"+stratum+":"+str(offset)+":"+str(index))),"arm":("control","treatment")[index^flip],
                               "stratum":stratum,"item_ids":[r["id"] for r in group],
                               "items":group,"confirmation":None})
    return result

def create(session,ws,kind,title,ids,horizon,timezone_name,now):
    if kind not in PROTOCOLS or horizon not in (7,30,90):raise ValueError("Invalid experiment protocol")
    try:ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError,ValueError) as exc:raise ValueError("Invalid publication timezone") from exc
    unique=set(ids)
    if len(unique)!=len(ids) or not 2<=len(ids)<=MAX_ITEMS:raise ValueError("Select 2–200 distinct stock records")
    available={r["id"]:r for r in candidates(session,ws,kind,now)}
    if not unique<=available.keys():raise ValueError("Stock selection is stale, unconfirmed, already assigned or ineligible")
    seed=secrets.token_hex(16)
    groups=assign([available[i] for i in sorted(unique)],kind,seed)
    data={"kind":kind,"title":title,"seed":seed,"status":"running","created_at":_iso(now),
          "deadline":_iso(now+timedelta(days=horizon)),"horizon_days":horizon,"timezone":timezone_name,
          "arms":list(PROTOCOLS[kind]),"assignments":groups}
    row=SellingExperiment(workspace_id=ws,created_at=now,data=data)
    session.add(row);session.flush()
    return row

def available_listings(session,ws,group):
    ids=[uuid.UUID(i) for i in group["item_ids"]]
    return [l for l in session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id==ws,models.ChannelListing.channel=="vinted",
        models.ChannelListing.inventory_item_id.in_(ids),models.ChannelListing.status=="active")).scalars()
            if not (l.extra or {}).get("dashboard_removed")]

def confirm(session,ws,row,group_id,listing_ids,now,confirmed):
    data=dict(row.data)
    if not confirmed or data["status"]!="running" or now>=_time(data["deadline"]):
        raise ValueError("Confirm the action before the experiment deadline")
    groups=[dict(g) for g in data["assignments"]]
    group=next((g for g in groups if g["id"]==group_id),None)
    if group is None:raise ValueError("Assignment not found")
    if group["confirmation"]:raise ValueError("Assignment already confirmed")
    kind=data["kind"]; treatment=group["arm"]=="treatment"
    owned={str(l.id):l for l in available_listings(session,ws,group)}
    expected=2 if kind=="bundle" and not treatment else 1
    if len(listing_ids)!=expected or len(set(listing_ids))!=expected or not set(listing_ids)<=owned.keys():
        raise ValueError("Select the exact active synced listing(s) linked to this assigned stock")
    if set(listing_ids)&{l for g in groups if g["confirmation"] for l in g["confirmation"]["listing_ids"]}:
        raise ValueError("Listing already recorded for another assignment")
    if len(owned)!=expected:
        raise ValueError("Resolve competing active Vinted listings before confirmation")
    foreign=session.execute(select(models.ChannelListing.id,models.ChannelListing.extra).where(
        models.ChannelListing.workspace_id==ws,models.ChannelListing.channel!="vinted",
        models.ChannelListing.inventory_item_id.in_([uuid.UUID(i) for i in group["item_ids"]]),
        models.ChannelListing.status=="active")).all()
    if any(not (entry.extra or {}).get("dashboard_removed") for entry in foreign):
        raise ValueError("Assigned stock is now cross-listed")
    selected=[owned[i] for i in listing_ids]
    base=group["items"][0]
    created=_time(data["created_at"])
    proof=[];published={}
    if kind in UNLISTED or (kind=="relist" and treatment):
        for l in selected:
            if not l.first_seen_at or not created<=l.first_seen_at<=now:raise ValueError("Listing must be newly observed after assignment")
    if kind=="bundle" and not treatment and len({l.inventory_item_id for l in selected})!=2:
        raise ValueError("Control requires a distinct listing for each book")
    if kind=="bundle" and treatment and len(owned)!=1:
        raise ValueError("Bundle treatment requires one active linked listing, not competing individual listings")
    if kind=="timing":
        start=listing_started_at(selected[0])
        if not start or not created<=start<=now:raise ValueError("Exact publication timestamp required")
        hour=start.astimezone(ZoneInfo(data["timezone"])).hour
        if not ((18<=hour<=23) if treatment else (6<=hour<=11)):
            raise ValueError("Recorded publication time does not match assigned window")
    if kind=="relist" and treatment:
        original=session.get(models.ChannelListing,uuid.UUID(base["listing_id"]))
        if not original or original.workspace_id!=ws or original.status not in {"ended","inactive"}:
            raise ValueError("Original listing must be observed removed")
        if listing_ids[0]==base["listing_id"]:raise ValueError("Replacement must have a new identity")
    elif kind not in UNLISTED:
        if listing_ids!=[base["listing_id"]]:raise ValueError("Assignment requires the original listing")
    for l in selected:
        observed=latest(session,l.id,now)
        if not observed or observed["status"]!="active" or _time(observed["at"])<created:
            raise ValueError("A fresh active observation after assignment is required")
        if kind=="price":
            old=base["baseline"]["price_cents"]
            target=experiment_effects.target_price(old,treatment)
            if observed["price_cents"]!=target:raise ValueError("Observed asking price does not match assigned treatment")
        if kind in {"cover","description"}:
            key="cover_photo" if kind=="cover" else "description"
            before=base["baseline"]["fingerprints"].get(key)
            after=observed["fingerprints"].get(key)
            if not after or (after!=before)!=treatment:
                raise ValueError("Observed content fingerprint does not match assignment")
        proof.append(observed)
        start=listing_started_at(l)
        if start and created<=start<=now:published[str(l.id)]=_iso(start)
        session.add(ListingIntervention(workspace_id=ws,listing_id=l.id,kind="experiment",
                   happened_at=now,note=f"Experiment {row.id}; assignment {group_id}; {group['arm']}",
                   price_cents=observed["price_cents"]))
    group["confirmation"]={"at":_iso(now),"listing_ids":listing_ids,"observations":proof,"publication_at":published,
                           "bundle_composition":"seller_confirmed" if kind=="bundle" and treatment else None}
    row.data={**data,"assignments":groups}

def listing_outcome(points,created,deadline,now,baseline=None):
    previous=None; result=None; reason="insufficient_followup"
    if baseline and baseline.get("status")=="active":
        observed=_time(baseline["at"])
        if created-timedelta(days=3)<=observed<=created:
            previous=observed
    for p in points:
        at=_time(p["at"])
        if at<created or at>now:continue
        if previous is None:
            if p["status"]!="active":continue
            if at-created>learning_data.MAX_FOLLOWUP_GAP:return None,"late_initial_observation"
            if at>=deadline:return None,"initial_observation_after_deadline"
            previous=at;continue
        if at-previous>learning_data.MAX_FOLLOWUP_GAP:return None,"observation_gap"
        if p["status"]=="sold":
            return (1,"sold_observed") if at<=deadline else (None,"sale_crosses_deadline")
        if p["status"] not in ("active",None):return None,"non_active_status"
        if p["status"]=="active":
            if at>=deadline:return 0,"active_at_deadline"
            previous=at
    return result,reason

def details(session,ws,row,now):
    data=row.data;created=_time(data["created_at"]);deadline=_time(data["deadline"])
    if data["status"]=="stopped_early":now=min(now,_time(data["finished_at"]))
    else:now=min(now,deadline+learning_data.MAX_FOLLOWUP_GAP)
    all_ids=set()
    for g in data["assignments"]:
        all_ids.update(i["listing_id"] for i in g["items"] if i["listing_id"])
        if g["confirmation"]:all_ids.update(g["confirmation"]["listing_ids"])
    points=defaultdict(list)
    if all_ids:
        s=models.ListingSnapshot;l=models.ChannelListing
        stmt=(select(s).join(l,l.id==s.channel_listing_id).where(l.workspace_id==ws,
            l.id.in_([uuid.UUID(x) for x in all_ids]),s.captured_at>=created,s.captured_at<=now,
            s.created_at<=now).order_by(s.captured_at,s.id).limit(learning_data.MAX_EVENTS+1))
        for index,snapshot in enumerate(session.execute(stmt).scalars()):
            if index>=learning_data.MAX_EVENTS:raise ValueError("Experiment observation limit exceeded")
            points[str(snapshot.channel_listing_id)].append(point(snapshot))
    rows=[]
    for g in data["assignments"]:
        confirmation=g["confirmation"]
        ids=confirmation["listing_ids"] if confirmation else [i["listing_id"] for i in g["items"] if i["listing_id"]]
        baselines={i["listing_id"]:i.get("baseline") for i in g["items"] if i["listing_id"]}
        values=[listing_outcome(points[i],created,deadline,now,baselines.get(i)) for i in ids]
        outcome=0 if any(v==0 for v,_ in values) else 1 if values and all(v==1 for v,_ in values) else None
        # For new listings or replacement identities without a confirmation,
        # missing exposure and unknown composition cannot be treated as failures.
        if not confirmation and data["kind"] in UNLISTED:outcome=None
        if not confirmation and data["kind"]=="relist" and g["arm"]=="treatment" and outcome!=1:outcome=None
        engagement={}
        if confirmation:
            for hours in (24,72):
                for counter in ("views","favourites"):
                    deltas=[]
                    for ident,observed in zip(ids,confirmation["observations"]):
                        seq=points[ident]
                        pub=confirmation.get("publication_at",{}).get(ident)
                        anchor=_time(pub) if pub else _time(observed["at"])
                        target=anchor+timedelta(hours=hours)
                        near=[p for p in seq if p["status"]=="active" and _time(p["at"])>=anchor
                              and abs((_time(p["at"])-target).total_seconds())<=6*3600]
                        after=min(near,key=lambda p:abs((_time(p["at"])-target).total_seconds())) if near else None
                        before_value=0 if pub else observed.get(counter)
                        if not after or before_value is None or after.get(counter) is None or after[counter]<before_value:break
                        deltas.append(after[counter]-before_value)
                    engagement[f"{counter}_{hours}h"]=sum(deltas) if len(deltas)==len(ids) and ids else None
        result={**g,"outcome":outcome,"outcome_evidence":[reason for _,reason in values],"engagement":engagement,
                "choices":[{"id":str(l.id),"title":l.title,"external_id":l.external_id} for l in available_listings(session,ws,g)] if not confirmation and data["status"]=="running" else []}
        if data["kind"]=="price":
            result["price_audit"]=experiment_effects.price_audit(g,points[g["items"][0]["listing_id"]],created,deadline,now)
        rows.append(result)
    arms=[]
    for arm in ("control","treatment"):
        members=[g for g in rows if g["arm"]==arm];n=len(members)
        sold=sum(g["outcome"]==1 for g in members);known=sum(g["outcome"] is not None for g in members)
        metrics={}
        for key in ("views_24h","views_72h","favourites_24h","favourites_72h"):
            vals=[g["engagement"].get(key) for g in members if g["engagement"].get(key) is not None]
            metrics[key]={"mean":round(sum(vals)/len(vals),2) if vals else None,"n":len(vals)}
        arms.append({"arm":arm,"assigned":n,"confirmed":sum(bool(g["confirmation"]) for g in members),
                     "sold":sold,"known":known,"censored":n-known,
                     "rate_low":sold/n if n else None,"rate_high":(sold+n-known)/n if n else None,"engagement":metrics})
    difference=[round(arms[1]["rate_low"]-arms[0]["rate_high"],4),round(arms[1]["rate_high"]-arms[0]["rate_low"],4)]
    effect=experiment_effects.paired_effect(rows,now>=deadline,data["status"]=="stopped_early")
    response={"id":str(row.id),**data,"assignments":rows,"outcomes":arms,"risk_difference_bounds":difference,
              "paired_effect":effect,"matured":now>=deadline,"as_of":_iso(now)}
    if data["kind"]=="price":
        response["price_response"]=experiment_effects.price_response(rows,effect)
        response["recorded_proceeds"]=experiment_effects.recorded_proceeds(rows,
            experiment_effects.captured_orders(session,ws,created,now),created,min(now,deadline))
    return response
