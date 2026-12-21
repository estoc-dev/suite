import { type Blob, type Link, type Reader, type SchemaObject, schemaRoot } from "@estoc/object";
import { isRows, type Rows, requireRows } from "./collection.ts";
import { rowsWhere } from "./kept-rows.ts";
import { membersLinkedAt } from "./taken-fields.ts";

/**
 * why: the members linked at a field are told without what they link to in turn, and are members of the
 * collection told there, which tells what its members link to.
 */
function rowsTellingLinksOf(rows: Rows<SchemaObject>): Rows<SchemaObject> {
  const { query } = rows;
  if (query.of !== "membersLinkedAt") return rows;
  const collection = query.rows.query.collectionLinkedAt(query.field);
  return collection !== undefined && isRows(collection) ? rowsTellingLinksOf(collection) : rows;
}

/**
 * why: a row given of others is in no store, so a row reads one that it links to of the collection that its
 * query tells under the field, and what that one links to of the collection told in turn. The schema of the
 * rows is given here too, as no store need hold it.
 */
export class LinkedRows implements Reader {
  readonly #rows: Rows<SchemaObject>;
  readonly #readRows: (rows: Rows<SchemaObject>) => Promise<readonly Blob[]>;

  constructor(rows: Rows<SchemaObject>, readRows: (rows: Rows<SchemaObject>) => Promise<readonly Blob[]>) {
    this.#rows = rowsTellingLinksOf(rows);
    this.#readRows = readRows;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const rows = this.#rows;
    const schemaBlob = [rows.rowSchema, schemaRoot].find((blob) => blob.link === link);
    if (schemaBlob !== undefined) return schemaBlob;
    for (const field of Object.keys(rows.rowSchema.fields)) {
      const collection = rows.query.collectionLinkedAt(field);
      if (collection === undefined || !isRows(collection)) continue;
      const rowsLinked = membersLinkedAt(rowsWhere(rows, field, link), field);
      requireRows(rowsLinked);
      const [row] = await this.#readRows(rowsLinked);
      const blob = row ?? (await new LinkedRows(collection, this.#readRows).get(link));
      if (blob !== undefined) return blob;
    }
    return undefined;
  }
}
