import { identityKit, type Signature, type SignedIdentityObject } from "@estoc/identity";
import { httpTransport } from "@estoc/mailbox/http";
import {
  type Bytes,
  type EncodedObject,
  encodeObject,
  type Link,
  LinkValue,
  readObject,
  type Schema,
  type ValueMap,
} from "@estoc/object";
import { type Actor, checkHonors, peopleIn } from "@estoc/people";
import type { DataOf, UnixMilliseconds } from "@estoc/schema";
import { ReceiveBundleTask, type Tasks } from "@estoc/store";
import { hex } from "@scure/base";
import {
  type AccountOfferData,
  acknowledgementSchema,
  type MailboxOfferData,
  type MailboxTerms,
  mailboxAcknowledgementSchema,
  mailboxRequestSchema,
} from "../schemas.ts";
import type { ServiceOrigin } from "../service-origin.ts";
import { RecordOpenedMailboxTask } from "./record-opened-mailbox-task.ts";
import { postSigned } from "./requests.ts";

const { signatures } = identityKit;

type HttpTransportData = DataOf<typeof httpTransport.schema>;

/**
 * why: `origin` is where its offers were taken, which a Service that the service signs later at
 * another origin does not change.
 */
export class OfferingService {
  readonly signedIdentity: SignedIdentityObject;
  readonly origin: ServiceOrigin;
  readonly tasks: Tasks;

  constructor(signedIdentity: SignedIdentityObject, origin: ServiceOrigin, tasks: Tasks) {
    this.signedIdentity = signedIdentity;
    this.origin = origin;
    this.tasks = tasks;
  }

  async requestAcknowledgement<K extends string, F extends Readonly<Record<K, LinkValue<unknown>>> & ValueMap>(
    offer: Link<unknown>,
    request: { readonly signature: Signature; readonly blobs: readonly Bytes<unknown>[] },
    schema: Schema<F>,
    field: K,
  ): Promise<{ readonly signature: Signature; readonly data: F }> {
    const answer = await postSigned(this.origin.urlAt(`/${offer}`), request.signature, request.blobs);
    await this.tasks.run(new ReceiveBundleTask(answer, this.origin.object));
    const reading = await this.tasks.reading();
    const people = peopleIn(reading);
    const acknowledgement = await signatures.read(answer.link, reading);
    await checkHonors(people, acknowledgement);
    const service = await people.personIdentifiedBy(this.signedIdentity.identity.identifier);
    if (service?.hasSigned(acknowledgement) !== true) {
      throw new Error("the acknowledgement is signed for another identifier than the service's");
    }
    const { data } = await readObject(reading, acknowledgement.object, schema);
    const acknowledgedSignature = data[field].link;
    if (acknowledgedSignature !== request.signature.link)
      throw new Error(`the acknowledgement is of ${acknowledgedSignature}, not the one sent`);
    return { signature: acknowledgement, data };
  }
}

export interface Account {
  readonly signedIdentity: SignedIdentityObject;
  readonly service: SignedIdentityObject;
  readonly at: UnixMilliseconds;
  readonly link: Link<unknown>;
}

export class AccountOffer {
  readonly service: SignedIdentityObject;
  readonly link: Link<EncodedObject<AccountOfferData>>;
  readonly #offeringService: OfferingService;

  constructor(link: Link<EncodedObject<AccountOfferData>>, offeringService: OfferingService) {
    this.service = offeringService.signedIdentity;
    this.link = link;
    this.#offeringService = offeringService;
  }

  async accept(actor: Actor): Promise<Account> {
    // why: the service holds the offer, so it is left out.
    const acceptance = await actor.sign({ link: this.link }, await this.#offeringService.tasks.reading());
    const { signature, data } = await this.#offeringService.requestAcknowledgement(
      this.link,
      { signature: acceptance, blobs: [] },
      acknowledgementSchema,
      "acceptance",
    );
    return {
      signedIdentity: acceptance.signedIdentity,
      service: signature.signedIdentity,
      at: data.at,
      link: signature.link,
    };
  }
}

export class MailboxOffer {
  readonly service: SignedIdentityObject;
  readonly link: Link<EncodedObject<MailboxOfferData>>;
  readonly terms: MailboxTerms;
  readonly #offeringService: OfferingService;

  constructor(offer: EncodedObject<MailboxOfferData>, offeringService: OfferingService) {
    const { identity: _, ...terms } = offer.data;
    this.service = offeringService.signedIdentity;
    this.link = offer.link;
    this.terms = terms;
    this.#offeringService = offeringService;
  }

  async open(actor: Actor, key: Uint8Array): Promise<EncodedObject<HttpTransportData>> {
    const { origin, tasks } = this.#offeringService;
    const request = encodeObject(mailboxRequestSchema, { offer: new LinkValue(this.link), key });
    // why: the service holds the offer and the schemas, so they are left out.
    const signature = await actor.sign(request, await tasks.reading());
    const { signature: acknowledgement, data } = await this.#offeringService.requestAcknowledgement(
      this.link,
      { signature, blobs: [request.bytes] },
      mailboxAcknowledgementSchema,
      "request",
    );
    const transport = encodeObject(httpTransport.schema, { url: origin.urlAt(`/${hex.encode(data.sendId)}`).href });
    await tasks.run(new RecordOpenedMailboxTask(transport, acknowledgement.link));
    return transport;
  }
}
