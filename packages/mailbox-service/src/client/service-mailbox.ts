import { encodeBundle } from "@estoc/bundle";
import { Caller } from "@estoc/channel";
import { identityKit, type SignedIdentityObject } from "@estoc/identity";
import { type Arrival, type MailboxData, mailboxSchema, type Pickup } from "@estoc/mailbox";
import { type EncodedObject, encodeObject, type Link, LinkValue, linkOf, readObject } from "@estoc/object";
import type { Actor } from "@estoc/people";
import type { Reading } from "@estoc/store";
import { socketChannel } from "@estoc/websocket";
import { hex } from "@scure/base";
import { acknowledgementOpening } from "../acknowledgements.ts";
import { dropCall, pickUpCall } from "../pickup-calls.ts";
import { mailboxAcknowledgementSchema, mailboxRequestSchema, pickupRequestSchema, receiptSchema } from "../schemas.ts";
import { latestServiceOf } from "./service.ts";

const { signatures } = identityKit;

class ServicePickup implements Pickup {
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly #request: Link<unknown>;
  readonly #url: URL;
  readonly #actor: Actor;
  readonly #reading: () => Promise<Reading>;

  constructor(
    target: {
      readonly mailbox: Link<EncodedObject<MailboxData>>;
      readonly request: Link<unknown>;
      readonly url: URL;
    },
    actor: Actor,
    reading: () => Promise<Reading>,
  ) {
    this.mailbox = target.mailbox;
    this.#request = target.request;
    this.#url = target.url;
    this.#actor = actor;
    this.#reading = reading;
  }

  /**
   * why: it keeps no account of what it handed out. The service is asked again only once the receiver
   * asks for more than the answer before held, by when the receiver has dropped what it is done with,
   * so all that the next answer holds is handed out.
   */
  async *arrivals(signal?: AbortSignal): AsyncGenerator<Arrival> {
    if (signal?.aborted) return;
    const channel = socketChannel(new WebSocket(this.#url));
    const caller = new Caller(channel);
    const close = () => channel.close();
    signal?.addEventListener("abort", close, { once: true });
    try {
      for (;;) {
        const request = encodeObject(pickupRequestSchema, { mailbox: new LinkValue(this.#request) });
        const { ciphertexts } = await caller.call(pickUpCall, { request: await this.#signAsFile(request) });
        if (ciphertexts.length === 0) return;
        for (const ciphertext of ciphertexts) {
          if (signal?.aborted) return;
          yield { ciphertext, drop: () => this.#drop(ciphertext, caller) };
        }
      }
    } catch (error) {
      if (signal?.aborted !== true) throw error;
    } finally {
      signal?.removeEventListener("abort", close);
      channel.close();
    }
  }

  async #drop(ciphertext: Uint8Array, caller: Caller): Promise<void> {
    const receipt = encodeObject(receiptSchema, {
      mailbox: new LinkValue(this.#request),
      ciphertext: new LinkValue(linkOf(ciphertext)),
    });
    await caller.call(dropCall, { receipt: await this.#signAsFile(receipt) });
  }

  async #signAsFile(object: EncodedObject): Promise<Uint8Array<ArrayBuffer>> {
    const signature = await this.#actor.sign(object, await this.#reading());
    return encodeBundle(signature.link, [...signature.blobs, object.bytes]);
  }
}

export class ServiceMailbox {
  readonly mailbox: Link<EncodedObject<MailboxData>>;
  readonly opener: SignedIdentityObject;
  readonly #request: Link<unknown>;
  readonly #pickupUrl: URL;

  constructor(target: {
    readonly mailbox: Link<EncodedObject<MailboxData>>;
    readonly opener: SignedIdentityObject;
    readonly request: Link<unknown>;
    readonly pickupUrl: URL;
  }) {
    this.mailbox = target.mailbox;
    this.opener = target.opener;
    this.#request = target.request;
    this.#pickupUrl = target.pickupUrl;
  }

  pickup(actor: Actor, reading: () => Promise<Reading>): Pickup {
    return new ServicePickup({ mailbox: this.mailbox, request: this.#request, url: this.#pickupUrl }, actor, reading);
  }
}

/**
 * why: a store holds mailboxes that it did not open at a service, as those of others are, so one with
 * no record of its opening is answered with none rather than thrown.
 */
export async function serviceMailboxAt(
  mailbox: Link<EncodedObject<MailboxData>>,
  reading: Reading,
): Promise<ServiceMailbox | undefined> {
  const { key, transport } = (await readObject(reading, mailbox, mailboxSchema)).data;
  const link = await acknowledgementOpening(transport.link, reading);
  if (link === undefined) return undefined;
  // why: the signature is verified, and not held to the current identity version of the service: what
  // the store recorded as opened stays so, though a later version takes out the key that signed it.
  const { signedIdentity, object } = await signatures.read(link, reading);
  const { request, pickupId } = (await readObject(reading, object, mailboxAcknowledgementSchema)).data;
  const requestSignature = await signatures.read(request.link, reading);
  const { key: requestedKey } = (await readObject(reading, requestSignature.object, mailboxRequestSchema)).data;
  // why: the record at this transport is of the mailbox of another key, which leaves this one with none.
  if (requestedKey.length !== key.length || requestedKey.some((byte, at) => byte !== key[at])) return undefined;
  const { identifier } = signedIdentity.identity;
  const service = await latestServiceOf(identifier, reading);
  if (service === undefined) throw new Error(`the store holds no Service of ${identifier}`);
  return new ServiceMailbox({
    mailbox,
    opener: requestSignature.signedIdentity,
    request: request.link,
    pickupUrl: service.origin.urlAt(`/${hex.encode(pickupId)}`),
  });
}
