import {
  type Bytes,
  type Closure,
  type Reader,
  readObjectFitting,
  type SchemaObject,
  type TypedObject,
  type UntypedObject,
  type ValueMap,
} from "@estoc/object";
import { type Collection, FunctionTable, NamedFunction, type Rows } from "../src/index.ts";

const madeFunctions: NamedFunction<ValueMap>[] = [];

/** why: each function is given a name of its own, so that none is taken to give what another gave. */
export function functionGiving<F extends ValueMap>(
  rows: SchemaObject<F>,
  rowsOf: (closure: Closure<UntypedObject>) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): NamedFunction<F> {
  const named = new NamedFunction(crypto.randomUUID(), `function ${madeFunctions.length}`, rows, rowsOf);
  madeFunctions.push(named);
  return named;
}

/** must: make the functions with `functionGiving` before calling this, as the table holds only those made so far. */
export const functionsMade = (): FunctionTable => new FunctionTable(madeFunctions);

export function functionOverObjects<S extends ValueMap, F extends ValueMap>(
  objectSchema: SchemaObject<S>,
  rowSchema: SchemaObject<F>,
  rows: (object: TypedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): NamedFunction<F> {
  return functionGiving(rowSchema, async function* (closure) {
    const object = await readObjectFitting(closure, closure.root.link, objectSchema);
    if (object !== undefined) yield* rows(object, closure);
  });
}

export function rowsOverObjects<S extends ValueMap, F extends ValueMap>(
  links: Collection<Bytes<unknown>>,
  objectSchema: SchemaObject<S>,
  rowSchema: SchemaObject<F>,
  rows: (object: TypedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Rows<F> {
  return links.rowsOfFunction(functionOverObjects(objectSchema, rowSchema, rows));
}
