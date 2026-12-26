import type { Link } from "@estoc/object";
import type { Reading } from "@estoc/task";
import { contacts, type RecordedContactData } from "./contacts.ts";
import { type GivenCardData, givenCards } from "./given-cards.ts";

export type CardOfCorrespondent = Pick<RecordedContactData, "card" | "name" | "mailbox" | "at">;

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
    .sort(
      // why: two cards of one time are told apart by their links, so each reading picks the same one.
      (one, other) =>
        one.at - other.at || Number(one.card.link > other.card.link) - Number(one.card.link < other.card.link),
    )
    .at(-1);
}

export async function readLatestCardGivenBy(
  correspondent: Link<unknown>,
  recipient: Link<unknown>,
  reading: Reading,
): Promise<CardOfCorrespondent> {
  const [contactRows, givenCardRows] = [
    await (await reading.rowsOf(contacts)).readRoots(),
    await (await reading.rowsOf(givenCards)).readRoots(),
  ];
  const cards = {
    contacts: Array.from(contactRows.members.values(), ({ data }) => data),
    givenCards: Array.from(givenCardRows.members.values(), ({ data }) => data),
  };
  const latest = latestCardGivenBy(correspondent, recipient, cards);
  if (latest === undefined)
    throw new Error(`the store recorded no card of ${correspondent}, and took none that it gave to ${recipient}`);
  return latest;
}
