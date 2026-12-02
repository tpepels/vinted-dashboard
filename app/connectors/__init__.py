"""Marketplace connector package.

`base` defines channel metadata, `hosted` contains remote marketplace
adapters, `workspace_sync` is the strict persistence boundary into the shared
workspace data model.

Pre-workspace migration is intentionally outside this package in
:mod:`app.legacy_migration`.
"""

from __future__ import annotations
