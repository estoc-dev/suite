import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { encodeObject, LinkValue, type TypedObject } from "@estoc/object";
import { mailboxSchema } from "../src/index.ts";

export function mailboxBundle(key: Uint8Array, transport: TypedObject): Bundle {
  const mailbox = encodeObject(mailboxSchema, { key, transport: new LinkValue(transport.link) });
  const closure = [mailbox, ...mailboxSchema.blobs, transport, ...transport.schema.blobs];
  return decodeBundle(encodeBundle(mailbox.link, closure));
}
