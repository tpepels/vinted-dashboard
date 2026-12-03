"""Local photo preparation and evidence extraction.

The versioned appearance embedding is deliberately a CPU-only baseline. It
measures colour/layout/texture similarity, not semantic model identity.
No model download, remote image retrieval or external inference is performed.
"""
from __future__ import annotations

import hashlib
import io
import math
import re
import shutil
import subprocess
from datetime import datetime
from PIL import Image, ImageOps
from app import photo_embeddings

MAX_UPLOAD = 8 * 1024 * 1024
MAX_PIXELS = 30_000_000
MAX_SIDE = 1600
MAX_PHOTOS = 30
MAX_BATCH_BYTES = 64 * 1024 * 1024
EMBEDDING_VERSION = "appearance-v1"


def jpeg(image):
    out = io.BytesIO()
    image.convert("RGB").save(out, format="JPEG", quality=86, optimize=True)
    return out.getvalue()


def prepare(blob):
    if not blob or len(blob) > MAX_UPLOAD:
        raise ValueError("Photo limit is 8 MB per file")
    with Image.open(io.BytesIO(blob)) as source:
        if source.width * source.height > MAX_PIXELS or getattr(source, "is_animated", False):
            raise ValueError("Use a still image under 30 megapixels")
        raw_date = source.getexif().get(36867) or source.getexif().get(306)
        try:
            captured = datetime.strptime(str(raw_date), "%Y:%m:%d %H:%M:%S").isoformat()
        except (ValueError, TypeError):
            captured = None
        image = ImageOps.exif_transpose(source).convert("RGB")
        image.thumbnail((MAX_SIDE, MAX_SIDE))
        return jpeg(image), captured


def digest(blob):
    return hashlib.sha256(blob).hexdigest()


