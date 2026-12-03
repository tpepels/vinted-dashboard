"""User-assisted Vestiaire listings. No remote login, form automation or seller API."""
from __future__ import annotations

import io
import json
import re
import uuid
import zipfile
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from urllib.parse import urlsplit

import httpx
from PIL import Image
from sqlalchemy import select, update

from app import models
from app.reseller_models import RestorationPhoto
from app.constants import Channel, ItemCategory, ListingStatus
from app.cross_channel import reconcile_sale_state
from app.stock_relations import confirm_physical_relation
from app.connectors.workspace_sync import recompute_inventory_item
from app.product_models import CrossChannelAction
from app.vinted_favourites import trusted_photo_url, MAX_PHOTO_BYTES
from app.workspace_bootstrap import get_or_create_channel_account

DRAFT_KEY = "vestiaire_draft"
SELL_URL = "https://www.vestiairecollective.com/"
GUIDE_URL = "https://faq.vestiairecollective.com/hc/en-gb/articles/209236685-Seller-Listing-an-Item-for-Sale"
API_ACCESS_URL = "https://seller-api-docs.vestiairecollective.com/"
CATEGORIES = ("Women", "Men", "Bags", "Accessories", "Jewellery & watches", "Other fashion")
CONDITIONS = ("Never worn, with tag", "Never worn", "Very good condition", "Good condition", "Fair condition")
FIELDS = ("title", "description", "brand", "category", "subcategory", "condition", "size", "colour", "material", "measurements")
LIMITS = {"title": 500, "description": 20000, "measurements": 2000}


def owned_item(session, workspace_id, item_id, *, lock=False):
    if lock:
        session.execute(update(models.InventoryItem).where(
            models.InventoryItem.id == item_id,
            models.InventoryItem.workspace_id == workspace_id,
        ).values(updated_at=models.InventoryItem.updated_at))
    item = session.get(models.InventoryItem, item_id)
    if item is None or item.workspace_id != workspace_id:
        raise ValueError("Inventory item not found")
    return item


def current_listing(session, workspace_id, item_id):
    return session.execute(select(models.ChannelListing).where(
        models.ChannelListing.workspace_id == workspace_id,
        models.ChannelListing.inventory_item_id == item_id,
        models.ChannelListing.channel == Channel.VESTIAIRE,
    ).order_by((models.ChannelListing.status == ListingStatus.ACTIVE).desc(), models.ChannelListing.first_seen_at.desc(), models.ChannelListing.id.desc())).scalars().first()


def prepare(item, candidate):
    old = (item.attributes or {}).get(DRAFT_KEY)
    if isinstance(old, dict):
        return dict(old)
    fields = candidate["fields"]
    source = candidate["source"]
    hint = str(fields.get("category") or "")
    brand = fields.get("brand") or ""
    condition = fields.get("condition") or ""
    # No claim of approved brands, live taxonomy IDs or a verified condition.
    return {
        "status": "draft", "saved": False, "title": fields.get("title") or "",
        "description": fields.get("description") or "", "brand": brand,
        "category": "", "subcategory": "", "condition": "", "size": fields.get("size") or "",
        "colour": fields.get("colour") or "", "material": fields.get("material") or "",
        "measurements": (item.attributes or {}).get("measurements") or "",
        "price_cents": fields.get("price_cents"), "currency": fields.get("currency") or "EUR",
        "source_category": source.get("category") or hint, "source_condition": condition,
        "image_urls": list(source.get("image_urls") or []),
        "source_listing_id": source.get("listing_id"),
    }


