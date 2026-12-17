import { type Bundle, decodeBundle, encodeBundle } from "@estoc/bundle";
import { type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import { type MailboxData, mailboxSchema } from "../src/index.ts";

export type MailboxBundle = Bundle & { readonly link: Link<DataObject<MailboxData>> };

export function mailboxBundle(key: Uint8Array, transport: DataObject): MailboxBundle {
  const mailbox = encodeObject(mailboxSchema, { key, transport: new LinkValue(transport.link) });
  const closure = [mailbox, ...mailboxSchema.blobs, transport, ...transport.schema.blobs];
  return decodeBundle(encodeBundle(mailbox.link, closure)) as MailboxBundle;
}
