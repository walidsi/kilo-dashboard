"""Force-refresh the shared catalog snapshot, for cron or a deploy hook."""

from django.core.management.base import BaseCommand, CommandError

from catalog.services import CatalogError, CatalogService


class Command(BaseCommand):
    help = "Fetch the latest model catalog from Kilo Gateway and replace the cached snapshot."

    def add_arguments(self, parser):
        parser.add_argument(
            "--quiet",
            action="store_true",
            help="Suppress the success summary.",
        )

    def handle(self, *args, **options):
        service = CatalogService.from_settings()
        try:
            catalog = service.refresh()
        except CatalogError as error:
            raise CommandError(f"Catalog refresh failed: {error}") from error

        if not options["quiet"]:
            self.stdout.write(
                self.style.SUCCESS(
                    f"Refreshed {len(catalog['models'])} models "
                    f"({catalog['fetched_at']}) from {service.api_url}"
                )
            )
