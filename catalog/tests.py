"""Tests for catalog normalization, stale-safe caching, and HTTP views."""

from __future__ import annotations

import copy
import json
import re
import tempfile
import time
from pathlib import Path
from unittest.mock import patch

from django.conf import settings
from django.test import Client, SimpleTestCase

from .services import (
    CatalogFetchError,
    CatalogService,
    CatalogUnavailable,
    normalize_catalog,
    normalize_model,
)
from .views import _payload_for_index


def upstream_payload(*models: dict) -> dict:
    if not models:
        models = (
            {
                "id": "acme/alpha",
                "name": "Acme: Alpha",
                "pricing": {"prompt": "0.000001", "completion": "0.000002"},
            },
        )
    return {"data": list(models)}


class NormalizationTests(SimpleTestCase):
    def test_token_prices_are_converted_to_million_token_rates(self):
        model = normalize_model(
            {
                "id": "acme/scaled",
                "name": "Acme: Scaled",
                "pricing": {
                    "prompt": "0.000003",
                    "completion": "0.000015",
                    "input_cache_read": "0.0000003",
                    "web_search": "0.01",
                    "discount": 0,
                },
            },
            0,
        )
        self.assertIsNotNone(model)
        pricing = model["pricing"]
        self.assertAlmostEqual(pricing["prompt"], 3.0)
        self.assertAlmostEqual(pricing["completion"], 15.0)
        self.assertAlmostEqual(pricing["cache_read"], 0.3)
        self.assertAlmostEqual(pricing["web_search"], 0.01)
        self.assertIsNone(pricing["request"])
        self.assertIsNone(pricing["cache_write"])
        self.assertEqual(pricing["discount"], 0.0)
        self.assertEqual(model["pricing_mode"], "paid")
        self.assertEqual(model["pricing_basis"], "tokens")
        self.assertFalse(model["is_free"])
        self.assertTrue(model["capabilities"]["prompt_caching"])
        self.assertTrue(model["capabilities"]["web_search"])

    def test_negative_sentinel_prices_become_variable_routing(self):
        model = normalize_model(
            {
                "id": "kilo-auto/router",
                "name": "Kilo Auto: Router",
                "pricing": {"prompt": "-1", "completion": "-1", "request": "-1"},
            },
            0,
        )
        self.assertEqual(model["pricing_mode"], "variable")
        self.assertEqual(model["pricing_basis"], "variable")
        for key in ("prompt", "completion", "cache_read", "cache_write", "internal_reasoning", "image", "request", "web_search"):
            self.assertIsNone(model["pricing"][key], key)
        self.assertFalse(model["is_free"])
        self.assertFalse(model["is_free_flagged"])

    def test_all_zero_prices_are_free(self):
        model = normalize_model(
            {
                "id": "acme/freebie",
                "name": "Acme: Freebie",
                "pricing": {"prompt": "0", "completion": "0", "request": "0", "image": "0"},
            },
            0,
        )
        self.assertEqual(model["pricing_mode"], "free")
        self.assertEqual(model["pricing_basis"], "free")
        self.assertTrue(model["is_free"])
        self.assertFalse(model["is_free_flagged"])

    def test_flagged_free_model_is_free_even_with_prices(self):
        model = normalize_model(
            {
                "id": "acme/promo",
                "name": "Acme: Promo",
                "isFree": True,
                "pricing": {"prompt": "0.000005", "completion": "0.00001"},
            },
            0,
        )
        self.assertEqual(model["pricing_mode"], "free")
        self.assertTrue(model["is_free"])
        self.assertTrue(model["is_free_flagged"])
        # Published rates are preserved for transparency even while the model is free.
        self.assertAlmostEqual(model["pricing"]["prompt"], 5.0)

    def test_request_priced_model(self):
        model = normalize_model(
            {
                "id": "google/lyria",
                "name": "Google: Lyria",
                "pricing": {"prompt": "0", "completion": "0", "request": "0.1"},
            },
            0,
        )
        self.assertEqual(model["pricing_mode"], "paid")
        self.assertEqual(model["pricing_basis"], "request")
        self.assertAlmostEqual(model["pricing"]["request"], 0.1)
        self.assertFalse(model["is_free"])

    def test_thinking_levels_and_toggles_from_opencode(self):
        model = normalize_model(
            {
                "id": "acme/thinker",
                "name": "Acme: Thinker",
                "opencode": {
                    "reasoning_options": [
                        {"type": "effort", "values": ["high", "low", "high", "ultra"]},
                        {"type": "toggle"},
                    ],
                    "variants": {"thinking": {}, "instant": {}, "low": {}},
                },
            },
            0,
        )
        self.assertEqual(model["thinking_levels"], ["low", "high"])
        self.assertEqual(model["thinking_toggles"], ["instant", "thinking"])
        self.assertTrue(model["reasoning"])
        self.assertTrue(model["capabilities"]["reasoning"])

    def test_thinking_variants_without_reasoning_options(self):
        model = normalize_model(
            {
                "id": "acme/variant-only",
                "name": "Acme: Variant Only",
                "opencode": {"variants": {"minimal": {}, "xhigh": {}, "thinking": {}, "max": {}}},
            },
            0,
        )
        self.assertEqual(model["thinking_levels"], ["minimal", "xhigh", "max"])
        self.assertEqual(model["thinking_toggles"], ["thinking"])
        self.assertTrue(model["reasoning"])

    def test_reasoning_parameter_alone_sets_reasoning_flag(self):
        model = normalize_model(
            {
                "id": "acme/reasoner",
                "name": "Acme: Reasoner",
                "supported_parameters": ["reasoning"],
            },
            0,
        )
        self.assertTrue(model["reasoning"])
        self.assertEqual(model["thinking_levels"], [])
        self.assertEqual(model["thinking_toggles"], [])

    def test_modalities_fall_back_to_compact_modality_string(self):
        model = normalize_model(
            {
                "id": "acme/vision",
                "name": "Acme: Vision",
                "architecture": {"modality": "text+image->text", "input_modalities": [], "output_modalities": []},
            },
            0,
        )
        self.assertEqual(model["input_modalities"], ["text", "image"])
        self.assertEqual(model["output_modalities"], ["text"])
        self.assertTrue(model["capabilities"]["vision"])

    def test_rich_model_is_normalized(self):
        raw = {
            "id": "alpha/beta-1",
            "name": "Alpha: Beta One",
            "description": "  A   model \n with   spaces  ",
            "created": 1700000000,
            "context_length": 128000,
            "architecture": {
                "input_modalities": ["text", "image", "image"],
                "output_modalities": ["text"],
                "tokenizer": "AlphaTok",
                "modality": "text+image->text",
            },
            "pricing": {
                "prompt": "0.000002",
                "completion": "0.000008",
                "input_cache_read": "0.0000005",
                "web_search": "0.01",
            },
            "top_provider": {"max_completion_tokens": 8192, "is_moderated": True},
            "supported_parameters": [
                "tools",
                "response_format",
                "parallel_tool_calls",
                "web_search_options",
                "reasoning",
            ],
            "inference_provider_ids": ["Fireworks", "fireworks", "Together"],
            "opencode": {
                "reasoning_options": [{"type": "effort", "values": ["low", "high"]}],
                "variants": {"instant": {}, "thinking": {}},
            },
            "retires_on": "2027-01-15T00:00:00Z",
            "expiration_date": "2027-02-01",
            "alias_target": "alpha/beta-base",
            "autoRouting": {"models": ["alpha/beta-1", "alpha/beta-2"]},
            "mayTrainOnYourPrompts": True,
            "canonical_slug": "alpha/beta-1",
            "per_request_limits": {"rpm": 60},
            "default_parameters": {"temperature": 0.7},
            "terminalBench": {"overallScore": 71.23456789, "avgAttemptCostUsd": 0.456},
            "enkrypt": {"risk_score": 0.123456},
            "isFree": False,
        }
        model = normalize_model(raw, 3)
        self.assertEqual(model["index"], 3)
        self.assertEqual(model["id"], "alpha/beta-1")
        self.assertEqual(model["name"], "Alpha: Beta One")
        self.assertEqual(model["short_name"], "Beta One")
        self.assertEqual(model["description"], "A model with spaces")
        self.assertEqual(model["provider_slug"], "alpha")
        self.assertEqual(model["provider_name"], "Alpha")
        self.assertEqual(model["created"], "2023-11-14T22:13:20Z")
        self.assertEqual(model["created_ts"], 1700000000)
        self.assertEqual(model["context_length"], 128000)
        self.assertEqual(model["max_output_tokens"], 8192)
        self.assertEqual(model["tokenizer"], "AlphaTok")
        self.assertEqual(model["input_modalities"], ["text", "image"])
        self.assertEqual(model["output_modalities"], ["text"])
        self.assertEqual(model["inference_providers"], ["fireworks", "together"])
        self.assertEqual(model["provider_count"], 2)
        self.assertEqual(model["pricing_mode"], "paid")
        self.assertEqual(model["pricing_basis"], "tokens")
        self.assertAlmostEqual(model["pricing"]["prompt"], 2.0)
        self.assertAlmostEqual(model["pricing"]["completion"], 8.0)
        self.assertAlmostEqual(model["pricing"]["cache_read"], 0.5)
        self.assertAlmostEqual(model["pricing"]["web_search"], 0.01)
        self.assertEqual(
            {key for key, enabled in model["capabilities"].items() if enabled},
            {"reasoning", "tools", "structured_outputs", "web_search", "prompt_caching", "parallel_tools", "vision"},
        )
        self.assertEqual(model["thinking_levels"], ["low", "high"])
        self.assertEqual(model["thinking_toggles"], ["instant", "thinking"])
        self.assertTrue(model["reasoning"])
        self.assertTrue(model["is_moderated"])
        self.assertTrue(model["may_train_on_prompts"])
        self.assertEqual(model["retirement_date"], "2027-01-15")
        self.assertEqual(model["expiration_date"], "2027-02-01")
        self.assertEqual(model["retires_on"], "2027-01-15")
        self.assertEqual(model["alias_target"], "alpha/beta-base")
        self.assertTrue(model["is_alias"])
        self.assertEqual(model["auto_routing_models"], ["alpha/beta-1", "alpha/beta-2"])
        self.assertTrue(model["is_router"])
        self.assertEqual(model["canonical_slug"], "alpha/beta-1")
        self.assertEqual(model["per_request_limits"], {"rpm": 60})
        self.assertEqual(model["default_parameters"], {"temperature": 0.7})
        self.assertAlmostEqual(model["signals"]["terminal_bench_score"], 71.234568, places=6)
        self.assertAlmostEqual(model["signals"]["terminal_bench_avg_cost_usd"], 0.456, places=6)
        self.assertAlmostEqual(model["signals"]["enkrypt_risk_score"], 0.1235, places=4)

    def test_millisecond_created_timestamp_is_normalized(self):
        model = normalize_model({"id": "acme/ms", "name": "Acme: Ms", "created": 1700000000000}, 0)
        self.assertEqual(model["created_ts"], 1700000000)
        self.assertEqual(model["created"], "2023-11-14T22:13:20Z")

    def test_zero_created_has_no_date(self):
        model = normalize_model({"id": "acme/zero", "name": "Acme: Zero", "created": 0}, 0)
        self.assertEqual(model["created_ts"], 0)
        self.assertIsNone(model["created"])

    def test_short_name_strips_provider_prefix(self):
        model = normalize_model({"id": "deepseek/v4", "name": "DeepSeek: DeepSeek V4.1"}, 0)
        self.assertEqual(model["short_name"], "DeepSeek V4.1")
        plain = normalize_model({"id": "acme/plain", "name": "Plain Model"}, 0)
        self.assertEqual(plain["short_name"], "Plain Model")

    def test_normalize_catalog_rejects_invalid_and_empty_payloads(self):
        with self.assertRaisesMessage(CatalogFetchError, "unexpected catalog shape"):
            normalize_catalog({"not_data": []})
        with self.assertRaisesMessage(CatalogFetchError, "unexpected catalog shape"):
            normalize_catalog("nope")
        with self.assertRaisesMessage(CatalogFetchError, "empty catalog"):
            normalize_catalog({"data": []})
        with self.assertRaisesMessage(CatalogFetchError, "empty catalog"):
            normalize_catalog({"data": ["not-a-record"]})

    def test_normalize_catalog_skips_bad_records_and_accepts_lists(self):
        models = normalize_catalog([None, {"name": "missing id"}, {"id": "ok/model", "name": "Ok: Model"}])
        self.assertEqual([model["id"] for model in models], ["ok/model"])
        self.assertEqual(models[0]["index"], 0)
        self.assertEqual(models[0]["short_name"], "Model")


