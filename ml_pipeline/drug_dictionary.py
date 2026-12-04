"""
Backward-compatible facade delegating to the zero-dependency conmed_engine package.

Preserves legacy 2-tuple parse_dose(dose_str) -> (value, unit) for existing ml_pipeline callers,
while conmed_engine.parse_dose() returns the full 5-field dictionary matching TypeScript parseDose().
"""

from __future__ import annotations

import json
import os
import sys

_REPO_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
if _REPO_ROOT not in sys.path:
    sys.path.insert(0, _REPO_ROOT)

from conmed_engine.parsers import parse_dose as parse_dose_detailed  # noqa: E402
from conmed_engine.parsers import parse_frequency  # noqa: E402
from conmed_engine.terminology import (  # noqa: E402
    DRUG_CATALOG,
    FREQ_TO_DAILY,
    LEXICON_AND_CT,
    standardize_drug,
)


def parse_dose(dose_str: str) -> tuple[float | None, str]:
    """Legacy 2-tuple wrapper around conmed_engine.parsers.parse_dose (5-field dict)."""
    d = parse_dose_detailed(dose_str)
    return d["value"], d["unit"]


def export_dictionary_json(output_path: str) -> None:
    """Export flat drug dictionary JSON from shared SSOT for legacy frontend compatibility."""
    os.makedirs(os.path.dirname(output_path), exist_ok=True)
    with open(output_path, "w", encoding="utf-8", newline="\n") as f:
        json.dump(DRUG_CATALOG, f, ensure_ascii=False, indent=2)
        f.write("\n")


__all__ = [
    "DRUG_CATALOG",
    "FREQ_TO_DAILY",
    "LEXICON_AND_CT",
    "export_dictionary_json",
    "parse_dose",
    "parse_dose_detailed",
    "parse_frequency",
    "standardize_drug",
]

if __name__ == "__main__":
    out = os.path.join(_REPO_ROOT, "web", "src", "data", "drugDictionary.json")
    export_dictionary_json(out)
    print(f"Exported {len(DRUG_CATALOG)} standardized drug entries from shared/ SSOT to {out}")
