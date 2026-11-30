import {
  type EncodedObject,
  type Link,
  type Reader,
  readObjectFitting,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import {
  type Collection,
  failureSchema,
  type Index,
  indexOver,
  recordedStatements,
  type Store,
  type UniformCollection,
} from "../src/index.ts";

export const heldLinksIn = async (store: Store): Promise<Link<unknown>[]> => (await store.snapshot()).members();

export const recordedStatementsIn = async (store: Store): Promise<Link<unknown>[]> =>
  recordedStatements.boundTo(await store.snapshot()).members();

export interface Failure {
  readonly input: Link<unknown>;
  readonly error: string;
}

export async function failuresOf<F extends ValueMap>(rows: UniformCollection<F>): Promise<Failure[]> {
  const failures: Failure[] = [];
  for await (const { data } of rows.results.rowsOf(failureSchema))
    failures.push({ input: data.input.link, error: data.error });
  return failures;
}

let indexCount = 0;

/** Each index is given under a name of its own, so that none is taken to give what another gave. */
export function indexOverObjects<S extends ValueMap, F extends ValueMap>(
  collection: Collection,
  objectSchema: Schema<S>,
  rowSchema: Schema<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  indexCount += 1;
  return indexOver(collection, rowSchema, `index ${indexCount}`, async function* ({ link }, reader) {
    const object = await readObjectFitting(reader, link, objectSchema);
    if (object !== undefined) yield* rows(object, reader);
  });
}

export function indexOverRows<S extends ValueMap, F extends ValueMap>(
  collection: UniformCollection<S>,
  rowSchema: Schema<F>,
  rows: (row: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  return indexOverObjects(collection, collection.rowSchema, rowSchema, rows);
}
