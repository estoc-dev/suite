import { type EncodedObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { array, type DataOf, link, schema } from "@estoc/schema";

/**
 * `members` holds the link of each member once, in the order of the links as strings, so that the
 * same members make the same object, with the same link. The schema language cannot say that order,
 * so an object of this schema may list its members otherwise: `membersOf` refuses it, and what
 * decodes the object itself is given the members as they are written.
 */
export const collectionSchema = schema("Collection", { members: array(link()) });

export type CollectionData = DataOf<typeof collectionSchema>;

export type CollectionObject = EncodedObject<CollectionData>;

export function collectionOf(members: Iterable<Link<unknown>>): CollectionObject {
  return encodeObject(collectionSchema, {
    members: [...new Set(members)].sort().map((member) => new LinkValue(member)),
  });
}

export function membersOf({ link, data }: CollectionObject): readonly Link<unknown>[] {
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
  return members;
}
