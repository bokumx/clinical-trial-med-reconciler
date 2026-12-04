"""
Backward-compatible facade delegating temporal reconciliation to zero-dependency conmed_engine.
"""

from __future__ import annotations

import os
import sys

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from conmed_engine.reconciliation import reconcile_orders  # noqa: E402
from conmed_engine.terminology import INPATIENT_SETTINGS, SETTING_PRIORITY  # noqa: E402

__all__ = ["INPATIENT_SETTINGS", "SETTING_PRIORITY", "reconcile_orders"]
