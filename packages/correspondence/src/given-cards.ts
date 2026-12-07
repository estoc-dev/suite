import type { SignatureData } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { type EncodedObject, readObjectNaming, type ValueMap } from "@estoc/object";
import { type DataOf, link, schema, string, unixMilliseconds } from "@estoc/schema";
import { type Index, indexOver, memberObjectOf, NamedFunction, readGroupOfRows } from "@estoc/store";
import { honoredCardsAmong } from "./honored-cards.ts";
import { messages } from "./messages.ts";

const givenCardSchema = schema("Given Card", {
  from: link(),
  to: link(),
  message: link<EncodedObject<SignatureData>>(),
  card: link<EncodedObject<SignatureData>>(),
  name: string(),
  mailbox: link<EncodedObject<MailboxData>>(),
  at: unixMilliseconds(),
});

export type GivenCardData = DataOf<typeof givenCardSchema>;

const honoredCards = honoredCardsAmong(messages.linksAt("body"));

const rowOfCardSchema = schema("Row Of Card", { card: link(), row: link() });

const message = memberObjectOf(messages.rowSchema);
const honoredCard = memberObjectOf(honoredCards.rowSchema);

const rowsOfCards = messages
  .rowsTaking(rowOfCardSchema, { card: message.field("body"), row: message.link })
  .union(honoredCards.rowsTaking(rowOfCardSchema, { card: honoredCard.field("signature"), row: honoredCard.link }));

/**
 * why: a message whose body is a card that another identity signed gives no row, as its signer shows
 * the card of someone else and does not say where to write to the signer.
 */
const messagesGivingCard = new NamedFunction(
  "7a757be8-59e2-4a3e-8b2c-e8756d40aca0",
  "the messages whose body is a card that their signer signed",
  givenCardSchema,
  async function* ({ link }, reader) {
    const messagesOfCard: DataOf<typeof messages.rowSchema>[] = [];
    const cards: DataOf<typeof honoredCards.rowSchema>[] = [];
    for (const { data } of (await readGroupOfRows(reader, link, rowOfCardSchema)).rows) {
      const messageOfCard = await readObjectNaming(reader, data.row.link, messages.rowSchema);
      if (messageOfCard !== undefined) messagesOfCard.push(messageOfCard.data);
      const card = await readObjectNaming(reader, data.row.link, honoredCards.rowSchema);
      if (card !== undefined) cards.push(card.data);
    }
    for (const { identifier, signature, name, mailbox, at } of cards)
      for (const { from, to, message } of messagesOfCard)
        if (from.link === identifier.link) yield { from, to, message, card: signature, name, mailbox, at };
  },
);

/**
 * must: the function table of a store holds each of these where it reads `givenCards` or performs
 * `writeMessage` or `sendMessage`.
 */
export const correspondenceFunctions: readonly NamedFunction<ValueMap>[] = [messagesGivingCard];

/**
 * - why: `at` is that of the card and not that of the message, as the cards of one identity are told
 *   apart by when each says it was made, however each came.
 * - must: a row says who gave a card to whom and not that either is an identity of this store; what
 *   reads the rows checks `from` and `to` where it matters.
 * - must: the function table of a store that reads this index also holds the `peopleFunctions` of
 *   `@estoc/people` and the `arrivalFunctions` of `@estoc/store`.
 */
export const givenCards: Index<GivenCardData> = indexOver(rowsOfCards.groupedBy("card"), messagesGivingCard);
