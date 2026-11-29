import type { Field, Item, Value } from "@estoc/object";

/**
 * What the format of `type` says `value` is, as text. An instant is given in UTC, and has no text
 * beyond what a Date holds, which is less than an integer does.
 */
export function meaningOf(value: Value | undefined, type: Field | Item | undefined): string | undefined {
  if (typeof value !== "number" || type?.type !== "integer" || type.format !== "unix-milliseconds") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
