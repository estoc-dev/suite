import { httpTransport } from "@estoc/mailbox/http";
import { type DataObject, encodeObject, type Link } from "@estoc/object";
import type { DataOf } from "@estoc/schema";
import { hex } from "@scure/base";
import type { MailboxOfferData, MailboxTerms } from "../schemas.ts";
import type { ServiceOrigin } from "../service-origin.ts";
import { postPublicKey } from "./requests.ts";

type HttpTransportData = DataOf<typeof httpTransport.schema>;

export class MailboxOffer {
  readonly link: Link<DataObject<MailboxOfferData>>;
  readonly terms: MailboxTerms;
  readonly #origin: ServiceOrigin;

  constructor(offer: DataObject<MailboxOfferData>, origin: ServiceOrigin) {
    const { identity: _, ...terms } = offer.data;
    this.link = offer.link;
    this.terms = terms;
    this.#origin = origin;
  }

  async open(publicKey: Uint8Array): Promise<DataObject<HttpTransportData>> {
    await postPublicKey(this.#origin.urlAt(`/${this.link}`), publicKey);
    return encodeObject(httpTransport.schema, { url: this.#origin.urlAt(`/${hex.encode(publicKey)}`).href });
  }
}
