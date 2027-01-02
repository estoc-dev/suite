import type { Client, PagedSnapshot } from "@estoc/app";
import type { ChatMessageData } from "@estoc/chat";
import {
  chatMessagesList,
  contactsList,
  givenCardsList,
  messageDeliveriesList,
  writtenCardsList,
} from "@estoc/chat/app";
import type { GivenCardData, MessageDeliveryData, RecordedContactData, WrittenCardData } from "@estoc/correspondence";

export interface WrittenCard extends WrittenCardData {
  readonly file: Uint8Array;
}

export interface ChatReading {
  readonly writtenCard: WrittenCard | undefined;
  readonly contacts: readonly RecordedContactData[];
  readonly givenCards: readonly GivenCardData[];
  readonly messages: readonly ChatMessageData[];
  readonly messageDeliveries: readonly MessageDeliveryData[];
}

export async function readChat(snapshot: PagedSnapshot, source: Pick<Client, "bundleFileOf">): Promise<ChatReading> {
  const writtenCards = await snapshot.pageOf(writtenCardsList, 0);
  const contacts = await snapshot.pageOf(contactsList, 0);
  const givenCards = await snapshot.pageOf(givenCardsList, 0);
  const messages = await snapshot.pageOf(chatMessagesList, 0);
  const messageDeliveries = await snapshot.pageOf(messageDeliveriesList, 0);
  const [writtenCard] = writtenCards.rows;
  return {
    writtenCard:
      writtenCard === undefined
        ? undefined
        : {
            ...writtenCard.data,
            file: await source.bundleFileOf(await writtenCard.readLinkedObject(writtenCard.data.card.link)),
          },
    contacts: contacts.rows.map(({ data }) => data),
    givenCards: givenCards.rows.map(({ data }) => data),
    messages: messages.rows.map(({ data }) => data),
    messageDeliveries: messageDeliveries.rows.map(({ data }) => data),
  };
}
