"""The retired marketplace must not reappear in the application."""
from pathlib import Path
import re

from app.constants import KNOWN_CHANNELS
from app.connectors.base import CONNECTORS
from app.cross_channel import REMOTE_CHANNELS
from app import entry, worker


def test_retired_marketplace_is_absent():
    assert "biblio" not in KNOWN_CHANNELS
    assert "biblio" not in CONNECTORS
    assert "biblio" not in REMOTE_CHANNELS
    assert "biblio_sync" not in worker._JOB_HANDLERS
    assert all("biblio" not in route.path for route in entry.app.routes)


def test_retired_marketplace_has_no_frontend_controls():
    root = Path(__file__).resolve().parents[1] / "app" / "product_static"
    for path in (root / "index.html", root / "app.js", root / "styles.css"):
        assert not re.search(r"biblio(?!graphic)", path.read_text(), re.IGNORECASE)
