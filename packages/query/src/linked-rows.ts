import { type Blob, type Link, type Reader, type SchemaObject, schemaRoot } from "@estoc/object";
import { type Rows, requireRows } from "./collection.ts";
import { collectionsGivingClosuresOf, collectionsGivingRowsLinkedBy } from "./collections-giving-rows.ts";
import { rowsWhere } from "./kept-rows.ts";
import { linkRows } from "./rows-of-collection.ts";
import { membersLinkedAt } from "./taken-fields.ts";

/** why: a row holds its own link under no field, so the rows at a link are those that a link row holding it links to. */
function rowsAtLink(collection: Rows<SchemaObject>, link: Link<unknown>): Rows<SchemaObject> {
  const rows = membersLinkedAt(rowsWhere(linkRows(collection), "link", link), "link");
  requireRows(rows);
  return rows;
}

/**
 * why: a snapshot need not hold a row given of others, so a row reads one in its closure of the collections
 * that its query derives to give it. The schemas of those rows are given here too, as no store need hold them.
 */
export class LinkedRows implements Reader {
  readonly #collections: readonly Rows<SchemaObject>[];
  readonly #schemas: readonly Blob[];
  readonly #readRows: (rows: Rows<SchemaObject>) => Promise<readonly Blob[]>;

  constructor(rows: Rows<SchemaObject>, readRows: (rows: Rows<SchemaObject>) => Promise<readonly Blob[]>) {
    this.#collections = collectionsGivingClosuresOf(collectionsGivingRowsLinkedBy(rows));
    this.#schemas = [rows.rowSchema, ...this.#collections.map(({ rowSchema }) => rowSchema), schemaRoot];
    this.#readRows = readRows;
  }

  async get(link: Link<unknown>): Promise<Blob | undefined> {
    const schema = this.#schemas.find((each) => each.link === link);
    if (schema !== undefined) return schema;
    for (const collection of this.#collections) {
      const [row] = await this.#readRows(rowsAtLink(collection, link));
      if (row !== undefined) return row;
    }
    return undefined;
  }
}
