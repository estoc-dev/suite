import type { Field } from "@estoc/object";

export function typeNameOf(field: Field): string {
  return "items" in field ? `${field.type} of ${field.items.type}` : field.type;
}

export function hexOf(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function sizeOf(bytes: Uint8Array): string {
  return bytes.length === 1 ? "1 byte" : `${bytes.length.toLocaleString("en")} bytes`;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
