import json
from unittest.mock import patch

from django.test import SimpleTestCase

from . import services
from .services import extract_model_list, normalize_model


class NormalizeTests(SimpleTestCase):
    def test_openai_shape_with_extended_fields(self):
        m = normalize_model({
            "id": "anthropic/claude-test",
            "object": "model",
            "owned_by": "anthropic",
            "context_length": 200000,
            "max_output_tokens": 64000,
            "capabilities": {"vision": True, "tools": True},
            "thinking": {"supported": True, "levels": ["low", "high"]},
            "pricing": {"input_per_1m": 3, "output_per_1m": 15},
        })
        self.assertEqual(m["provider"], "Anthropic")
        self.assertEqual(m["pricing"]["inputPer1M"], 3.0)
        self.assertEqual(m["pricing"]["outputPer1M"], 15.0)
        self.assertTrue(m["thinking"]["supported"])
        self.assertTrue(m["capabilities"]["vision"])
        self.assertEqual(m["contextLength"], 200000)
        self.assertFalse(m["isFree"])

    def test_per_token_pricing_and_free_detection(self):
        m = normalize_model({
            "id": "m1", "pricing": {"prompt_price": 0.000003, "completion_price": 0.000015},
        })
        self.assertAlmostEqual(m["pricing"]["inputPer1M"], 3.0)
        self.assertAlmostEqual(m["pricing"]["outputPer1M"], 15.0)
        free = normalize_model({"id": "m2", "pricing": {"input_per_1m": 0, "output_per_1m": 0}})
        self.assertTrue(free["isFree"])

    def test_provider_inference_and_string_context(self):
        m = normalize_model({"id": "gpt-5-mini", "context_length": "400k"})
        self.assertEqual(m["provider"], "OpenAI")
        self.assertEqual(m["contextLength"], 400000)
        m2 = normalize_model({"id": "claude-sonnet-4-5"})
        self.assertEqual(m2["provider"], "Anthropic")

    def test_reasoning_list_and_limits_nesting(self):
        m = normalize_model({
            "id": "x/y", "reasoning": ["low", "medium", "high"],
            "limits": {"context_length": 1048576, "max_output_tokens": 65536},
        })
        self.assertTrue(m["thinking"]["supported"])
        self.assertEqual(m["thinking"]["levels"], ["low", "medium", "high"])
        self.assertEqual(m["maxOutputTokens"], 65536)

    def test_modality_vision_inference(self):
        m = normalize_model({"id": "v1", "modalities": {"input": ["text", "image"], "output": ["text"]}})
        self.assertTrue(m["capabilities"]["vision"])

    def test_skips_invalid_and_extracts_lists(self):
        self.assertIsNone(normalize_model("nope"))
        self.assertIsNone(normalize_model({"no_id": 1}))
        self.assertEqual(len(extract_model_list({"data": [1, 2]})), 2)
        self.assertEqual(len(extract_model_list({"models": [1]})), 1)
        self.assertEqual(extract_model_list({"unexpected": True}), [])


