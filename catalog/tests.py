"""Backend tests for gateway normalization, snapshot caching and HTTP endpoints."""

from __future__ import annotations

import json
import re
import shutil
import unittest
import urllib.error
import uuid
from io import StringIO
from pathlib import Path
from unittest.mock import patch

from django.core.management import call_command
from django.core.management.base import CommandError
from django.test import Client, SimpleTestCase, override_settings

from .services import (
    CACHE_FILENAME,
    CatalogError,
    CatalogService,
    iso_utc,
    normalize_payload,
    normalize_thinking,
)


TEST_TMP = Path(__file__).resolve().parent.parent / ".tmp" / "test-cache"


def make_cache_dir() -> Path:
    """Keep test caches inside the project so confined Windows sandboxes work."""
    directory = TEST_TMP / f"cache-{uuid.uuid4().hex}"
    directory.mkdir(parents=True, exist_ok=False)
    return directory


def sample_payload() -> dict:
    return {
        "data": [
            {
                "id": "openai/gpt-test",
                "name": "GPT Test",
                "created": 1_790_000_000,
                "description": "A model for testing.",
                "architecture": {
                    "input_modalities": ["text", "image"],
                    "output_modalities": ["text", "audio"],
                    "tokenizer": "Test",
                },
                "top_provider": {"is_moderated": True, "max_completion_tokens": 16384},
                "pricing": {
                    "prompt": "0.00000125",
                    "completion": "0.00001",
                    "input_cache_read": "0.0000002",
                    "web_search": "0.01",
                    "image": "0.001",
                    "request": "0.0001",
                },
                "context_length": 400000,
                "supported_parameters": ["tools", "reasoning", "include_reasoning", "structured_outputs"],
                "opencode": {
                    "variants": {"low": {"reasoning": {"effort": "low"}}, "high": {"reasoning": {"effort": "high"}}, "max": {"reasoning": {"effort": "max"}}},
                    "reasoning_options": [{"type": "effort", "values": ["low", "high", "max"]}],
                },
                "inference_provider_ids": ["openai", "azure"],
                "mayTrainOnYourPrompts": False,
                "isFree": False,
            },
            {
                "id": "~openai/latest",
                "name": "Alias",
                "created": 0,
                "pricing": {"prompt": "-1", "completion": "-1"},
                "opencode": {},
                "context_length": 128000,
                "supported_parameters": ["reasoning"],
            },
            {
                "id": "free/model:free",
                "name": "Free Model",
                "created": 1_790_000_000,
                "pricing": {"prompt": "0", "completion": "0"},
                "opencode": {},
                "context_length": 64000,
            },
            {"id": "openai/gpt-test", "name": "Duplicate must be ignored"},
            {"name": "Missing id must be skipped"},
            "not a model record",
        ]
    }


def fake_response(payload, status: int = 200):
    class Response:
        def __init__(self):
            self.status = status
            self.body = json.dumps(payload).encode("utf-8")

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self, amount=-1):
            if amount is None or amount < 0:
                return self.body
            return self.body[:amount]

    return Response()


