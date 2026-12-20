import { encodeObject, LinkValue } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { inboundSchema } from "@estoc/task";
import { describe, expect, it } from "vitest";
import { Delivery } from "../src/delivery.ts";
import { mailboxSchema, outboundSchema } from "../src/index.ts";

const note = schema("Note", { text: string() });
const bundle = encodeObject(note, { text: "hello, Bob" });
const transport = encodeObject(schema("Transport", { place: string() }), { place: "here" });
const mailboxWithKey = (fill: number) =>
  encodeObject(mailboxSchema, { key: new Uint8Array(32).fill(fill), transport: new LinkValue(transport.link) });
const mailbox = mailboxWithKey(1);
const other = mailboxWithKey(2);

describe("a delivery", () => {
  it("has as blobs its object and the closure of its schema, and not the bundle or the mailbox it links to", () => {
    const inbound = encodeObject(inboundSchema, {
      bundle: new LinkValue(bundle.link),
      at: 1000,
      via: new LinkValue(mailbox.link),
    });
    const delivery = new Delivery(inbound, mailbox.link);
    expect(delivery.blobs.map(({ link }) => link)).toEqual([
      inbound.link,
      ...inboundSchema.blobs.map(({ link }) => link),
    ]);
  });

  it("is refused when its Outbound links to another mailbox than it is given", () => {
    const outbound = encodeObject(outboundSchema, {
      bundle: new LinkValue(bundle.link),
      mailbox: new LinkValue(other.link),
      at: 1000,
    });
    expect(() => new Delivery(outbound, mailbox.link)).toThrow(
      `${outbound.link} does not link to ${mailbox.link} as its mailbox`,
    );
  });

  it.each([
    ["came in via another mailbox", { via: new LinkValue(other.link) }],
    ["was handed over out of band", {}],
  ])("is refused when its Inbound %s", (_, viaField) => {
    const inbound = encodeObject(inboundSchema, { bundle: new LinkValue(bundle.link), at: 1000, ...viaField });
    expect(() => new Delivery(inbound, mailbox.link)).toThrow(
      `${inbound.link} does not link to ${mailbox.link} as its mailbox`,
    );
  });
});
