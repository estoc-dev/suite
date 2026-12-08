import type { NamedFunction } from "@estoc/collection";
import type { ValueMap } from "@estoc/object";
import { messagesGivingCard } from "./given-cards.ts";
import { signedMessageOfMessage } from "./messages.ts";

/**
 * must: the function table of a collection queryable holds each of these where it reads `messages` or `givenCards`, or
 * performs `writeMessage` or `sendMessage`.
 */
export const correspondenceFunctions: readonly NamedFunction<ValueMap>[] = [signedMessageOfMessage, messagesGivingCard];
