import io
import json
from unittest.mock import patch
from urllib.error import URLError

from django.core.cache import cache
from django.test import SimpleTestCase

from . import services


def gateway_payload():
    return {
        "data": [
            {
                "id": "anthropic/claude-test",
                "name": "Anthropic: Claude Test",
                "created": 1_700_000_000,
                "description": "A test model.",
                "architecture": {
                    "input_modalities": ["text", "image"],
                    "output_modalities": ["text"],
                    "tokenizer": "Claude",
                },
                "top_provider": {
                    "is_moderated": True,
                    "context_length": 200_000,
                    "max_completion_tokens": 64_000,
                },
                "pricing": {
                    "prompt": "0.000004",
                    "completion": "0.00002",
                    "input_cache_read": "0.0000004",
                    "input_cache_write": "0.000005",
                },
                "supported_parameters": [
                    "tools",
                    "reasoning",
                    "reasoning_effort",
                    "structured_outputs",
                ],
                "opencode": {
                    "reasoning_options": [
                        {"type": "effort", "values": ["low", "high", "max"]}
                    ],
                    "variants": {
                        "low": {"reasoning": {"enabled": True, "effort": "low"}},
                        "max": {"reasoning": {"enabled": True, "effort": "max"}},
                    },
                },
            },
            {
                "id": "kilo-auto/free",
                "name": "Auto Free",
                "pricing": {"prompt": "0", "completion": "0"},
                "architecture": {},
                "top_provider": {},
                "supported_parameters": [],
            },
            {
                "id": "kilo-auto/efficient",
                "name": "Auto Efficient",
                "pricing": {"prompt": "-1", "completion": "-1"},
                "architecture": {},
                "top_provider": {},
                "supported_parameters": [],
                "autoRouting": {"models": ["anthropic/claude-test"]},
            },
        ]
    }


def snapshot_for(models):
    return {
        "models": models,
        "stats": services.summarize(models),
        "source": services.GATEWAY_MODELS_URL,
        "fetched_at": "2026-12-14T00:00:00+00:00",
        "stale": False,
        "error": "",
    }


class NormalizationTests(SimpleTestCase):
    def test_pricing_capabilities_and_thinking_are_normalized(self):
        model = services.normalize_model(gateway_payload()["data"][0])

        self.assertEqual(model["provider"], "Anthropic")
        self.assertEqual(model["short_name"], "Claude Test")
        self.assertEqual(model["context_length"], 200_000)
        self.assertEqual(model["max_completion_tokens"], 64_000)
        self.assertEqual(model["pricing"]["prompt_per_million"], 4.0)
        self.assertEqual(model["pricing"]["completion_per_million"], 20.0)
        self.assertEqual(model["pricing"]["cache_read_per_million"], 0.4)
        self.assertTrue(model["supports_reasoning"])
        self.assertTrue(model["supports_tools"])
        self.assertTrue(model["supports_vision"])
        self.assertTrue(model["supports_structured_outputs"])
        self.assertEqual(model["thinking_levels"], ["low", "high", "max"])
        self.assertEqual(model["created"], 1_700_000_000)

    def test_toggle_variants_use_efforts_as_thinking_levels(self):
        model = services.normalize_model(
            {
                "id": "amazon/nova-test",
                "name": "Amazon: Nova Test",
                "pricing": {},
                "opencode": {
                    "reasoning_options": [{"type": "toggle"}],
                    "variants": {
                        "instant": {"reasoning": {"enabled": False, "effort": "none"}},
                        "thinking": {"reasoning": {"enabled": True, "effort": "high"}},
                    },
                },
            }
        )

        self.assertEqual(model["thinking_levels"], ["none", "high"])

    def test_free_and_auto_router_pricing(self):
        free = services.normalize_model(gateway_payload()["data"][1])
        auto = services.normalize_model(gateway_payload()["data"][2])

        self.assertTrue(free["is_free"])
        self.assertFalse(free["is_auto_router"])
        self.assertTrue(auto["is_auto_router"])
        self.assertIsNone(auto["pricing"]["prompt_per_million"])
        self.assertEqual(auto["auto_routing_models"], ["anthropic/claude-test"])

    def test_iso_created_values_are_supported(self):
        model = services.normalize_model(
            {
                "id": "test/model",
                "name": "Test Model",
                "created": "2026-01-02T03:04:05+00:00",
                "pricing": {},
            }
        )

        self.assertEqual(model["created"], 1_767_323_045)


class SnapshotTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_snapshot_is_cached(self):
        response = io.BytesIO(json.dumps(gateway_payload()).encode())
        with patch.object(services, "urlopen", return_value=response) as mocked:
            first = services.get_snapshot()
            second = services.get_snapshot()

        self.assertEqual(mocked.call_count, 1)
        self.assertEqual(first["stats"]["total"], 3)
        self.assertEqual(second["models"], first["models"])

    def test_last_good_snapshot_is_used_when_gateway_fails(self):
        stale = snapshot_for([services.normalize_model(gateway_payload()["data"][0])])
        cache.set(services.STALE_CACHE_KEY, stale, None)
        with patch.object(services, "urlopen", side_effect=URLError("offline")):
            result = services.get_snapshot(force_refresh=True)

        self.assertTrue(result["stale"])
        self.assertEqual(result["error"], "The Kilo gateway could not be reached.")
        self.assertEqual(result["models"][0]["id"], "anthropic/claude-test")


class ViewTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        self.snapshot = snapshot_for(
            [services.normalize_model(record) for record in gateway_payload()["data"]]
        )

    @patch.object(services, "get_snapshot")
    def test_dashboard_renders_embedded_models(self, mocked):
        mocked.return_value = self.snapshot
        response = self.client.get("/")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Kilo Model Atlas")
        self.assertContains(response, "anthropic/claude-test")
        self.assertContains(response, "models-data")

    @patch.object(services, "get_snapshot")
    def test_models_api_returns_snapshot(self, mocked):
        mocked.return_value = self.snapshot
        response = self.client.get("/api/models/")

        self.assertEqual(response.status_code, 200)
        payload = response.json()
        self.assertEqual(payload["stats"]["total"], 3)
        self.assertEqual(payload["models"][1]["id"], "kilo-auto/free")

    @patch.object(services, "get_snapshot")
    def test_refresh_requires_post_and_forces_refresh(self, mocked):
        mocked.return_value = self.snapshot

        self.assertEqual(self.client.get("/api/refresh/").status_code, 405)
        response = self.client.post("/api/refresh/")

        self.assertEqual(response.status_code, 200)
        mocked.assert_called_once_with(force_refresh=True)
