import { isRows, type MembersOf } from "@estoc/query";
import { holdsFields } from "./columns.ts";

/** why: tables walk no closure, and the one they read is that of the roots of the store, which the store keeps. */
export const refusalOfClosure = (): Error =>
  new Error("a closure other than that of the roots of a store is read of no table");

/** why: a table is filled of the roots and the blobs of a store, and of no members that a query gives as an input. */
export const refusalOfBinding = (): Error =>
  new Error("what is bound to other members than the roots of a store is read of no table");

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
