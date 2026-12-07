import type { ChatMessageData } from "@estoc/chat";
import { type Link, LinkValue, linkOf } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { conversationsOf } from "../src/conversations.ts";

const linkNamed = (name: string): Link<never> => linkOf(new TextEncoder().encode(name)) as Link<never>;

const [self, contact, stranger, third] = ["self", "contact", "stranger", "third"].map(linkNamed) as [
  Link<never>,
  Link<never>,
  Link<never>,
  Link<never>,
];

let written = 0;

const contacts = new Set([contact]);

function text(from: Link<never>, to: Link<never>): ChatMessageData {
  written += 1;
  return {
    from: new LinkValue(from),
    message: new LinkValue(linkNamed(`message ${written}`)),
    to: new LinkValue(to),
    at: written,
    text: `text ${written}`,
    hasOutbound: false,
  };
}

describe("the conversations of an identifier", () => {
  it("hold the messages from it by whom each is to and the messages to it by whom each is from, in the order given", () => {
    const messages = [text(self, contact), text(contact, self), text(self, stranger), text(self, contact)];
    const { messagesWith } = conversationsOf(self, messages, contacts);
    expect([...messagesWith]).toEqual([
      [contact, [messages[0], messages[1], messages[3]]],
      [stranger, [messages[2]]],
    ]);
  });

  it("hold no message that is neither from it nor to it", () => {
    const { messagesWith, strangers } = conversationsOf(self, [text(contact, third), text(stranger, third)], contacts);
    expect([...messagesWith]).toEqual([]);
    expect(strangers).toEqual([]);
  });

  it("hold a message from it to itself once", () => {
    const message = text(self, self);
    expect([...conversationsOf(self, [message], contacts).messagesWith]).toEqual([[self, [message]]]);
  });

  it("name as strangers those who wrote to it and are of no contact, each once, and not itself", () => {
    const messages = [
      text(stranger, self),
      text(contact, self),
      text(stranger, self),
      text(self, third),
      text(self, self),
    ];
    expect(conversationsOf(self, messages, contacts).strangers).toEqual([stranger]);
  });
});
