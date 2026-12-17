import { problemsOfData, problemsOfDocument, rootText, type SchemaDocument } from "./document.ts";
import { Blob, type Link } from "./link.ts";
import { fieldsWrittenTo, type Reader, readBlob, TaggedObject, taggedObjectOf } from "./object.ts";
import { objectFormat } from "./object-format.ts";
import { ObjectValue, type ValueMap } from "./value.ts";

class SchemaRoot extends Blob {
  readonly title = rootText;

  dataOf(object: TaggedObject): ValueMap {
    return fieldsWrittenTo(this, object);
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfDocument(data));
  }

  validate(data: ValueMap): SchemaDocument {
    requireNone(this.problemsIn(data));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: data with no problems for the root schema is what `SchemaDocument` tells.
    return data as SchemaDocument;
  }
}

export const schemaRoot = new SchemaRoot(new TextEncoder().encode(rootText));

/** must: `F` is a label and not a check: a caller that names the fields of a schema it read of bytes names those the schema has, of their types. */
export class SchemaObject<F extends ValueMap = ValueMap> extends TaggedObject {
  declare readonly link: Link<SchemaObject>;
  readonly title: string;
  readonly fields: SchemaDocument["fields"];

  constructor(object: TaggedObject) {
    super(object);
    const { title, fields } = schemaRoot.validate(schemaRoot.dataOf(this));
    this.title = title;
    this.fields = fields;
  }

  get blobs(): readonly Blob[] {
    return [this, schemaRoot];
  }

  dataOf(object: TaggedObject): ValueMap {
    return fieldsWrittenTo(this, object);
  }

  problemsIn(data: ValueMap): string[] {
    return Array.from(problemsOfData(data, this.fields));
  }

  validate(data: ValueMap): F {
    requireNone(this.problemsIn(data));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: data with no problems for this schema is what `F` labels.
    return data as F;
  }
}

export type Schema = typeof schemaRoot | SchemaObject;

function requireNone(problems: readonly string[]): void {
  if (problems.length > 0) throw new Error(`the data does not fit its schema: ${problems.join("; ")}`);
}

export function encodeSchema<F extends ValueMap = ValueMap>(document: SchemaDocument): SchemaObject<F> {
  return new SchemaObject<F>(
    new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schemaRoot.link, document)))),
  );
}

export class RefusedSchema extends Error {
  override readonly name = "RefusedSchema";
  readonly link: Link<unknown>;

  constructor(link: Link<unknown>, reason: string, options?: ErrorOptions) {
    super(reason, options);
    this.link = link;
  }
}

export async function readSchemaOf(reader: Reader, object: TaggedObject): Promise<Schema> {
  const { descriptor } = object;
  if (descriptor === schemaRoot.link) return schemaRoot;
  const schema = taggedObjectOf(await readBlob(reader, descriptor));
  if (schema?.descriptor !== schemaRoot.link) throw new RefusedSchema(descriptor, `${descriptor} is not a schema`);
  try {
    return new SchemaObject(schema);
  } catch (cause) {
    throw new RefusedSchema(descriptor, cause instanceof Error ? cause.message : String(cause), { cause });
  }
}
