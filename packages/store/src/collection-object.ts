import { type EncodedObject, encodeObject, type Link, LinkValue, type Reader, readObject, setOf } from "@estoc/object";
import { type DataOf, link, schema, set } from "@estoc/schema";

export const collectionSchema = schema("Collection", { members: set(link()) });

export type CollectionData = DataOf<typeof collectionSchema>;

export type CollectionObject = EncodedObject<CollectionData>;

export function collectionOf(members: Iterable<Link<unknown>>): CollectionObject {
  return encodeObject(collectionSchema, { members: setOf(Array.from(members, (member) => new LinkValue(member))) });
}

export async function readMembers(reader: Reader, link: Link<unknown>): Promise<ReadonlySet<Link<unknown>>> {
  const { data } = await readObject(reader, link, collectionSchema);
  return new Set(data.members.map((member) => member.link));
}