def preview(session, workspace_id, item_id, candidate):
    item = owned_item(session, workspace_id, item_id)
    listing = current_listing(session, workspace_id, item_id)
    draft = prepare(item, candidate)
    local_photos = [f"/api/app/reseller/photos/{identifier}?v={(analysis or {}).get('sha256','')}"
        for identifier,analysis in session.execute(select(RestorationPhoto.id,RestorationPhoto.analysis).where(
            RestorationPhoto.workspace_id==workspace_id,RestorationPhoto.item_id==item_id,
            RestorationPhoto.phase=="listing").order_by(RestorationPhoto.position,RestorationPhoto.created_at,RestorationPhoto.id).limit(12))]
    eligible = item.category not in {ItemCategory.BOOK, ItemCategory.ELECTRONICS,
        ItemCategory.HOME, ItemCategory.TOYS_GAMES, ItemCategory.MEDIA, ItemCategory.ART_CRAFTS}
    orders = [] if listing is None else [
        {"reference": order.external_order_id, "amount_cents": order.total_cents,
         "status": order.lifecycle_status, "closed": order.is_closed}
        for order in session.execute(select(models.Sale).where(
            models.Sale.workspace_id == workspace_id, models.Sale.inventory_item_id == item_id,
            models.Sale.channel == Channel.VESTIAIRE, models.Sale.direction == "sell"
        ).order_by(models.Sale.occurred_at.desc())).scalars()
        if (order.extra or {}).get("item_external_id") == listing.external_id]
    return {
        "orders": orders, "draft": draft, "eligible": eligible, "local_photos": local_photos,
        "categories": CATEGORIES, "conditions": CONDITIONS,
        "stock": item.quantity, "seller_url": SELL_URL, "guide_url": GUIDE_URL,
        "api_access_url": API_ACCESS_URL,
        "listing": None if listing is None else {
            "id": str(listing.id), "external_id": listing.external_id, "url": listing.url,
            "status": listing.status, "price_cents": listing.price_cents,
        },
    }


def validate_url(value, external_id):
    value = str(value or "").strip()
    if not value:
        return None
    try:
        u = urlsplit(value)
        valid = (u.scheme == "https" and u.hostname and
                 (u.hostname == "vestiairecollective.com" or u.hostname.endswith(".vestiairecollective.com"))
                 and not u.username and not u.password and u.port in (None, 443)
                 and re.search(r"(?:/|-)" + re.escape(external_id) + r"(?:\.shtml|/)?$", u.path))
    except ValueError:
        valid = False
    if not valid or len(value) > 1000:
        raise ValueError("Enter a Vestiaire listing URL matching the item reference")
    return value


