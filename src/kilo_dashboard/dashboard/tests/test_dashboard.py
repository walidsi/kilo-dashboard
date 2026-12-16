from django.test import TestCase

from dashboard.kilo import normalize
from dashboard.views import _filtered


class NormalizeTests(TestCase):
    def test_normalize_extracts_pricing_and_thinking(self):
        raw = [
            {
                "id": "acme/model-x",
                "name": "Acme Model X",
                "description": "Fast",
                "context_length": 128000,
                "pricing": {"prompt": "0.000001", "completion": "0.000005"},
                "supported_parameters": ["tools", "reasoning"],
                "top_provider": {"context_length": 128000, "max_completion_tokens": 4096},
                "opencode": {"variants": {"high": {"reasoning": {"effort": "high"}}}},
                "architecture": {"input_modalities": ["text", "image"]},
            }
        ]
        models = normalize(raw)
        self.assertEqual(models[0]["provider"], "acme")
        self.assertEqual(models[0]["prompt_price"], 1.0)
        self.assertEqual(models[0]["prompt_price_per_1m"], 1.0)
        self.assertEqual(models[0]["completion_price_per_1m"], 5.0)
        self.assertEqual(models[0]["max_input_tokens"], 128000)
        self.assertEqual(models[0]["max_completion_tokens"], 4096)
        self.assertEqual(models[0]["thinking"], ["high"])
        self.assertTrue(models[0]["supports_tools"])

    def test_filtered_search_and_provider(self):
        models = normalize(
            [
                {"id": "a/one", "name": "One", "description": "alpha"},
                {"id": "b/two", "name": "Two", "description": "beta"},
            ]
        )
        self.assertEqual(len(_filtered(models, "alpha", "", "", "")), 1)
        self.assertEqual(len(_filtered(models, "", "b", "", "")), 1)


class ViewTests(TestCase):
    def test_index_renders_and_api_responds(self):
        resp = self.client.get("/")
        self.assertEqual(resp.status_code, 200)
        self.assertContains(resp, "Kilo Gateway")
        self.assertContains(resp, "Input $/1M")
        self.assertContains(resp, "Max input")
        api = self.client.get("/api/models/?provider=anthropic")
        self.assertEqual(api.status_code, 200)
        data = api.json()
        self.assertIn("models", data)
        self.assertGreater(data["count"], 0)
