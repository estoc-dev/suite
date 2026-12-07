import type { Client } from "@estoc/app";
import type { ChatMessageData } from "@estoc/chat";
import { chatMessagesList, contactsList, givenCardsList, writtenCardsList } from "@estoc/chat/app";
import type { GivenCardData, RecordedContactData, WrittenCardData } from "@estoc/correspondence";

export interface WrittenCard extends WrittenCardData {
  readonly file: Uint8Array;
}

export interface ChatReading {
  readonly blobCount: number;
  readonly writtenCard: WrittenCard | undefined;
  readonly contacts: readonly RecordedContactData[];
  readonly givenCards: readonly GivenCardData[];
  readonly messages: readonly ChatMessageData[];
}

/** why: the lists are read at one count of blobs, so the rows of one are of the same store as those of another. */
export async function readChat(source: Pick<Client, "rowsOf" | "bundleFileOf">): Promise<ChatReading> {
  const writtenCards = await source.rowsOf(writtenCardsList, 0);
  const { blobCount } = writtenCards;
  const contacts = await source.rowsOf(contactsList, 0, undefined, blobCount);
  const givenCards = await source.rowsOf(givenCardsList, 0, undefined, blobCount);
  const messages = await source.rowsOf(chatMessagesList, 0, undefined, blobCount);
  const [writtenCard] = writtenCards.rows;
  return {
    blobCount,
    writtenCard:
      writtenCard === undefined
        ? undefined
        : { ...writtenCard.data, file: await source.bundleFileOf(writtenCard.data.card.link) },
    contacts: contacts.rows.map(({ data }) => data),
    givenCards: givenCards.rows.map(({ data }) => data),
    messages: messages.rows.map(({ data }) => data),
  };
}
