import {
  type Closure,
  DataObject,
  type DataOf,
  encodeObject,
  type Link,
  linksIn,
  type SchemaObject,
  TaggedObject,
} from "@estoc/object";
import type { Grouping } from "./groups.ts";
import type { Query } from "./queries.ts";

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

  async *rowsOfClosure(closure: Closure): AsyncIterable<DataObject<S>> {
    // why: called apart from `this`, so the function is given the object and no receiver.
    const rowsOf = this.#rowsOf;
    for await (const row of rowsOf(closure.root)) {
      const object = encodeObject(this.rows, row);
      for (const linked of linksIn(object.data))
        if (!closure.blobs.has(linked))
          throw new Error(`a row of ${closure.root.link} links to ${linked}, which is not in its closure`);
      // why: read of the closure and not of what the function made its references of, as the closure holds each
      // blob that the row links to, whatever a reference to one reads.
      yield new DataObject(new TaggedObject(object, closure), this.rows);
    }
  }

  /**
   * why: an object that the function throws on gives no rows, and the others are read, since anyone can
   * send an object that a function fails on.
   */
  async rowsGivenOf(closure: Closure): Promise<DataObject<S>[]> {
    const rows: DataObject<S>[] = [];
    try {
      for await (const row of this.rowsOfClosure(closure)) rows.push(row);
    } catch {
      return [];
    }
    return rows;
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

/**
 * why: asked of what a query is declared of, before any of it is read, so a function that the table does not hold is
 * refused whatever members there are to give it.
 */
export function requireFunctionsHeld(query: Query, functions: FunctionTable): void {
  const visited = new Set<Link<unknown>>();
  const visit = ({ node }: Query | Grouping): void => {
    if (visited.has(node.object.link)) return;
    visited.add(node.object.link);
    if (node.of === "rowsOfFunction") functions.functionNamed(node.name, node.rowSchema);
    node.dependencies.forEach(visit);
  };
  visit(query);
}
