import type { Link, Reader, Schema, ValueMap } from "@estoc/object";

export interface HeldBlob {
  readonly link: Link<unknown>;
  readonly bytes: Uint8Array;
}

/** must: pick the name at random where the function is written, as `crypto.randomUUID()` gives one. */
export type FunctionName = `${string}-${string}-${string}-${string}-${string}`;

type RowsOfBlob<F extends ValueMap> = (blob: HeldBlob, reader: Reader) => Iterable<F> | AsyncIterable<F>;

/**
 * - must: the rows depend on the closure of the blob alone, as the rows of a blob are kept for
 *   wherever it is read. What depends on what else is written, such as whether something replaced
 *   an object, is worked out from the rows when they are read.
 * - must: a queryable keeps what `rowsOf` did with a blob under `name` and `rows`, and a function of
 *   that name is taken to do the same with that blob each time. Nothing checks that it does, so give
 *   another name to a function that would give other rows of some blob or the same in another order,
 *   throw where the other gave rows, or throw with another message, as after a change to what it calls.
 */
export class NamedFunction<F extends ValueMap> {
  readonly name: FunctionName;
  readonly label: string;
  readonly rows: Schema<F>;
  readonly #rowsOf: RowsOfBlob<F>;

  // why: what `rowsOf` gives is held to `rows` here, and nowhere after, since a queryable holds functions
  // of any rows together.
  constructor(name: FunctionName, label: string, rows: Schema<F>, rowsOf: RowsOfBlob<NoInfer<F>>) {
    this.name = name;
    this.label = label;
    this.rows = rows;
    this.#rowsOf = rowsOf;
  }

  /** must: give a reader of the closure of `blob` alone, since nothing here holds the function to read no more. */
  rowsOfBlob(blob: HeldBlob, reader: Reader): Iterable<F> | AsyncIterable<F> {
    // why: called apart from `this`, so the function is given a blob and a reader and no receiver.
    const rowsOf = this.#rowsOf;
    return rowsOf(blob, reader);
  }
}