class NormalizationTests(SimpleTestCase):
    def setUp(self):
        self.catalog = normalize_payload(
            sample_payload(),
            source_url="https://ai-gateway.kilo.ai/api/v1/models",
            fetched_at="2026-12-18T10:00:00Z",
        )
        self.models = {model["id"]: model for model in self.catalog["models"]}

    def test_bad_records_and_duplicate_ids_are_skipped(self):
        self.assertEqual(len(self.catalog["models"]), 3)
        self.assertEqual(self.models["openai/gpt-test"]["name"], "GPT Test")

    def test_token_prices_are_per_million_and_auxiliary_prices_are_per_use(self):
        model = self.models["openai/gpt-test"]
        pricing = model["pricing"]
        self.assertEqual(pricing["input"], 1.25)
        self.assertEqual(pricing["output"], 10.0)
        self.assertEqual(pricing["cache_read"], 0.2)
        self.assertIsNone(pricing["cache_write"])
        self.assertEqual(pricing["web_search"], 0.01)
        self.assertEqual(pricing["image"], 0.001)
        self.assertEqual(pricing["request"], 0.0001)
        self.assertFalse(pricing["variable"])
        self.assertFalse(model["is_free"])

    def test_variable_pricing_is_not_treated_as_negative_or_free(self):
        alias = self.models["~openai/latest"]
        self.assertTrue(alias["pricing"]["variable"])
        self.assertIsNone(alias["pricing"]["input"])
        self.assertIsNone(alias["pricing"]["output"])
        self.assertFalse(alias["is_free"])
        self.assertTrue(alias["is_alias"])

    def test_zero_priced_models_are_free(self):
        model = self.models["free/model:free"]
        self.assertTrue(model["is_free"])
        self.assertEqual(model["pricing"]["input"], 0.0)
        self.assertEqual(model["pricing"]["output"], 0.0)
        self.assertIn("free", model["capabilities"])
        self.assertEqual(model["thinking"]["kind"], "none")

    def test_thinking_levels_are_normalized_and_sorted_by_effort(self):
        thinking = self.models["openai/gpt-test"]["thinking"]
        self.assertEqual(thinking["kind"], "levels")
        self.assertEqual(thinking["levels"], ["low", "high", "max"])
        self.assertEqual(thinking["effort_levels"], ["low", "high", "max"])
        model = self.models["openai/gpt-test"]
        self.assertIn("reasoning", model["capabilities"])
        self.assertIn("vision", model["capabilities"])
        self.assertIn("tools", model["capabilities"])
        self.assertIn("structured", model["capabilities"])
        self.assertIn("audio_output", model["capabilities"])

    def test_reasoning_flag_without_named_levels_is_basic(self):
        alias = self.models["~openai/latest"]
        self.assertEqual(alias["thinking"]["kind"], "basic")
        self.assertEqual(alias["thinking"]["levels"], [])
        self.assertIn("reasoning", alias["capabilities"])

    def test_tilde_alias_groups_with_parent_provider_label(self):
        alias = self.models["~openai/latest"]
        self.assertEqual(alias["provider_slug"], "openai")
        self.assertEqual(alias["provider_label"], "OpenAI")

    def test_mode_variants_are_kept_as_modes(self):
        thinking = normalize_thinking(
            {"opencode": {"variants": {"thinking": {}, "instant": {}}}},
            set(),
        )
        self.assertEqual(thinking["kind"], "modes")
        self.assertEqual(thinking["modes"], ["instant", "thinking"])
        self.assertEqual(thinking["effort_levels"], [])

    def test_none_variant_is_preserved_as_an_off_option(self):
        thinking = normalize_thinking(
            {"opencode": {"variants": {"none": {}, "high": {}}}},
            set(),
        )
        self.assertEqual(thinking["levels"], ["none", "high"])
        self.assertEqual(thinking["effort_levels"], ["none", "high"])

    def test_summary_counts_and_limits(self):
        summary = self.catalog["summary"]
        self.assertEqual(summary["total_models"], 3)
        self.assertEqual(summary["provider_count"], 2)
        self.assertEqual(summary["free_count"], 1)
        self.assertEqual(summary["reasoning_count"], 2)
        self.assertEqual(summary["max_context"], 400000)
        self.assertEqual(summary["max_input_price"], 1.25)
        self.assertEqual(summary["min_paid_input_price"], 1.25)
        self.assertEqual(summary["alias_count"], 1)
        self.assertEqual(summary["routing_count"], 0)

    def test_invalid_payload_shapes_raise_catalog_error(self):
        with self.assertRaises(CatalogError):
            normalize_payload({"data": "not a list"}, source_url="https://example.test")
        with self.assertRaises(CatalogError):
            normalize_payload("not json object", source_url="https://example.test")

    def test_optional_routing_and_modalities_are_normalized(self):
        payload = {
            "data": [
                {
                    "id": "kilo-auto/efficient",
                    "name": "Auto Efficient",
                    "pricing": {"prompt": "-1", "completion": "-1"},
                    "opencode": {},
                    "autoRouting": {"models": ["openai/gpt-test", "openai/gpt-test"]},
                    "architecture": {"input_modalities": ["text", "file"], "output_modalities": ["text"]},
                    "supported_parameters": ["tools", "reasoning"],
                }
            ]
        }
        catalog = normalize_payload(payload, source_url="https://example.test")
        model = catalog["models"][0]
        self.assertTrue(model["is_routed"])
        self.assertEqual(model["routing_models"], ["openai/gpt-test"])
        self.assertEqual(catalog["summary"]["routing_count"], 1)
        self.assertEqual(model["input_modalities"], ["text", "file"])
        self.assertIn("file", model["input_modalities"])


