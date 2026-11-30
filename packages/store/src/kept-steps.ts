import type { EncodedObject, Link, ValueMap } from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import type { Mapping } from "./mapping.ts";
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
 * - An outcome is kept under the link of the definition of the mapping, so it is that of every
 *   mapping of that definition, however many were made.
 * - An outcome with no rows is kept as any other: a blob with no outcome is one the mapping has not
 *   read.
 * - Each outcome holds by itself, so what is kept may lose any of them, and the mapping reads those
 *   blobs again.
 */
export class KeptSteps {
  readonly #outcomesByDefinition = new Map<Link<unknown>, Map<Link<unknown>, unknown>>();

  outcomeOf<F extends ValueMap>({ definition }: Mapping<F>, input: Link<unknown>): StepOutcome<F> | undefined {
    // The outcomes kept under a definition are those that a mapping of it gave.
    return this.#outcomesByDefinition.get(definition.link)?.get(input) as StepOutcome<F> | undefined;
  }

  keep<F extends ValueMap>({ definition }: Mapping<F>, input: Link<unknown>, outcome: StepOutcome<F>): void {
    const outcomes = this.#outcomesByDefinition.get(definition.link) ?? new Map<Link<unknown>, unknown>();
    outcomes.set(input, outcome);
    this.#outcomesByDefinition.set(definition.link, outcomes);
  }
}
