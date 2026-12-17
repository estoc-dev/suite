import { problemsOfData, problemsOfDocument, rootText, type SchemaDocument } from "./document.ts";
import { Blob, type Link } from "./link.ts";
import { DataObject, fieldsWrittenTo, type MisfitObject, misfitOf, TaggedObject } from "./object.ts";
import { objectFormat } from "./object-format.ts";
import { describeProblems, type Problem } from "./problem.ts";
import { ObjectValue, type ValueMap } from "./value.ts";

class SchemaRoot extends Blob {
  readonly title = rootText;

  checkObject(object: TaggedObject): SchemaObject | MisfitObject {
    return misfitOf(object, this, problemsOfDocument) ?? new SchemaObject(object);
  }

  validate(data: ValueMap): SchemaDocument {
    requireNone(problemsOfDocument(data));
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
    const { title, fields } = schemaRoot.validate(fieldsWrittenTo(schemaRoot, this));
    this.title = title;
    this.fields = fields;
  }

  get blobs(): readonly Blob[] {
    return [this, schemaRoot];
  }

  checkObject(object: TaggedObject): DataObject<F> | MisfitObject {
    return misfitOf(object, this, (data) => problemsOfData(data, this.fields)) ?? new DataObject(object, this);
  }

  validate(data: ValueMap): F {
    requireNone(problemsOfData(data, this.fields));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: data with no problems for this schema is what `F` labels.
    return data as F;
  }
}

export type Schema = typeof schemaRoot | SchemaObject;

function requireNone(problems: Iterable<Problem>): void {
  const foundProblems = Array.from(problems);
  if (foundProblems.length > 0) throw new Error(`the data does not fit its schema: ${describeProblems(foundProblems)}`);
}

export function encodeSchema<F extends ValueMap = ValueMap>(document: SchemaDocument): SchemaObject<F> {
  return new SchemaObject<F>(
    new TaggedObject(new Blob(objectFormat.encode(new ObjectValue(schemaRoot.link, document)))),
  );
}