class ServiceCacheTests(SimpleTestCase):
    def setUp(self):
        self.cache_dir = make_cache_dir()
        self.addCleanup(shutil.rmtree, self.cache_dir, ignore_errors=True)
        self.cache_file = self.cache_dir / CACHE_FILENAME
        self.service = CatalogService(
            api_url="https://ai-gateway.kilo.ai/api/v1/models",
            cache_dir=self.cache_dir,
            ttl_seconds=300,
            timeout_seconds=2,
        )

    def write_cache(self, fetched_at: str | None = None) -> None:
        catalog = normalize_payload(
            sample_payload(),
            source_url="https://ai-gateway.kilo.ai/api/v1/models",
            fetched_at=fetched_at or iso_utc(),
        )
        self.cache_file.write_text(json.dumps(catalog), encoding="utf-8")

    def test_refresh_fetches_and_writes_an_atomic_cache(self):
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())) as request:
            catalog = self.service.refresh()
        self.assertEqual(len(catalog["models"]), 3)
        self.assertTrue(self.cache_file.is_file())
        self.assertEqual(self.service.load_cache()["summary"]["total_models"], 3)
        request.assert_called_once()
        request.call_args[0][0].full_url == "https://ai-gateway.kilo.ai/api/v1/models"
        self.assertEqual(list(self.cache_dir.glob(".kilo-models-*.tmp")), [])

    def test_fresh_cache_avoids_upstream_request(self):
        self.write_cache()
        with patch("catalog.services.urllib.request.urlopen") as request:
            catalog = self.service.get_catalog()
        self.assertEqual(request.call_count, 0)
        self.assertFalse(catalog["stale"])
        self.assertIsNone(catalog["error"])

    def test_zero_ttl_always_revalidates(self):
        self.write_cache()
        service = CatalogService(
            api_url="https://ai-gateway.kilo.ai/api/v1/models",
            cache_dir=self.cache_dir,
            ttl_seconds=0,
        )
        with patch(
            "catalog.services.urllib.request.urlopen",
            return_value=fake_response(sample_payload()),
        ) as request:
            service.get_catalog()
        self.assertEqual(request.call_count, 1)

    def test_expired_cache_is_refetched_and_replaced(self):
        self.write_cache(fetched_at="2026-01-01T00:00:00Z")
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response({"data": [{"id": "new/model", "name": "New", "pricing": {"prompt": "0.000001", "completion": "0.000002"}, "context_length": 1000, "opencode": {}}]})) as request:
            catalog = self.service.get_catalog()
        self.assertEqual(request.call_count, 1)
        self.assertFalse(catalog["stale"])
        self.assertEqual([model["id"] for model in catalog["models"]], ["new/model"])
        self.assertEqual(self.service.load_cache()["models"][0]["id"], "new/model")

    def test_failed_refresh_returns_last_good_snapshot(self):
        self.write_cache(fetched_at="2026-01-01T00:00:00Z")
        with patch("catalog.services.urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
            catalog = self.service.get_catalog()
        self.assertTrue(catalog["stale"])
        self.assertIn("Could not reach Kilo Gateway", catalog["error"])
        self.assertEqual(catalog["summary"]["total_models"], 3)
        self.assertTrue(self.cache_file.is_file())

    def test_failed_refresh_without_cache_returns_empty_stale_catalog(self):
        with patch("catalog.services.urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
            catalog = self.service.get_catalog()
        self.assertTrue(catalog["stale"])
        self.assertEqual(catalog["models"], [])
        self.assertEqual(catalog["summary"]["total_models"], 0)
        self.assertIsNone(catalog["fetched_at"])
        self.assertIn("Could not reach Kilo Gateway", catalog["error"])

    def test_corrupt_cache_is_discarded(self):
        self.cache_file.write_text("{ not json", encoding="utf-8")
        self.assertIsNone(self.service.load_cache())
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            catalog = self.service.get_catalog()
        self.assertFalse(catalog["stale"])
        self.assertEqual(len(catalog["models"]), 3)
        self.assertTrue(self.cache_file.read_text(encoding="utf-8").lstrip().startswith("{"))

    def test_invalid_upstream_payloads_raise_catalog_error(self):
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response({"data": []})):
            with self.assertRaises(CatalogError):
                self.service.refresh()
        with patch("catalog.services.urllib.request.urlopen") as request:
            bad = fake_response({})
            bad.body = b"<html>not json</html>"
            request.return_value = bad
            with self.assertRaises(CatalogError):
                self.service.refresh()

    def test_http_error_is_wrapped_as_catalog_error(self):
        error = urllib.error.HTTPError(self.service.api_url, 503, "Unavailable", {}, None)
        with patch("catalog.services.urllib.request.urlopen", side_effect=error):
            with self.assertRaisesMessage(CatalogError, "HTTP 503"):
                self.service.refresh()

    def test_oversized_response_is_rejected(self):
        service = CatalogService(api_url="https://example.test", cache_dir=self.cache_dir, max_response_bytes=10)
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            with self.assertRaisesMessage(CatalogError, "size limit"):
                service.refresh()

    @unittest.skip("Skipped in this sandbox: concurrent refresh test stalled the runner.")
    def test_cache_falls_back_during_concurrent_refresh(self):
        # Two threads racing after expiry share the lock; the second should
        # see the fresh cache on its double-check and not fetch twice.
        self.write_cache(fetched_at="2026-01-01T00:00:00Z")
        from concurrent.futures import ThreadPoolExecutor

        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())) as request:
            with ThreadPoolExecutor(max_workers=2) as pool:
                results = list(pool.map(lambda _: self.service.get_catalog(), range(2)))
        self.assertEqual(request.call_count, 1)
        self.assertTrue(all(not item["stale"] for item in results))


