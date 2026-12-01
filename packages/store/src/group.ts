import {
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  type Reader,
  readObject,
  type Schema,
  type Value,
  type ValueMap,
} from "@estoc/object";
import { any, type DataOf, link, schema } from "@estoc/schema";
import { type CollectionObject, collectionOf, collectionSchema, membersOf } from "./collection-object.ts";
import { fieldValueOf } from "./field-value.ts";
import type { FieldValue } from "./sqlite-backend.ts";

/**
 * Every row of a collection that holds `key` under the field the collection is grouped by, among
 * the blobs of one source. Another row that holds `key` there is in another group, of another link.
 */
export const groupSchema = schema("Group", { key: any(), members: link<CollectionObject>() });

export type GroupData = DataOf<typeof groupSchema>;

export type GroupObject = EncodedObject<GroupData>;

export interface GroupWithMembers {
  readonly group: GroupObject;
  readonly members: CollectionObject;
}

const isSameFieldValue = (one: FieldValue, other: FieldValue): boolean =>
  one instanceof Uint8Array
    ? other instanceof Uint8Array && one.length === other.length && one.every((byte, at) => byte === other[at])
    : one === other;

/**
 * A group for each value that `rows` hold under `field`, which each of them holds a value under.
 * Rows are in one group where they are compared as the same under it, and `rows` come in the order
 * of what they hold there, so those of one group are next to each other.
 */
export function groupsOfRows(rows: readonly EncodedObject[], field: string): GroupWithMembers[] {
  const groups: { readonly key: Value; readonly value: FieldValue; readonly members: Link<unknown>[] }[] = [];
  for (const { schema, data, link } of rows) {
    const key = data[field] as Value;
    const value = fieldValueOf(schema, field, key);
    const last = groups.at(-1);
    if (last !== undefined && isSameFieldValue(last.value, value)) last.members.push(link);
    else groups.push({ key, value, members: [link] });
  }
  return groups.map(({ key, members: links }) => {
    const members = collectionOf(links);
    return { group: encodeObject(groupSchema, { key, members: new LinkValue(members.link) }), members };
  });
}

export interface GroupOfRows<F extends ValueMap> {
  readonly key: Value;
  /** In the order of their links. */
  readonly rows: readonly EncodedObject<F>[];
}

/** The group at `link`, whose members are rows of `rows`. */
export async function readGroupOfRows<F extends ValueMap>(
  reader: Reader,
  link: Link<unknown>,
  rows: Schema<F>,
): Promise<GroupOfRows<F>> {
  const { key, members } = (await readObject(reader, link, groupSchema)).data;
  const links = membersOf(await readObject(reader, members.link, collectionSchema));
  return { key, rows: await Promise.all(links.map((member) => readObject(reader, member, rows))) };
}
