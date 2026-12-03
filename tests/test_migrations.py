"""Verifies the Alembic migration chain actually runs cleanly end-to-end,
independent of any manual ``alembic upgrade head`` testing. This is what
would catch e.g. a bad autogenerate (missing import, wrong column type)
before it reaches a real deployment.
"""

from __future__ import annotations

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect

from app import models

REPO_ROOT = Path(__file__).resolve().parent.parent


def _alembic_config(monkeypatch, database_url: str) -> Config:
    # migrations/env.py reads DATABASE_URL directly (it's the single source
    # of truth shared with docker-compose/.env), so the Config object's own
    # sqlalchemy.url option must be backed by the same env var here too.
    monkeypatch.setenv("DATABASE_URL", database_url)
    config = Config(str(REPO_ROOT / "alembic.ini"))
    config.set_main_option("script_location", str(REPO_ROOT / "migrations"))
    config.set_main_option("sqlalchemy.url", database_url)
    return config


def test_alembic_upgrade_head_creates_all_tables(tmp_path, monkeypatch):
    database_url = f"sqlite:///{tmp_path / 'migration_test.sqlite3'}"
    config = _alembic_config(monkeypatch, database_url)

    command.upgrade(config, "head")

    engine = create_engine(database_url)
    try:
        tables = set(inspect(engine).get_table_names())
    finally:
        engine.dispose()

    expected_tables = set(models.Base.metadata.tables.keys())
    # alembic_version is Alembic's own bookkeeping table, not an ORM model.
    assert expected_tables <= tables
    assert "alembic_version" in tables


def test_alembic_downgrade_base_drops_all_tables(tmp_path, monkeypatch):
    database_url = f"sqlite:///{tmp_path / 'migration_test.sqlite3'}"
    config = _alembic_config(monkeypatch, database_url)

    command.upgrade(config, "head")
    command.downgrade(config, "base")

    engine = create_engine(database_url)
    try:
        tables = set(inspect(engine).get_table_names())
    finally:
        engine.dispose()

    expected_tables = set(models.Base.metadata.tables.keys())
    assert not (expected_tables & tables)


def test_alembic_autogenerate_detects_no_drift(tmp_path, monkeypatch):
    """Guards against the models and the committed migration silently
    drifting apart (e.g. a model field added without a matching migration)."""

    from alembic.autogenerate import compare_metadata
    from alembic.migration import MigrationContext

    database_url = f"sqlite:///{tmp_path / 'migration_test.sqlite3'}"
    config = _alembic_config(monkeypatch, database_url)
    command.upgrade(config, "head")

    engine = create_engine(database_url)
    try:
        with engine.connect() as connection:
            context = MigrationContext.configure(connection, opts={"render_as_batch": True})
            diff = compare_metadata(context, models.Base.metadata)
    finally:
        engine.dispose()

    assert diff == []


def test_retired_marketplace_purge_preserves_shared_stock_and_orders(tmp_path, monkeypatch):
    from sqlalchemy import select
    from sqlalchemy.orm import Session
    from app.product_models import BackgroundJob, ConnectorCredential, SellerWorkflowState

    url = f"sqlite:///{tmp_path / 'purge.sqlite3'}"
    config = _alembic_config(monkeypatch, url)
    command.upgrade(config, "ce82a91f4b10")
    engine = create_engine(url)
    try:
        with Session(engine) as session:
            workspace = models.Workspace(name="Purge fixture", slug="purge", settings={"biblio_auto_sync": True})
            session.add(workspace)
            session.flush()
            ws = workspace.id
            retired = models.ChannelAccount(workspace_id=ws, channel="biblio")
            active = models.ChannelAccount(workspace_id=ws, channel="vinted")
            shared = models.InventoryItem(workspace_id=ws, sku="shared", title="Shared book", quantity=2,
                attributes={"stock_authority": "physical", "stock_base_quantity": 4})
            exclusive = models.InventoryItem(workspace_id=ws, sku="exclusive", title="Imported book", quantity=1,
                attributes={"connector_import_channel": "biblio"})
            independent = models.InventoryItem(workspace_id=ws, sku="manual-stock", title="Independent book",
                quantity=1, attributes={})
            session.add_all([retired, active, shared, exclusive, independent])
            session.flush()
            for item, account in ((shared, retired), (exclusive, retired), (shared, active), (independent, retired)):
                session.add(models.ChannelListing(workspace_id=ws, inventory_item_id=item.id,
                    channel_account_id=account.id, channel=account.channel, external_id=item.sku, title=item.title))
            retired_sale = models.Sale(workspace_id=ws, inventory_item_id=shared.id, channel="biblio",
                channel_account_id=retired.id, external_order_id="old", direction="sell", status="sold")
            active_sale = models.Sale(workspace_id=ws, inventory_item_id=shared.id, channel="vinted",
                channel_account_id=active.id, external_order_id="current", direction="sell", status="sold")
            session.add_all([retired_sale, active_sale, BackgroundJob(workspace_id=ws, job_type="biblio_sync"),
                BackgroundJob(workspace_id=ws, job_type="noop"),
                ConnectorCredential(workspace_id=ws, channel="biblio", encrypted_payload="legacy")])
            session.flush()
            session.add(SellerWorkflowState(workspace_id=ws, task_key=f"shipping:{retired_sale.id}"))
            session.commit()
        command.upgrade(config, "head")
        with Session(engine) as session:
            assert [r.channel for r in session.scalars(select(models.ChannelAccount))] == ["vinted"]
            assert [r.channel for r in session.scalars(select(models.ChannelListing))] == ["vinted"]
            assert [r.channel for r in session.scalars(select(models.Sale))] == ["vinted"]
            assert [r.job_type for r in session.scalars(select(BackgroundJob))] == ["noop"]
            assert not list(session.scalars(select(ConnectorCredential)))
            assert not list(session.scalars(select(SellerWorkflowState)))
            remaining = {item.sku: item for item in session.scalars(select(models.InventoryItem))}
            assert set(remaining) == {"shared", "manual-stock"}
            assert remaining["manual-stock"].quantity == 1
            item = remaining["shared"]
            assert item.quantity == 2
            assert item.attributes["stock_base_quantity"] == 3
            assert "biblio_auto_sync" not in session.get(models.Workspace, ws).settings
    finally:
        engine.dispose()


