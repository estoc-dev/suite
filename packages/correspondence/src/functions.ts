import type { ValueMap } from "@estoc/object";
import type { NamedFunction } from "@estoc/store";
import { messagesGivingCard } from "./given-cards.ts";
import { signedMessageOfMessage } from "./messages.ts";

/**
 * must: the function table of a store holds each of these where it reads `messages` or `givenCards`, or
 * performs `writeMessage` or `sendMessage`.
 */
export const correspondenceFunctions: readonly NamedFunction<ValueMap>[] = [signedMessageOfMessage, messagesGivingCard];
