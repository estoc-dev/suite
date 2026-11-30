import {
  decodeObject,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  type Schema,
  schemaOf,
  type ValueMap,
} from "@estoc/object";
import { array, link, schema, string } from "@estoc/schema";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import type { KeptOutcomes } from "./kept-outcomes.ts";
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

/** In the order the mapping gave them. */
const rowsGivenSchema = schema("Rows Given", { rows: array(link()) });
const stepFailedSchema = schema("Step Failed", { error: string() });

/**
 * - What a mapping gives of a blob depends on the blob and its closure alone, so an outcome kept
 *   holds wherever the blob is read: of a store as it was at any listing, and of the members of a
 *   collection object.
 * - An outcome is kept under the link of the definition of the mapping, so it is that of every
 *   mapping of that definition, however many were made.
 * - An outcome with no rows is kept as any other: a blob with no outcome is one the mapping has not
 *   read.
 * - A row is kept as its bytes alone. What it links to is in the closure of the blob it was given
 *   of, and its schema is the one that whoever reads it gives.
 */
export class KeptSteps {
  readonly #outcomes: KeptOutcomes;

  constructor(outcomes: KeptOutcomes) {
    this.#outcomes = outcomes;
  }

  /** `rowSchema` is that of the rows that `mapping` gives. */
  async outcomeOf<F extends ValueMap>(
    { definition }: Mapping<F>,
    input: Link<unknown>,
    rowSchema: Schema<F>,
  ): Promise<StepOutcome<F> | undefined> {
    const bytes = await this.#outcomes.outcomeOf(definition.link, input);
    if (bytes === undefined) return undefined;
    if (schemaOf(bytes) === stepFailedSchema.link) return { error: decodeObject(bytes, stepFailedSchema).data.error };
    const rows: EncodedObject<F>[] = [];
    for (const { link } of decodeObject(bytes, rowsGivenSchema).data.rows) {
      const rowBytes = await this.#outcomes.rowAt(link);
      if (rowBytes === undefined) return undefined;
      const row = decodeObject(rowBytes, rowSchema);
      if (row.link !== link) throw new Error(`the row kept under ${link} is another blob`);
      rows.push(row);
    }
    return { rows };
  }

  async keep<F extends ValueMap>(
    { definition }: Mapping<F>,
    input: Link<unknown>,
    outcome: StepOutcome<F>,
  ): Promise<void> {
    if ("error" in outcome) {
      const { bytes } = encodeObject(stepFailedSchema, { error: outcome.error });
      return this.#outcomes.keep(definition.link, input, bytes, new Map());
    }
    const { bytes } = encodeObject(rowsGivenSchema, { rows: outcome.rows.map(({ link }) => new LinkValue(link)) });
    const rows = new Map(outcome.rows.map((row): [Link<unknown>, Uint8Array] => [row.link, row.bytes]));
    return this.#outcomes.keep(definition.link, input, bytes, rows);
  }
}
