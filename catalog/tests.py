from datetime import datetime, timezone
from unittest.mock import patch

from django.test import SimpleTestCase

from .gateway import FRESH_FOR, KEEP_FOR, Catalog, Snapshot, normalize


class ModelNormalizationTests(SimpleTestCase):
    def test_reports_per_million_rates_and_explicit_thinking_levels(self):
        model = normalize({
            "id": "openai/example",
            "pricing": {"prompt": "0.0000015", "completion": "0", "request": "0.03"},
            "top_provider": {"context_length": 128000, "max_completion_tokens": 8192},
            "opencode": {"reasoning_options": [{"type": "effort", "values": ["low", "high"]}]},
        })
        self.assertEqual(model["pricing"], {"prompt": 1.5, "completion": 0, "request": 0.03})
        self.assertEqual(model["context"], 128000)
        self.assertEqual(model["maxOutput"], 8192)
        self.assertEqual(model["levels"], ["low", "high"])
        self.assertTrue(model["reasoning"])
        self.assertFalse(model["free"])

    def test_distinguishes_missing_zero_and_variable_prices(self):
        self.assertFalse(normalize({"id": "example/missing"})["free"])
        free = normalize({"id": "example/free", "pricing": {"prompt": "0", "completion": "0"}})
        self.assertTrue(free["free"])
        charged = normalize({"id": "example/charged", "pricing": {"prompt": "0", "completion": "0", "image": "0.05"}})
        self.assertFalse(charged["free"])
        routed = normalize({"id": "kilo-auto/example", "pricing": {"prompt": "-1", "completion": "-1"}})
        self.assertTrue(routed["variablePricing"])
        self.assertIsNone(routed["pricing"]["prompt"])
        self.assertFalse(routed["free"])


class CatalogCacheTests(SimpleTestCase):
    def test_refresh_failure_serves_last_snapshot_until_it_expires(self):
        service = Catalog()
        now = 1000
        service.snapshot = Snapshot([], datetime.now(timezone.utc).isoformat(), now)
        with patch("catalog.gateway.monotonic", return_value=now + FRESH_FOR - 1), patch("catalog.gateway.fetch_models") as fetch:
            self.assertEqual(service.get(), (service.snapshot, False))
            fetch.assert_not_called()

        with patch("catalog.gateway.monotonic", return_value=now + FRESH_FOR), patch("catalog.gateway.fetch_models", side_effect=TimeoutError) as fetch:
            with self.assertLogs("catalog.gateway", level="WARNING"):
                self.assertEqual(service.get(), (service.snapshot, True))
            self.assertEqual(service.get(), (service.snapshot, True))
            fetch.assert_called_once()

        with patch("catalog.gateway.monotonic", return_value=now + KEEP_FOR), patch("catalog.gateway.fetch_models", side_effect=TimeoutError):
            with self.assertLogs("catalog.gateway", level="WARNING"):
                self.assertEqual(service.get(), (None, False))

    def test_catalog_endpoint_returns_retryable_unavailable_response(self):
        with patch("catalog.views.catalog.get", return_value=(None, False)):
            response = self.client.get("/api/models/")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response.headers["Retry-After"], "15")
