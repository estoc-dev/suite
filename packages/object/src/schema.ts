import { problemsOfData, problemsOfDocument, rootText, type SchemaDocument } from "./document.ts";
import { Bytes } from "./link.ts";
import { EncodedObject } from "./object.ts";
import { ObjectValue, objectFormat, type ValueMap } from "./object-format.ts";

export abstract class Schema<F extends ValueMap = ValueMap> extends Bytes<Schema> {
  abstract readonly title: string;
  abstract get blobs(): readonly Bytes<Schema>[];

  abstract problemsIn(data: ValueMap): string[];

  validate(data: ValueMap): F {
    const problems = this.problemsIn(data);
    if (problems.length > 0) throw new Error(`the data does not fit its schema: ${problems.join("; ")}`);
    return data as F;
  }
}

class RootSchema extends Schema<SchemaDocument> {
  readonly title = rootText;

  constructor() {
    super(new TextEncoder().encode(rootText));
  }

  get blobs(): readonly Bytes<Schema>[] {
    return [this];
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfDocument(data));
  }
}

export const rootSchema = new RootSchema();

export class SchemaObject<F extends ValueMap = ValueMap> extends Schema<F> {
  readonly title: string;
  readonly fields: SchemaDocument["fields"];

  constructor(bytes: Uint8Array, { title, fields }: SchemaDocument) {
    super(bytes);
    this.title = title;
    this.fields = fields;
  }

  get blobs(): readonly Bytes<Schema>[] {
    return [this, ...rootSchema.blobs];
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfData(data, this.fields));
  }
}

/** must: `F` is a label and not a check: a caller that names the fields of a schema it read of bytes names those the schema has, of their types. */
export function decodeSchemaObject<F extends ValueMap = ValueMap>(blob: Bytes<Schema>): SchemaObject<F> {
  return new SchemaObject<F>(blob.bytes, new EncodedObject(blob as Bytes<never>, rootSchema).data);
}

export function decodeSchema(blob: Bytes<Schema>): RootSchema | SchemaObject {
  return blob.link === rootSchema.link ? rootSchema : decodeSchemaObject(blob);
}

export function encodeSchema<F extends ValueMap = ValueMap>(document: SchemaDocument): SchemaObject<F> {
  return decodeSchemaObject<F>(new Bytes(objectFormat.encode(new ObjectValue(rootSchema.link, document))));
}
