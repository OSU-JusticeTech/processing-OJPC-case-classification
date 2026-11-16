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
