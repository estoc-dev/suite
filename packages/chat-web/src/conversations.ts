import type { ChatMessageData } from "@estoc/chat";
import {
  type CardOfCorrespondent,
  type CardsOfStore,
  type GivenCardData,
  latestCardGivenBy,
} from "@estoc/correspondence";
import type { Link, Reference } from "@estoc/object";

export interface Conversation {
  readonly other: Reference<unknown>;
  readonly cardOfOther: CardOfCorrespondent | undefined;
  readonly ownGivenCards: readonly GivenCardData[];
  readonly messages: readonly ChatMessageData[];
}

export interface Conversations {
  readonly contacts: readonly Conversation[];
  readonly others: readonly Conversation[];
}

export interface Correspondence extends CardsOfStore {
  readonly messages: readonly ChatMessageData[];
}

const order = (one: string, other: string): number => Number(one > other) - Number(one < other);

/**
 * why: a message or a given card that is neither from the identifier nor to it is in no conversation, as
 * the lists hold every one that the store took, whoever it is to.
 */
export function conversationsOf(
  self: Link<unknown>,
  { contacts, givenCards, messages }: Correspondence,
): Conversations {
  const otherOf = ({ from, to }: Pick<ChatMessageData, "from" | "to">): Reference<unknown> | undefined => {
    if (from.link === self) return to;
    return to.link === self ? from : undefined;
  };
  const others = new Map<Link<unknown>, Reference<unknown>>();
  for (const { identifier } of contacts) others.set(identifier.link, identifier);
  for (const row of [...givenCards, ...messages]) {
    const other = otherOf(row);
    if (other !== undefined && !others.has(other.link)) others.set(other.link, other);
  }
  const conversations = Array.from(
    others.values(),
    (other): Conversation => ({
      other,
      cardOfOther: latestCardGivenBy(other.link, self, { contacts, givenCards }),
      ownGivenCards: givenCards.filter(({ from, to }) => from.link === self && to.link === other.link),
      messages: messages.filter((message) => otherOf(message)?.link === other.link),
    }),
  ).sort(
    (one, other) =>
      Number(one.cardOfOther === undefined) - Number(other.cardOfOther === undefined) ||
      order(one.cardOfOther?.name ?? "", other.cardOfOther?.name ?? "") ||
      order(one.other.link, other.other.link),
  );
  const isWrittenTo = ({ ownGivenCards, messages }: Conversation): boolean =>
    ownGivenCards.length > 0 || messages.some(({ from }) => from.link === self);
  return {
    contacts: conversations.filter(isWrittenTo),
    others: conversations.filter((conversation) => !isWrittenTo(conversation)),
  };
}
