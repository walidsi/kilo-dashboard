from decimal import Decimal
from unittest.mock import patch

from django.test import TestCase
from django.urls import reverse

from .models import ModelEntry
from .services import normalise, sync_catalogue


def sample_payload(**overrides):
    payload = {
        "id": "acme/falcon-1",
        "name": "Acme Falcon 1",
        "created": 1790094732,
        "description": "A test model.",
        "architecture": {
            "input_modalities": ["text", "image"],
            "output_modalities": ["text"],
            "tokenizer": "Other",
        },
        "top_provider": {
            "is_moderated": True,
            "context_length": 200000,
            "max_completion_tokens": 64000,
        },
        "pricing": {
            "prompt": "0.000004",
            "completion": "0.00002",
            "input_cache_read": "0.0000002",
            "request": "0.01",
            "web_search": "0.005",
        },
        "context_length": 200000,
        "supported_parameters": ["tools", "reasoning", "max_tokens"],
        "isFree": False,
        "opencode": {
            "variants": {
                "low": {"reasoning": {"enabled": True, "effort": "low"}},
                "high": {"reasoning": {"enabled": True, "effort": "high"}},
            },
            "reasoning_options": [{"type": "effort", "values": ["low", "high"]}],
        },
    }
    payload.update(overrides)
    return payload


class NormaliseTests(TestCase):
    def test_prices_are_converted_to_per_million(self):
        fields = normalise(sample_payload())
        self.assertEqual(fields["prompt_price"], Decimal("4.000000"))
        self.assertEqual(fields["completion_price"], Decimal("20.000000"))
        self.assertEqual(fields["cache_read_price"], Decimal("0.200000"))

    def test_request_prices_are_not_multiplied(self):
        fields = normalise(sample_payload())
        self.assertEqual(fields["request_price"], Decimal("0.010000"))
        self.assertEqual(fields["web_search_price"], Decimal("0.005000"))

    def test_variable_price_is_null(self):
        fields = normalise(sample_payload(pricing={"prompt": "-1", "completion": "-1"}))
        self.assertIsNone(fields["prompt_price"])
        self.assertIsNone(fields["completion_price"])

    def test_thinking_levels_are_ordered(self):
        fields = normalise(sample_payload())
        self.assertEqual(fields["thinking_levels"], ["low", "high"])
        self.assertTrue(fields["supports_reasoning"])

    def test_free_detection(self):
        fields = normalise(sample_payload(isFree=True, pricing={"prompt": "0", "completion": "0"}))
        self.assertTrue(fields["is_free"])

    def test_provider_and_modalities(self):
        fields = normalise(sample_payload())
        self.assertEqual(fields["provider"], "acme")
        self.assertEqual(fields["input_modalities"], ["text", "image"])


class SyncTests(TestCase):
    @patch("catalog.services.fetch_catalogue")
    def test_sync_upserts_and_removes(self, fetch):
        fetch.return_value = [sample_payload()]
        result = sync_catalogue()
        self.assertEqual(result["stored"], 1)
        self.assertEqual(ModelEntry.objects.count(), 1)
        entry = ModelEntry.objects.get()
        self.assertEqual(entry.model_id, "acme/falcon-1")
        self.assertEqual(entry.name, "Acme Falcon 1")

        fetch.return_value = [sample_payload(id="acme/falcon-2", name="Falcon 2")]
        sync_catalogue()
        self.assertEqual(ModelEntry.objects.count(), 1)
        self.assertTrue(ModelEntry.objects.filter(model_id="acme/falcon-2").exists())


class EmptyCatalogueTests(TestCase):
    def test_dashboard_renders_without_models(self):
        response = self.client.get(reverse("catalog:dashboard"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "No models cached yet")
        self.assertContains(response, "Provider mix")

    def test_api_returns_empty_list(self):
        response = self.client.get(reverse("catalog:api_models"))
        self.assertEqual(response.json()["count"], 0)


class DashboardViewTests(TestCase):
    @classmethod
    def setUpTestData(cls):
        for payload in (
            sample_payload(),
            sample_payload(
                id="other/raptor-2",
                name="Raptor 2",
                isFree=True,
                pricing={"prompt": "0", "completion": "0"},
            ),
            sample_payload(
                id="other/owl-3",
                name="Owl 3",
                context_length=1_000_000,
                supported_parameters=["max_tokens"],
                architecture={
                    "input_modalities": ["text"],
                    "output_modalities": ["text"],
                    "tokenizer": "Other",
                },
                opencode={},
            ),
        ):
            ModelEntry.objects.create(**normalise(payload))

    def test_dashboard_renders(self):
        response = self.client.get(reverse("catalog:dashboard"))
        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Every model.")
        self.assertContains(response, "Acme Falcon 1")
        self.assertEqual(response.context["stats"]["total"], 3)

    def test_search_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"q": "falcon"})
        self.assertEqual([m.model_id for m in response.context["entries"]], ["acme/falcon-1"])

    def test_free_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"free": "1"})
        self.assertEqual([m.model_id for m in response.context["entries"]], ["other/raptor-2"])

    def test_provider_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"provider": "other"})
        self.assertEqual(len(response.context["entries"]), 2)

    def test_thinking_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"thinking": "high"})
        self.assertEqual(
            sorted(m.model_id for m in response.context["entries"]),
            ["acme/falcon-1", "other/raptor-2"],
        )

    def test_tools_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"tools": "1"})
        self.assertEqual(len(response.context["entries"]), 2)

    def test_vision_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"vision": "1"})
        self.assertEqual(len(response.context["entries"]), 2)

    def test_modality_filter(self):
        response = self.client.get(reverse("catalog:dashboard"), {"modality": "image"})
        self.assertEqual(len(response.context["entries"]), 2)
        response = self.client.get(reverse("catalog:dashboard"), {"modality": "audio"})
        self.assertEqual(len(response.context["entries"]), 0)

    def test_price_and_context_filters(self):
        response = self.client.get(
            reverse("catalog:dashboard"), {"max_price": "5", "min_context": "500000"}
        )
        self.assertEqual([m.model_id for m in response.context["entries"]], ["other/owl-3"])

    def test_sort_by_price(self):
        response = self.client.get(reverse("catalog:dashboard"), {"sort": "price_in"})
        ids = [m.model_id for m in response.context["entries"]]
        self.assertEqual(ids[0], "other/raptor-2")

    def test_api_returns_serialised_models(self):
        response = self.client.get(reverse("catalog:api_models"), {"reasoning": "1"})
        payload = response.json()
        self.assertEqual(payload["count"], 2)
        self.assertIn("pricing_per_1m_tokens", payload["data"][0])
        self.assertEqual(payload["data"][0]["other_pricing"]["per_request"], 0.01)

    def test_sync_requires_post(self):
        response = self.client.get(reverse("catalog:sync"))
        self.assertEqual(response.status_code, 405)
