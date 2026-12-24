import type { Bundle } from "@estoc/bundle";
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

export function fetchMailboxOfferAnswerAt(origin: CarrierOrigin): Promise<Bundle> {
  return fetchBundle(origin.urlAt("/"));
}

export function decodeMailboxOffer(answer: Bundle, origin: CarrierOrigin): MailboxOffer {
  const object = new DataObject(new Closure(answer.root, answer.blobs).root, mailboxOfferSchema);
  if (object.data.origin !== origin.toString())
    throw new Error(`the Mailbox offer at ${origin} names ${object.data.origin}`);
  return new MailboxOffer(object);
}

export async function fetchMailboxOfferAt(origin: CarrierOrigin): Promise<MailboxOffer> {
  return decodeMailboxOffer(await fetchMailboxOfferAnswerAt(origin), origin);
}
