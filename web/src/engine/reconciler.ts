/**
 * Backward-compatible facade re-exporting pure domain logic (web/src/domain/)
 * and I/O adapters (web/src/adapters/).
 *
 * Decomposed from the legacy 3,109-line monolith in Phase 1 PR 2.
 */

export * from "../domain";
export * from "../adapters";
