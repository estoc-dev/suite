import { LRUCache } from "lru-cache";
import { Bytes, type Link } from "./link.ts";
import { ObjectValue, objectFormat, type ValueMap } from "./object-format.ts";
import type { Schema } from "./schema.ts";

export class TypedObject<F extends ValueMap = ValueMap> extends Bytes<TypedObject<F>> {
  readonly schema: Schema<F>;
  readonly data: F;

  constructor(blob: Bytes<TypedObject<F>>, schema: Schema<F>) {
    super(blob.bytes);
    const decoded = decodedBlobOf(blob);
    const { object } = decoded;
    if (object.schema !== schema.link)
      throw new Error(`the object is written to ${object.schema}, not to ${schema.link}`);
    if (!decoded.hasValidData) {
      schema.validate(object.data);
      decoded.hasValidData = true;
    }
    this.schema = schema;
    this.data = object.data as F;
  }
}

/** must: what reads from a reader asks `blobAt` or `readBlob`, which refuse a blob that the link does not name. */
export interface Reader {
  get(link: Link<unknown>): Bytes<unknown> | undefined | Promise<Bytes<unknown> | undefined>;
}

interface DecodedBlob {
  readonly object: ObjectValue;
  /** why: the object names one schema, so whether its data fits is settled by the blob, whoever asks. */
  hasValidData: boolean;
}

/**
 * - why: a link names one blob, which does not change, so nothing kept here goes stale.
 * - why: a blob counts for the length of its bytes, as what it decodes to may hold most of them.
 */
const decodedBlobs = new LRUCache<Link<unknown>, DecodedBlob>({ max: 10_000, maxSize: 32 * 1024 * 1024 });

function decodedBlobOf({ link, bytes }: Bytes<unknown>): DecodedBlob {
  const kept = decodedBlobs.get(link);
  if (kept !== undefined) return kept;
  const decoded = { object: objectFormat.decode(bytes), hasValidData: false };
  decodedBlobs.set(link, decoded, { size: bytes.byteLength });
  return decoded;
}

export function objectValueOf(blob: Bytes<unknown>): ObjectValue {
  return decodedBlobOf(blob).object;
}

export function schemaOf(blob: Bytes<unknown>): Link<Schema> {
  return objectValueOf(blob).schema as Link<Schema>;
}

export function namedSchemaOf(blob: Bytes<unknown>): Link<Schema> | undefined {
  try {
    return schemaOf(blob);
  } catch {
    return undefined;
  }
}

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
  return namedSchemaOf(blob) === schema.link ? new TypedObject(blob, schema) : undefined;
}

export async function readObjectFitting<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  schema: Schema<F>,
): Promise<TypedObject<F> | undefined> {
  const blob = await readBlob(reader, link);
  if (namedSchemaOf(blob) !== schema.link) return undefined;
  return schema.problemsIn(objectValueOf(blob).data).length === 0 ? new TypedObject(blob, schema) : undefined;
}