def appearance_embedding(image):
    """Normalized spatial RGB and texture vector; deterministic on CPU."""
    small = image.convert("RGB").resize((16, 16), Image.Resampling.BILINEAR)
    pixels = list(small.get_flattened_data())
    bins = [0.0] * 24
    for pixel in pixels:
        for channel, value in enumerate(pixel):
            bins[channel * 8 + min(7, value // 32)] += 1 / 256
    spatial = [v / 255 for p in small.resize((4, 4), Image.Resampling.BOX).get_flattened_data() for v in p]
    gray = small.convert("L")
    vals = list(gray.get_flattened_data())
    # Adjacent luminance gradients distinguish texture and coarse edges.
    gradients = []
    for y in range(0, 16, 4):
        for x in range(0, 16, 4):
            gx = gy = 0.0
            for yy in range(y, min(y + 4, 15)):
                for xx in range(x, min(x + 4, 15)):
                    pos = yy * 16 + xx
                    gx += abs(vals[pos + 1] - vals[pos])
                    gy += abs(vals[pos + 16] - vals[pos])
            gradients.extend((gx / 4080, gy / 4080))
    vector = [v * 2 for v in bins] + spatial + [v * 3 for v in gradients]
    norm = math.sqrt(sum(v * v for v in vector))
    return [round(v / norm, 7) for v in vector] if norm else vector


def similarity(left, right, dimensions=104):
    if not isinstance(left, list) or not isinstance(right, list) or len(left) != dimensions or len(right) != dimensions:
        return None
    if not all(type(v) in (int, float) and math.isfinite(v) for v in left + right):
        return None
    a = math.sqrt(sum(v * v for v in left))
    b = math.sqrt(sum(v * v for v in right))
    return round(max(0, min(1, sum(x*y for x,y in zip(left,right))/(a*b))), 5) if a and b else None


def analyze(blob, captured_at=None, *, include_semantic=True):
    with Image.open(io.BytesIO(blob)) as image:
        gray = image.convert("L").resize((128,128))
        pixels = list(gray.get_flattened_data())
        # Exposure and sharpness indicators are descriptive, not calibrated
        # product-quality scores.
        dark = sum(v < 24 for v in pixels) / len(pixels)
        bright = sum(v > 231 for v in pixels) / len(pixels)
        edges = [abs(4*pixels[i] - pixels[i-1] - pixels[i+1] - pixels[i-128] - pixels[i+128])
                 for i in range(129, len(pixels)-129) if i % 128 not in (0,127)]
        return {"sha256": digest(blob), "width": image.width, "height": image.height,
                "capture_time_local": captured_at, "embedding_version": EMBEDDING_VERSION,
                "embedding": appearance_embedding(image),
                "semantic": photo_embeddings.embedding(image) if include_semantic else {"status":"not_requested"},
                "barcode_isbn": isbn_barcodes(image),
                "quality": {"dark_fraction": round(dark,3), "bright_fraction": round(bright,3),
                            "edge_strength": round(sum(edges)/len(edges),2)}}


def edit(blob, rotation=0, crop=None):
    with Image.open(io.BytesIO(blob)) as source:
        image = source.convert("RGB")
        if rotation:
            image = image.rotate(-rotation, expand=True)
        if crop is not None:
            x,y,w,h = crop
            if min(x,y) < 0 or min(w,h) <= 0 or x+w > 100 or y+h > 100:
                raise ValueError("Crop must stay inside the photo")
            box = (round(image.width*x/100), round(image.height*y/100),
                   round(image.width*(x+w)/100), round(image.height*(y+h)/100))
            if box[2]-box[0] < 16 or box[3]-box[1] < 16:
                raise ValueError("Crop must be at least 16 × 16 pixels")
            image = image.crop(box)
        return jpeg(image)


def valid_isbn(value):
    value = re.sub(r"[^0-9Xx]", "", str(value)).upper()
    if len(value) == 13 and value.startswith(("978","979")) and value.isdigit():
        return value if sum(int(c)*(1 if i%2==0 else 3) for i,c in enumerate(value))%10==0 else None
    if len(value)==10 and value[:9].isdigit() and (value[-1].isdigit() or value[-1]=="X"):
        return value if sum((10-i)*(10 if c=="X" else int(c)) for i,c in enumerate(value))%11==0 else None
    return None


def isbn_barcodes(image):
    try:
        import zxingcpp
        return sorted({isbn for hit in zxingcpp.read_barcodes(image)
                       if (isbn := valid_isbn(hit.text))})
    except (ImportError, ValueError, RuntimeError):
        return []


def read_text(blob):
    """Actual local OCR with bounded runtime. Missing engine is explicit."""
    with Image.open(io.BytesIO(blob)) as image:
        codes=isbn_barcodes(image)
    executable = shutil.which("tesseract")
    if not executable:
        return {"status":"unavailable","text":"","isbn":codes}
    try:
        # Never pass user filenames/paths/arguments to the subprocess.
        languages = subprocess.run([executable,"--list-langs"],stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,timeout=5,check=False)
        installed = set(languages.stdout.decode("utf-8",errors="replace").splitlines())
        selected = "+".join(lang for lang in ("eng","por","nld","fra") if lang in installed) or "eng"
        result = subprocess.run([executable,"stdin","stdout","--psm","11","-l",selected],input=blob,
                                stdout=subprocess.PIPE,stderr=subprocess.DEVNULL,
                                timeout=20,check=False)
        if result.returncode:
            return {"status":"failed","text":"","isbn":codes}
    except (OSError, subprocess.TimeoutExpired):
        return {"status":"failed","text":"","isbn":codes}
    text = result.stdout.decode("utf-8",errors="replace")[:8000]
    matches = re.findall(r"(?<!\d)(?:97[89][ -]?)?\d(?:[ -]?\d){8}[ -]?[\dXx](?!\d)",text)
    codes = sorted(set(codes) | {isbn for match in matches if (isbn := valid_isbn(match))})
    return {"status":"complete","text":text,"isbn":codes}


def suggest_category(ocr, matches, method=EMBEDDING_VERSION):
    if ocr.get("isbn"):
        return {"category":"book","evidence":"Valid ISBN checksum in photo","method":"isbn","isbn":ocr["isbn"]}
    # Similarity alone is weak evidence. Require agreement across distinct
    # already user-classified items and never label the source automatically.
    threshold = .94 if method.startswith("resnet18-imagenet-v1:") else .985
    strong = [m for m in matches if m["score"] >= threshold and m["confirmed"]]
    if len(strong) >= 2 and len({m["category"] for m in strong}) == 1 and strong[0]["category"] != "general":
        return {"category":strong[0]["category"],"evidence":"Visually similar photos from two or more confirmed stock items","method":method}
    return None


def group_photos(analyses):
    """Conservative grouping in selection order, for human review.

    Use camera-local EXIF times only when available; missing or reversed
    timestamps do not imply continuity. Exact duplicate appearances can
    share a group. Low visual similarity helps split pauses between items,
    but a different angle alone is not proof of a different item.
    """
    groups=[]
    prior=None
    for index,data in enumerate(analyses):
        reason="First photo"
        same=False
        if prior is not None:
            if data.get("sha256")==prior.get("sha256"):
                same=True
                reason="Same prepared image"
            else:
                try:
                    gap=(datetime.fromisoformat(data["capture_time_local"])-
                         datetime.fromisoformat(prior["capture_time_local"])).total_seconds()
                except (TypeError,KeyError,ValueError):
                    gap=None
                score=similarity(data.get("embedding"),prior.get("embedding"))
                if gap is None:
                    reason="No reliable capture-time continuity"
                elif gap<0 or gap>90:
                    reason="Capture-time break"
                elif gap>20 and score is not None and score<.85:
                    reason="Time gap and appearance change"
                else:
                    same=True
                    reason="Nearby capture time"
        if not same:
            groups.append({"indices":[],"reason":reason})
        groups[-1]["indices"].append(index)
        prior=data
    return groups
