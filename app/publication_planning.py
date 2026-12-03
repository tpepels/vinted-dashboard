"""Local reviewed listing drafts and publication-timing evidence.

Publication plans are seller workflow state; marketplace listing identities and
stock are canonical. No publishing calls or automatic removals.
"""
from collections import defaultdict
from datetime import datetime, timedelta, timezone
from statistics import median
from zoneinfo import ZoneInfo
from sqlalchemy import select
from app import models
from app.book_bundles import edition_isbn
from app.learning_data import stable_digest
from app.vinted_publication import publication_evidence, parse_timestamp
from app.stock_relations import is_physical
from app.reseller_economics import effective_ask

SLOTS = ("overnight","morning","afternoon","evening")
SLOT_HOURS = {"overnight":"00:00–05:59","morning":"06:00–11:59","afternoon":"12:00–17:59","evening":"18:00–23:59"}
MAX_SNAPSHOTS = 200000


def text(value):
    return str(value).strip() if isinstance(value,(str,int)) else ""


def photo_digest(photos):
    return stable_digest([(p["id"],p.get("sha256")) for p in photos])


def generate(item, listings, photos):
    a=item.attributes or {}
    title=text(a.get("listing_title")) or text(item.title)
    title_bits=[a.get("brand"),a.get("model")] if item.category in {"bag","clothing"} else [a.get("author")] if item.category=="book" else []
    for part in title_bits:
        part=text(part)
        if part and part.casefold() not in title.casefold():
            title+=" – "+part
    fields={"book":("author","isbn","publisher","edition","language","binding"),
            "bag":("brand","model","material","colour","measurements","hardware"),
            "clothing":("brand","size","material","colour","measurements")}.get(item.category,())
    description=text(a.get("listing_description") or a.get("description"))
    lines=[description] if description else [text(item.title)]
    for key in fields:
        value=text(a.get(key))
        if value and value.casefold() not in "\n".join(lines).casefold():
            lines.append(key.replace("_"," ").capitalize()+": "+value)
    condition=text(item.condition)
    if condition and condition.casefold() not in "\n".join(lines).casefold():
        lines.append("Condition: "+condition)
    price=effective_ask(item,listings)[0]
    return {"title":title[:100],"description":"\n".join(filter(None,lines))[:5000],
            "price_cents":price,"currency":item.currency or "EUR"}


def quality(item,draft,photos):
    a=item.attributes or {}
    result=[]
    def add(code,message,blocking=False):
        result.append({"code":code,"message":message,"blocking":blocking})
    if not text(draft.get("title")):add("title","Enter a title.",True)
    elif len(text(draft["title"]))<10:add("short_title","Review the short title for search terms.")
    if not text(draft.get("description")):add("description","Enter a description.",True)
    elif len(text(draft["description"]))<40:add("short_description","Review the brief description and disclose defects.")
    if type(draft.get("price_cents")) is not int or draft["price_cents"]<=0:add("price","Enter a positive price.",True)
    if not is_physical(item) or item.quantity<=0 or item.status!="active":add("stock","Confirm available physical stock.",True)
    if not photos:add("photos","Add local listing photos.",True)
    elif len(photos)<(3 if item.category in {"bag","clothing"} else 2):add("photo_coverage","Review whether more angles or defect photos are needed.")
    if not text(item.condition):add("condition","Condition is missing from inventory. Verify and disclose it.")
    fields={"bag":("brand","model","material","measurements"),"clothing":("size","measurements"),"book":("author","language")}.get(item.category,())
    for key in fields:
        if not text(a.get(key)):add("missing_"+key,"Review missing "+key.replace("_"," ")+".")
    isbns=sorted({v for p in photos for code in (p.get("barcode_isbn") or [])+((p.get("ocr") or {}).get("isbn") or [])
                  if (v:=edition_isbn(code))})
    saved=edition_isbn(a.get("isbn"))
    if item.category=="book":
        if not saved:add("isbn","No valid recorded ISBN. Review photo evidence or the edition.")
        if isbns and (len(isbns)>1 or saved and saved not in isbns):
            add("isbn_conflict","Conflicting ISBN evidence; verify the edition.")
    scores=[];seen=set()
    for i,p in enumerate(photos):
        digest=p.get("sha256")
        if digest and digest in seen:add("duplicate_photo","Repeated photo at position "+str(i+1)+".")
        if digest:seen.add(digest)
        q=p.get("quality") or {}
        dark=q.get("dark_fraction"); bright=q.get("bright_fraction"); edge=q.get("edge_strength")
        if all(isinstance(v,(int,float)) for v in (dark,bright,edge)):
            if dark>.65 or bright>.75:add("exposure","Photo "+str(i+1)+" has extensive dark or bright areas; inspect exposure.")
            if edge<3:add("sharpness","Photo "+str(i+1)+" has low edge detail; inspect focus.")
            scores.append((edge*(1-min(1,dark+bright)),i,p["id"]))
    cover=max(scores,key=lambda s:(s[0],-s[1]))[2] if scores else None
    return {"checks":result,"isbn_evidence":isbns,"suggested_cover_id":cover,
            "photo_count":len(photos),"photo_digest":photo_digest(photos)}


