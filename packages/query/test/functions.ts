import {
  type Bytes,
  type EncodedObject,
  type Reader,
  readObjectFitting,
  type Schema,
  type SchemaObject,
  type ValueMap,
} from "@estoc/object";
import { FunctionTable, type LinkData, NamedFunction, type Rows } from "../src/index.ts";

const madeFunctions: NamedFunction<ValueMap>[] = [];

/** why: each function is given a name of its own, so that none is taken to give what another gave. */
export function functionGiving<F extends ValueMap>(
  rows: SchemaObject<F>,
  rowsOf: (
    blob: Pick<Bytes<unknown>, "link" | "bytes">,
    reader: Reader,
  ) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): NamedFunction<F> {
  const named = new NamedFunction(crypto.randomUUID(), `function ${madeFunctions.length}`, rows, rowsOf);
  madeFunctions.push(named);
  return named;
}

/** must: make the functions with `functionGiving` before calling this, as the table holds only those made so far. */
export const functionsMade = (): FunctionTable => new FunctionTable(madeFunctions);

export function functionOverObjects<S extends ValueMap, F extends ValueMap>(
  objectSchema: Schema<S>,
  rowSchema: SchemaObject<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): NamedFunction<F> {
  return functionGiving(rowSchema, async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, objectSchema);
    if (object !== undefined) yield* rows(object, reader);
  });
}

export function rowsOverObjects<S extends ValueMap, F extends ValueMap>(
  links: Rows<LinkData>,
  objectSchema: Schema<S>,
  rowSchema: SchemaObject<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Rows<F> {
  return links.rowsOfFunction(functionOverObjects(objectSchema, rowSchema, rows));
}
