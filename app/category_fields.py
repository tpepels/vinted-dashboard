"""Category-specific stock attributes; edit individual keys without replacing metadata."""
from __future__ import annotations

from typing import Any

from app.constants import ItemCategory

CATEGORY_FIELDS = {
    ItemCategory.BOOK: ("author", "isbn", "publisher", "edition", "language", "binding",
                        "subtitle", "publish_date", "publication_year", "pages"),
    ItemCategory.BAG: ("brand", "model", "material", "colour", "measurements",
                       "hardware", "serial_number", "authenticity_status"),
    ItemCategory.CLOTHING: ("brand", "size", "material", "colour", "measurements"),
}
COMMON_FIELDS = ("barcode",)
ATTRIBUTE_FIELDS = frozenset(COMMON_FIELDS + tuple(
    key for fields in CATEGORY_FIELDS.values() for key in fields
))
BAG_TAXONOMY_SEGMENTS = frozenset({
    "bag", "bags", "handbag", "handbags", "shoulder bag", "shoulder bags",
    "crossbody bag", "crossbody bags", "cross body bags", "tote bag", "tote bags",
    "clutch bag", "clutch bags", "clutches", "satchels", "bucket bags",
    "top handle bags", "hand held bags", "designer bags", "purses",
    "mala", "malas", "malas de mao", "malas de ombro", "malas a tiracolo",
    "bolsas", "bolsos", "bolsos de mano", "sacs", "sacs a main",
    "sacs bandouliere", "borsa", "borse", "handtaschen", "handtaschen und taschen",
    "handtassen", "handtas", "schoudertassen", "tassen",
})


def public_table_attributes(attributes: dict | None) -> dict[str, Any]:
    """Only table fields, never private/internal marketplace or stock provenance."""
    attrs = attributes or {}
    result = {key: attrs[key] for key in ATTRIBUTE_FIELDS if key in attrs}
    if not result.get("colour") and attrs.get("color"):
        result["colour"] = attrs["color"]
    custom = attrs.get("custom_fields")
    if isinstance(custom, dict):
        result["custom_fields"] = dict(custom)
    return result


def edit_attribute(attributes: dict | None, field: str, value: str | None) -> dict:
    """A narrow, validated update; preserve all unrelated values and provenance."""
    attrs = dict(attributes or {})
    value = value.strip() if value is not None else None
    if value and len(value) > 500:
        raise ValueError("Field value is limited to 500 characters")
    if field.startswith("custom:"):
        name = validate_custom_name(field.removeprefix("custom:"))
        custom = attrs.get("custom_fields")
        custom = dict(custom) if isinstance(custom, dict) else {}
        if value:
            if name not in custom and len(custom) >= 50:
                raise ValueError("At most 50 custom fields per inventory item")
            custom[name] = value
        else:
            custom.pop(name, None)
        attrs["custom_fields"] = custom
    elif field in ATTRIBUTE_FIELDS:
        if value:
            attrs[field] = value
        else:
            attrs.pop(field, None)
            if field == "colour":
                attrs.pop("color", None)
    else:
        raise ValueError("Unknown inventory field")
    return attrs


def validate_custom_name(value: str) -> str:
    name = value.strip()
    if not name or len(name) > 48 or any(ord(char) < 32 or ord(char) == 127 for char in name):
        raise ValueError("Custom field name must contain 1–48 printable characters")
    return name


def rename_custom_attribute(attributes, old, new):
    """Return a changed copy, or None if the item did not contain the field."""
    attrs = dict(attributes or {})
    fields = attrs.get("custom_fields")
    if not isinstance(fields, dict) or old not in fields:
        return None
    fields = dict(fields)
    if new and new in fields and fields[new] != fields[old]:
        raise ValueError("The replacement field already has a different value")
    value = fields.pop(old)
    if new:
        fields[new] = value
    attrs["custom_fields"] = fields
    return attrs


def rename_custom_preferences(preferences, old, new):
    """Rewrite definitions, column order, visibility and widths in all saved layouts."""
    import copy

    result = copy.deepcopy(preferences or {})
    before = "attr:custom:" + old
    after = "attr:custom:" + new if new else None

    def rewrite_keys(values, previous, replacement):
        return list(dict.fromkeys(replacement if v == previous else v
                                  for v in values if v != previous or replacement is not None))

    def rewrite_widths(widths):
        if before in widths:
            value = widths.pop(before)
            if after is not None:
                widths.setdefault(after, value)

    def rewrite_layout(layout):
        if not isinstance(layout, dict):
            return
        if isinstance(layout.get("customNames"), list):
            layout["customNames"] = rewrite_keys(layout["customNames"], old, new)
        for key in ("order", "shown", "hidden"):
            if isinstance(layout.get(key), list):
                layout[key] = rewrite_keys(layout[key], before, after)
        if isinstance(layout.get("widths"), dict):
            rewrite_widths(layout["widths"])
        # A conflicting visibility preference is resolved in favour of hiding.
        if isinstance(layout.get("shown"), list):
            hidden = set(layout.get("hidden") or [])
            layout["shown"] = [key for key in layout["shown"] if key not in hidden]

    for user in result.values():
        for table in user.values():
            for layout in (table.get("layouts") or {}).values():
                rewrite_layout(layout)
            for view in (table.get("views") or {}).values():
                rewrite_layout(view.get("layout"))
                if isinstance(view.get("widths"), dict):
                    rewrite_widths(view["widths"])
    return result
