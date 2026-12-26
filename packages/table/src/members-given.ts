import { isRows, type MembersOf } from "@estoc/query";
import { holdsFields } from "./columns.ts";

export const refusalOfClosure = (): Error =>
  new Error("tables read the closure of the roots of a store, and that of no other collection");

export const refusalOfBinding = (): Error =>
  new Error("tables read a query of the roots of a store, and none that is bound to members");

/**
 * - why: an object names one schema, so rows read as of their own schema are the same rows, and as of another none.
 * - why: rows held as their links alone are read as of their schema as blobs are, since a statement has none of
 *   their fields to hand on.
 */
export function tellMembersGiven({ collection, memberFunction }: MembersOf): "sameRows" | "noRows" | "untold" {
  if (memberFunction.of !== "rowOfSchema" || !isRows(collection)) return "untold";
  if (collection.rowSchema.link !== memberFunction.rowSchema.link) return "noRows";
  return holdsFields(collection) ? "sameRows" : "untold";
}
