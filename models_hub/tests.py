"""Comprehensive tests for Kilo Gateway normalization, caching, views, and CRUD APIs."""
from __future__ import annotations

import json
from unittest.mock import MagicMock, patch

import requests
from django.test import TestCase
from django.urls import reverse

from .models import Collection, FilterPreset, GatewaySnapshot, ModelPreference
from .serializers import compute_catalog_meta, normalize_model
from .services import KiloGatewayService


SAMPLE_RAW_MODELS = [
    {
        "id": "kilo-auto/free",
        "name": "Auto Free",
        "created": 1700000000,
        "description": "Free rotating auto router.",
        "architecture": {
            "input_modalities": ["text", "image"],
            "output_modalities": ["text"],
            "tokenizer": "Router",
        },
        "top_provider": {"is_moderated": False, "context_length": 256000, "max_completion_tokens": 32768},
        "pricing": {"prompt": "0", "completion": "0", "request": "0"},
        "context_length": 256000,
        "supported_parameters": ["max_tokens", "tools", "reasoning"],
        "opencode": {},
        "inference_provider_ids": [],
        "preferredIndex": 0,
        "isFree": True,
        "mayTrainOnYourPrompts": True,
        "autoRouting": {"models": ["deepseek/deepseek-v4.1-flash"]},
    },
    {
        "id": "deepseek/deepseek-v4.1-flash",
        "name": "DeepSeek V4.1 Flash",
        "created": 1760000000,
        "description": "Fast reasoning model.",
        "architecture": {
            "input_modalities": ["text", "image"],
            "output_modalities": ["text"],
            "tokenizer": "DeepSeek",
        },
        "top_provider": {"is_moderated": False, "context_length": 1048576, "max_completion_tokens": 131072},
        "pricing": {
            "prompt": "0.00000025",
            "completion": "0.000001",
            "input_cache_read": "0.00000005",
        },
        "context_length": 1048576,
        "supported_parameters": ["max_tokens", "tools", "structured_outputs", "reasoning", "reasoning_effort"],
        "opencode": {
            "ai_sdk_provider": "openrouter",
            "reasoning_options": [
                {"type": "toggle"},
                {"type": "effort", "values": ["none", "low", "medium", "high", "max"]},
            ],
            "variants": {
                "none": {"reasoning": {"enabled": False, "effort": "none"}},
                "high": {"reasoning": {"enabled": True, "effort": "high"}},
            },
        },
        "inference_provider_ids": ["deepseek", "fireworks"],
        "isFree": False,
        "mayTrainOnYourPrompts": False,
        "terminalBench": {"overallScore": 0.7528, "avgAttemptCostUsd": 2.58},
        "retires_on": "2027-02-01",
    },
    {
        "id": "openrouter/auto",
        "name": "Auto Router",
        "created": 1720000000,
        "description": "Dynamic pricing router.",
        "architecture": {"input_modalities": ["text"], "output_modalities": ["text"], "tokenizer": "Other"},
        "top_provider": {"is_moderated": False, "context_length": 128000, "max_completion_tokens": 16384},
        "pricing": {"prompt": "-1", "completion": "-1"},
        "context_length": 128000,
        "supported_parameters": ["max_tokens"],
        "opencode": {},
        "inference_provider_ids": [],
        "isFree": False,
        "mayTrainOnYourPrompts": False,
    },
]


class SerializerTests(TestCase):
    def test_normalize_pricing_and_thinking(self) -> None:
        m = normalize_model(SAMPLE_RAW_MODELS[1])
        self.assertEqual(m["provider"], "deepseek")
        self.assertEqual(m["pricing"]["prompt_per_m"], 0.25)
        self.assertEqual(m["pricing"]["completion_per_m"], 1.0)
        self.assertEqual(m["pricing"]["cache_read_per_m"], 0.05)
        self.assertEqual(m["pricing"]["tier"], "budget")
        self.assertTrue(m["thinking"]["supported"])
        self.assertTrue(m["thinking"]["has_toggle"])
        self.assertEqual(m["thinking"]["levels"], ["none", "low", "medium", "high", "max"])
        self.assertEqual(m["terminal_bench"]["overall_score"], 75.28)
        self.assertTrue(m["is_retiring"])

    def test_normalize_dynamic_and_free(self) -> None:
        free = normalize_model(SAMPLE_RAW_MODELS[0])
        self.assertTrue(free["pricing"]["is_free"])
        self.assertEqual(free["pricing"]["tier"], "free")
        self.assertTrue(free["is_auto_router"])

        dyn = normalize_model(SAMPLE_RAW_MODELS[2])
        self.assertTrue(dyn["pricing"]["is_dynamic"])
        self.assertEqual(dyn["pricing"]["tier"], "dynamic")
        self.assertIsNone(dyn["pricing"]["prompt_per_m"])

    def test_compute_catalog_meta(self) -> None:
        normalized = [normalize_model(x) for x in SAMPLE_RAW_MODELS]
        meta = compute_catalog_meta(normalized, "https://example.com", "2026-12-25T00:00:00Z")
        self.assertEqual(meta["total_models"], 3)
        self.assertEqual(meta["free_count"], 1)
        self.assertEqual(meta["reasoning_count"], 2)
        self.assertEqual(meta["bench_count"], 1)
        self.assertEqual(meta["max_context"], 1048576)


