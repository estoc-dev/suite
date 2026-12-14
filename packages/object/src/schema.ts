import { problemsOfData, problemsOfDocument, rootText, type SchemaDocument } from "./document.ts";
import { Bytes, type Link } from "./link.ts";
import {
  blobsOf,
  fieldsWrittenTo,
  type Reader,
  readBlob,
  TypedObject,
  type UntypedObject,
  untypedObjectOf,
} from "./object.ts";
import { objectFormat } from "./object-format.ts";
import { ObjectValue, type ValueMap } from "./value.ts";

/** must: `F` is a label and not a check: a caller that names the fields of a schema it read of bytes names those the schema has, of their types. */
export interface Schema<F extends ValueMap = ValueMap> {
  readonly link: Link<unknown>;
  readonly title: string;
  readonly blobs: readonly Bytes<unknown>[];
  dataOf(object: UntypedObject): ValueMap;
  problemsIn(data: ValueMap): string[];
  validate(data: ValueMap): F;
}

class SchemaRoot extends Bytes implements Schema<SchemaDocument> {
  readonly title = rootText;

  get blobs(): readonly Bytes<unknown>[] {
    return [this];
  }

  dataOf(object: UntypedObject): ValueMap {
    return fieldsWrittenTo(this, object);
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfDocument(data));
  }

  validate(data: ValueMap): SchemaDocument {
    requireNone(this.problemsIn(data));
    return data as SchemaDocument;
  }
}

export const schemaRoot = new SchemaRoot(new TextEncoder().encode(rootText));

export class SchemaObject<F extends ValueMap = ValueMap> extends TypedObject<SchemaDocument> implements Schema<F> {
  declare readonly link: Link<SchemaObject>;
  readonly title: string;
  readonly fields: SchemaDocument["fields"];

  constructor(blob: Bytes<SchemaObject>) {
    super(blob, schemaRoot);
    this.title = this.data.title;
    this.fields = this.data.fields;
  }

  get blobs(): readonly Bytes<unknown>[] {
    return blobsOf(this);
  }

  dataOf(object: UntypedObject): ValueMap {
    return fieldsWrittenTo(this, object);
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfData(data, this.fields));
  }

  validate(data: ValueMap): F {
    requireNone(this.problemsIn(data));
    return data as F;
  }
}

function requireNone(problems: readonly string[]): void {
  if (problems.length > 0) throw new Error(`the data does not fit its schema: ${problems.join("; ")}`);
}

export function encodeSchema<F extends ValueMap = ValueMap>(document: SchemaDocument): SchemaObject<F> {
  return new SchemaObject<F>(new Bytes(objectFormat.encode(new ObjectValue(schemaRoot.link, document))));
}

export class RefusedSchema extends Error {
  override readonly name = "RefusedSchema";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>, reason: string, options?: ErrorOptions) {
    super(reason, options);
    this.link = link;
  }
}

export async function readSchemaOf(reader: Reader, object: UntypedObject): Promise<Schema> {
  const { descriptor } = object;
  if (descriptor === schemaRoot.link) return schemaRoot;
  const blob = await readBlob(reader, descriptor);
  if (untypedObjectOf(blob)?.descriptor !== schemaRoot.link)
    throw new RefusedSchema(descriptor, `${descriptor} is not a schema`);
  try {
    return new SchemaObject(blob);
  } catch (cause) {
    throw new RefusedSchema(descriptor, cause instanceof Error ? cause.message : String(cause), { cause });
  }
}
