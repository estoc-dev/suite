export function sizeOf(bytes: Uint8Array): string {
  return bytes.length === 1 ? "1 byte" : `${bytes.length.toLocaleString("en")} bytes`;
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
