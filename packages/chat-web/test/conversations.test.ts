import type { ChatMessageData } from "@estoc/chat";
import type { GivenCardData, RecordedContactData } from "@estoc/correspondence";
import { Blob, type Link, LinkValue } from "@estoc/object";
import { describe, expect, it } from "vitest";
import { conversationsOf } from "../src/conversations.ts";

const linkNamed = <T>(name: string): Link<T> =>
  // biome-ignore lint/nursery/noUnsafeTypeAssertion: the conversations are told from the links alone, and what they name is not read.
  new Blob(new TextEncoder().encode(name)).link as Link<T>;

const [self, friend, stranger, third] = [
  linkNamed("self"),
  linkNamed("friend"),
  linkNamed("stranger"),
  linkNamed("third"),
];

let messageCount = 0;

function text(from: Link<unknown>, to: Link<unknown>): ChatMessageData {
  messageCount += 1;
  return {
    from: new LinkValue(from),
    message: new LinkValue(linkNamed(`message ${messageCount}`)),
    to: new LinkValue(to),
    at: messageCount,
    text: `text ${messageCount}`,
  };
}

const cardOf = (identifier: Link<unknown>, name: string, at = 1): RecordedContactData => ({
  identifier: new LinkValue(identifier),
  card: new LinkValue(linkNamed(`card ${name} ${at}`)),
  name,
  mailbox: new LinkValue(linkNamed(`mailbox ${name} ${at}`)),
  at,
});

function givenCard({ identifier, ...card }: RecordedContactData, to: Link<unknown>): GivenCardData {
  messageCount += 1;
  return {
    from: identifier,
    to: new LinkValue(to),
    message: new LinkValue(linkNamed(`message ${messageCount}`)),
    ...card,
  };
}

const ownCard = cardOf(self, "Self");
const none = { contacts: [], givenCards: [], messages: [] };

const othersOf = (conversations: readonly { readonly other: Link<unknown> }[]) =>
  conversations.map(({ other }) => other);

describe("the conversations of an identifier", () => {
  it("hold the messages from it by whom each is to and the messages to it by whom each is from, in the order given", () => {
    const messages = [text(self, friend), text(friend, self), text(self, stranger), text(self, friend)];
    const { contacts } = conversationsOf(self, { ...none, messages });
    expect(new Map(contacts.map(({ other, messages }) => [other, messages]))).toEqual(
      new Map([
        [friend, [messages[0], messages[1], messages[3]]],
        [stranger, [messages[2]]],
      ]),
    );
  });

  it("hold no message and no given card that is neither from it nor to it", () => {
    const { contacts, others } = conversationsOf(self, {
      ...none,
      givenCards: [givenCard(cardOf(friend, "Friend"), third)],
      messages: [text(friend, third), text(stranger, third)],
    });
    expect([contacts, others]).toEqual([[], []]);
  });

  it("hold a message from it to itself once", () => {
    const message = text(self, self);
    const { contacts, others } = conversationsOf(self, { ...none, messages: [message] });
    expect([...contacts, ...others].map(({ other, messages }) => [other, messages])).toEqual([[self, [message]]]);
  });

  it("list as contacts those it gave a card or wrote a text to, with the rows of the cards it gave, and as others those it wrote nothing to", () => {
    const [toFriend, replier] = [givenCard(ownCard, friend), linkNamed("replier")];
    const { contacts, others } = conversationsOf(self, {
      contacts: [cardOf(third, "Third")],
      givenCards: [
        toFriend,
        givenCard(cardOf(stranger, "Stranger"), self),
        givenCard(cardOf(replier, "Replier"), self),
      ],
      messages: [text(friend, self), text(stranger, self), text(self, replier)],
    });
    expect(contacts.map(({ other, ownGivenCards }) => [other, ownGivenCards])).toEqual([
      [replier, []],
      [friend, [toFriend]],
    ]);
    expect(othersOf(others)).toEqual([stranger, third]);
  });

  it("name each other by the latest card that the other gave it or that the store recorded, and name none by a card given to someone else", () => {
    const [recorded, later, toThird] = [cardOf(friend, "Friend", 1), cardOf(friend, "Fran", 2), cardOf(stranger, "S")];
    const { others } = conversationsOf(self, {
      contacts: [recorded],
      givenCards: [givenCard(later, self), givenCard(toThird, third)],
      messages: [text(stranger, self)],
    });
    expect(others.map(({ other, cardOfOther }) => [other, cardOfOther])).toEqual([
      [friend, { card: later.card.link, name: "Fran", mailbox: later.mailbox.link, at: 2 }],
      [stranger, undefined],
    ]);
  });

  it("list those with a card by the name on it, and after them those with none", () => {
    const { contacts, others } = conversationsOf(self, {
      contacts: [cardOf(third, "Bea"), cardOf(friend, "Abe")],
      givenCards: [givenCard(ownCard, third), givenCard(ownCard, friend), givenCard(ownCard, stranger)],
      messages: [text(linkNamed("nameless"), self)],
    });
    expect(othersOf(contacts)).toEqual([friend, third, stranger]);
    expect(othersOf(others)).toEqual([linkNamed("nameless")]);
  });
});
