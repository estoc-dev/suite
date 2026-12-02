import { BUNDLE_TYPE } from "./http.ts";

export function answer(
  status: number,
  reason: string | null = null,
  headers: Readonly<Record<string, string>> = {},
): Response {
  return new Response(reason, { status, headers: { "access-control-allow-origin": "*", ...headers } });
}

export function bundleAnswer(status: number, file: Uint8Array<ArrayBuffer>): Response {
  return new Response(file, { status, headers: { "access-control-allow-origin": "*", "content-type": BUNDLE_TYPE } });
}

export const reasonOf = (error: unknown) => (error instanceof Error ? error.message : String(error));
