import { problemsOfData, problemsOfDocument, rootText, type SchemaDocument } from "./document.ts";
import { Bytes, type Link } from "./link.ts";
import { fieldsOf, UntypedObject } from "./object.ts";
import { ObjectValue, objectFormat, type ValueMap } from "./object-format.ts";

export const schemaRoot = new Bytes(new TextEncoder().encode(rootText));

/** must: `F` is a label and not a check: a caller that names the fields of a schema it read of bytes names those the schema has, of their types. */
export class SchemaObject<F extends ValueMap = ValueMap> extends UntypedObject {
  declare readonly link: Link<SchemaObject>;
  readonly data: SchemaDocument;
  readonly title: string;
  readonly fields: SchemaDocument["fields"];

  constructor(blob: Bytes<SchemaObject>) {
    super(blob);
    if (this.descriptor !== schemaRoot.link)
      throw new Error(`the object is written to ${this.descriptor}, not to ${schemaRoot.link}`);
    const data = fieldsOf(this);
    requireNone(Array.from(problemsOfDocument(data)));
    this.data = data as SchemaDocument;
    this.title = this.data.title;
    this.fields = this.data.fields;
  }

  get blobs(): readonly Bytes<unknown>[] {
    return [this, schemaRoot];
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
