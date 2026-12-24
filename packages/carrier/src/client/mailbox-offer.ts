import { httpTransport } from "@estoc/mailbox/http";
import { Closure, DataObject, encodeObject, Model } from "@estoc/object";

import { hex } from "@scure/base";
import { CarrierOrigin } from "../carrier-origin.ts";
import { mailboxOfferSchema } from "../schemas.ts";
import { fetchBundle, postPublicKey } from "./requests.ts";

export class MailboxOffer extends Model<typeof mailboxOfferSchema> {
  readonly #origin: CarrierOrigin;

  constructor(object: DataObject<typeof mailboxOfferSchema>) {
    super(object);
    this.#origin = new CarrierOrigin(object.data.origin);
  }

  /**
   * why: where the offer came from is not asked, as the carrier at the origin that it names opens a mailbox
   * only by the offer that it makes itself.
   */
  async open(publicKey: Uint8Array): Promise<DataObject<typeof httpTransport.schema>> {
    await postPublicKey(this.#origin.urlAt(`/${this.link}`), publicKey);
    return encodeObject(httpTransport.schema, { url: this.#origin.urlAt(`/${hex.encode(publicKey)}`).href });
  }
}

export async function fetchMailboxOfferAt(origin: CarrierOrigin): Promise<MailboxOffer> {
  const bundle = await fetchBundle(origin.urlAt("/"));
  // why: an answer may leave out the schema, which this end holds whatever the carrier attaches.
  const object = new DataObject(bundle.rootOver(await Closure.readFrom(mailboxOfferSchema)), mailboxOfferSchema);
  if (object.data.origin !== origin.toString())
    throw new Error(`the Mailbox offer at ${origin} names ${object.data.origin}`);
  return new MailboxOffer(object);
}
