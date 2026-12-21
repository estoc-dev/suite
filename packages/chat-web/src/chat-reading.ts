import type { Client } from "@estoc/app";
import type { ChatMessageData } from "@estoc/chat";
import { chatMessagesList, contactsList, givenCardsList, writtenCardsList } from "@estoc/chat/app";
import type { GivenCardData, RecordedContactData, WrittenCardData } from "@estoc/correspondence";
import { readObject } from "@estoc/object";

export interface WrittenCard extends WrittenCardData {
  readonly file: Uint8Array;
}

export interface ChatReading {
  readonly revision: number;
  readonly writtenCard: WrittenCard | undefined;
  readonly contacts: readonly RecordedContactData[];
  readonly givenCards: readonly GivenCardData[];
  readonly messages: readonly ChatMessageData[];
}

export async function readChat(source: Pick<Client, "rowsOf" | "bundleFileOf">): Promise<ChatReading> {
  const writtenCards = await source.rowsOf(writtenCardsList, 0);
  const { revision } = writtenCards;
  const contacts = await source.rowsOf(contactsList, 0, undefined, revision);
  const givenCards = await source.rowsOf(givenCardsList, 0, undefined, revision);
  const messages = await source.rowsOf(chatMessagesList, 0, undefined, revision);
  const [writtenCard] = writtenCards.rows;
  return {
    revision,
    writtenCard:
      writtenCard === undefined
        ? undefined
        : {
            ...writtenCard.data,
            file: await source.bundleFileOf(await readObject(writtenCard, writtenCard.data.card.link)),
          },
    contacts: contacts.rows.map(({ data }) => data),
    givenCards: givenCards.rows.map(({ data }) => data),
    messages: messages.rows.map(({ data }) => data),
  };
}
