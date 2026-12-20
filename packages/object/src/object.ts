import { type CborValue, startsWithTag } from "./cbor.ts";
import { Blob, type Link } from "./link.ts";
import { DecodedObject, objectFormat, readFields } from "./object-format.ts";
import { describeProblems, type Problem } from "./problem.ts";
import type { DataOf, Schema, SchemaObject } from "./schema.ts";
import { heldBlobsIn, ObjectValue, type ValueMap } from "./value.ts";
import { objectTag, UnreadableData } from "./value-encoding.ts";

let fieldsOfObject: (object: TaggedObject) => ValueMap;

/**
 * why: a reader of its own kind, and not exported from this package: an object read from any other reader reads
 * what it links to from that reader, and one held here is given as it is, with what it links to in turn.
 */
export class HeldBlobs implements Reader {
  readonly #blobs: ReadonlyMap<Link<unknown>, Blob>;

  constructor(blobs: Iterable<Blob> = []) {
    this.#blobs = new Map(Array.from(blobs, (blob) => [blob.link, blob]));
  }

  get(link: Link<unknown>): Blob | undefined {
    return this.#blobs.get(link);
  }
}

export class TaggedObject extends Blob {
  declare readonly link: Link<TaggedObject>;
  readonly descriptor: Link<unknown>;
  /**
   * why: every link in the bytes is given, not only those in fields, as a store keeps the closure of an object
   * by them also when it cannot read the data as fields.
   */
  readonly links: readonly Link<unknown>[];
  readonly #decodedObject: DecodedObject;
  readonly #linkedBlobs: Reader;

  /**
   * - must: a CBOR item given here is one that `CborSequence` read, so that each map in it is a `CborMap`.
   * - must: a reader given here holds the closure of the object.
   */
  constructor(source: Blob | CborValue, linkedBlobs?: Reader) {
    const decodedObject =
      source instanceof TaggedObject
        ? source.#decodedObject
        : source instanceof Blob
          ? objectFormat.decode(source.bytes)
          : new DecodedObject(source);
    super(decodedObject.bytes);
    this.#decodedObject = decodedObject;
    this.descriptor = decodedObject.descriptor;
    this.links = decodedObject.links;
    this.#linkedBlobs = linkedBlobs ?? (source instanceof TaggedObject ? source.#linkedBlobs : new HeldBlobs());
  }