def early_observations(points,zone):
    """Use exact publication evidence and bounded counter observation windows."""
    rows=[]
    for group in points.values():
        group=sorted(group,key=lambda p:p["at"])
        starts={p["published"] for p in group if p["published"] is not None}
        if len(starts)!=1:continue
        start=next(iter(starts))
        if start>group[-1]["at"]:continue
        # The exact date must have been observed before the outcome cutoff.
        first_known=min(max(p["at"],p.get("recorded",p["at"])) for p in group if p["published"]==start)
        # Exclude changed/reused IDs and interrupted active histories.
        for horizon,tolerance in ((24,6),(72,12)):
            deadline=start+timedelta(hours=horizon)
            if first_known>deadline+timedelta(hours=tolerance):continue
            if any(start<=p["at"]<=deadline and p["status"] not in {"active",None} for p in group):continue
            eligible=[p for p in group if p["status"]=="active" and type(p["views"]) is int and p["views"]>=0
                      and abs((p["at"]-deadline).total_seconds())<=tolerance*3600]
            if not eligible:continue
            p=min(eligible,key=lambda v:(abs((v["at"]-deadline).total_seconds()),v["at"]))
            if first_known>max(p["at"],p.get("recorded",p["at"])):continue
            if any(q["status"] not in {"active",None} and start<=q["at"]<=p["at"] for q in group):continue
            # Current category is not substituted for historical metadata.
            category=next((x["category"] for x in group if x["at"]<=p["at"] and x.get("recorded",x["at"])<=p.get("recorded",p["at"]) and x["category"]),None)
            rows.append({"listing_id":p["listing_id"],"group_id":p["group_id"],"category":category,
                         "published":start,"observed":p["at"],"available":max(p["at"],p.get("recorded",p["at"]),first_known),"slot":SLOTS[start.astimezone(zone).hour//6],
                         "horizon":horizon,"views":p["views"],"favourites":p["favourites"]})
    return rows


def timing_summary(rows, since, end, category=None):
    if category:rows=[r for r in rows if r["category"]==category]
    reports=[]
    for h in (24,72):
        selected=[r for r in rows if r["horizon"]==h and since<=r["published"]<=end]
        # At most one observation per physical item per horizon.
        distinct={}
        for r in sorted(selected,key=lambda p:(p["published"],p["listing_id"])):
            distinct.setdefault(r["group_id"],r)
        selected=list(distinct.values())
        split=since+(end-since)*.7
        train=[r for r in selected if r["published"]<split and r.get("available",r["observed"])<split]
        val=[r for r in selected if r["published"]>=split and r.get("available",r["observed"])<=end and r.get("available",r["observed"])<=r["observed"]+timedelta(days=1)]
        def stat(data):
            fav=[r["favourites"] for r in data if type(r["favourites"]) is int and r["favourites"]>=0]
            return {"count":len(data),"median_views":round(median(r["views"] for r in data),1) if data else None,
                    "median_favourites":round(median(fav),1) if fav else None,"favourites_count":len(fav)}
        groups=[{"slot":slot,"hours":SLOT_HOURS[slot],"all":stat([r for r in selected if r["slot"]==slot]),
                 "train":stat([r for r in train if r["slot"]==slot]),"validation":stat([r for r in val if r["slot"]==slot])} for slot in SLOTS]
        candidate=[g for g in groups if g["train"]["count"]>=8]
        recommended=None
        if len(candidate)>=2 and len(train)>=24 and len(val)>=16:
            best=max(candidate,key=lambda g:(g["train"]["median_views"],g["slot"]))
            other=[r["views"] for r in val if r["slot"]!=best["slot"]]
            if best["validation"]["count"]>=5 and len(other)>=5:
                baseline=median(other)
                if best["validation"]["median_views"]>=max(baseline+1,baseline*1.1):
                    recommended=best["slot"]
        reports.append({"horizon_hours":h,"groups":groups,"sample":len(selected),"train":len(train),"validation":len(val),
                        "recommended_slot":recommended,"split_at":split.isoformat()})
    return reports


def timing_report(session,ws,since,end,zone_name,category=None):
    zone=ZoneInfo(zone_name)
    snapshot=models.ListingSnapshot;listing=models.ChannelListing
    query=(select(snapshot,listing.id,listing.inventory_item_id)
           .join(listing,listing.id==snapshot.channel_listing_id)
           .where(listing.workspace_id==ws,listing.channel=="vinted",snapshot.captured_at>=since,
                  snapshot.captured_at<=end,snapshot.created_at<=end)
           .order_by(snapshot.captured_at,snapshot.id).limit(MAX_SNAPSHOTS+1))
    points=defaultdict(list)
    for count,(p,lid,iid) in enumerate(session.execute(query),1):
        if count>MAX_SNAPSHOTS:raise ValueError("Too many observations. Choose a shorter history.")
        raw=p.raw if isinstance(p.raw,dict) else {}
        evidence=publication_evidence(raw,p.captured_at)
        published=parse_timestamp(evidence.get("listed_at")) if evidence.get("listed_at") else None
        metadata=raw.get("metadata") if isinstance(raw.get("metadata"),dict) else {}
        cat=metadata.get("category") if isinstance(metadata.get("category"),str) else None
        points[str(lid)].append({"at":p.captured_at,"recorded":p.created_at,"published":published,"status":p.status,"views":p.views,"favourites":p.favourites,
                                 "category":cat,"listing_id":str(lid),"group_id":str(iid or lid)})
    rows=early_observations(points,zone)
    reports=timing_summary(rows,since,end,category)
    anomalies=[]
    for row in rows:
        if row["published"]<end-timedelta(days=7) or not row["category"]:continue
        prior_groups={}
        for r in sorted(rows,key=lambda x:(x["observed"],x["listing_id"])):
            if (r["horizon"]==row["horizon"] and r["category"]==row["category"]
                and r.get("available",r["observed"])<row["published"] and r["group_id"]!=row["group_id"]):
                prior_groups[r["group_id"]]=r["views"]
        prior=list(prior_groups.values())
        if len(prior)<20:continue
        threshold=sorted(prior)[(len(prior)-1)//10]
        if row["views"]<threshold:
            anomalies.append({"listing_id":row["listing_id"],"horizon_hours":row["horizon"],"views":row["views"],
                              "threshold":threshold,"comparable_count":len(prior)})
    return {"timezone":zone_name,"since":since.isoformat(),"as_of":end.isoformat(),"listing_records":len(points),
            "reports":reports,"visibility_anomalies":anomalies,"category":category,
            "category_values":sorted({r["category"] for r in rows if r["category"]})}
