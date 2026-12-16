from django.core.management.base import BaseCommand, CommandError

from catalog.services import GatewayError, sync_catalogue


class Command(BaseCommand):
    help = "Fetch the Kilo AI gateway catalogue and store it locally."

    def add_arguments(self, parser):
        parser.add_argument("--url", help="Override the models endpoint URL.")

    def handle(self, *args, **options):
        try:
            result = sync_catalogue(url=options.get("url"))
        except GatewayError as exc:
            raise CommandError(str(exc)) from exc
        stamp = f"{result['synced_at']:%Y-%m-%d %H:%M:%S}"
        self.stdout.write(
            self.style.SUCCESS(
                f"Synced {result['stored']} models ({result['removed']} removed) at {stamp}"
            )
        )
