import { LRUCache } from "lru-cache";
import { type Bytes, type Link, linkOf } from "./link.ts";
import { itself, ObjectValue, objectFormat, type ValueMap } from "./object-format.ts";
import type { Schema } from "./schema.ts";

export interface EncodedObject<F extends ValueMap = ValueMap> {
  readonly schema: Schema<F>;
  readonly data: F;
  readonly bytes: Bytes<EncodedObject<F>>;
  readonly link: Link<EncodedObject<F>>;
}

/**
 * - must: a reader gives under a link only the blob that the link names, or nothing, so what reads
 *   from it can look at the bytes before choosing how to read them.
 * - must: a reader whose bytes come from where they may have changed, such as a disk or the network,
 *   hashes them before it gives them.
 */
export interface Reader {
  get(link: Link<unknown>): Uint8Array | undefined | Promise<Uint8Array | undefined>;
}

interface DecodedBlob {
  readonly object: ObjectValue;
  /** why: the object names one schema, so whether its data fits is settled by the blob, whoever asks. */
  hasValidData: boolean;
}

/**
 * - why: a link names one blob, which does not change, so nothing kept here goes stale. A blob is
 *   kept only once its bytes were hashed to the link, and is given after that without a look at them.
 * - why: a blob counts for the length of its bytes, as what it decodes to may hold most of them.
 */
const decodedBlobs = new LRUCache<Link<unknown>, DecodedBlob>({ max: 10_000, maxSize: 32 * 1024 * 1024 });

function keep(link: Link<unknown>, object: ObjectValue, hashedBytes: Uint8Array): DecodedBlob {
  const blob = { object, hasValidData: false };
  decodedBlobs.set(link, blob, { size: hashedBytes.byteLength });
  return blob;
}

function schemaLinkOf(object: ObjectValue, link: Link<unknown>): Link<Schema> {
  return (object.schema === itself ? link : object.schema) as Link<Schema>;
}

export function objectValueAt(link: Link<unknown>, bytes: Uint8Array): ObjectValue {
  const kept = decodedBlobs.get(link);
  if (kept !== undefined) return kept.object;
  const object = objectFormat.decode(bytes);
  if (linkOf(bytes) !== link) throw new Error(`the blob given for ${link} is another blob`);
  return keep(link, object, bytes).object;
}

function encodedObjectAt<F extends ValueMap>(
  link: Link<unknown>,
  hashedBytes: Bytes<EncodedObject<F>>,
  schema: Schema<F>,
): EncodedObject<F> {
  const blob = decodedBlobs.get(link) ?? keep(link, objectFormat.decode(hashedBytes), hashedBytes);
  const schemaLink = schemaLinkOf(blob.object, link);
  if (schemaLink !== schema.link) throw new Error(`the object is written to ${schemaLink}, not to ${schema.link}`);
  if (!blob.hasValidData) {
    schema.validate(blob.object.data);
    blob.hasValidData = true;
  }
  return { schema, data: blob.object.data as F, bytes: hashedBytes, link: link as Link<EncodedObject<F>> };
}

export function decodeObject<F extends ValueMap>(bytes: Bytes<EncodedObject<F>>, schema: Schema<F>): EncodedObject<F> {
  return encodedObjectAt(linkOf(bytes), bytes, schema);
}

export function encodeObject<F extends ValueMap>(
  schema: Schema<F>,
  data: F,
): EncodedObject<F> & { readonly bytes: Uint8Array<ArrayBuffer> } {
  const bytes = objectFormat.encode(new ObjectValue(schema.link, data));
  return { ...decodeObject(bytes, schema), bytes };
}

/** why: the object at the link of its schema is that schema, which is written as its own and to no link. */
export function encodeObjectAt<F extends ValueMap>(
  link: Link<unknown>,
  schema: Schema<F>,
  data: F,
): EncodedObject<F> & { readonly bytes: Uint8Array<ArrayBuffer> } {
  const bytes = objectFormat.encode(new ObjectValue(link === schema.link ? itself : schema.link, data));
  if (linkOf(bytes) !== link) throw new Error(`the data given for ${link} is that of another object`);
  return { ...encodedObjectAt(link, bytes, schema), bytes };
}

export function blobsOf(object: EncodedObject): Uint8Array[] {
  return [object.bytes, ...object.schema.blobs];
}

export class AbsentBlob extends Error {
  override readonly name = "AbsentBlob";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>) {
    super(`no blob is given for ${link}`);
    this.link = link;
  }
}

export async function readObject<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: Schema<F>,
): Promise<EncodedObject<F>> {
  return decodeObjectAt(link, await readBlob(reader, link), schema);
}

export async function readObjectNaming<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: Schema<F>,
): Promise<EncodedObject<F> | undefined> {
  const bytes = await readBlob(reader, link);
  return namedSchemaAt(link, bytes) === schema.link ? decodeObjectAt(link, bytes, schema) : undefined;
}

export async function readObjectFitting<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: Schema<F>,
): Promise<EncodedObject<F> | undefined> {
  const bytes = await readBlob(reader, link);
  if (namedSchemaAt(link, bytes) !== schema.link) return undefined;
  const { data } = objectValueAt(link, bytes);
  return schema.problemsIn(data).length === 0 ? decodeObjectAt(link, bytes, schema) : undefined;
}

export async function readBlob(reader: Reader, link: Link<unknown>): Promise<Uint8Array> {
  const bytes = await reader.get(link);
  if (bytes === undefined) throw new AbsentBlob(link);
  return bytes;
}

export function decodeObjectAt<F extends ValueMap>(
  link: Link<unknown>,
  bytes: Bytes<EncodedObject<F>>,
  schema: Schema<F>,
): EncodedObject<F> {
  if (linkOf(bytes) !== link) throw new Error(`the blob given for ${link} is another blob`);
  return encodedObjectAt(link, bytes, schema);
}

export function schemaOf(bytes: Bytes<unknown>): Link<Schema> {
  const { schema } = objectFormat.decode(bytes);
  return (schema === itself ? linkOf(bytes) : schema) as Link<Schema>;
}

export function namedSchemaOf(bytes: Bytes<unknown>): Link<Schema> | undefined {
  try {
    return schemaOf(bytes);
  } catch {
    return undefined;
  }
}

export function schemaAt(link: Link<unknown>, bytes: Uint8Array): Link<Schema> {
  return schemaLinkOf(objectValueAt(link, bytes), link);
}

export function namedSchemaAt(link: Link<unknown>, bytes: Uint8Array): Link<Schema> | undefined {
  try {
    return schemaAt(link, bytes);
  } catch {
    return undefined;
  }
}
