import type { Link } from "@estoc/object";

/**
 * - An outcome is what a mapping gave of an input, in bytes that the store wrote and reads: `mapping`
 *   is the link of the definition of the mapping, and `input` that of the blob it read.
 * - What a mapping gives of a blob depends on the blob and its closure alone, so what is kept holds
 *   with any store, and several may keep to the same one.
 * - Any of what is kept may be lost. A store reads again what it finds no outcome for, and takes an
 *   outcome as not kept where a row of it is not.
 * - A store takes an outcome given here as what the mapping gave, with nothing to check it against,
 *   so what keeps them is trusted as the backend of the store is.
 */
export interface KeptOutcomes {
  outcomeOf(mapping: Link<unknown>, input: Link<unknown>): Promise<Uint8Array | undefined>;
  rowAt(link: Link<unknown>): Promise<Uint8Array | undefined>;
  /** `rows` are the rows that `outcome` links to. It takes the place of what was kept for `mapping` and `input`. */
  keep(
    mapping: Link<unknown>,
    input: Link<unknown>,
    outcome: Uint8Array,
    rows: ReadonlyMap<Link<unknown>, Uint8Array>,
  ): Promise<void>;
}
