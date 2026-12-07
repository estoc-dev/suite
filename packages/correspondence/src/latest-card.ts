import type { SignatureData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { type EncodedObject, type Link, LinkValue } from "@estoc/object";
import type { UnixMilliseconds } from "@estoc/schema";
import type { Collection } from "@estoc/store";
import { contacts } from "./contacts.ts";
import { givenCards } from "./given-cards.ts";

export interface CardOfCorrespondent {
  readonly card: Link<EncodedObject<SignatureData>>;
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly at: UnixMilliseconds;
}

/**
 * why: only the cards that the store recorded and those given in a message to `recipient` are read,
 * and no other card of `correspondent` that the store holds. One that was given to someone else may
 * name a mailbox that is not for `recipient` to write to, and anyone can send it to this store.
 */
export async function latestCardGivenBy(
  correspondent: Link<unknown>,
  recipient: Link<unknown>,
  snapshot: Collection,
): Promise<CardOfCorrespondent> {
  const cards: CardOfCorrespondent[] = [];
  const recorded = contacts.rowsWhere("identifier", new LinkValue(correspondent)).boundTo(snapshot);
  for await (const { data } of recorded) cards.push({ card: data.card.link, mailbox: data.mailbox.link, at: data.at });
  const given = givenCards
    .rowsWhere("from", new LinkValue(correspondent))
    .rowsWhere("to", new LinkValue(recipient))
    .boundTo(snapshot);
  for await (const { data } of given) cards.push({ card: data.card.link, mailbox: data.mailbox.link, at: data.at });
  // why: two cards of one time are told apart by their links, so each reading picks the same one.
  const latest = cards
    .sort((one, other) => one.at - other.at || Number(one.card > other.card) - Number(one.card < other.card))
    .at(-1);
  if (latest === undefined)
    throw new Error(`the store recorded no card of ${correspondent}, and took none that it gave to ${recipient}`);
  return latest;
}
