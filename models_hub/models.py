"""Database models for caching Kilo Gateway catalog and storing user workspace state."""
from __future__ import annotations

import uuid
from django.db import models


class GatewaySnapshot(models.Model):
    """Persisted cache snapshot of the normalized Kilo Gateway models catalog."""

    source_url = models.URLField(max_length=500)
    payload_hash = models.CharField(max_length=64, blank=True, db_index=True)
    etag = models.CharField(max_length=255, blank=True)
    model_count = models.PositiveIntegerField(default=0)
    models_json = models.JSONField(default=list)
    meta_json = models.JSONField(default=dict)
    fetched_at = models.DateTimeField(auto_now_add=True, db_index=True)

    class Meta:
        ordering = ["-fetched_at"]
        verbose_name = "Gateway Snapshot"
        verbose_name_plural = "Gateway Snapshots"

    def __str__(self) -> str:
        return f"Snapshot ({self.model_count} models) @ {self.fetched_at:%Y-%m-%d %H:%M UTC}"


class ModelPreference(models.Model):
    """Per-model user annotations: bookmark status, personal notes, and custom tags."""

    model_id = models.CharField(max_length=255, unique=True, db_index=True)
    is_bookmarked = models.BooleanField(default=False, db_index=True)
    notes = models.TextField(blank=True, default="")
    tags = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["-updated_at"]
        verbose_name = "Model Preference"
        verbose_name_plural = "Model Preferences"

    def to_dict(self) -> dict:
        return {
            "model_id": self.model_id,
            "is_bookmarked": self.is_bookmarked,
            "notes": self.notes,
            "tags": list(self.tags or []),
            "updated_at": self.updated_at.isoformat(),
        }

    def __str__(self) -> str:
        star = "★" if self.is_bookmarked else ""
        return f"{self.model_id} {star}".strip()


class Collection(models.Model):
    """User-defined shortlist/collection of Kilo Gateway models."""

    ALLOWED_COLORS = ("slate", "blue", "teal", "emerald", "amber", "rose")

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=80)
    description = models.CharField(max_length=240, blank=True, default="")
    color = models.CharField(max_length=20, default="blue")
    model_ids = models.JSONField(default=list, blank=True)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Collection"
        verbose_name_plural = "Collections"

    def to_dict(self) -> dict:
        return {
            "id": str(self.id),
            "name": self.name,
            "description": self.description,
            "color": self.color,
            "model_ids": list(self.model_ids or []),
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }

    def __str__(self) -> str:
        return f"{self.name} ({len(self.model_ids or [])})"


class FilterPreset(models.Model):
    """Saved dashboard filter, search, and sort configuration."""

    id = models.UUIDField(primary_key=True, default=uuid.uuid4, editable=False)
    name = models.CharField(max_length=80)
    state_json = models.JSONField(default=dict)
    created_at = models.DateTimeField(auto_now_add=True)
    updated_at = models.DateTimeField(auto_now=True)

    class Meta:
        ordering = ["name"]
        verbose_name = "Filter Preset"
        verbose_name_plural = "Filter Presets"

    def to_dict(self) -> dict:
        return {
            "id": str(self.id),
            "name": self.name,
            "state": dict(self.state_json or {}),
            "created_at": self.created_at.isoformat(),
            "updated_at": self.updated_at.isoformat(),
        }

    def __str__(self) -> str:
        return self.name