def save(session, workspace, item_id, candidate, payload):
    item = owned_item(session, workspace.id, item_id, lock=True)
    draft = prepare(item, candidate)
    listing = current_listing(session, workspace.id, item_id)
    action = payload["action"]
    now = datetime.now(timezone.utc)
    previous = draft.get("status")
    if previous == "submitted" and action == "draft":
        raise ValueError("Confirm withdrawal of the submitted listing before returning to draft")
    def record_transition():
        if previous != action or not draft.get("saved"):
            event = {"status": action, "at": now.isoformat(),
                     "external_id": listing.external_id if listing else None}
            if action in {"ordered", "settled", "sold", "cancelled"}:
                event["order_reference"] = payload.get("order_reference")
            draft["history"] = [*draft.get("history", []), event]
        draft.update(status=action, saved=True, updated_at=now.isoformat())
    if action in {"draft", "submitted", "active"}:
        if item.quantity <= 0:
            raise ValueError("No available stock. Do not list this item.")
        if item.category in {ItemCategory.BOOK, ItemCategory.ELECTRONICS,
            ItemCategory.HOME, ItemCategory.TOYS_GAMES, ItemCategory.MEDIA, ItemCategory.ART_CRAFTS}:
            raise ValueError("Vestiaire is a fashion marketplace; this inventory category is not supported.")
        for field in FIELDS:
            if payload.get(field) is not None:
                draft[field] = str(payload[field]).strip()[:LIMITS.get(field, 200)]
        if payload.get("price_cents") is not None:
            draft["price_cents"] = int(payload["price_cents"])
        # Photo sources are derived from owned inventory, never caller supplied.
        draft["image_urls"] = list(candidate["source"].get("image_urls") or draft.get("image_urls") or [])[:12]
        draft["source_listing_id"] = candidate["source"].get("listing_id")
        if action != "draft":
            missing = [field for field in ("title", "description", "brand", "category", "condition") if not draft.get(field)]
            if draft.get("category") not in CATEGORIES:
                missing.append("reviewed category")
            if draft.get("condition") not in CONDITIONS:
                missing.append("reviewed condition")
            if not draft.get("price_cents") or draft["price_cents"] <= 0:
                missing.append("positive price")
            if missing:
                raise ValueError("Review required: " + ", ".join(dict.fromkeys(missing)))
        if listing and listing.status in {ListingStatus.ACTIVE, ListingStatus.SOLD} and action != "active":
            raise ValueError("An existing live or sold listing cannot be replaced with a draft")
        if action == "submitted" and previous != "submitted":
            draft["submitted_at"] = now.isoformat()
        if action == "active":
            external_id = str(payload.get("external_id") or "").strip()
            if not re.fullmatch(r"[0-9]{1,30}", external_id):
                raise ValueError("Enter the numeric Vestiaire item reference after the listing is live")
            url = validate_url(payload.get("url"), external_id)
            duplicate = session.execute(select(models.ChannelListing).where(
                models.ChannelListing.workspace_id == workspace.id,
                models.ChannelListing.channel == Channel.VESTIAIRE,
                models.ChannelListing.external_id == external_id,
            )).scalar_one_or_none()
            if duplicate is not None and duplicate.inventory_item_id != item.id:
                raise ValueError("This Vestiaire reference belongs to another inventory item")
            active_refs = session.execute(select(models.ChannelListing.external_id).where(
                models.ChannelListing.workspace_id == workspace.id,
                models.ChannelListing.inventory_item_id == item.id,
                models.ChannelListing.channel == Channel.VESTIAIRE,
                models.ChannelListing.status == ListingStatus.ACTIVE,
            )).scalars().all()
            if any(ref != external_id for ref in active_refs):
                raise ValueError("Confirm removal of the existing listing first")
            if duplicate is not None and duplicate.status == ListingStatus.SOLD:
                raise ValueError("A sold reference cannot be reopened")
            account, _ = get_or_create_channel_account(session, workspace, Channel.VESTIAIRE, {})
            account.config = {**(account.config or {}), "manual_only": True}
            confirm_physical_relation(session, item)
            listing = duplicate or models.ChannelListing(
                workspace_id=workspace.id, inventory_item_id=item.id, channel_account_id=account.id,
                channel=Channel.VESTIAIRE, external_id=external_id, first_seen_at=now,
                title=draft["title"], extra={},
            )
            if duplicate is None:
                session.add(listing)
            listing.title = draft["title"]
            listing.price_cents = draft["price_cents"]
            listing.currency = draft["currency"]
            listing.status = ListingStatus.ACTIVE
            listing.url = url or listing.url
            listing.quantity = 1
            listing.last_seen_at = now
            listing.extra = {**(listing.extra or {}), "manual_confirmation_at": now.isoformat(),
                             "remote_verified": False, "metadata": {key:draft.get(key) for key in FIELDS},
                             "image_urls": draft["image_urls"]}
    elif action == "ended":
        if draft.get("status") == "submitted" and (listing is None or listing.status == ListingStatus.ENDED):
            record_transition()
            item.attributes = {**(item.attributes or {}), DRAFT_KEY: draft}
            session.flush()
            return preview(session, workspace.id, item.id, candidate)
        if listing is None or listing.status not in {ListingStatus.ACTIVE, ListingStatus.ENDED}:
            raise ValueError("No active Vestiaire listing to remove")
        listing.status = ListingStatus.ENDED
        listing.quantity = 0
        listing.last_seen_at = now
        for pending in session.execute(select(CrossChannelAction).where(
            CrossChannelAction.workspace_id == workspace.id,
            CrossChannelAction.channel_listing_id == listing.id,
            CrossChannelAction.mode == "manual",
            CrossChannelAction.status.in_(["attention", "error"]),
        )).scalars():
            pending.status = "acknowledged"
            pending.completed_at = now
            pending.last_error = None
    elif action in {"ordered", "settled", "sold", "cancelled"}:
        if listing is None or listing.status not in {ListingStatus.ACTIVE, ListingStatus.SOLD, ListingStatus.ENDED}:
            raise ValueError("Confirm the Vestiaire listing before recording a sale")
        reference = str(payload.get("order_reference") or "").strip()
        if not reference or len(reference) > 200:
            raise ValueError("Enter the actual Vestiaire order reference")
        sale = session.execute(select(models.Sale).where(
            models.Sale.workspace_id == workspace.id,
            models.Sale.channel == Channel.VESTIAIRE,
            models.Sale.direction == "sell",
            models.Sale.external_order_id == reference,
        )).scalar_one_or_none()
        if sale and (sale.inventory_item_id != item.id or (sale.extra or {}).get("item_external_id") != listing.external_id):
            raise ValueError("Order reference already belongs to another listing")
        if action == "cancelled":
            if sale is None:
                raise ValueError("Record the original sale before recording its cancellation")
            sale.status = sale.lifecycle_status = "cancelled"
            sale.is_closed = True
            listing.status = ListingStatus.ENDED
        else:
            amount = payload.get("sale_cents")
            if amount is None or amount <= 0:
                raise ValueError("Enter the actual sale price")
            if action == "settled" and sale is None:
                raise ValueError("Record the confirmed order before settlement")
            if sale is None:
                if item.quantity <= 0 or listing.status != ListingStatus.ACTIVE:
                    raise ValueError("Stock is unavailable or this listing is not active")
                sale = models.Sale(workspace_id=workspace.id, channel=Channel.VESTIAIRE,
                    channel_account_id=listing.channel_account_id, inventory_item_id=item.id,
                    direction="sell", external_order_id=reference, occurred_at=now,
                    first_seen_at=now, title=listing.title, extra={"item_external_id":listing.external_id, "manual_confirmation":True, "book_quantity_override":1})
                session.add(sale)
            elif sale.lifecycle_status == "cancelled":
                raise ValueError("Cancelled order cannot be reused")
            sale.total_cents = amount
            sale.currency = listing.currency
            if action == "ordered" and sale.is_closed:
                raise ValueError("A completed order cannot return to pending")
            sale.status = sale.lifecycle_status = "paid" if action == "ordered" else "sold"
            sale.is_closed = action != "ordered"
            listing.status = ListingStatus.SOLD
        sale.last_seen_at = now
        listing.quantity = 0
        listing.last_seen_at = now
        session.flush()
        reconcile_sale_state(session, sale, external_item_id=listing.external_id)
    else:
        raise ValueError("Unknown manual Vestiaire action")
    record_transition()
    item.attributes = {**(item.attributes or {}), DRAFT_KEY: draft}
    session.flush()
    if action == "ended":
        recompute_inventory_item(session, item)
    return preview(session, workspace.id, item.id, candidate)


