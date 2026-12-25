"""Management command to sync models from Kilo Gateway into SQLite."""
from django.core.management.base import BaseCommand, CommandError
from models_hub.services import KiloGatewayError, KiloGatewayService


class Command(BaseCommand):
    help = "Fetch and cache the latest model catalog from the Kilo Gateway API."

    def add_arguments(self, parser) -> None:
        parser.add_argument(
            "--force",
            action="store_true",
            help="Force a fresh fetch even if the cached snapshot is still within TTL.",
        )

    def handle(self, *args, **options) -> None:
        service = KiloGatewayService()
        try:
            result = service.get_catalog(force_refresh=options["force"])
        except KiloGatewayError as exc:
            raise CommandError(f"Failed to sync Kilo Gateway models: {exc}") from exc

        meta = result["meta"]
        self.stdout.write(
            self.style.SUCCESS(
                f"Synced {meta['total_models']} models from {meta['source_url']} "
                f"(status: {meta['sync_status']}, fetched_at: {meta['fetched_at']})"
            )
        )
