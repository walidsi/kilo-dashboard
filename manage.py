import sys

from django.core.management import execute_from_command_line

if __name__ == "__main__":
    arguments = sys.argv.copy()
    if not any(arg == "--settings" or arg.startswith("--settings=") for arg in arguments[1:]):
        arguments.append("--settings=catalog.settings")
    execute_from_command_line(arguments)
