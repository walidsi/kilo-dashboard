"""Service layer for fetching, normalizing, and caching Kilo Gateway models."""
from __future__ import annotations

import hashlib
import json
import logging
from datetime import datetime, timezone
from typing import Any

import requests
from django.conf import settings
from django.utils import timezone as dj_timezone

from .models import GatewaySnapshot
from .serializers import compute_catalog_meta, normalize_model

logger = logging.getLogger(__name__)


class KiloGatewayError(Exception):
    """Raised when the upstream Kilo Gateway cannot be reached and no cache exists."""


class KiloGatewayService:
    """Manages resilient fetching and SQLite snapshot caching for Kilo Gateway."""

    def __init__(
        self,
        source_url: str | None = None,
        cache_ttl_seconds: int | None = None,
        timeout_seconds: int | None = None,
    ) -> None:
        self.source_url = source_url or settings.KILO_GATEWAY_MODELS_URL
        self.cache_ttl_seconds = (
            cache_ttl_seconds
            if cache_ttl_seconds is not None
            else settings.KILO_GATEWAY_CACHE_TTL_SECONDS
        )
        self.timeout_seconds = (
            timeout_seconds
            if timeout_seconds is not None
            else settings.KILO_GATEWAY_TIMEOUT_SECONDS
        )

    def _get_latest_snapshot(self) -> GatewaySnapshot | None:
        return GatewaySnapshot.objects.order_by("-fetched_at").first()

    def _is_snapshot_fresh(self, snapshot: GatewaySnapshot) -> bool:
        age = (dj_timezone.now() - snapshot.fetched_at).total_seconds()
        return age < self.cache_ttl_seconds

    def _fetch_upstream(self) -> tuple[list[dict[str, Any]], str, str]:
        headers = {
            "Accept": "application/json",
            "User-Agent": "KiloGatewayDashboard/1.0 (Django)",
        }
        response = requests.get(
            self.source_url,
            headers=headers,
            timeout=self.timeout_seconds,
        )
        response.raise_for_status()
        payload = response.json()
        raw_models = payload.get("data")
        if not isinstance(raw_models, list):
            raise ValueError("Unexpected Kilo Gateway response schema: missing 'data' list.")

        payload_bytes = json.dumps(raw_models, sort_keys=True).encode("utf-8")
        payload_hash = hashlib.sha256(payload_bytes).hexdigest()
        etag = response.headers.get("ETag", "")
        return raw_models, payload_hash, etag

    def _store_snapshot(
        self,
        raw_models: list[dict[str, Any]],
        payload_hash: str,
        etag: str,
    ) -> tuple[GatewaySnapshot, list[dict[str, Any]], dict[str, Any]]:
        normalized = [normalize_model(item) for item in raw_models if isinstance(item, dict)]
        # Stable default order: preferredIndex first, then newest created, then name
        normalized.sort(
            key=lambda m: (
                m["preferred_index"] if m["preferred_index"] is not None else 999999,
                -(m["created"] or 0),
                m["name"].lower(),
            )
        )
        fetched_iso = datetime.now(timezone.utc).isoformat()
        meta = compute_catalog_meta(
            normalized,
            source_url=self.source_url,
            fetched_at=fetched_iso,
            sync_status="live",
        )
        snapshot = GatewaySnapshot.objects.create(
            source_url=self.source_url,
            payload_hash=payload_hash,
            etag=etag,
            model_count=len(normalized),
            models_json=normalized,
            meta_json=meta,
        )
        # Keep at most the 5 most recent snapshots to keep SQLite compact
        stale_ids = list(
            GatewaySnapshot.objects.order_by("-fetched_at").values_list("id", flat=True)[5:]
        )
        if stale_ids:
            GatewaySnapshot.objects.filter(id__in=stale_ids).delete()
        return snapshot, normalized, meta

    def get_catalog(self, force_refresh: bool = False) -> dict[str, Any]:
        """Return {'models': [...], 'meta': {...}}, refreshing if stale or forced."""
        latest = self._get_latest_snapshot()
        if latest and not force_refresh and self._is_snapshot_fresh(latest):
            meta = dict(latest.meta_json or {})
            meta["sync_status"] = "cached"
            meta["fetched_at"] = latest.fetched_at.isoformat()
            meta["error_message"] = None
            return {"models": latest.models_json, "meta": meta}

        try:
            raw_models, payload_hash, etag = self._fetch_upstream()
            snapshot, normalized, meta = self._store_snapshot(raw_models, payload_hash, etag)
            meta["fetched_at"] = snapshot.fetched_at.isoformat()
            return {"models": normalized, "meta": meta}
        except (requests.RequestException, ValueError, json.JSONDecodeError) as exc:
            logger.warning("Failed to fetch Kilo Gateway models: %s", exc)
            if latest:
                meta = dict(latest.meta_json or {})
                meta["sync_status"] = "stale_fallback"
                meta["fetched_at"] = latest.fetched_at.isoformat()
                meta["error_message"] = str(exc)
                return {"models": latest.models_json, "meta": meta}
            raise KiloGatewayError(str(exc)) from exc
