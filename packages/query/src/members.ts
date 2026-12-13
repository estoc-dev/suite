import type { SchemaObject } from "@estoc/object";

/**
 * why: told by each kind as it reads, apart from the type of the collection, as the expression holds no type
 * parameter. A collection may be typed wider than its members are told here, and no narrower.
 */
export type Members =
  | { readonly of: "blobs" }
  | { readonly of: "objects" }
  | { readonly of: "rows"; readonly rowSchema: SchemaObject };

export const blobMembers: Members = { of: "blobs" };

export const objectMembers: Members = { of: "objects" };

export const rowMembersOf = (rowSchema: SchemaObject): Members => ({ of: "rows", rowSchema });

export const membersTold = (members: Members): string =>
  members.of === "rows" ? `rows of ${members.rowSchema.title}` : members.of;

/**
 * why: rows of two schemas are not taken for objects, as a collection typed as rows of any schema holds both,
 * and its fields would be read as those of one.
 */
export function membersCommonTo(members: readonly [Members, ...Members[]]): Members | undefined {
  if (members.some(({ of }) => of === "blobs")) return blobMembers;
  if (members.some(({ of }) => of === "objects")) return objectMembers;
  return new Set(members.map((each) => rowSchemaOf(each).link)).size === 1 ? members[0] : undefined;
}

export function isWithin(members: Members, others: Members): boolean {
  switch (others.of) {
    case "blobs":
      return true;
    case "objects":
      return members.of !== "blobs";
    case "rows":
      return members.of === "rows" && members.rowSchema.link === others.rowSchema.link;
  }
}

export function rowSchemaOf(members: Members): SchemaObject {
  if (members.of !== "rows") throw new Error(`the members are ${members.of}, which hold no fields`);
  return members.rowSchema;
}
