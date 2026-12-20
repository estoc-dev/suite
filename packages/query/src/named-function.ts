import {
  type Closure,
  type DataObject,
  type DataOf,
  encodeObject,
  linksIn,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";

/** must: pick the name at random where the function is written, as `crypto.randomUUID()` gives one. */
export type FunctionName = `${string}-${string}-${string}-${string}-${string}`;

type RowsOfObject<S extends SchemaObject> = (object: TaggedObject) => Iterable<DataOf<S>> | AsyncIterable<DataOf<S>>;

/**
 * - must: the rows depend on the closure alone, as the rows of an object are kept for wherever it is
 *   read. What depends on what else is written, such as whether something replaced an object, is
 *   worked out from the rows when they are read.
 * - must: a queryable keeps the set of rows that `rowsOf` gave of an object under `name` and `rows`, and
 *   no rows of an object it threw on, and takes a function of that name and rows to give the same set of
 *   that object each time. Nothing checks that it does, so give another name to a function that would
 *   give another set of some object with the same `rows`, as by throwing where the other gave rows or
 *   after a change to what it calls.
 */
export class NamedFunction<S extends SchemaObject> {
  readonly name: FunctionName;
  readonly label: string;
  readonly rows: S;
  readonly #rowsOf: RowsOfObject<S>;

  // why: what `rowsOf` gives is held to `rows` here, and nowhere after, since a queryable holds functions
  // of any rows together.
  constructor(name: FunctionName, label: string, rows: S, rowsOf: RowsOfObject<NoInfer<S>>) {
    this.name = name;
    this.label = label;
    this.rows = rows;
    this.#rowsOf = rowsOf;
  }

  async *rowsOfClosure(closure: Closure<TaggedObject>): AsyncIterable<DataObject<S>> {
    // why: called apart from `this`, so the function is given the object and no receiver.
    const rowsOf = this.#rowsOf;
    // why: the object reads of its closure and not of what the root was read of, so the function reads nothing else.
    for await (const row of rowsOf(new TaggedObject(closure.root, closure))) {
      const object = encodeObject(this.rows, row);
      for (const linked of linksIn(object.data))
        if (!closure.blobs.has(linked))
          throw new Error(`a row of ${closure.root.link} links to ${linked}, which is not in its closure`);
      yield object;
    }
  }
}

export class FunctionTable {
  readonly #functions = new Map<string, NamedFunction<SchemaObject>>();

  constructor(functions: Iterable<NamedFunction<SchemaObject>>) {
    for (const namedFunction of functions) {
      const other = this.#functions.get(namedFunction.name);
      if (other !== undefined)
        throw new Error(`${other.label} and ${namedFunction.label} are both named ${namedFunction.name}`);
      this.#functions.set(namedFunction.name, namedFunction);
    }
  }

  functionNamed<S extends SchemaObject>(name: string, rows: S): NamedFunction<S> {
    const namedFunction = this.#functions.get(name);
    if (namedFunction?.rows.link !== rows.link)
      throw new Error(
        `rows of ${rows.title} are given by the function named ${name}, and the table of functions holds none`,
      );
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: two schemas of one link are one schema, which the compiler cannot tell.
    return namedFunction as NamedFunction<S>;
  }
}
