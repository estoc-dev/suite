import { DecodedObject } from "./decoded-object.ts";
import {
  type DataOfFields,
  type FieldValues,
  problemsOfData,
  problemsOfDocument,
  rootText,
  type SchemaDocument,
} from "./document.ts";
import { Blob, type Link } from "./link.ts";
import { DataObject, fieldsWrittenTo, type MisfitObject, misfitOf } from "./object.ts";
import { objectFormat } from "./object-format.ts";
import { describeProblems, type Problem } from "./problem.ts";
import { ExtendedScope, emptyScope } from "./scope.ts";
import { TaggedObject } from "./tagged-object.ts";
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
const scopeOfSchemas = new ExtendedScope(emptyScope, [schemaRoot]);

/**
 * must: `D` is a label and not a check: a caller that names the document of a schema it read of bytes names the
 * title and the fields that the schema holds.
 */
export class SchemaObject<D extends SchemaDocument = SchemaDocument> extends TaggedObject {
  declare readonly link: Link<SchemaObject>;
  readonly title: D["title"];
  readonly fields: D["fields"];

  // why: a document holds no link, so a schema links to the schema root alone, which is at hand whatever
  // the bytes were read from. The document is validated before the object is tagged, as bytes that hold no
  // schema may link to what that scope does not give.
  constructor(object: DecodedObject) {
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: the document that the bytes hold is what `D` labels.
    const { title, fields } = schemaRoot.validate(fieldsWrittenTo(schemaRoot, object)) as D;
    super(object, scopeOfSchemas);
    this.title = title;
    this.fields = fields;
  }

  checkObject(object: TaggedObject): DataObject<this> | MisfitObject {
    return misfitOf(object, this, (data) => problemsOfData(data, this.fields)) ?? new DataObject(object, this);
  }

  readData(object: DecodedObject): DataOf<this> {
    return this.validate(fieldsWrittenTo(this, object));
  }

  validate(data: ValueMap): DataOf<this> {
    requireNone(problemsOfData(data, this.fields));
    // biome-ignore lint/nursery/noUnsafeTypeAssertion: data with no problems for this schema is what its fields read as.
    return data as DataOf<this>;
  }
}

export type DataOf<S extends SchemaObject> = S extends SchemaObject ? DataOfFields<S["fields"]> : never;

export type DataWithTargetsOf<S extends SchemaObject> = S extends SchemaObject
  ? DataOfFields<S["fields"], "written">
  : never;

export type FieldValuesOf<S extends SchemaObject> = S extends SchemaObject ? FieldValues<S["fields"]> : never;

export type Schema = typeof schemaRoot | SchemaObject;

function requireNone(problems: Iterable<Problem>): void {
  const foundProblems = Array.from(problems);
  if (foundProblems.length > 0) throw new Error(`the data does not fit its schema: ${describeProblems(foundProblems)}`);
}

/** why: a field that is written as a number is named by a string in the object, as any other is. */
type NamedFields<F> = { readonly [N in keyof F as N extends number ? `${N}` : N]: F[N] };

export function encodeSchema<const D extends SchemaDocument>(
  document: D,
): SchemaObject<{ readonly title: D["title"]; readonly fields: NamedFields<D["fields"]> }> {
  return new SchemaObject(new DecodedObject(objectFormat.encode(new ObjectValue(schemaRoot.link, document))));
}
