import { problemsOfData, problemsOfDocument, rootText, type SchemaDocument } from "./document.ts";
import { type Bytes, type Link, linkOf } from "./link.ts";
import { decodeObject } from "./object.ts";
import { ObjectValue, objectFormat, type ValueMap } from "./object-format.ts";

export abstract class Schema<F extends ValueMap = ValueMap> {
  abstract readonly title: string;
  readonly bytes: Bytes<Schema>;
  readonly link: Link<Schema>;
  readonly blobs: readonly Bytes<Schema>[];

  constructor(bytes: Bytes<Schema>, root?: Schema) {
    this.bytes = bytes;
    this.link = linkOf(bytes);
    this.blobs = root === undefined ? [bytes] : [bytes, ...root.blobs];
  }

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

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfDocument(data));
  }
}

export const rootSchema = new RootSchema();

export class SchemaObject<F extends ValueMap = ValueMap> extends Schema<F> {
  readonly title: string;
  readonly fields: SchemaDocument["fields"];

  constructor(bytes: Bytes<Schema>, { title, fields }: SchemaDocument) {
    super(bytes, rootSchema);
    this.title = title;
    this.fields = fields;
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfData(data, this.fields));
  }
}

/** must: `F` is a label and not a check: a caller that names the fields of a schema it read of bytes names those the schema has, of their types. */
export function decodeSchemaObject<F extends ValueMap = ValueMap>(bytes: Bytes<Schema>): SchemaObject<F> {
  return new SchemaObject<F>(bytes, decodeObject(bytes as Uint8Array, rootSchema).data);
}

export function decodeSchema(bytes: Bytes<Schema>): RootSchema | SchemaObject {
  return linkOf(bytes) === rootSchema.link ? rootSchema : decodeSchemaObject(bytes);
}

export function encodeSchema<F extends ValueMap = ValueMap>(document: SchemaDocument): SchemaObject<F> {
  return decodeSchemaObject<F>(objectFormat.encode(new ObjectValue(rootSchema.link, document)));
}
