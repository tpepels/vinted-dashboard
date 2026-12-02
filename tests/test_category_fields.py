from app.category_fields import edit_attribute, public_table_attributes
from app.constants import ItemCategory
from app.workspace_ingest import classify_vinted_category
import pytest


@pytest.mark.parametrize("taxonomy", [
    "Women > Accessories > Bags > Shoulder bags",
    "Clothing > Accessories > Handbags",
    "Mulher > Acessórios > Malas",
    "Sacs à main",
])
def test_bag_taxonomy(taxonomy):
    assert classify_vinted_category(taxonomy) == ItemCategory.BAG


def test_bag_taxonomy_does_not_override_book_or_sports():
    assert classify_vinted_category("Books > Bags") == ItemCategory.BOOK
    assert classify_vinted_category("Sports > Sleeping bags") == ItemCategory.SPORTS
    assert classify_vinted_category("Clothing > Accessories") == ItemCategory.CLOTHING


def test_narrow_attribute_update_preserves_stock_provenance_and_other_fields():
    original = {"stock_authority": "physical", "isbn": "9780141187761",
                "custom_fields": {"Shelf note": "A1"}, "private_note": "keep"}
    updated = edit_attribute(original, "custom:Restoration", "cleaned")
    assert updated["custom_fields"] == {"Shelf note": "A1", "Restoration": "cleaned"}
    assert original["custom_fields"] == {"Shelf note": "A1"}
    assert updated["stock_authority"] == "physical"
    updated = edit_attribute(updated, "model", "Grand Nicole")
    assert updated["isbn"] == original["isbn"]
    assert edit_attribute(updated, "custom:Restoration", "")["custom_fields"] == {"Shelf note": "A1"}
    assert "private_note" not in public_table_attributes(updated)
    with pytest.raises(ValueError):
        edit_attribute(updated, "stock_authority", "provisional")
