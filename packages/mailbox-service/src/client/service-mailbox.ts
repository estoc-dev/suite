import { answerCalls, answerTo, Caller, channelClosingOnAbort } from "@estoc/channel";
import type { SignedIdentityObject } from "@estoc/identity";
import type { MailboxData } from "@estoc/mailbox";
import { type DataObject, encodeObject, type Link, LinkValue } from "@estoc/object";
import type { Actor } from "@estoc/people";
import type { Reading } from "@estoc/task";
import { socketChannel, socketChannelClosingWithoutSigns } from "@estoc/websocket";
import { hex } from "@scure/base";
import { ARRIVALS_SUFFIX, arrivalCall, dropCall, pickUpCall } from "../pickup-calls.ts";
import { computeCiphertextLink, pickupRequestSchema, receiptSchema } from "../schemas.ts";
import { openingOf } from "./mailbox-opening.ts";
import { latestServiceOf } from "./service.ts";

class PickupCaller {
  readonly #caller: Caller;
  readonly #request: Link<unknown>;
  readonly #actor: Actor;
  readonly #reading: () => Promise<Reading>;

  constructor(caller: Caller, request: Link<unknown>, actor: Actor, reading: () => Promise<Reading>) {
    this.#caller = caller;
    this.#request = request;
    this.#actor = actor;
    this.#reading = reading;
  }

  async pickUp(): Promise<readonly Uint8Array[]> {
    const request = encodeObject(pickupRequestSchema, { mailbox: new LinkValue(this.#request) });
    const { link, blobs } = await this.#sign(request);
    const { result } = await this.#caller.call(pickUpCall, (attach) => ({ request: attach(link, blobs) }));
    return result.ciphertexts;
  }

  async drop(ciphertext: Uint8Array): Promise<void> {
    const receipt = encodeObject(receiptSchema, {
      mailbox: new LinkValue(this.#request),
      ciphertext: new LinkValue(computeCiphertextLink(ciphertext)),
    });
    const { link, blobs } = await this.#sign(receipt);
    await this.#caller.call(dropCall, (attach) => ({ receipt: attach(link, blobs) }));
  }

  async #sign(object: DataObject) {
    const signature = await this.#actor.sign(object, await this.#reading());
    return { link: signature.link, blobs: [...signature.blobs, object] };
  }
}

export interface Arrival {
  readonly ciphertext: Uint8Array;
  drop(): Promise<void>;
}

export class ServicePickup {
  readonly #request: Link<unknown>;
  readonly #url: URL;
  readonly #actor: Actor;
  readonly #reading: () => Promise<Reading>;

  constructor(
    target: { readonly request: Link<unknown>; readonly url: URL },
    actor: Actor,
    reading: () => Promise<Reading>,
  ) {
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
    // why: no sign is asked for here, as an answer that holds ciphertexts can be on its way for longer than
    // the interval at which one is asked for.
    const socket = socketChannel(new WebSocket(this.#url));
    const channel = signal === undefined ? socket : channelClosingOnAbort(socket, signal);
    const caller = new PickupCaller(new Caller(channel), this.#request, this.#actor, this.#reading);
    try {
      for (;;) {
        const ciphertexts = await caller.pickUp();
        if (ciphertexts.length === 0) return;
        for (const ciphertext of ciphertexts) {
          if (signal?.aborted) return;
          yield { ciphertext, drop: () => caller.drop(ciphertext) };
        }
      }
    } catch (error) {
      if (signal?.aborted !== true) throw error;
    } finally {
      channel.close();
    }
  }
}

export class ServiceMailbox {
  readonly opener: SignedIdentityObject;
  readonly #request: Link<unknown>;
  readonly #pickupUrl: URL;
  readonly #arrivalsUrl: URL;

  constructor(target: {
    readonly opener: SignedIdentityObject;
    readonly request: Link<unknown>;
    readonly pickupUrl: URL;
    readonly arrivalsUrl: URL;
  }) {
    this.opener = target.opener;
    this.#request = target.request;
    this.#pickupUrl = target.pickupUrl;
    this.#arrivalsUrl = target.arrivalsUrl;
  }

  pickup(actor: Actor, reading: () => Promise<Reading>): ServicePickup {
    return new ServicePickup({ request: this.#request, url: this.#pickupUrl }, actor, reading);
  }

  /**
   * - why: a call is replied to only once `receiveWhatWaits` is done, since the service calls again, for what
   *   arrived meanwhile, only after the reply.
   * - why: the channel is closed where `receiveWhatWaits` failed, since the service calls a channel as it opens
   *   and then at an arrival alone, so what was left waiting is told of on a channel that is opened after.
   */
  async answerArrivalCalls(receiveWhatWaits: () => Promise<void>, signal: AbortSignal): Promise<void> {
    const socket = socketChannelClosingWithoutSigns(new WebSocket(this.#arrivalsUrl));
    const channel = channelClosingOnAbort(socket, signal);
    const failures: unknown[] = [];
    await answerCalls(channel, [
      answerTo(arrivalCall, async () => {
        try {
          await receiveWhatWaits();
        } catch (error) {
          failures.push(error);
          channel.close();
        }
        return {};
      }),
    ]);
    if (failures.length > 0) throw failures[0];
  }
}

export async function serviceMailboxAt(
  mailbox: Link<DataObject<MailboxData>>,
  reading: Reading,
): Promise<ServiceMailbox | undefined> {
  const opening = await openingOf(mailbox, reading);
  if (opening === undefined) return undefined;
  const { service: identifier, opener, request, pickupId } = opening;
  const service = await latestServiceOf(identifier, reading);
  if (service === undefined) throw new Error(`the store holds no Service of ${identifier}`);
  const pickupPath = `/${hex.encode(pickupId)}`;
  return new ServiceMailbox({
    opener,
    request,
    pickupUrl: service.origin.urlAt(pickupPath),
    arrivalsUrl: service.origin.urlAt(`${pickupPath}${ARRIVALS_SUFFIX}`),
  });
}
