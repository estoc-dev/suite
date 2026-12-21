import type { Link, SchemaObject } from "@estoc/object";
import { type Blobs, isRows, type Rows } from "./collection.ts";

export const collectionsOnce = (collections: readonly Rows<SchemaObject>[]): Rows<SchemaObject>[] => [
  ...new Map<Link<unknown>, Rows<SchemaObject>>(collections.map((each) => [each.query.object.link, each])).values(),
];

export const collectionsGivingMembersOf = (collection: Blobs): readonly Rows<SchemaObject>[] =>
  isRows(collection) ? [collection] : collection.query.collectionsGivingMembers;

export const collectionsGivingRowsLinkedBy = (rows: Rows<SchemaObject>): Rows<SchemaObject>[] =>
  collectionsOnce(
    Object.keys(rows.rowSchema.fields).flatMap((field) => rows.query.collectionsGivingRowsLinkedAt(field)),
  );

/** why: a row in the closure of another is linked to by a row that one of these gives, whatever the path to it. */
export function collectionsGivingClosuresOf(collections: readonly Rows<SchemaObject>[]): Rows<SchemaObject>[] {
  const reached = new Map<Link<unknown>, Rows<SchemaObject>>();
  const pending = [...collections];
  for (let each = pending.pop(); each !== undefined; each = pending.pop()) {
    if (reached.has(each.query.object.link)) continue;
    reached.set(each.query.object.link, each);
    pending.push(...collectionsGivingRowsLinkedBy(each));
  }
  return [...reached.values()];
}
