"""Persist and export available favourite details without re-requesting item pages."""
from __future__ import annotations

import io
import re
import textwrap
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from typing import Any
from urllib.parse import urlsplit

import httpx
from PIL import Image, ImageDraw, ImageFont, ImageOps

MAX_EXPORT_ITEMS = 15
MAX_PHOTOS = 30
MAX_PHOTO_BYTES = 10 * 1024 * 1024
EXACT_SOURCES = {"list", "vinted_page", "vinted_detail", "vinted_exact_cache", "vinted_detail_cache"}
METADATA_FIELDS = ("brand", "category", "size", "condition", "color", "material",
                   "isbn", "author", "publisher", "language", "description")


def _photo_urls(values: Any) -> list[str]:
    if not isinstance(values, list):
        return []
    return list(dict.fromkeys(
        v.strip() for v in values
        if isinstance(v, str) and v.startswith("https://") and 0 < len(v) <= 2000
    ))[:MAX_PHOTOS]


def _integer(value: Any) -> int | None:
    try:
        n = int(value)
        return n if 0 <= n <= 10**12 else None
    except (TypeError, ValueError, OverflowError):
        return None


def _date(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        d = datetime.fromisoformat(value.replace("Z", "+00:00"))
        return d.astimezone(timezone.utc) if d.tzinfo else None
    except (ValueError, OverflowError):
        return None


def merge_favourite_details(previous, metadata, row, captured_at, previous_photo=None):
    """Sparse inventory records must not wipe a previously read item's details."""
    result = dict(previous or {})
    old = dict(result.get("_listing") or {})
    result.update(metadata)
    incoming = _photo_urls(row.get("image_urls"))
    if not incoming:
        incoming = _photo_urls([row.get("image_url")])
    known = _photo_urls(old.get("image_urls")) or _photo_urls([previous_photo])
    old["image_urls"] = (
        incoming if row.get("detail_complete") is True and incoming
        else _photo_urls(known + incoming)
    )
    views = _integer(row.get("views"))
    if views is not None:
        old["views"] = views
    exact = _date(row.get("listed_at"))
    if exact and row.get("listed_at_source") in EXACT_SOURCES:
        old["listed_at"] = exact.isoformat()
        old["listed_at_source"] = row["listed_at_source"]
    seconds = _integer(row.get("listed_age_seconds"))
    source = str(row.get("listed_age_source") or "")
    if seconds is not None and source.startswith("vinted_page"):
        old.update(listed_age_seconds=seconds, listed_age_source=source,
                   listed_age_text=str(row.get("listed_age_text") or "")[:500],
                   age_observed_at=captured_at.isoformat())
    if row.get("detail_complete") is True:
        old["detail_complete"] = True
    result["_listing"] = old
    return result


def serialize_favourite(row) -> dict:
    metadata = dict(row.metadata_json or {})
    details = metadata.pop("_listing", {}) or {}
    price_change = metadata.pop("_price_change", None)
    price_history = metadata.pop("_price_history", [])
    photos = _photo_urls(details.get("image_urls")) or _photo_urls([row.image_url])
    age = _integer(details.get("listed_age_seconds"))
    observed = _date(details.get("age_observed_at"))
    calculated_at = datetime.now(timezone.utc)
    if age is not None and observed is not None:
        age += max(0, int((calculated_at - observed).total_seconds()))
    return {
        "id": str(row.id), "external_id": row.external_id, "title": row.title,
        "seller": row.seller, "price_cents": row.price_cents, "currency": row.currency,
        "status": row.status, "url": row.url, "image_url": photos[0] if photos else None,
        "image_urls": photos, "favourites": row.favourites, "metadata": metadata,
        "price_change": price_change, "price_history": price_history,
        "views": details.get("views"), "listed_at": details.get("listed_at"),
        "listed_at_source": details.get("listed_at_source"), "listed_age_seconds": age,
        "listed_age_source": details.get("listed_age_source"),
        "listed_age_text": details.get("listed_age_text"),
        "age_observed_at": details.get("age_observed_at"),
        "age_calculated_at": calculated_at.isoformat() if age is not None else None,
        "detail_complete": details.get("detail_complete") is True,
        "first_seen_at": row.first_seen_at.isoformat() if row.first_seen_at else None,
        "last_seen_at": row.last_seen_at.isoformat() if row.last_seen_at else None,
    }


def trusted_photo_url(url: str) -> bool:
    """Only public Vinted image CDN hosts; no redirects or arbitrary server fetches."""
    try:
        u = urlsplit(url)
        return (u.scheme == "https" and u.username is None and u.password is None
                and u.port in (None, 443) and
                bool(re.fullmatch(r"images[0-9]*\.vinted\.(net|com)", u.hostname or "")))
    except ValueError:
        return False


def download_photo(url: str) -> Image.Image | None:
    if not trusted_photo_url(url):
        return None
    try:
        with httpx.Client(timeout=httpx.Timeout(8.0, connect=4.0),
                          follow_redirects=False, trust_env=False) as client:
            with client.stream("GET", url, headers={"Accept": "image/*"}) as response:
                if response.status_code != 200:
                    return None
                if not response.headers.get("content-type", "").startswith("image/"):
                    return None
                data = bytearray()
                for chunk in response.iter_bytes():
                    data.extend(chunk)
                    if len(data) > MAX_PHOTO_BYTES:
                        return None
        with Image.open(io.BytesIO(data)) as original:
            if original.width * original.height > 25_000_000:
                return None
            img = ImageOps.exif_transpose(original).convert("RGB")
            img.thumbnail((900, 900), Image.Resampling.LANCZOS)
            return img
    except (httpx.HTTPError, OSError, ValueError, Image.DecompressionBombError):
        return None


def _photos(rows: list[dict]) -> dict[str, Image.Image | None]:
    urls = list(dict.fromkeys(url for row in rows for url in row["image_urls"]))
    with ThreadPoolExecutor(max_workers=6) as pool:
        return dict(zip(urls, pool.map(download_photo, urls)))


def _display(value):
    return "Not available" if value is None or value == "" else str(value)


def item_lines(row: dict) -> list[str]:
    metadata = row.get("metadata") or {}
    price = row.get("price_cents")
    exact = _date(row.get("listed_at"))
    age = row.get("listed_age_seconds")
    if exact:
        age = max(0, int((datetime.now(timezone.utc) - exact).total_seconds()))
    age_text = ("approximately " if not exact else "") + str(age // 86400) + " days" if age is not None else None
    fields = [
        ("Item ID", row["external_id"]), ("Seller", row.get("seller")),
        ("Price", f"{price / 100:.2f} {row.get('currency') or ''}".strip() if price is not None else None),
        ("Status", row.get("status")), ("Favourites", row.get("favourites")),
        ("Views", row.get("views")), ("Listed at", row.get("listed_at")),
        ("Listing age", age_text), ("Original age text", row.get("listed_age_text")),
        ("First observed", row.get("first_seen_at")), ("Last synced", row.get("last_seen_at")),
        ("Detail coverage", "Item page read" if row.get("detail_complete") else "List data; item page not yet read"),
        ("Listing URL", row.get("url")), ("Available photos", len(row.get("image_urls", []))),
    ]
    fields.extend((key.replace("_", " ").capitalize(), metadata.get(key))
                  for key in METADATA_FIELDS if key != "description" and
                  (key in metadata or key in METADATA_FIELDS[:6]))
    fields.extend((key, value) for key, value in metadata.items() if key not in METADATA_FIELDS)
    lines = [row["title"], ""] + [f"{key}: {_display(value)}" for key, value in fields]
    lines += ["", "Description:", _display(metadata.get("description"))]
    return lines


def _font(size: int):
    # Pillow bundles a scalable default font; no OS font dependency.
    return ImageFont.load_default(size=size)


def _wrapped(lines, width=88):
    result = []
    for line in lines:
        for paragraph in str(line).split("\n"):
            result.extend(textwrap.wrap(paragraph, width=width, replace_whitespace=False,
                                        break_long_words=True, break_on_hyphens=False) or [""])
    return result


def _paint_text(image, lines, x=40, y=40, size=24, step=33):
    draw = ImageDraw.Draw(image)
    font = _font(size)
    for line in lines:
        draw.text((x, y), line, font=font, fill=(20, 28, 35))
        y += step
    return y


def _paint_photo(image, photo, index, box):
    x, y, w, h = box
    draw = ImageDraw.Draw(image)
    draw.rectangle((x, y, x + w, y + h), fill=(240, 242, 244))
    if photo is not None:
        fitted = ImageOps.contain(photo, (w - 16, h - 40), Image.Resampling.LANCZOS)
        image.paste(fitted, (x + (w - fitted.width)//2, y + 32 + (h - 40 - fitted.height)//2))
    draw.text((x + 8, y + 6), f"Photo {index}" + ("" if photo is not None else " - unavailable"),
              font=_font(19), fill=(20, 28, 35))


def export_png(row: dict) -> tuple[bytes, int, int]:
    """One photo-only sheet, preserving the stored photo order and aspect ratios."""
    urls = _photo_urls(row.get("image_urls"))
    photos = _photos([{"image_urls": urls}])
    # Keep one slot per stored URL, including failed downloads. A missing photo
    # must be visible rather than silently presenting an incomplete sheet.
    columns = min(3, max(1, len(urls)))
    rows = max(1, (len(urls) + columns - 1) // columns)
    cell, gap, padding = 600, 12, 12
    image = Image.new("RGB", (
        2 * padding + columns * cell + (columns - 1) * gap,
        2 * padding + rows * cell + (rows - 1) * gap,
    ), "white")
    draw = ImageDraw.Draw(image)
    if not urls:
        draw.text((padding + 20, padding + 20), "No listing photos saved yet.",
                  font=_font(24), fill=(20, 28, 35))
    for index, url in enumerate(urls):
        x = padding + (index % columns) * (cell + gap)
        y = padding + (index // columns) * (cell + gap)
        photo = photos.get(url)
        if photo is None:
            draw.rectangle((x, y, x + cell - 1, y + cell - 1), fill=(240, 242, 244))
            draw.text((x + 20, y + 20), f"Photo {index + 1} unavailable",
                      font=_font(24), fill=(20, 28, 35))
            continue
        fitted = ImageOps.contain(photo, (cell, cell), Image.Resampling.LANCZOS)
        image.paste(fitted, (x + (cell - fitted.width)//2, y + (cell - fitted.height)//2))
    buf = io.BytesIO()
    image.save(buf, format="PNG", optimize=False)
    return buf.getvalue(), sum(photos.get(url) is not None for url in urls), len(urls)


def export_pdf(rows: list[dict]) -> tuple[bytes, int, int]:
    """Multi-item photo export: readable fixed-sized pages, no tall-page scaling."""
    photos = _photos(rows)
    pages = []
    total = available = 0
    for row in rows:
        lines = _wrapped(item_lines(row), width=88)
        for start in range(0, len(lines), 43):
            page = Image.new("RGB", (1200, 1600), "white")
            _paint_text(page, lines[start:start+43])
            pages.append(page)
        urls = row["image_urls"]
        total += len(urls)
        available += sum(photos[url] is not None for url in urls)
        for start in range(0, len(urls), 4):
            page = Image.new("RGB", (1200, 1600), "white")
            _paint_text(page, _wrapped([row["title"], "Item " + row["external_id"]], width=82)[:3],
                        size=24, step=30)
            for i, url in enumerate(urls[start:start+4]):
                _paint_photo(page, photos[url], start+i+1,
                             (30+(i%2)*575, 140+(i//2)*715, 560, 700))
            pages.append(page)
    buf = io.BytesIO()
    pages[0].save(buf, format="PDF", save_all=True, append_images=pages[1:], resolution=144.0)
    return buf.getvalue(), available, total
