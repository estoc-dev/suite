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

export function isSameMembers(members: Members, others: Members): boolean {
  if (members.of !== "rows" || others.of !== "rows") return members.of === others.of;
  return members.rowSchema.link === others.rowSchema.link;
}

export function rowSchemaOf(members: Members): SchemaObject {
  if (members.of !== "rows") throw new Error(`the members are ${members.of}, which hold no fields`);
  return members.rowSchema;
}
