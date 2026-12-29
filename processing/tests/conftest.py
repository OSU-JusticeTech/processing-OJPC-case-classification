"""Makes the package under test importable.

Every test module used to carry its own three-line sys.path block, which broke
as soon as tests were grouped into subdirectories. Doing it once here keeps the
path math in a single place and independent of how deep a test file sits.
"""

from __future__ import annotations

import sys
from pathlib import Path

SRC_DIR = Path(__file__).resolve().parent.parent / "src"
if str(SRC_DIR) not in sys.path:
    sys.path.insert(0, str(SRC_DIR))


# --- the live canary ----------------------------------------------------
#
# One test talks to courtclerk.org for real. It is the only check that can
# notice the Clerk changing its markup, and it is also the only one that
# fails when their site is merely down, so it must never gate a merge. It
# runs when OJPC_LIVE_CANARY=1 is set, which the scheduled workflow does
# and nothing else does.

import os

import pytest


def pytest_configure(config):
    config.addinivalue_line(
        "markers",
        "live: talks to the real Clerk site; skipped unless OJPC_LIVE_CANARY=1",
    )


def pytest_collection_modifyitems(config, items):
    if os.environ.get("OJPC_LIVE_CANARY") == "1":
        return
    skip = pytest.mark.skip(reason="live Clerk check; set OJPC_LIVE_CANARY=1 to run")
    for item in items:
        if "live" in item.keywords:
            item.add_marker(skip)


@pytest.fixture(autouse=True)
def _fresh_clerk_turn():
    """The gap between Clerk requests is process-wide, so tests share it."""
    from scraper.hamilton_clerk import _CLERK_TURN

    _CLERK_TURN.reset()
    yield
