import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import type { Signature } from "@estoc/identity";
import type { Bytes } from "@estoc/object";
import { BUNDLE_TYPE, readBody } from "../http.ts";

// why: the answers hold an acceptance and a few blobs of the service's, and the client chose the
// service, so this only bounds what it reads.
const ANSWER_LIMIT = 1024 * 1024;

// why: a redirect would take the request to another origin than the one the client chose, or the
// one the Service names.
const REQUEST = {
  redirect: "error",
  credentials: "omit",
  referrerPolicy: "no-referrer",
} as const satisfies RequestInit;

export async function fetchBundle(url: URL): Promise<Bundle> {
  return bundleIn(await fetch(url, REQUEST), [200]);
}

export async function postSigned(url: URL, signature: Signature, blobs: readonly Bytes<unknown>[]): Promise<Bundle> {
  const body = encodeBundle(signature.link, [...signature.blobs, ...blobs]);
  const init = { ...REQUEST, method: "POST", headers: { "content-type": BUNDLE_TYPE }, body };
  return bundleIn(await fetch(url, init), [200, 201]);
}

async function bundleIn(response: Response, statuses: readonly number[]): Promise<Bundle> {
  if (!statuses.includes(response.status)) {
    const reason = await response.text();
    throw new Error(`the service answered ${response.status}${reason === "" ? "" : `: ${reason}`}`);
  }
  const file = await readBody(response.body, ANSWER_LIMIT);
  if (file === undefined) throw new Error(`the service answered more than ${ANSWER_LIMIT} bytes`);
  return decodeBundle(file);
}