class ServiceAndApiTests(TestCase):
    def _mock_response(self) -> MagicMock:
        mock = MagicMock()
        mock.raise_for_status.return_value = None
        mock.json.return_value = {"data": SAMPLE_RAW_MODELS}
        mock.headers = {"ETag": '"abc123"'}
        return mock

    @patch("models_hub.services.requests.get")
    def test_service_caches_and_falls_back_on_error(self, mock_get: MagicMock) -> None:
        mock_get.return_value = self._mock_response()
        service = KiloGatewayService(cache_ttl_seconds=600)

        first = service.get_catalog()
        self.assertEqual(first["meta"]["sync_status"], "live")
        self.assertEqual(GatewaySnapshot.objects.count(), 1)
        self.assertEqual(mock_get.call_count, 1)

        second = service.get_catalog()
        self.assertEqual(second["meta"]["sync_status"], "cached")
        self.assertEqual(mock_get.call_count, 1)

        # Force refresh fails -> falls back to cached snapshot
        mock_get.side_effect = requests.ConnectionError("Gateway down")
        fallback = service.get_catalog(force_refresh=True)
        self.assertEqual(fallback["meta"]["sync_status"], "stale_fallback")
        self.assertEqual(len(fallback["models"]), 3)

    @patch("models_hub.services.requests.get")
    def test_dashboard_and_models_api(self, mock_get: MagicMock) -> None:
        mock_get.return_value = self._mock_response()

        page = self.client.get(reverse("models_hub:dashboard"))
        self.assertEqual(page.status_code, 200)
        self.assertContains(page, "Kilo Gateway")

        resp = self.client.get(reverse("models_hub:api_models"))
        self.assertEqual(resp.status_code, 200)
        payload = resp.json()
        self.assertEqual(len(payload["models"]), 3)
        self.assertIn("workspace", payload)

    @patch("models_hub.services.requests.get")
    def test_csv_export(self, mock_get: MagicMock) -> None:
        mock_get.return_value = self._mock_response()
        resp = self.client.post(
            reverse("models_hub:api_models_export"),
            data=json.dumps({"model_ids": ["deepseek/deepseek-v4.1-flash"]}),
            content_type="application/json",
        )
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp["Content-Type"], "text/csv; charset=utf-8")
        body = resp.content.decode("utf-8")
        self.assertIn("deepseek/deepseek-v4.1-flash", body)
        self.assertNotIn("openrouter/auto", body)

    def test_preferences_crud(self) -> None:
        url = reverse("models_hub:api_preferences")
        res = self.client.patch(
            url,
            data=json.dumps({
                "model_id": "deepseek/deepseek-v4.1-flash",
                "is_bookmarked": True,
                "notes": "Great for coding.",
                "tags": ["coding", "Fast", "coding"],
            }),
            content_type="application/json",
        )
        self.assertEqual(res.status_code, 200)
        pref = res.json()["preference"]
        self.assertTrue(pref["is_bookmarked"])
        self.assertEqual(pref["tags"], ["coding", "Fast"])

        # Clearing all fields automatically deletes the record
        clear = self.client.patch(
            url,
            data=json.dumps({
                "model_id": "deepseek/deepseek-v4.1-flash",
                "is_bookmarked": False,
                "notes": "",
                "tags": [],
            }),
            content_type="application/json",
        )
        self.assertEqual(clear.status_code, 200)
        self.assertEqual(ModelPreference.objects.count(), 0)

    def test_collections_and_presets_crud(self) -> None:
        col_url = reverse("models_hub:api_collections")
        create_res = self.client.post(
            col_url,
            data=json.dumps({"name": "Shortlist", "color": "teal", "model_ids": ["kilo-auto/free"]}),
            content_type="application/json",
        )
        self.assertEqual(create_res.status_code, 201)
        col_id = create_res.json()["collection"]["id"]

        # Validation error on empty name
        bad = self.client.post(col_url, data=json.dumps({"name": "   "}), content_type="application/json")
        self.assertEqual(bad.status_code, 400)

        detail_url = reverse("models_hub:api_collection_detail", args=[col_id])
        patch_res = self.client.patch(
            detail_url,
            data=json.dumps({"add_model_ids": ["deepseek/deepseek-v4.1-flash"]}),
            content_type="application/json",
        )
        self.assertEqual(len(patch_res.json()["collection"]["model_ids"]), 2)

        del_res = self.client.delete(detail_url)
        self.assertEqual(del_res.status_code, 200)
        self.assertEqual(Collection.objects.count(), 0)

        # Presets CRUD
        preset_url = reverse("models_hub:api_presets")
        p_res = self.client.post(
            preset_url,
            data=json.dumps({"name": "Free only", "state": {"filters": {"priceTier": "free"}, "sort": "name_asc"}}),
            content_type="application/json",
        )
        self.assertEqual(p_res.status_code, 201)
        preset_id = p_res.json()["preset"]["id"]
        self.client.delete(reverse("models_hub:api_preset_detail", args=[preset_id]))
        self.assertEqual(FilterPreset.objects.count(), 0)
