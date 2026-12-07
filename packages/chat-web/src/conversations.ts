import type { ChatMessageData } from "@estoc/chat";
import type { Link } from "@estoc/object";

export interface Conversations {
  readonly messagesWith: ReadonlyMap<Link<unknown>, readonly ChatMessageData[]>;
  readonly strangers: readonly Link<unknown>[];
}

/**
 * why: a message that is neither from the identifier nor to it is in no conversation, as the list holds
 * every signed text that the store took, whoever it is to.
 */
export function conversationsOf(
  self: Link<unknown>,
  messages: readonly ChatMessageData[],
  identifiersOfContacts: ReadonlySet<Link<unknown>>,
): Conversations {
  const messagesWith = new Map<Link<unknown>, ChatMessageData[]>();
  const strangers = new Set<Link<unknown>>();
  for (const message of messages) {
    const [from, to] = [message.from.link, message.to.link];
    if (from !== self && to !== self) continue;
    const other = from === self ? to : from;
    messagesWith.set(other, [...(messagesWith.get(other) ?? []), message]);
    if (from !== self && !identifiersOfContacts.has(from)) strangers.add(from);
  }
  return { messagesWith, strangers: [...strangers] };
}
