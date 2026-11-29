import type { EncodedObject, Link, ValueMap } from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import type { Mapping } from "./collection.ts";
import { errorOf } from "./result.ts";

/** What a mapping gave of one blob. Where it threw, none of the rows it gave before are held. */
export type StepOutcome<F extends ValueMap> =
  | { readonly rows: readonly EncodedObject<F>[] }
  | { readonly error: string };

export async function stepOutcomeOf<F extends ValueMap>(
  mapping: Mapping<F>,
  blob: BlobWithClosure,
): Promise<StepOutcome<F>> {
  const rows: EncodedObject<F>[] = [];
  try {
    for await (const row of mapping.rowsOf(blob)) rows.push(row);
  } catch (thrown) {
    return { error: errorOf(thrown) };
  }
  return { rows };
}

/**
 * - What a mapping gives of a blob depends on the blob and its closure alone, so an outcome kept
 *   holds wherever the blob is read: of a store as it was at any listing, and of the members of a
 *   collection object.
 * - An outcome with no rows is kept as any other: a blob with no outcome is one the mapping has not
 *   read.
 * - Each outcome holds by itself, so what is kept may lose any of them, and the mapping reads those
 *   blobs again.
 * - The outcomes of a mapping are kept for as long as it is, so a program makes each uniform
 *   collection once and keeps it.
 */
export class KeptSteps {
  readonly #outcomesByMapping = new WeakMap<object, Map<Link<unknown>, unknown>>();

  outcomeOf<F extends ValueMap>(mapping: Mapping<F>, input: Link<unknown>): StepOutcome<F> | undefined {
    // The outcomes kept under a mapping are those it gave.
    return this.#outcomesByMapping.get(mapping)?.get(input) as StepOutcome<F> | undefined;
  }

  keep<F extends ValueMap>(mapping: Mapping<F>, input: Link<unknown>, outcome: StepOutcome<F>): void {
    const outcomes = this.#outcomesByMapping.get(mapping) ?? new Map<Link<unknown>, unknown>();
    outcomes.set(input, outcome);
    this.#outcomesByMapping.set(mapping, outcomes);
  }
}
