import {
  type EncodedObject,
  encodeObject,
  type Link,
  linksIn,
  type Reader,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import type { BlobWithClosure } from "./blob-with-closure.ts";
import { requireFieldIn } from "./row-fields.ts";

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
 * - must: a queryable keeps the set of rows that `rowsOf` gave of a blob under `name` and `rows`, and no
 *   rows of a blob it threw on, and takes a function of that name and rows to give the same set of that
 *   blob each time. Nothing checks that it does, so give another name to a function that would give
 *   another set of some blob with the same `rows`, as by throwing where the other gave rows or after a
 *   change to what it calls.
 */
export class NamedFunction<F extends ValueMap> {
  readonly name: FunctionName;
  readonly label: string;
  readonly rows: SchemaObject<F>;
  readonly #rowsOf: RowsOfBlob<F>;

  // why: what `rowsOf` gives is held to `rows` here, and nowhere after, since a queryable holds functions
  // of any rows together.
  constructor(name: FunctionName, label: string, rows: SchemaObject<F>, rowsOf: RowsOfBlob<NoInfer<F>>) {
    requireFieldIn(rows);
    this.name = name;
    this.label = label;
    this.rows = rows;
    this.#rowsOf = rowsOf;
  }

  async *rowsOfBlob(blob: BlobWithClosure): AsyncIterable<EncodedObject<F>> {
    // why: called apart from `this`, so the function is given a blob and a reader and no receiver.
    const rowsOf = this.#rowsOf;
    for await (const row of rowsOf({ link: blob.link, bytes: blob.bytes }, blob.reader)) {
      const object = encodeObject(this.rows, row);
      for (const linked of linksIn(object.data))
        if (!blob.closure.has(linked))
          throw new Error(`a row of ${blob.link} links to ${linked}, which is not in its closure`);
      yield object;
    }
  }
}

export class FunctionTable {
  readonly #functions = new Map<FunctionName, NamedFunction<ValueMap>>();

  constructor(functions: Iterable<NamedFunction<ValueMap>>) {
    for (const namedFunction of functions) {
      const other = this.#functions.get(namedFunction.name);
      if (other !== undefined)
        throw new Error(`${other.label} and ${namedFunction.label} are both named ${namedFunction.name}`);
      this.#functions.set(namedFunction.name, namedFunction);
    }
  }

  functionNamed<F extends ValueMap>(name: FunctionName, rows: SchemaObject<F>): NamedFunction<F> {
    const namedFunction = this.#functions.get(name);
    if (namedFunction?.rows.link !== rows.link)
      throw new Error(
        `rows of ${rows.title} are given by the function named ${name}, and the table of functions holds none`,
      );
    // why: two schemas of one link are one schema, which the compiler cannot tell.
    return namedFunction as NamedFunction<F>;
  }
}
