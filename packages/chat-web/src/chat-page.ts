import { type Client, CurrentReading, receiveBundleFile } from "@estoc/app";
import { MessageSends, textSchema } from "@estoc/chat";
import { contactSchema, type RecordedContactData, type WrittenCardData } from "@estoc/correspondence";
import { signatureSchema } from "@estoc/identity";
import { DataObject, encodeObject } from "@estoc/object";
import { type ChatReading, readChat } from "./chat-reading.ts";
import { makeCardAtCarrier } from "./start.ts";

export type ChatSource = Pick<
  Client,
  "snapshot" | "readHeadOtherThan" | "perform" | "writeRoot" | "bundleFileOf" | "readBlob"
>;

export class ChatPage {
  readonly reading: CurrentReading<ChatReading>;
  readonly sends: MessageSends;
  readonly #source: ChatSource;

  constructor(source: ChatSource) {
    this.#source = source;
    this.reading = new CurrentReading(source, (snapshot) => readChat(snapshot, source));
    this.sends = new MessageSends(source, this.reading);
  }

  async start(carrierOrigin: string, name: string): Promise<void> {
    await this.reading.findAfter(
      () => makeCardAtCarrier(this.#source, carrierOrigin, name),
      ({ writtenCard }) => writtenCard,
      "Your card was not made. This store was asked to sign it, and does not list it among its cards.",
    );
  }

  async addContact(cardFile: Uint8Array): Promise<RecordedContactData> {
    const receivedBundle = (await this.#source.perform(receiveBundleFile, { file: cardFile })).result;
    const root = await receivedBundle.readLinkedObject(receivedBundle.data.root.link);
    const card = new DataObject(root, signatureSchema);
    return this.reading.findAfter(
      () => this.#source.writeRoot(encodeObject(contactSchema, { card })),
      ({ contacts }) => contacts.find((contact) => contact.card.link === card.link),
      "The link holds no card that the contacts of this store list.",
    );
  }

  async giveCard({ identity, card }: WrittenCardData, to: RecordedContactData["identity"]): Promise<void> {
    await this.sends.send({ from: identity.link, to: to.link, body: await this.#source.readBlob(card.link) });
  }

  async sendText({ identity }: WrittenCardData, to: RecordedContactData["identity"], text: string): Promise<void> {
    await this.sends.send({ from: identity.link, to: to.link, body: encodeObject(textSchema, { text }) });
  }
}
