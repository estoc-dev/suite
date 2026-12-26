import { isRows, type MembersOf } from "@estoc/query";

/** why: a table is filled of what a store holds, and the members of an input are given to what reads them and kept in none. */
export const refusalOfInput = (): Error =>
  new Error("the members of an input, their closure and what is bound to them are read of no table");

/** why: an object names one schema, so rows read as of their own schema are the same rows, and as of another none. */
export function tellMembersGiven({ collection, memberFunction }: MembersOf): "sameRows" | "noRows" | "untold" {
  if (memberFunction.of !== "rowOfSchema" || !isRows(collection)) return "untold";
  return collection.rowSchema.link === memberFunction.rowSchema.link ? "sameRows" : "noRows";
}
