import { isRows, type MembersOf } from "@estoc/query";

/** why: an object names one schema, so rows read as of their own schema are the same rows, and as of another none. */
export function tellMembersGiven({ collection, memberFunction }: MembersOf): "sameRows" | "noRows" | "untold" {
  if (memberFunction.of !== "rowOfSchema" || !isRows(collection)) return "untold";
  return collection.rowSchema.link === memberFunction.rowSchema.link ? "sameRows" : "noRows";
}
