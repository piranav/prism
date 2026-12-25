"""Prism configuration for the pinned agents-from-scratch email assistant."""

import os

from harness import DEFAULT_EFFORT, print_full_budget, register

register(effort=os.environ.get("PRISM_EMAIL_EFFORT", DEFAULT_EFFORT))
print_full_budget()
