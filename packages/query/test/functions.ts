import {
  type Closure,
  type DataObject,
  type DataOf,
  type Reader,
  readObjectFitting,
  type SchemaObject,
  type TaggedObject,
} from "@estoc/object";
import { type Blobs, FunctionTable, NamedFunction, type Rows } from "../src/index.ts";

const madeFunctions: NamedFunction<SchemaObject>[] = [];

/** why: each function is given a name of its own, so that none is taken to give what another gave. */
export function functionGiving<R extends SchemaObject>(
  rows: R,
  rowsOf: (closure: Closure<TaggedObject>) => Iterable<NoInfer<DataOf<R>>> | AsyncIterable<NoInfer<DataOf<R>>>,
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
  rows: (object: DataObject<S>, reader: Reader) => Iterable<NoInfer<DataOf<R>>> | AsyncIterable<NoInfer<DataOf<R>>>,
): NamedFunction<R> {
  return functionGiving(rowSchema, async function* (closure) {
    const object = await readObjectFitting(closure, closure.root.link, objectSchema);
    if (object !== undefined) yield* rows(object, closure);
  });
}

export function rowsOverObjects<S extends SchemaObject, R extends SchemaObject>(
  blobs: Blobs,
  objectSchema: S,
  rowSchema: R,
  rows: (object: DataObject<S>, reader: Reader) => Iterable<NoInfer<DataOf<R>>> | AsyncIterable<NoInfer<DataOf<R>>>,
): Rows<R> {
  return blobs.rowsOfFunction(functionOverObjects(objectSchema, rowSchema, rows));
}
