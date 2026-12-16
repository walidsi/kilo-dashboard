import json
from unittest.mock import patch

from django.core.cache import cache
from django.test import TestCase

from .services import ModelCatalogError, get_model_catalog


def gateway_response(models):
    body = json.dumps({"data": models}).encode("utf-8")
    response = patch("catalog.services.urlopen").start()
    response.return_value.__enter__.return_value.status = 200
    response.return_value.__enter__.return_value.read.return_value = body
    return response


class ModelCatalogServiceTests(TestCase):
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()
        patch.stopall()

    def test_successful_response_is_cached(self):
        fetch = gateway_response([{"id": "vendor/model", "name": "Model"}])

        first = get_model_catalog()
        second = get_model_catalog()

        self.assertEqual(first["models"], [{"id": "vendor/model", "name": "Model"}])
        self.assertEqual(second, first)
        fetch.assert_called_once()

    def test_manual_refresh_bypasses_cached_catalog(self):
        fetch = gateway_response([{"id": "vendor/model"}])
        get_model_catalog()

        refreshed = get_model_catalog(force_refresh=True)

        self.assertEqual(refreshed["models"], [{"id": "vendor/model"}])
        self.assertEqual(fetch.call_count, 2)

    def test_invalid_response_contract_raises_catalog_error(self):
        response = patch("catalog.services.urlopen").start()
        response.return_value.__enter__.return_value.status = 200
        response.return_value.__enter__.return_value.read.return_value = b'{"models":[]}'

        with self.assertRaisesMessage(ModelCatalogError, "did not contain a data list"):
            get_model_catalog()


class DashboardViewTests(TestCase):
    def setUp(self):
        cache.clear()

    def tearDown(self):
        cache.clear()
        patch.stopall()

    @patch("catalog.views.get_model_catalog")
    def test_dashboard_renders_catalog_and_reasoning_metadata(self, get_catalog):
        get_catalog.return_value = {
            "models": [
                {
                    "id": "vendor/reasoner",
                    "name": "Reasoner",
                    "architecture": {"input_modalities": ["text"], "output_modalities": ["text"]},
                    "supported_parameters": ["reasoning"],
                    "pricing": {"prompt": "0.000001", "completion": "0.000002"},
                }
            ],
            "fetched_at": None,
        }

        response = self.client.get("/")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Reasoner")
        self.assertContains(response, "Available")
        self.assertContains(response, "Copy filtered JSON")
        self.assertContains(response, 'id="active-filters"')
        self.assertContains(response, 'id="model-cards"')
        self.assertContains(response, 'id="model-panel"')

    @patch("catalog.views.get_model_catalog", side_effect=ModelCatalogError("Gateway is unavailable."))
    def test_dashboard_surfaces_upstream_errors(self, get_catalog):
        response = self.client.get("/")

        self.assertEqual(response.status_code, 200)
        self.assertContains(response, "Gateway is unavailable.")
        get_catalog.assert_called_once_with(force_refresh=False)
