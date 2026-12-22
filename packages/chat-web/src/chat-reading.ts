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

export async function readChat(source: Pick<Client, "snapshot" | "bundleFileOf">): Promise<ChatReading> {
  const snapshot = await source.snapshot();
  const writtenCards = await snapshot.rowsOf(writtenCardsList, 0);
  const contacts = await snapshot.rowsOf(contactsList, 0);
  const givenCards = await snapshot.rowsOf(givenCardsList, 0);
  const messages = await snapshot.rowsOf(chatMessagesList, 0);
  const [writtenCard] = writtenCards.rows;
  return {
    revision: snapshot.revision,
    writtenCard:
      writtenCard === undefined
        ? undefined
        : {
            ...writtenCard.data,
            file: await source.bundleFileOf(await readObject(writtenCard.data.card)),
          },
    contacts: contacts.rows.map(({ data }) => data),
    givenCards: givenCards.rows.map(({ data }) => data),
    messages: messages.rows.map(({ data }) => data),
  };
}
