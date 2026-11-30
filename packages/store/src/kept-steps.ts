import {
  decodeObjectAt,
  type EncodedObject,
  type Link,
  LinkValue,
  ObjectValue,
  objectFormat,
  type Value,
  type ValueMap,
} from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import type { Mapping } from "./mapping.ts";
import {
  errorOf,
  type FailureData,
  failureOf,
  failureSchema,
  type SuccessData,
  successOf,
  successSchema,
} from "./result.ts";
import type { FieldValue, SqliteBackend } from "./sqlite-backend.ts";

interface GivenRow<F extends ValueMap> {
  readonly row: EncodedObject<F>;
  readonly success: EncodedObject<SuccessData>;
}

/** What a mapping gave of one blob. Where it threw, none of the rows it gave before are held. */
export type StepOutcome<F extends ValueMap> =
  | { readonly rows: readonly GivenRow<F>[] }
  | { readonly failure: EncodedObject<FailureData> };

export async function stepOutcomeOf<F extends ValueMap>(
  mapping: Mapping<F>,
  blob: BlobWithClosure,
): Promise<StepOutcome<F>> {
  const rows: GivenRow<F>[] = [];
  try {
    for await (const row of mapping.rowsOf(blob)) rows.push({ row, success: successOf(blob.link, row.link) });
  } catch (thrown) {
    return { failure: failureOf(blob.link, errorOf(thrown)) };
  }
  return { rows };
}

function valuesByFieldOf({ schema, data }: EncodedObject): ReadonlyMap<string, FieldValue> {
  const fieldValueOf = (field: string, value: Value): FieldValue => {
    if (typeof value === "number" || typeof value === "string") return value;
    // The string that a blob is kept under, for a statement to join the two.
    if (value instanceof LinkValue) return value.link;
    // The object format writes objects, not a value on its own, so the bytes are those of the row
    // that would hold the value in that field alone.
    return objectFormat.encode(new ObjectValue(schema.link, { [field]: value }));
  };
  return new Map(Object.entries<Value>(data).map(([field, value]) => [field, fieldValueOf(field, value)]));
}

/**
 * - What a mapping gives of a blob depends on the blob and its closure alone, so an outcome kept
 *   holds wherever the blob is read: of a store as it was at any listing, and of the members of a
 *   collection object.
 * - An outcome is kept under the link of the definition of the mapping, so it is that of every
 *   mapping of that definition, however many were made.
 * - An outcome with no rows is kept as any other: a blob with no outcome is taken as one the
 *   mapping has not read.
 * - A row is kept as its bytes, with the value of each field at its top: a number or a string as
 *   it is, a link as its string, and any other as bytes. What it links to is in the closure of the
 *   blob it was given of, and its schema is that of the mapping it is read for.
 * - The results are kept with the outcome they tell of.
 */
export class KeptSteps {
  readonly #backend: SqliteBackend;

  constructor(backend: SqliteBackend) {
    this.#backend = backend;
  }

  async outcomeOf<F extends ValueMap>(
    { definition, rowSchema }: Mapping<F>,
    input: Link<unknown>,
  ): Promise<StepOutcome<F> | undefined> {
    const kept = await this.#backend.outcomeOf(definition.link, input);
    if (kept === undefined) return undefined;
    if ("failure" in kept) return { failure: decodeObjectAt(kept.failure.link, kept.failure.bytes, failureSchema) };
    return {
      rows: kept.rows.map(({ row, success }) => ({
        row: decodeObjectAt(row.link, row.bytes, rowSchema),
        success: decodeObjectAt(success.link, success.bytes, successSchema),
      })),
    };
  }

  async keep<F extends ValueMap>(
    { definition }: Mapping<F>,
    input: Link<unknown>,
    outcome: StepOutcome<F>,
  ): Promise<void> {
    if ("failure" in outcome) return this.#backend.keep(definition.link, input, outcome);
    const rows = outcome.rows.map(({ row, success }) => ({ row, success, valuesByField: valuesByFieldOf(row) }));
    return this.#backend.keep(definition.link, input, { rows });
  }
}
