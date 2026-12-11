import type { EncodedObject, Link, Reader, Schema, ValueMap } from "@estoc/object";
import { functionOverObjects } from "../../query/test/functions.ts";
import {
  type Collection,
  type CollectionQueryable,
  failureSchema,
  heldBlobs,
  type Index,
  recordedStatements,
  type Source,
  type UniformCollection,
} from "../src/index.ts";

export { functionGiving, functionOverObjects, functionsMade } from "../../query/test/functions.ts";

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
