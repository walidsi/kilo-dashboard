#!/usr/bin/env python
import sys

from app import application  # Initializes Django before management commands.
from django.core.management import execute_from_command_line

if __name__ == "__main__":
    execute_from_command_line(sys.argv)
