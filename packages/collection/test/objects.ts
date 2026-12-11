import {
  type EncodedObject,
  type Link,
  type Reader,
  readObjectFitting,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import type { LinkData, Rows } from "@estoc/query";
import {
  type Collection,
  type CollectionQueryable,
  FunctionTable,
  failureSchema,
  type HeldBlob,
  heldBlobs,
  type Index,
  NamedFunction,
  recordedStatements,
  type Source,
  type UniformCollection,
} from "../src/index.ts";

export const heldLinksIn = async (queryable: CollectionQueryable): Promise<Link<unknown>[]> =>
  queryable.sourceAt(await queryable.store.snapshot()).membersOf(heldBlobs);

export const recordedStatementsIn = async (queryable: CollectionQueryable): Promise<Link<unknown>[]> =>
  queryable.sourceAt(await queryable.store.snapshot()).membersOf(recordedStatements);

export interface Failure {
  readonly input: Link<unknown>;
  readonly error: string;
}

export async function failuresOf<F extends ValueMap>(source: Source, rows: UniformCollection<F>): Promise<Failure[]> {
  const failures: Failure[] = [];
  for (const { data } of await source.rowsOf(rows.results.rowsOf(failureSchema)))
    failures.push({ input: data.input.link, error: data.error });
  return failures;
}

const madeFunctions: NamedFunction<ValueMap>[] = [];

/** why: each function is given a name of its own, so that none is taken to give what another gave. */
export function functionGiving<F extends ValueMap>(
  rows: Schema<F>,
  rowsOf: (blob: HeldBlob, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): NamedFunction<F> {
  const named = new NamedFunction(crypto.randomUUID(), `function ${madeFunctions.length}`, rows, rowsOf);
  madeFunctions.push(named);
  return named;
}

/** must: make the functions with `functionGiving` before calling this, as the table holds only those made so far. */
export const functionsMade = (): FunctionTable => new FunctionTable(madeFunctions);

export function functionOverObjects<S extends ValueMap, F extends ValueMap>(
  objectSchema: Schema<S>,
  rowSchema: Schema<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): NamedFunction<F> {
  return functionGiving(rowSchema, async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, objectSchema);
    if (object !== undefined) yield* rows(object, reader);
  });
}

export function indexOverObjects<S extends ValueMap, F extends ValueMap>(
  collection: Collection,
  objectSchema: Schema<S>,
  rowSchema: Schema<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  return collection.rowsOfFunction(functionOverObjects(objectSchema, rowSchema, rows));
}

export function indexOverRows<S extends ValueMap, F extends ValueMap>(
  collection: UniformCollection<S>,
  rowSchema: Schema<F>,
  rows: (row: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  return indexOverObjects(collection, collection.rowSchema, rowSchema, rows);
}

export function rowsOverObjects<S extends ValueMap, F extends ValueMap>(
  links: Rows<LinkData>,
  objectSchema: Schema<S>,
  rowSchema: Schema<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Rows<F> {
  return links.rowsOfFunction(functionOverObjects(objectSchema, rowSchema, rows));
}
