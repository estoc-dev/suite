import { type Bundle, decodeBundle } from "@estoc/bundle";
import { readBody } from "../http.ts";

// why: an answer holds a few blobs of the carrier's, and the client chose the carrier, so this only
// bounds what it reads.
const ANSWER_LIMIT = 1024 * 1024;

// why: a redirect would take the request to another origin than the one the client chose, or the
// one the Service names.
const REQUEST = {
  redirect: "error",
  credentials: "omit",
  referrerPolicy: "no-referrer",
} as const satisfies RequestInit;

export async function fetchBundle(url: URL): Promise<Bundle> {
  const response = await fetch(url, REQUEST);
  await checkStatus(response, 200);
  const file = await readBody(response.body, ANSWER_LIMIT);
  if (file === undefined) throw new Error(`the carrier answered more than ${ANSWER_LIMIT} bytes`);
  return decodeBundle(file);
}

export async function postPublicKey(url: URL, publicKey: Uint8Array): Promise<void> {
  const headers = { "content-type": "application/octet-stream" };
  await checkStatus(await fetch(url, { ...REQUEST, method: "POST", headers, body: new Uint8Array(publicKey) }), 204);
}

async function checkStatus(response: Response, status: number): Promise<void> {
  if (response.status === status) return;
  const reason = await response.text();
  throw new Error(`the carrier answered ${response.status}${reason === "" ? "" : `: ${reason}`}`);
}
