import { type DataObject, type DataOf, objectFitting, type SchemaObject, type TaggedObject } from "@estoc/object";
import { FunctionTable, NamedFunction, type Query, type RowQuery } from "../src/index.ts";

const madeFunctions: NamedFunction<SchemaObject>[] = [];

/** why: each function is given a name of its own, so that none is taken to give what another gave. */
export function functionGiving<R extends SchemaObject>(
  rows: R,
  rowsOf: (object: TaggedObject) => Iterable<NoInfer<DataOf<R>>> | AsyncIterable<NoInfer<DataOf<R>>>,
): NamedFunction<R> {
  const named = new NamedFunction(crypto.randomUUID(), `function ${madeFunctions.length}`, rows, rowsOf);
  madeFunctions.push(named);
  return named;
}

/** must: make the functions with `functionGiving` before calling this, as the table holds only those made so far. */
export const functionsMade = (): FunctionTable => new FunctionTable(madeFunctions);

export function functionOverObjects<S extends SchemaObject, R extends SchemaObject>(
  objectSchema: S,
  rowSchema: R,
  rows: (object: DataObject<S>) => Iterable<NoInfer<DataOf<R>>> | AsyncIterable<NoInfer<DataOf<R>>>,
): NamedFunction<R> {
  return functionGiving(rowSchema, async function* (tagged) {
    const object = objectFitting(tagged, objectSchema);
    if (object !== undefined) yield* rows(object);
  });
}

export function rowsOverObjects<S extends SchemaObject, R extends SchemaObject>(
  blobs: Query,
  objectSchema: S,
  rowSchema: R,
  rows: (object: DataObject<S>) => Iterable<NoInfer<DataOf<R>>> | AsyncIterable<NoInfer<DataOf<R>>>,
): RowQuery<R> {
  return blobs.rowsOfFunction(functionOverObjects(objectSchema, rowSchema, rows));
}
