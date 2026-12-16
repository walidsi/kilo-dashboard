"""Fetch and cache the model catalog from the Kilo AI gateway.

The gateway endpoint is public, but the dashboard still proxies it through
Django so the browser talks only to this app (no CORS concerns, one place to
add auth later). A module-level cache with a TTL keeps repeated page views
fast and avoids hammering the upstream on every request.
"""

from __future__ import annotations

import threading
import time
from typing import Any

import httpx
from django.conf import settings


def _models_url() -> str:
    return str(getattr(settings, "GATEWAY_MODELS_URL", "https://ai-gateway.kilo.ai/api/v1/models"))


def _cache_ttl() -> float:
    return float(getattr(settings, "GATEWAY_CACHE_TTL", 300))


class CatalogCache:
    """Thread-safe, process-local cache of the upstream catalog."""

    def __init__(self) -> None:
        # RLock: get() calls _snapshot() while already holding the lock.
        self._lock = threading.RLock()
        self._models: list[dict[str, Any]] | None = None
        self._fetched_at: float | None = None
        self._error: str | None = None

    def get(self, *, force: bool = False) -> dict[str, Any]:
        """Return a catalog snapshot.

        Serves from cache while fresh; re-fetches otherwise (``force=True``
        always re-fetches). On upstream failure the last good snapshot is
        served with ``stale=True``; if nothing was ever fetched, the error is
        reported with an empty model list.
        """
        now = time.time()
        ttl = _cache_ttl()
        with self._lock:
            fresh = (
                self._models is not None
                and self._fetched_at is not None
                and not force
                and (now - self._fetched_at) < ttl
            )
            if fresh:
                return self._snapshot(stale=False)

        try:
            with httpx.Client(timeout=httpx.Timeout(12.0), follow_redirects=True) as client:
                response = client.get(_models_url())
                response.raise_for_status()
                payload = response.json()
        except Exception as exc:  # noqa: BLE001 - surfaced to the UI
            with self._lock:
                self._error = f"{type(exc).__name__}: {exc}"
                if self._models is None:
                    return {
                        "models": [],
                        "fetched_at": None,
                        "stale": False,
                        "error": self._error,
                        "source": _models_url(),
                    }
                return self._snapshot(stale=True)

        models = payload.get("data", []) if isinstance(payload, dict) else []
        if not isinstance(models, list):
            with self._lock:
                self._error = "Unexpected payload shape: 'data' is not a list"
                return self._snapshot(stale=bool(self._models is not None))

        with self._lock:
            self._models = models
            self._fetched_at = time.time()
            self._error = None
        return self._snapshot(stale=False)

    def _snapshot(self, *, stale: bool) -> dict[str, Any]:
        with self._lock:
            return {
                "models": self._models or [],
                # Unix seconds (UTC) - formatted client-side.
                "fetched_at": self._fetched_at,
                "stale": stale,
                "error": self._error,
                "source": _models_url(),
            }


_cache = CatalogCache()


def get_catalog(*, force: bool = False) -> dict[str, Any]:
    """Public accessor used by the views."""
    return _cache.get(force=force)
