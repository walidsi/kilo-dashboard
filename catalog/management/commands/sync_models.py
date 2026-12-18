from pathlib import Path

from django.core.management.base import BaseCommand, CommandError

from catalog import services


class Command(BaseCommand):
    help = "Sync the Kilo gateway model catalog into the local database."

    def add_arguments(self, parser):
        parser.add_argument(
            "--file",
            type=Path,
            help="Read a saved gateway JSON payload instead of calling the live API.",
        )

    def handle(self, *args, **options):
        try:
            if options["file"]:
                import json

                payload = json.loads(Path(options["file"]).read_text(encoding="utf-8"))
            else:
                payload = services.fetch_catalog()
            result = services.sync_payload(payload)
        except services.GatewayError as exc:
            raise CommandError(str(exc)) from exc

        self.stdout.write(
            self.style.SUCCESS(
                f"Synced {result['total']} models "
                f"({result['created']} new, {result['updated']} updated, "
                f"{result['removed']} removed, {result['skipped']} skipped)."
            )
        )
