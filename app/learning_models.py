"""Append-only observations of mutable workspace records."""
from __future__ import annotations

import uuid
from datetime import datetime
from typing import Any
from sqlalchemy import ForeignKey, Index, String
from sqlalchemy.orm import Mapped, mapped_column
from app.db import Base, JSONVariant, UTCDateTime


class LearningObservation(Base):
    __tablename__ = "learning_observations"
    __table_args__ = (
        Index("ix_learning_observations_workspace_time", "workspace_id", "observed_at"),
        Index("ix_learning_observations_source", "workspace_id", "source_kind", "source_id"),
    )
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    source_kind: Mapped[str] = mapped_column(String(32), nullable=False)
    source_id: Mapped[uuid.UUID] = mapped_column(nullable=False)
    observed_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    payload: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False)


class LearningModelVersion(Base):
    """Immutable fitted coefficients and evaluation, never source photographs."""
    __tablename__ = "learning_model_versions"
    __table_args__ = (Index("ix_learning_model_workspace_created", "workspace_id", "created_at"),)
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    artifact: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False)
    report: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False)
    digest: Mapped[str] = mapped_column(String(64), nullable=False)


class SellingExperiment(Base):
    """Frozen assignment protocol and individually reviewed interventions."""
    __tablename__ = "selling_experiments"
    __table_args__ = (Index("ix_selling_experiment_workspace_created", "workspace_id", "created_at"),)
    id: Mapped[uuid.UUID] = mapped_column(primary_key=True, default=uuid.uuid4)
    workspace_id: Mapped[uuid.UUID] = mapped_column(ForeignKey("workspaces.id", ondelete="CASCADE"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(UTCDateTime, nullable=False)
    data: Mapped[dict[str, Any]] = mapped_column(JSONVariant, nullable=False)