def test_learning_journal_migration_preserves_existing_latest_revision(tmp_path, monkeypatch):
    from datetime import datetime, timezone
    from sqlalchemy import select
    from sqlalchemy.orm import Session
    from app.learning_models import LearningObservation
    from app.reseller_models import ExpenseRecord, SaleFinancialReview

    url = f"sqlite:///{tmp_path / 'learning.sqlite3'}"
    config = _alembic_config(monkeypatch, url)
    command.upgrade(config, "d1a7c43e892b")
    engine = create_engine(url)
    try:
        now = datetime.now(timezone.utc)
        with Session(engine) as session:
            workspace = models.Workspace(name="Learning seed", slug="learning-seed")
            session.add(workspace)
            session.flush()
            item = models.InventoryItem(workspace_id=workspace.id,sku="seed",title="seed")
            session.add(item)
            session.flush()
            sale = models.Sale(workspace_id=workspace.id,inventory_item_id=item.id,channel="vinted",
                direction="sell",external_order_id="seed-sale",status="completed",is_closed=True,
                total_cents=5000,currency="EUR",occurred_at=now)
            session.add(sale)
            session.flush()
            session.add_all([
                ExpenseRecord(workspace_id=workspace.id,item_id=item.id,scope="item",category="restoration",
                    amount_cents=1000,currency="EUR",units=1,minutes=30,incurred_on=now.date(),note="private"),
                SaleFinancialReview(workspace_id=workspace.id,sale_id=sale.id,complete=True,
                    revenue_cents=5000,settlement_date=now.date()),
            ])
            session.commit()
            ws = workspace.id
            item_id = str(item.id)
        command.upgrade(config,"head")
        with Session(engine) as session:
            history = {r.source_kind:r.payload for r in session.scalars(
                select(LearningObservation).where(LearningObservation.workspace_id==ws))}
            assert set(history)=={"order_observation","expense_observation","financial_review_observation"}
            assert all(p["origin"]=="legacy_latest" for p in history.values())
            assert history["order_observation"]["group_id"]==item_id
            assert history["order_observation"]["counts_as_sold"] is True
            assert history["expense_observation"]["amount_cents"]==1000
            assert "note" not in history["expense_observation"]
            assert history["financial_review_observation"]["revenue_cents"]==5000
    finally:
        engine.dispose()


def test_photo_library_migration_keeps_legacy_defect_photos(tmp_path, monkeypatch):
    import uuid
    import sqlalchemy as sa
    from datetime import datetime, timezone
    from sqlalchemy.orm import Session
    from app.reseller_models import RestorationPhoto
    import pytest

    url=f"sqlite:///{tmp_path/'photo-library.sqlite3'}"
    config=_alembic_config(monkeypatch,url)
    command.upgrade(config,"e72a63c9b410")
    engine=create_engine(url)
    try:
        now=datetime.now(timezone.utc)
        photo_id=uuid.uuid4()
        with Session(engine) as session:
            workspace=models.Workspace(name="Photo migration",slug="photo-migration")
            session.add(workspace)
            session.flush()
            item=models.InventoryItem(workspace_id=workspace.id,sku="PHOTO",title="Photo")
            session.add(item)
            session.flush()
            ws,item_id=workspace.id,item.id
            old=sa.Table("reseller_restoration_photos",sa.MetaData(),autoload_with=session.connection())
            session.execute(old.insert(),{"id":photo_id.hex,"workspace_id":ws.hex,"item_id":item_id.hex,
                "image":b"original repair bytes","label":"Original scratch","phase":"before",
                "task_id":None,"created_at":now,"updated_at":now})
            session.commit()
        command.upgrade(config,"head")
        with Session(engine) as session:
            photo=session.get(RestorationPhoto,photo_id)
            assert photo.image==b"original repair bytes" and photo.phase=="before"
            assert photo.label=="Original scratch" and photo.analysis=={} and photo.position==0
            assert photo.original_image is None
            session.add(RestorationPhoto(workspace_id=ws,item_id=item_id,phase="listing",
                image=b"listing bytes",label="Listing",position=1))
            session.commit()
        with pytest.raises(RuntimeError,match="Export and remove listing photos"):
            command.downgrade(config,"e72a63c9b410")
        with Session(engine) as session:
            assert session.get(RestorationPhoto,photo_id).image==b"original repair bytes"
    finally:
        engine.dispose()
