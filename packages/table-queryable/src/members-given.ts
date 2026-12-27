import { isRowQuery, type MembersOf } from "@estoc/query";
import { holdsFields } from "./columns.ts";

/**
 * - why: an object names one schema, so rows read as of their own schema are the same rows, and as of another none.
 * - why: rows held as their links alone are read as of their schema as blobs are, since a statement has none of
 *   their fields to hand on.
 */
export function tellMembersGiven({ collection, memberFunction }: MembersOf): "sameRows" | "noRows" | "untold" {
  if (memberFunction.of !== "rowOfSchema" || !isRowQuery(collection)) return "untold";
  if (collection.rowSchema.link !== memberFunction.rowSchema.link) return "noRows";
  return holdsFields(collection) ? "sameRows" : "untold";
}
