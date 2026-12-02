import uuid

import pytest

from app.connectors import hosted


def test_ebay_env_credentials_are_bootstrap_only(monkeypatch):
    workspace_id = uuid.uuid4()
    monkeypatch.setattr(hosted, "has_credentials", lambda *_args: False)
    monkeypatch.setattr(hosted, "_is_bootstrap_workspace", lambda _workspace_id: True)
    monkeypatch.setenv("EBAY_OAUTH_TOKEN", "token")

    values = hosted._workspace_or_env_ebay_values(workspace_id)
    assert values["oauth_token"] == "token"

    monkeypatch.setattr(hosted, "_is_bootstrap_workspace", lambda _workspace_id: False)
    with pytest.raises(RuntimeError, match="this workspace"):
        hosted._workspace_or_env_ebay_values(workspace_id)

