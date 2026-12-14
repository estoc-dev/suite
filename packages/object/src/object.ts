import { LRUCache } from "lru-cache";
import { Bytes, type Link } from "./link.ts";
import { type DecodedObject, fieldsIn, objectFormat } from "./object-format.ts";
import { NotAnObject } from "./object-reader.ts";
import type { Schema } from "./schema.ts";
import { ObjectValue, type ValueMap } from "./value.ts";

let fieldsOfObject: (object: UntypedObject) => ValueMap;

export class UntypedObject extends Bytes<UntypedObject> {
  readonly descriptor: Link<unknown>;
  /**
   * why: it gives every link, more than the readers of the object may follow, as a reader checks each
   * blob it follows and a blob left out would be missing when it is followed.
   */
  readonly links: readonly Link<unknown>[];
  readonly #decoded: DecodedObject;

  constructor(blob: Bytes<unknown>) {
    super(blob.bytes);
    this.#decoded = decodedBlobOf(blob);
    this.descriptor = this.#decoded.descriptor;
    this.links = this.#decoded.links;
  }

  static {
    fieldsOfObject = (object) => fieldsIn(object.#decoded);
  }
}

/**
 * why: given to the schemas of this package and not exported from it, so that the data of an object is read as
 * fields by its schema alone.
 */
export function fieldsWrittenTo(schema: Schema, object: UntypedObject): ValueMap {
  if (object.descriptor !== schema.link)
    throw new Error(`the object is written to ${object.descriptor}, not to ${schema.link}`);
  return fieldsOfObject(object);
}

export function untypedObjectOf(blob: Bytes<unknown>): UntypedObject | undefined {
  try {
    return new UntypedObject(blob);
  } catch (error) {
    if (error instanceof NotAnObject) return undefined;
    throw error;
  }
}

export class TypedObject<F extends ValueMap = ValueMap> extends UntypedObject {
  declare readonly link: Link<TypedObject<F>>;
  readonly data: F;
  readonly schema: Schema<F>;

  constructor(blob: Bytes<TypedObject<F>>, schema: Schema<F>) {
    super(blob);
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

function decodedBlobOf({ link, bytes }: Bytes<unknown>): DecodedObject {
  const kept = decodedBlobs.get(link);
  if (kept !== undefined) return kept;
  const object = objectFormat.decode(bytes);
  decodedBlobs.set(link, object, { size: bytes.byteLength });
  return object;
}

/**
 * why: fields are known to fit by the identity of their map, as a decoded object, which names one descriptor,
 * reads its fields to one map, and no two decoded objects share one.
 */
const validatedData = new WeakSet<ValueMap>();

export function encodeObject<F extends ValueMap>(schema: Schema<F>, data: NoInfer<F>): TypedObject<F> {
  return new TypedObject(new Bytes(objectFormat.encode(new ObjectValue(schema.link, data))), schema);
}

export function blobsOf(object: TypedObject): Bytes<unknown>[] {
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
  schema: Schema<F>,
): Promise<TypedObject<F>> {
  return new TypedObject(await readBlob(reader, link), schema);
}

export async function readObjectNaming<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: Schema<F>,
): Promise<TypedObject<F> | undefined> {
  const blob = await readBlob(reader, link);
  return untypedObjectOf(blob)?.descriptor === schema.link ? new TypedObject(blob, schema) : undefined;
}

export function objectFitting<F extends ValueMap>(blob: Bytes<unknown>, schema: Schema<F>): TypedObject<F> | undefined {
  const object = untypedObjectOf(blob);
  if (object === undefined) return undefined;
  let fields: ValueMap;
  try {
    fields = schema.dataOf(object);
  } catch {
    return undefined;
  }
  if (schema.problemsIn(fields).length > 0) return undefined;
  // why: `schema.dataOf` has checked the descriptor and read the fields, and `schema.problemsIn` found none in them.
  return new TypedObject(blob as Bytes<TypedObject<F>>, schema);
}

export async function readObjectFitting<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: Schema<F>,
): Promise<TypedObject<F> | undefined> {
  return objectFitting(await readBlob(reader, link), schema);
}
