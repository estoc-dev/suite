import type { Field, Value } from "@estoc/object";

export function meaningOf(value: Value | undefined, type: Field | undefined): string | undefined {
  if (typeof value !== "number" || type?.type !== "integer" || type.format !== "unix-milliseconds") return undefined;
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString();
}
