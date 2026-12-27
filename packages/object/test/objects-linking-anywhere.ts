import { DataObject, type DataWithTargetsOf, encodeObject, type SchemaObject } from "../src/index.ts";

/**
 * why: a link field is written of a blob whose link is told to lead to what the field names, which is told of the
 * blob and is not read of it. A test of what reads an object that links elsewhere, as one written elsewhere may,
 * writes it as an object of any fields.
 */
export const encodeObjectLinkingAnywhere = <S extends SchemaObject>(
  schema: S,
  data: DataWithTargetsOf<SchemaObject>,
): DataObject<S> => new DataObject(encodeObject<SchemaObject>(schema, data), schema);
