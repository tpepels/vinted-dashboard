from app import billing
from app.connectors.base import Capability, get_connector


def test_connector_capabilities_are_explicit():
    vinted = get_connector("vinted")
    ebay = get_connector("ebay")
    assert vinted is not None and vinted.supports(Capability.BROWSER_ASSISTED)
    assert not vinted.supports(Capability.EXPORT_INVENTORY)
    assert ebay is not None


def test_billing_is_disabled_by_default():
    assert billing.BILLING_ENABLED is False