class LiveShapeTests(SimpleTestCase):
    """Pinned to the real Kilo payload shape (OpenRouter-style, verified live)."""

    def test_live_model_shape(self):
        m = normalize_model({
            "id": "anthropic/claude-opus-5.6", "name": "Anthropic: Claude Opus 5.6 (new)",
            "created": 1797877359, "context_length": 1000000,
            "architecture": {"modality": "text+image+file->text",
                             "input_modalities": ["text", "image", "file"],
                             "output_modalities": ["text"], "tokenizer": "Claude"},
            "top_provider": {"context_length": 1000000, "max_completion_tokens": 128000},
            "pricing": {"prompt": "0.000004", "completion": "0.00002",
                        "input_cache_read": "0.0000002", "input_cache_write": "0.000005",
                        "web_search": "0.01", "discount": 0},
            "supported_parameters": ["tools", "structured_outputs", "reasoning", "reasoning_effort"],
            "inference_provider_ids": ["anthropic", "azure"],
            "isFree": False, "mayTrainOnYourPrompts": False,
            "opencode": {"reasoning_options": [{"type": "effort", "values": ["none", "low", "high", "max"]}]},
        })
        self.assertEqual(m["name"], "Anthropic: Claude Opus 5.6 (new)")
        self.assertEqual(m["provider"], "Anthropic")
        self.assertAlmostEqual(m["pricing"]["inputPer1M"], 4.0)
        self.assertAlmostEqual(m["pricing"]["outputPer1M"], 20.0)
        self.assertAlmostEqual(m["pricing"]["cachedInputPer1M"], 0.2)
        self.assertFalse(m["pricing"]["variable"])
        self.assertEqual(m["maxOutputTokens"], 128000)
        self.assertEqual(m["thinking"]["levels"], ["low", "high", "max"])  # "none" dropped
        self.assertTrue(m["capabilities"]["tools"])
        self.assertTrue(m["capabilities"]["structuredOutputs"])
        self.assertTrue(m["capabilities"]["vision"])
        self.assertFalse(m["mayTrainOnYourPrompts"])
        self.assertEqual(m["tokenizer"], "Claude")

    def test_variable_pricing_sentinel_is_not_free(self):
        m = normalize_model({
            "id": "kilo-auto/efficient", "name": "Auto Efficient",
            "pricing": {"prompt": "-1", "completion": "-1", "request": "0"},
            "isFree": False, "autoRouting": {"models": ["anthropic/claude-haiku-5.5"]},
            "opencode": {"reasoning_options": [{"type": "toggle", "values": []}]},
        })
        self.assertTrue(m["pricing"]["variable"])
        self.assertIsNone(m["pricing"]["inputPer1M"])
        self.assertFalse(m["isFree"])
        self.assertTrue(m["thinking"]["supported"])
        self.assertEqual(m["thinking"]["levels"], [])
        self.assertEqual(m["autoRoutingModels"], ["anthropic/claude-haiku-5.5"])
        # Explicit isFree=False wins over zero token pricing (per-request models).
        req = normalize_model({"id": "google/lyria-4", "isFree": False,
                               "pricing": {"prompt": "0", "completion": "0", "request": "0.1"}})
        self.assertFalse(req["isFree"])

    def test_alias_retirement_and_privacy_fields(self):
        m = normalize_model({
            "id": "~google/gemini-helium-latest", "alias_target": "google/gemini-helium",
            "retires_on": "2027-01-10", "mayTrainOnYourPrompts": True,
            "pricing": {"prompt": "0.0000001", "completion": "0.0000004"},
        })
        self.assertEqual(m["provider"], "Google")
        self.assertEqual(m["aliasTarget"], "google/gemini-helium")
        self.assertEqual(m["expiresOn"], "2027-01-10")
        self.assertTrue(m["mayTrainOnYourPrompts"])


class ApiTests(SimpleTestCase):
    def setUp(self):
        services.clear_cache()

    def tearDown(self):
        services.clear_cache()

    def test_index_renders(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "Kilo Gateway")

    def test_api_models_live_mocked(self):
        payload = json.dumps({"data": [{"id": "openai/gpt-x", "context_length": 128000,
                                         "pricing": {"input_per_1m": 1, "output_per_1m": 2}}]})
        mock_resp = patch("urllib.request.urlopen")
        with mock_resp as mocked:
            mocked.return_value.__enter__.return_value.read.return_value = payload.encode()
            resp = self.client.get("/api/models/")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["meta"]["source"], "live")
        self.assertEqual(data["models"][0]["provider"], "OpenAI")

    def test_api_models_falls_back_to_sample_on_upstream_error(self):
        with patch("urllib.request.urlopen", side_effect=OSError("blocked")):
            resp = self.client.get("/api/models/?refresh=1")
        self.assertEqual(resp.status_code, 200)
        data = resp.json()
        self.assertEqual(data["meta"]["source"], "sample")
        self.assertGreater(data["meta"]["count"], 0)
        self.assertIn("blocked", data["meta"]["error"])

    def test_health(self):
        with patch("urllib.request.urlopen", side_effect=OSError("blocked")):
            resp = self.client.get("/api/health/")
        self.assertEqual(resp.status_code, 200)
        self.assertEqual(resp.json()["status"], "ok")
