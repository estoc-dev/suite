import {
  type EncodedObject,
  type Link,
  type Reader,
  readObjectNaming,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import {
  type Collection,
  failureSchema,
  type Index,
  indexOver,
  type Scannable,
  type UniformCollection,
} from "../src/index.ts";

export interface Failure {
  readonly input: Link<unknown>;
  readonly error: string;
}

/** The failures among the results of `collection`, and none of what it reads. */
export async function failuresOf<F extends ValueMap>(
  scannable: Scannable,
  collection: UniformCollection<F>,
): Promise<Failure[]> {
  const failures: Failure[] = [];
  for await (const { data } of await scannable.scan(collection.results.rowsOf(failureSchema)))
    failures.push({ input: data.input.link, error: data.error });
  return failures;
}

/** The rows that `rows` gives of each object that names `objectSchema` among the blobs of `collection`. */
export function indexOverObjects<S extends ValueMap, F extends ValueMap>(
  collection: Collection,
  objectSchema: Schema<S>,
  rowSchema: Schema<F>,
  rows: (object: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  return indexOver(collection, rowSchema, async function* ({ link }, reader) {
    const object = await readObjectNaming(reader, link, objectSchema);
    if (object !== undefined) yield* rows(object, reader);
  });
}

/** The rows that `rows` gives of each row of `collection`. */
export function indexOverRows<S extends ValueMap, F extends ValueMap>(
  collection: UniformCollection<S>,
  rowSchema: Schema<F>,
  rows: (row: EncodedObject<S>, reader: Reader) => Iterable<NoInfer<F>> | AsyncIterable<NoInfer<F>>,
): Index<F> {
  return indexOverObjects(collection, collection.rowSchema, rowSchema, rows);
}