def _photo(url):
    if not trusted_photo_url(url):
        return None
    try:
        with httpx.Client(timeout=httpx.Timeout(8.0, connect=4.0), follow_redirects=False, trust_env=False) as client:
            with client.stream("GET", url, headers={"Accept":"image/*"}) as response:
                if response.status_code != 200 or not response.headers.get("content-type","").startswith("image/"):
                    return None
                data = bytearray()
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > MAX_PHOTO_BYTES:
                        return None
        with Image.open(io.BytesIO(data)) as img:
            if img.width * img.height > 25_000_000 or img.format not in {"JPEG","PNG","WEBP"}:
                return None
            ext = {"JPEG":"jpg","PNG":"png","WEBP":"webp"}[img.format]
            img.verify()
        return ext, bytes(data)
    except (httpx.HTTPError, OSError, ValueError, Image.DecompressionBombError):
        return None


def export_zip(draft, local_photos=None):
    if local_photos:
        # The seller's ordered stock library takes precedence over remote
        # marketplace photos. No remote downloads are needed in this case.
        urls = [f"Local photo {index+1}" for index in range(min(12,len(local_photos)))]
        photos = [("jpg",blob) for blob in local_photos[:12]]
    else:
        urls = list(dict.fromkeys(draft.get("image_urls") or []))[:12]
        with ThreadPoolExecutor(max_workers=4) as pool:
            photos = list(pool.map(_photo, urls))
    out = io.BytesIO()
    missing = []
    with zipfile.ZipFile(out, "w", zipfile.ZIP_DEFLATED) as z:
        fields = {k:v for k,v in draft.items() if k != "image_urls"}
        if local_photos:
            fields["photo_source"] = "local_stock_library"
        z.writestr("listing.json", json.dumps(fields, ensure_ascii=False, indent=2))
        text = "\n".join(f"{key.replace('_',' ').title()}: {draft.get(key) or ''}" for key in FIELDS)
        z.writestr("listing.txt", text + f"\nPrice: {(draft.get('price_cents') or 0)/100:.2f} {draft.get('currency') or 'EUR'}\n")
        count = 0
        for i, (url, photo) in enumerate(zip(urls, photos), 1):
            if photo is None:
                missing.append(url)
                continue
            ext, data = photo
            z.writestr(f"photos/{i:02d}.{ext}", data)
            count += 1
        z.writestr("README.txt", "Upload your own photos manually in Vestiaire. Review brand, category, condition, size and price in the seller app.\n"
            f"Photos included: {count}/{len(urls)}. Missing or unsupported sources:\n" + "\n".join(missing))
    return out.getvalue(), count, len(urls)
