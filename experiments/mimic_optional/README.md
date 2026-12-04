# Optional MIMIC-IV External Validation Scripts

These scripts are isolated from the core `conmed_engine/` and `web/` application so that the main repository remains **100% self-contained, zero-PHI, and runnable without PhysioNet data archives**.

- `mimic_iv_adapter.py`: Patient-group and temporal split utilities plus local MIMIC-IV v3.1 CSV schema converter.
- `run_mimic_external_validation.py`: Offline DUA-compliant streaming validation script against local MIMIC-IV / Athena archives (not stored in this repository).

See `docs/EXPERIMENTAL_VALIDATION_REPORT.md` for archived validation methodology and results.