class CatalogServiceTests(SimpleTestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.snapshot = Path(self.temp_dir.name) / "nested" / "kilo-models.json"
        self.gateway = "https://gateway.invalid/api/v1/models"

    def make_service(self, fetcher, **overrides):
        options = {
            "gateway_url": self.gateway,
            "snapshot_path": self.snapshot,
            "ttl_seconds": 300,
            "retry_cooldown_seconds": 60,
        }
        options.update(overrides)
        return CatalogService(fetcher=fetcher, **options)

    def test_fetches_once_and_persists_snapshot(self):
        calls = []

        def fetch():
            calls.append("fetch")
            return upstream_payload()

        service = self.make_service(fetch)
        first = service.get_catalog()
        self.assertTrue(first["ok"])
        self.assertEqual(first["source"], "gateway")
        self.assertFalse(first["stale"])
        self.assertEqual(first["count"], 1)
        self.assertEqual(first["models"][0]["id"], "acme/alpha")
        self.assertEqual(calls, ["fetch"])
        self.assertTrue(self.snapshot.exists())
        saved = json.loads(self.snapshot.read_text(encoding="utf-8"))
        self.assertEqual(saved["models"][0]["id"], "acme/alpha")

        second = service.get_catalog()
        self.assertEqual(calls, ["fetch"])
        self.assertFalse(second["stale"])
        self.assertEqual(second["models"], first["models"])

        reload_calls = []

        def forbidden_fetch():
            reload_calls.append("fetch")
            return upstream_payload()

        reloaded = self.make_service(forbidden_fetch).get_catalog()
        self.assertEqual(reload_calls, [])
        self.assertFalse(reloaded["stale"])
        self.assertEqual(reloaded["source"], "snapshot")
        self.assertEqual(reloaded["models"], first["models"])

    def test_force_refresh_bypasses_fresh_cache(self):
        counter = {"n": 0}

        def fetch():
            counter["n"] += 1
            return upstream_payload({"id": f"acme/model-{counter['n']}", "name": "Acme: Model"})

        service = self.make_service(fetch)
        first = service.get_catalog()
        self.assertEqual(first["models"][0]["id"], "acme/model-1")
        refreshed = service.get_catalog(force_refresh=True)
        self.assertEqual(refreshed["models"][0]["id"], "acme/model-2")
        self.assertEqual(refreshed["source"], "gateway")
        self.assertEqual(counter["n"], 2)
        saved = json.loads(self.snapshot.read_text(encoding="utf-8"))
        self.assertEqual(saved["models"][0]["id"], "acme/model-2")

    def test_stale_snapshot_is_served_when_refresh_fails(self):
        calls = []
        fail = {"active": False}

        def fetch():
            calls.append("fetch")
            if fail["active"]:
                raise CatalogFetchError("upstream exploded")
            return upstream_payload()

        service = self.make_service(fetch, ttl_seconds=0, retry_cooldown_seconds=60)
        fresh = service.get_catalog()
        self.assertFalse(fresh["stale"])
        self.assertEqual(calls, ["fetch"])

        fail["active"] = True
        stale = service.get_catalog()
        self.assertTrue(stale["stale"])
        self.assertEqual(stale["source"], "snapshot")
        self.assertIn("Live refresh failed: upstream exploded", stale["warning"])
        self.assertEqual(stale["models"], fresh["models"])
        self.assertEqual(calls, ["fetch", "fetch"])

        # A repeated call inside the retry cooldown reuses the stale snapshot without refetching.
        stale_again = service.get_catalog()
        self.assertTrue(stale_again["stale"])
        self.assertIn("upstream exploded", stale_again["warning"])
        self.assertEqual(calls, ["fetch", "fetch"])

        # After the cooldown, a successful retry replaces the stale payload.
        fail["active"] = False
        future = time.time() + 120
        with patch("catalog.services.time.time", return_value=future):
            recovered = service.get_catalog()
        self.assertFalse(recovered["stale"])
        self.assertEqual(recovered["source"], "gateway")
        self.assertEqual(calls, ["fetch", "fetch", "fetch"])

    def test_force_refresh_failure_returns_stale_snapshot(self):
        fail = {"active": False}

        def fetch():
            if fail["active"]:
                raise CatalogFetchError("Gateway returned HTTP 502.")
            return upstream_payload()

        service = self.make_service(fetch)
        fresh = service.get_catalog()
        fail["active"] = True
        stale = service.get_catalog(force_refresh=True)
        self.assertTrue(stale["stale"])
        self.assertEqual(stale["source"], "snapshot")
        self.assertEqual(stale["models"], fresh["models"])
        self.assertIn("Gateway returned HTTP 502.", stale["warning"])

    def test_failure_without_snapshot_raises_unavailable(self):
        def fetch():
            raise CatalogFetchError("Gateway returned HTTP 502.")

        service = self.make_service(fetch)
        with self.assertRaisesMessage(CatalogUnavailable, "Gateway returned HTTP 502."):
            service.get_catalog()

    def test_unexpected_fetcher_errors_are_wrapped(self):
        def fetch():
            raise RuntimeError("kaboom")

        service = self.make_service(fetch)
        with self.assertRaisesMessage(CatalogUnavailable, "Gateway is unreachable."):
            service.get_catalog()

    def test_invalid_upstream_payloads_raise(self):
        payloads = [
            {"data": []},
            {"data": "not-a-list"},
            {"unexpected": True},
            {"data": [{"missing": "id"}]},
        ]
        for payload in payloads:
            with self.subTest(payload=payload):
                service = self.make_service(lambda payload=payload: payload)
                with self.assertRaises(CatalogUnavailable):
                    service.get_catalog()
                self.assertFalse(self.snapshot.exists())

    def test_corrupt_or_incomplete_snapshot_is_ignored(self):
        self.snapshot.parent.mkdir(parents=True, exist_ok=True)
        self.snapshot.write_text("{not valid json", encoding="utf-8")

        def fetch():
            raise CatalogFetchError("gateway down")

        service = self.make_service(fetch, ttl_seconds=0)
        with self.assertRaises(CatalogUnavailable):
            service.get_catalog()

        self.snapshot.write_text(json.dumps({"models": [{"id": "x/y"}]}), encoding="utf-8")
        with self.assertRaises(CatalogUnavailable):
            self.make_service(fetch).get_catalog()

    def test_peek_cached_reads_snapshot_without_fetching(self):
        successes = self.make_service(lambda: upstream_payload())
        successes.get_catalog()

        peek_calls = []

        def fetch():
            peek_calls.append("fetch")
            return upstream_payload()

        reloaded = self.make_service(fetch)
        peeked = reloaded.peek_cached()
        self.assertIsNotNone(peeked)
        self.assertEqual(peeked["models"][0]["id"], "acme/alpha")
        self.assertEqual(peek_calls, [])

        empty = self.make_service(fetch, snapshot_path=Path(self.temp_dir.name) / "missing.json")
        self.assertIsNone(empty.peek_cached())
        self.assertEqual(peek_calls, [])


def sample_payload() -> dict:
    return {
        "ok": True,
        "count": 2,
        "models": [
            {"id": "acme/one", "name": "Acme: One", "short_name": "One"},
            {"id": "beta/two", "name": "Beta: Two", "short_name": "Two"},
        ],
        "fetched_at": "2026-01-02T03:04:05.000Z",
        "generated_at": "2026-01-02T03:04:05.000Z",
        "source": "gateway",
        "stale": False,
        "warning": None,
        "gateway": settings.KILO_GATEWAY_URL,
    }


class StubService:
    def __init__(self, payload=None, error=None, peek=None):
        self.payload = payload
        self.error = error
        self.peek = peek
        self.force_flags: list[bool] = []

    def get_catalog(self, force_refresh: bool = False) -> dict:
        self.force_flags.append(force_refresh)
        if self.error is not None:
            raise self.error
        return copy.deepcopy(self.payload)

    def peek_cached(self):
        return copy.deepcopy(self.peek)


class ViewTests(SimpleTestCase):
    def test_index_embeds_payload_and_asset_version(self):
        payload = sample_payload()
        stub = StubService(payload=payload)
        with patch("catalog.views.get_catalog_service", return_value=stub):
            response = Client().get("/")
        self.assertEqual(response.status_code, 200)
        html = response.content.decode("utf-8")
        self.assertIn(f"app.css?v={settings.ASSET_VERSION}", html)
        self.assertIn(f"app.js?v={settings.ASSET_VERSION}", html)
        self.assertIn('name="csrf-token"', html)
        self.assertIn('id="initial-catalog"', html)
        self.assertEqual(response["Cache-Control"], "no-store, max-age=0")
        self.assertEqual(response.context["initial_payload"], payload)

        match = re.search(
            r'<script id="initial-catalog" type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        self.assertIsNotNone(match)
        embedded = json.loads(match.group(1))
        self.assertTrue(embedded["ok"])
        self.assertEqual([model["id"] for model in embedded["models"]], ["acme/one", "beta/two"])

    def test_index_still_renders_when_catalog_is_unavailable(self):
        stub = StubService(error=CatalogUnavailable("Gateway is unreachable."))
        with patch("catalog.views.get_catalog_service", return_value=stub):
            response = Client().get("/")
        self.assertEqual(response.status_code, 200)
        html = response.content.decode("utf-8")
        match = re.search(
            r'<script id="initial-catalog" type="application/json">(.*?)</script>',
            html,
            re.DOTALL,
        )
        self.assertIsNotNone(match)
        embedded = json.loads(match.group(1))
        self.assertFalse(embedded["ok"])
        self.assertEqual(embedded["models"], [])
        self.assertIn("Gateway is unreachable.", embedded["error"])

    def test_payload_for_index_returns_failure_shape(self):
        stub = StubService(error=CatalogUnavailable("Gateway returned HTTP 500."))
        with patch("catalog.views.get_catalog_service", return_value=stub):
            payload = _payload_for_index()
        self.assertFalse(payload["ok"])
        self.assertEqual(payload["models"], [])
        self.assertEqual(payload["source"], "none")
        self.assertEqual(payload["gateway"], settings.KILO_GATEWAY_URL)
        self.assertIn("HTTP 500", payload["error"])

    def test_models_api_returns_payload_with_no_store_headers(self):
        payload = sample_payload()
        stub = StubService(payload=payload)
        with patch("catalog.views.get_catalog_service", return_value=stub):
            response = Client().get("/api/models/")
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response["Content-Type"], "application/json")
        self.assertEqual(response["Cache-Control"], "no-store, max-age=0")
        self.assertEqual(response["X-Content-Type-Options"], "nosniff")
        data = response.json()
        self.assertTrue(data["ok"])
        self.assertEqual(data["count"], 2)
        self.assertEqual(stub.force_flags, [False])

    def test_models_api_returns_503_when_unavailable(self):
        stub = StubService(error=CatalogUnavailable("Gateway request timed out."))
        with patch("catalog.views.get_catalog_service", return_value=stub):
            response = Client().get("/api/models/")
        self.assertEqual(response.status_code, 503)
        self.assertEqual(response["Content-Type"], "application/json")
        data = response.json()
        self.assertFalse(data["ok"])
        self.assertEqual(data["count"], 0)
        self.assertEqual(data["models"], [])
        self.assertIn("timed out", data["error"])

    def test_models_api_rejects_post(self):
        response = Client().post("/api/models/")
        self.assertEqual(response.status_code, 405)

    def test_refresh_requires_csrf_and_force_refreshes_with_token(self):
        payload = sample_payload()
        stub = StubService(payload=payload)
        client = Client(enforce_csrf_checks=True)
        with patch("catalog.views.get_catalog_service", return_value=stub):
            rejected = client.post("/api/models/refresh/")
            self.assertEqual(rejected.status_code, 403)
            self.assertEqual(rejected["Content-Type"], "application/json")
            data = rejected.json()
            self.assertFalse(data["ok"])
            self.assertIn("could not be verified", data["error"])
            self.assertEqual(stub.force_flags, [])

            page = client.get("/")
            self.assertEqual(page.status_code, 200)
            token = client.cookies["csrftoken"].value
            accepted = client.post("/api/models/refresh/", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(accepted.status_code, 200)
        self.assertEqual(accepted["Cache-Control"], "no-store, max-age=0")
        self.assertTrue(accepted.json()["ok"])
        # The page render read the cache (False); the refresh forced the gateway (True).
        self.assertEqual(stub.force_flags, [False, True])

    def test_refresh_error_returns_502_json(self):
        stub = StubService(error=CatalogUnavailable("Gateway returned HTTP 502."))
        client = Client(enforce_csrf_checks=True)
        with patch("catalog.views.get_catalog_service", return_value=stub):
            client.get("/")
            token = client.cookies["csrftoken"].value
            response = client.post("/api/models/refresh/", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(response.status_code, 502)
        data = response.json()
        self.assertFalse(data["ok"])
        self.assertIn("HTTP 502", data["error"])
        self.assertEqual(stub.force_flags, [False, True])

    def test_refresh_rejects_get(self):
        response = Client().get("/api/models/refresh/")
        self.assertEqual(response.status_code, 405)

    def test_healthz_reports_cached_snapshot(self):
        payload = sample_payload()
        cached = dict(payload, models=payload["models"])
        with patch("catalog.views.get_catalog_service", return_value=StubService(peek=cached)):
            response = Client().get("/healthz/")
        self.assertEqual(response.status_code, 200)
        data = response.json()
        self.assertEqual(data["status"], "ok")
        self.assertEqual(data["service"], "kilo-atlas")
        self.assertEqual(data["cached_models"], 2)
        self.assertEqual(data["snapshot_fetched_at"], payload["fetched_at"])

        with patch("catalog.views.get_catalog_service", return_value=StubService(peek=None)):
            empty = Client().get("/healthz/").json()
        self.assertEqual(empty["cached_models"], 0)
        self.assertIsNone(empty["snapshot_fetched_at"])