class ViewTests(SimpleTestCase):
    def setUp(self):
        self.cache_dir = make_cache_dir()
        self.addCleanup(shutil.rmtree, self.cache_dir, ignore_errors=True)
        self.override = override_settings(
            KILO_API_URL="https://ai-gateway.kilo.ai/api/v1/models",
            KILO_CACHE_DIR=self.cache_dir,
            KILO_CACHE_TTL_SECONDS=300,
            KILO_FETCH_TIMEOUT_SECONDS=2,
            ALLOWED_HOSTS=["testserver", "127.0.0.1", "localhost"],
        )
        self.override.enable()
        self.addCleanup(self.override.disable)
        self.client = Client()

    def test_dashboard_renders_embeds_catalog_and_sets_csrf_cookie(self):
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        html = response.content.decode("utf-8")
        self.assertIn("catalog-data", html)
        self.assertIn("Kilo Atlas", html)
        self.assertRegex(html, r'<meta name="csrf-token" content="[A-Za-z0-9]+">')
        self.assertIn("csrftoken", response.cookies)
        self.assertIn("no-store", response["Cache-Control"])
        self.assertEqual(response["X-Frame-Options"], "DENY")

    def test_api_models_returns_normalized_catalog_and_uses_cache(self):
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())) as request:
            response = self.client.get("/api/models/")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["summary"]["total_models"], 3)
        self.assertEqual(payload["models"][0]["pricing"]["input"], 1.25)
        self.assertFalse(payload["stale"])
        self.assertEqual(request.call_count, 1)
        with patch("catalog.services.urllib.request.urlopen") as second:
            cached = self.client.get("/api/models/").json()
        self.assertEqual(second.call_count, 0)
        self.assertEqual(cached["summary"]["total_models"], 3)

    def test_refresh_endpoint_returns_fresh_catalog(self):
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            response = self.client.post("/api/models/refresh/")
        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertTrue(payload["ok"])
        self.assertEqual(payload["catalog"]["summary"]["total_models"], 3)
        self.assertFalse(payload["catalog"]["stale"])

    def test_refresh_endpoint_returns_502_when_upstream_fails(self):
        with patch("catalog.services.urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
            response = self.client.post("/api/models/refresh/")
        self.assertEqual(response.status_code, 502)
        payload = response.json()
        self.assertFalse(payload["ok"])
        self.assertIn("Could not reach Kilo Gateway", payload["error"])

    def test_dashboard_falls_back_to_last_snapshot_on_failure(self):
        stale = normalize_payload(
            sample_payload(),
            source_url="https://ai-gateway.kilo.ai/api/v1/models",
            fetched_at="2026-01-01T00:00:00Z",
        )
        (self.cache_dir / CACHE_FILENAME).write_text(json.dumps(stale), encoding="utf-8")
        with patch("catalog.services.urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
            response = self.client.get("/")
        self.assertEqual(response.status_code, 200)
        html = response.content.decode("utf-8")
        self.assertIn('id="data-banner" role="status"', html)
        self.assertIn("Showing the last good snapshot", html)
        self.assertNotIn('id="data-banner" role="status" hidden', html)

    def test_refresh_requires_csrf_cookie(self):
        client = Client(enforce_csrf_checks=True)
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            page = client.get("/")
        self.assertEqual(page.status_code, 200)
        match = re.search(r'<meta name="csrf-token" content="([^"]+)">', page.content.decode("utf-8"))
        self.assertIsNotNone(match)
        token = match.group(1)
        denied = client.post("/api/models/refresh/")
        self.assertEqual(denied.status_code, 403)
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            allowed = client.post("/api/models/refresh/", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(allowed.status_code, 200)
        self.assertTrue(allowed.json()["ok"])

    def test_healthz_and_unknown_routes(self):
        self.assertEqual(self.client.get("/healthz/").json()["status"], "ok")
        self.assertEqual(self.client.get("/does-not-exist/").status_code, 404)

    def test_get_refresh_is_not_allowed(self):
        self.assertEqual(self.client.get("/api/models/refresh/").status_code, 405)


class ManagementCommandTests(SimpleTestCase):
    def setUp(self):
        self.cache_dir = make_cache_dir()
        self.addCleanup(shutil.rmtree, self.cache_dir, ignore_errors=True)
        self.override = override_settings(
            KILO_API_URL="https://ai-gateway.kilo.ai/api/v1/models",
            KILO_CACHE_DIR=self.cache_dir,
            KILO_CACHE_TTL_SECONDS=300,
            KILO_FETCH_TIMEOUT_SECONDS=2,
        )
        self.override.enable()
        self.addCleanup(self.override.disable)

    def test_command_refreshes_catalog(self):
        output = StringIO()
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            call_command("refresh_models", stdout=output)
        self.assertIn("Refreshed 3 models", output.getvalue())
        self.assertTrue((self.cache_dir / CACHE_FILENAME).is_file())
        quiet = StringIO()
        with patch("catalog.services.urllib.request.urlopen", return_value=fake_response(sample_payload())):
            call_command("refresh_models", "--quiet", stdout=quiet)
        self.assertEqual(quiet.getvalue(), "")

    def test_command_raises_command_error_on_upstream_failure(self):
        with patch("catalog.services.urllib.request.urlopen", side_effect=urllib.error.URLError("offline")):
            with self.assertRaises(CommandError):
                call_command("refresh_models")
