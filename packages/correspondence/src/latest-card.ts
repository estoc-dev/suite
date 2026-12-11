import type { SignatureData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import type { EncodedObject, Link } from "@estoc/object";
import type { QueryableSnapshot } from "@estoc/query";
import type { UnixMilliseconds } from "@estoc/schema";
import { contacts, type RecordedContactData } from "./contacts.ts";
import { type GivenCardData, givenCards } from "./given-cards.ts";

export interface CardOfCorrespondent {
  readonly card: Link<EncodedObject<SignatureData>>;
  readonly name: string;
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly at: UnixMilliseconds;
}

export interface CardsOfStore {
  readonly contacts: readonly RecordedContactData[];
  readonly givenCards: readonly GivenCardData[];
}

/**
 * why: only the cards that the store recorded and those given in a message to `recipient` count, and
 * no other card of `correspondent` that the store holds. One that was given to someone else may name a
 * mailbox that is not for `recipient` to write to, and anyone can send it to this store.
 */
export function latestCardGivenBy(
  correspondent: Link<unknown>,
  recipient: Link<unknown>,
  cards: CardsOfStore,
): CardOfCorrespondent | undefined {
  return [
    ...cards.contacts.filter(({ identifier }) => identifier.link === correspondent),
    ...cards.givenCards.filter(({ from, to }) => from.link === correspondent && to.link === recipient),
  ]
    .map(({ card, name, mailbox, at }) => ({ card: card.link, name, mailbox: mailbox.link, at }))
    .sort(
      // why: two cards of one time are told apart by their links, so each reading picks the same one.
      (one, other) => one.at - other.at || Number(one.card > other.card) - Number(one.card < other.card),
    )
    .at(-1);
}

export async function readLatestCardGivenBy(
  correspondent: Link<unknown>,
  recipient: Link<unknown>,
  snapshot: QueryableSnapshot,
): Promise<CardOfCorrespondent> {
  const cards = { contacts: [] as RecordedContactData[], givenCards: [] as GivenCardData[] };
  for (const { data } of await snapshot.rowsOf(contacts)) cards.contacts.push(data);
  for (const { data } of await snapshot.rowsOf(givenCards)) cards.givenCards.push(data);
  const latest = latestCardGivenBy(correspondent, recipient, cards);
  if (latest === undefined)
    throw new Error(`the store recorded no card of ${correspondent}, and took none that it gave to ${recipient}`);
  return latest;
}