  async readLinkedBlob(link: Link<unknown>): Promise<Blob> {
    if (!this.links.includes(link)) throw new Error(`${this.link} does not link to ${link}`);
    const blob = await readBlob(this.#linkedBlobs, link);
    if (this.#linkedBlobs instanceof HeldBlobs)
      return blob instanceof TaggedObject ? blob : (taggedObjectOf(blob) ?? blob);
    return objectReadFrom(this.#linkedBlobs, blob) ?? blob;
  }

  static {
    fieldsOfObject = (object) => readFields(object.#decodedObject);
  }
}

/**
 * why: given to the schemas of this package and not exported from it, so that the data of an object is read as
 * fields by its schema alone.
 */
export function fieldsWrittenTo(schema: Schema, object: TaggedObject): ValueMap {
  if (object.descriptor !== schema.link)
    throw new Error(`the object is written to ${object.descriptor}, not to ${schema.link}`);
  return fieldsOfObject(object);
}

export class MalformedObject {
  readonly blob: Blob;
  readonly reason: string;

  constructor(blob: Blob, reason: string) {
    this.blob = blob;
    this.reason = reason;
  }
}

export class MisfitObject {
  readonly object: TaggedObject;
  readonly schema: Schema;
  readonly data: ValueMap | undefined;
  readonly problems: readonly Problem[];

  constructor(object: TaggedObject, schema: Schema, data: ValueMap | undefined, problems: readonly Problem[]) {
    this.object = object;
    this.schema = schema;
    this.data = data;
    this.problems = problems;
  }

  get reason(): string {
    return describeProblems(this.problems);
  }
}

const reasonOf = (error: unknown): string => (error instanceof Error ? error.message : String(error));

export function misfitOf(
  object: TaggedObject,
  schema: Schema,
  problemsOf: (data: ValueMap) => Iterable<Problem>,
): MisfitObject | undefined {
  let data: ValueMap;
  try {
    data = fieldsWrittenTo(schema, object);
  } catch (error) {
    const problem = error instanceof UnreadableData ? error.problem : { path: [], message: reasonOf(error) };
    return new MisfitObject(object, schema, undefined, [problem]);
  }
  const problems = Array.from(problemsOf(data));
  return problems.length === 0 ? undefined : new MisfitObject(object, schema, data, problems);
}

export const hasObjectTag = (blob: Blob): boolean => startsWithTag(blob.bytes, objectTag);

export function checkObject(blob: Blob): TaggedObject | MalformedObject {
  try {
    return new TaggedObject(blob);
  } catch (error) {
    return new MalformedObject(blob, reasonOf(error));
  }
}

export function taggedObjectOf(blob: Blob): TaggedObject | undefined {
  const object = checkObject(blob);
  return object instanceof TaggedObject ? object : undefined;
}

function objectReadFrom(reader: Reader, blob: Blob): TaggedObject | undefined {
  const object = taggedObjectOf(blob);
  return object && new TaggedObject(object, reader);
}

export class DataObject<S extends SchemaObject = SchemaObject> extends TaggedObject {
  declare readonly link: Link<DataObject<S>>;
  readonly data: DataOf<S>;
  readonly schema: S;

  constructor(object: TaggedObject, schema: S) {
    super(object);
    this.data = schema.validate(fieldsWrittenTo(schema, this));
    this.schema = schema;
  }
}

/** must: what reads from a reader asks `blobAt` or `readBlob`, which refuse a blob that the link does not name. */
export interface Reader {
  get(link: Link<unknown>): Blob | undefined | Promise<Blob | undefined>;
}

export function encodeObject<S extends SchemaObject>(schema: S, data: NoInfer<DataOf<S>>): DataObject<S> {
  const blob = new Blob(objectFormat.encode(new ObjectValue(schema.link, data)));
  return new DataObject(new TaggedObject(blob, new HeldBlobs([schema, ...heldBlobsIn(data)])), schema);
}

export function blobsOf(object: DataObject, partBlobs: Iterable<Blob> = []): Blob[] {
  const blobs = new Map<Link<unknown>, Blob>([object, ...object.schema.blobs].map((blob) => [blob.link, blob]));
  for (const blob of partBlobs) blobs.set(blob.link, blob);
  return [...blobs.values()];
}

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

export async function blobAt(reader: Reader, link: Link<unknown>): Promise<Blob | undefined> {
  const blob = await reader.get(link);
  if (blob !== undefined && blob.link !== link) throw new Error(`the blob given for ${link} is another blob`);
  return blob;
}

export async function readBlob(reader: Reader, link: Link<unknown>): Promise<Blob> {
  const blob = await blobAt(reader, link);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}

/** must: the reader holds the closure of the object, which reads what it links to from the reader. */
export async function readObject<S extends SchemaObject>(
  reader: Reader,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S>> {
  return new DataObject(new TaggedObject(await readBlob(reader, link), reader), schema);
}

/** must: the reader holds the closure of the object, which reads what it links to from the reader. */
export async function readObjectNaming<S extends SchemaObject>(
  reader: Reader,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S> | undefined> {
  const object = objectReadFrom(reader, await readBlob(reader, link));
  return object?.descriptor === schema.link ? new DataObject(object, schema) : undefined;
}

export function objectFitting<S extends SchemaObject>(blob: Blob, schema: S): DataObject<S> | undefined {
  const object = taggedObjectOf(blob);
  if (object === undefined) return undefined;
  const checkedObject = schema.checkObject(object);
  return checkedObject instanceof DataObject ? checkedObject : undefined;
}

/** must: the reader holds the closure of the object, which reads what it links to from the reader. */
export async function readObjectFitting<S extends SchemaObject>(
  reader: Reader,
  link: Link<unknown>,
  schema: S,
): Promise<DataObject<S> | undefined> {
  const blob = await readBlob(reader, link);
  return objectFitting(objectReadFrom(reader, blob) ?? blob, schema);
}
