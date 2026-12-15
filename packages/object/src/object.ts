import { LRUCache } from "lru-cache";
import type { CborItem } from "./cbor.ts";
import { Bytes, type Link } from "./link.ts";
import { DecodedObject, decodedObjectIn, fieldsIn, objectFormat } from "./object-format.ts";
import type { Schema, SchemaObject } from "./schema.ts";
import { ObjectValue, type ValueMap } from "./value.ts";

let fieldsOfObject: (object: TaggedObject) => ValueMap;

export class TaggedObject extends Bytes<TaggedObject> {
  readonly descriptor: Link<unknown>;
  /**
   * why: it gives every link, more than the readers of the object may follow, as a reader checks each
   * blob it follows and a blob left out would be missing when it is followed.
   */
  readonly links: readonly Link<unknown>[];
  readonly #decoded: DecodedObject;

  constructor(source: Bytes<unknown> | DecodedObject) {
    super(source.bytes);
    const decoded =
      source instanceof DecodedObject
        ? source
        : source instanceof TaggedObject
          ? source.#decoded
          : decodedBlobOf(source);
    if (decoded === undefined) throw new Error("the bytes are not an object");
    this.#decoded = decoded;
    this.descriptor = decoded.descriptor;
    this.links = decoded.links;
  }

  static {
    fieldsOfObject = (object) => fieldsIn(object.#decoded);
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

export function taggedObjectOf(blob: Bytes<unknown>): TaggedObject | undefined {
  return decodedBlobOf(blob) === undefined ? undefined : new TaggedObject(blob);
}

export function taggedObjectIn(item: CborItem): TaggedObject | undefined {
  const decoded = decodedObjectIn(item);
  return decoded === undefined ? undefined : new TaggedObject(decoded);
}

export class DataObject<F extends ValueMap = ValueMap> extends TaggedObject {
  declare readonly link: Link<DataObject<F>>;
  readonly data: F;
  readonly schema: SchemaObject<F>;

  constructor(object: Bytes<DataObject<F>> | Bytes<TaggedObject>, schema: SchemaObject<F>) {
    super(object);
    const fields = schema.dataOf(this);
    this.data = validatedData.has(fields) ? (fields as F) : schema.validate(fields);
    validatedData.add(fields);
    this.schema = schema;
  }
}

/** must: what reads from a reader asks `blobAt` or `readBlob`, which refuse a blob that the link does not name. */
export interface Reader {
  get(link: Link<unknown>): Bytes<unknown> | undefined | Promise<Bytes<unknown> | undefined>;
}

/**
 * - why: a link names one blob, which does not change, so nothing kept here goes stale.
 * - why: a blob counts for the length of its bytes, as what it decodes to may hold most of them.
 */
const decodedBlobs = new LRUCache<Link<unknown>, DecodedObject>({ max: 10_000, maxSize: 32 * 1024 * 1024 });

function decodedBlobOf({ link, bytes }: Bytes<unknown>): DecodedObject | undefined {
  const kept = decodedBlobs.get(link);
  if (kept !== undefined) return kept;
  const object = objectFormat.decode(bytes);
  if (object !== undefined) decodedBlobs.set(link, object, { size: bytes.byteLength });
  return object;
}

/**
 * why: fields are known to fit by the identity of their map, as a decoded object, which names one descriptor,
 * reads its fields to one map, and no two decoded objects share one.
 */
const validatedData = new WeakSet<ValueMap>();

export function encodeObject<F extends ValueMap>(schema: SchemaObject<F>, data: NoInfer<F>): DataObject<F> {
  return new DataObject(new Bytes(objectFormat.encode(new ObjectValue(schema.link, data))), schema);
}

export function blobsOf(object: DataObject): Bytes<unknown>[] {
  return [object, ...object.schema.blobs];
}

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

export async function blobAt(reader: Reader, link: Link<unknown>): Promise<Bytes<never> | undefined> {
  const blob = await reader.get(link);
  if (blob !== undefined && blob.link !== link) throw new Error(`the blob given for ${link} is another blob`);
  return blob as Bytes<never> | undefined;
}

export async function readBlob(reader: Reader, link: Link<unknown>): Promise<Bytes<never>> {
  const blob = await blobAt(reader, link);
  if (blob === undefined) throw new AbsentBlob(link);
  return blob;
}

export async function readObject<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: SchemaObject<F>,
): Promise<DataObject<F>> {
  return new DataObject(await readBlob(reader, link), schema);
}

export async function readObjectNaming<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: SchemaObject<F>,
): Promise<DataObject<F> | undefined> {
  const object = taggedObjectOf(await readBlob(reader, link));
  return object?.descriptor === schema.link ? new DataObject(object, schema) : undefined;
}

export function objectFitting<F extends ValueMap>(
  blob: Bytes<unknown>,
  schema: SchemaObject<F>,
): DataObject<F> | undefined {
  const object = taggedObjectOf(blob);
  if (object === undefined) return undefined;
  let fields: ValueMap;
  try {
    fields = schema.dataOf(object);
  } catch {
    return undefined;
  }
  if (schema.problemsIn(fields).length > 0) return undefined;
  return new DataObject(object, schema);
}

export async function readObjectFitting<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: SchemaObject<F>,
): Promise<DataObject<F> | undefined> {
  return objectFitting(await readBlob(reader, link), schema);
}
