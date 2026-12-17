import type { CborValue } from "./cbor.ts";
import { Blob, type Link } from "./link.ts";
import { DecodedObject, objectFormat, readFields } from "./object-format.ts";
import type { Schema, SchemaObject } from "./schema.ts";
import { ObjectValue, type ValueMap } from "./value.ts";

let fieldsOfObject: (object: TaggedObject) => ValueMap;

export class TaggedObject extends Blob {
  declare readonly link: Link<TaggedObject>;
  readonly descriptor: Link<unknown>;
  /**
   * why: every link in the bytes is given, not only those in fields, as a store keeps the closure of an object
   * by them also when it cannot read the data as fields.
   */
  readonly links: readonly Link<unknown>[];
  readonly #decodedObject: DecodedObject;

  /** must: a CBOR item given here is one that `CborSequence` read, so that each map in it is a `CborMap`. */
  constructor(source: Blob | CborValue) {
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

export function taggedObjectOf(blob: Blob): TaggedObject | undefined {
  try {
    return new TaggedObject(blob);
  } catch {
    return undefined;
  }
}

export class DataObject<F extends ValueMap = ValueMap> extends TaggedObject {
  declare readonly link: Link<DataObject<F>>;
  readonly data: F;
  readonly schema: SchemaObject<F>;

  constructor(object: TaggedObject, schema: SchemaObject<F>) {
    super(object);
    this.data = schema.validate(schema.dataOf(this));
    this.schema = schema;
  }
}

/** must: what reads from a reader asks `blobAt` or `readBlob`, which refuse a blob that the link does not name. */
export interface Reader {
  get(link: Link<unknown>): Blob | undefined | Promise<Blob | undefined>;
}

export function encodeObject<F extends ValueMap>(schema: SchemaObject<F>, data: NoInfer<F>): DataObject<F> {
  return new DataObject(new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schema.link, data)))), schema);
}

export function blobsOf(object: DataObject): Blob[] {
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

export async function readObject<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: SchemaObject<F>,
): Promise<DataObject<F>> {
  return new DataObject(new TaggedObject(await readBlob(reader, link)), schema);
}

export async function readObjectNaming<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: SchemaObject<F>,
): Promise<DataObject<F> | undefined> {
  const object = taggedObjectOf(await readBlob(reader, link));
  return object?.descriptor === schema.link ? new DataObject(object, schema) : undefined;
}

export function objectFitting<F extends ValueMap>(blob: Blob, schema: SchemaObject<F>): DataObject<F> | undefined {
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
