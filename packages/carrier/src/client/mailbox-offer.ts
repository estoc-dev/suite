import { httpTransport } from "@estoc/mailbox/http";
import { type Blob, blobsOf, DataObject, encodeObject, Model } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { hex } from "@scure/base";
import { CarrierOrigin } from "../carrier-origin.ts";
import { type MailboxOfferData, mailboxOfferSchema } from "../schemas.ts";
import { fetchBundle, postPublicKey } from "./requests.ts";

type HttpTransportData = DataOf<typeof httpTransport.schema>;

export class MailboxOffer extends Model<MailboxOfferData> {
  readonly #origin: CarrierOrigin;

  constructor(object: DataObject<MailboxOfferData>) {
    super(object);
    this.#origin = new CarrierOrigin(object.data.origin);
  }

  get blobs(): readonly Blob[] {
    return blobsOf(this.object);
  }

  /**
   * why: where the offer came from is not asked, as the carrier at the origin that it names opens a mailbox
   * only by the offer that it makes itself.
   */
  async open(publicKey: Uint8Array): Promise<DataObject<HttpTransportData>> {
    await postPublicKey(this.#origin.urlAt(`/${this.link}`), publicKey);
    return encodeObject(httpTransport.schema, { url: this.#origin.urlAt(`/${hex.encode(publicKey)}`).href });
  }
}

export async function fetchMailboxOfferAt(origin: CarrierOrigin): Promise<MailboxOffer> {
  const { root } = await fetchBundle(origin.urlAt("/"));
  const object = new DataObject(root, mailboxOfferSchema);
  if (object.data.origin !== origin.toString())
    throw new Error(`the Mailbox offer at ${origin} names ${object.data.origin}`);
  return new MailboxOffer(object);
}
