import { type EncodedObject, encodeObject, type Link, LinkValue, type Reader, readObject } from "@estoc/object";
import { array, type DataOf, link, schema } from "@estoc/schema";

export const collectionSchema = schema("Collection", { members: array(link()) });

export type CollectionData = DataOf<typeof collectionSchema>;

export type CollectionObject = EncodedObject<CollectionData>;

export function collectionOf(members: Iterable<Link<unknown>>): CollectionObject {
  return encodeObject(collectionSchema, {
    members: [...new Set(members)].sort().map((member) => new LinkValue(member)),
  });
}

export async function readMembers(reader: Reader, link: Link<unknown>): Promise<ReadonlySet<Link<unknown>>> {
  const { data } = await readObject(reader, link, collectionSchema);
  const members = data.members.map((member) => member.link);
  for (const [at, member] of members.entries()) {
    const previous = members[at - 1];
    if (previous === undefined || previous < member) continue;
    throw new Error(
      previous === member
        ? `${link} lists ${member} twice, and a collection lists each member once`
        : `${link} lists ${member} after ${previous}, and a collection lists its members in the order of their links`,
    );
  }
  return new Set(members);
}
