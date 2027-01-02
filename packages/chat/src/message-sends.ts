import {
  type Client,
  type CurrentReading,
  combineStates,
  type Failure,
  HeldState,
  lastValueOf,
  type PageState,
  Submission,
  type SubmissionState,
} from "@estoc/app";
import { type MessageDeliveryData, messageSchema } from "@estoc/correspondence";
import type { identitySchema } from "@estoc/identity";
import { signObjectSchema } from "@estoc/keyring";
import { deliverBundleSchema } from "@estoc/mailbox";
import { type BlobAt, type DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";

/**
 * why: `unrecorded` is told apart from `unknown`, as it has no outcome that another request could come after until the
 * store is next opened.
 */
export type MessageSend =
  | { readonly kind: "sending" }
  | { readonly kind: "accepted" }
  | { readonly kind: "unrecorded"; readonly failure: Failure }
  | { readonly kind: "notSent"; readonly failure: Failure | undefined }
  | {
      readonly kind: "refused" | "unknown";
      readonly problem: string | undefined;
      readonly failure: Failure | undefined;
    };

export interface WrittenMessage {
  readonly from: Link<DataObject<typeof identitySchema>>;
  readonly to: Link<DataObject<typeof identitySchema>>;
  readonly body: BlobAt<TaggedObject>;
}

type DeliveriesReading = Pick<
  CurrentReading<{ readonly messageDeliveries: readonly MessageDeliveryData[] }>,
  "current" | "subscribe" | "readAfter"
>;

function sendOf(
  { awaitedBundle, outcome, isAccepted, problem }: MessageDeliveryData,
  ask: SubmissionState | undefined,
): MessageSend {
  if (isAccepted === true) return { kind: "accepted" };
  if (ask?.isRunning === true) return { kind: "sending" };
  const failure = ask?.failure;
  if (awaitedBundle !== undefined) return failure === undefined ? { kind: "sending" } : { kind: "unrecorded", failure };
  if (outcome === undefined) return { kind: "notSent", failure };
  return { kind: isAccepted === undefined ? "unknown" : "refused", problem, failure };
}

/** why: each ask is held by the request to sign its message, as the message has no link before it is signed. */
export class MessageSends implements PageState<ReadonlyMap<Link<unknown>, MessageSend>> {
  readonly #source: Pick<Client, "readBlob" | "writeRoot">;
  readonly #reading: DeliveriesReading;
  readonly #asks = new HeldState<ReadonlyMap<Link<unknown>, SubmissionState>>(new Map());
  readonly #sends: PageState<ReadonlyMap<Link<unknown>, MessageSend>>;

  constructor(source: Pick<Client, "readBlob" | "writeRoot">, reading: DeliveriesReading) {
    this.#source = source;
    this.#reading = reading;
    this.#sends = combineStates(
      reading,
      this.#asks,
      (state, asks) =>
        new Map(
          lastValueOf(state)?.messageDeliveries.map((delivery) => [
            delivery.message.link,
            sendOf(delivery, asks.get(delivery.signRequest.link)),
          ]),
        ),
    );
    this.subscribe = this.#sends.subscribe;
  }

  readonly subscribe: (onChange: () => void) => () => void;

  get current(): ReadonlyMap<Link<unknown>, MessageSend> {
    return this.#sends.current;
  }

  /**
   * why: it ends once the message is listed, and what comes of its delivery is told of the message, so that what the
   * message was written from can be taken for the next one meanwhile.
   */
  async send({ from, to, body }: WrittenMessage): Promise<void> {
    const message = encodeObject(messageSchema, { to: await this.#source.readBlob(to), body, at: Date.now() });
    const request = encodeObject(signObjectSchema, { identity: await this.#source.readBlob(from), object: message });
    const signing = this.#sign(request);
    this.#ask(request.link, async () => this.#deliver(await signing));
    await signing;
  }

  sendAgain(message: Link<unknown>): void {
    const delivery = lastValueOf(this.#reading.current)?.messageDeliveries.find(
      (each) => each.message.link === message,
    );
    if (delivery === undefined) throw new Error(`the page lists no message ${message} to send`);
    const { kind } = sendOf(delivery, this.#asks.current.get(delivery.signRequest.link));
    if (kind === "sending" || kind === "accepted" || kind === "unrecorded")
      throw new Error(`the send of ${message} is ${kind}, and is not asked for again`);
    this.#ask(delivery.signRequest.link, () => this.#deliver(delivery));
  }

  #ask(signRequest: Link<unknown>, run: () => Promise<void>): void {
    const ask = new Submission();
    ask.subscribe(() => {
      this.#asks.current = new Map(this.#asks.current).set(signRequest, ask.current);
    });
    void ask.run(run);
  }

  async #sign(request: DataObject<typeof signObjectSchema>): Promise<MessageDeliveryData> {
    const { messageDeliveries } = await this.#reading.readAfter(() => this.#source.writeRoot(request));
    const delivery = messageDeliveries.find(({ signRequest }) => signRequest.link === request.link);
    if (delivery === undefined)
      throw new Error(
        "Nothing was sent. This store was asked to sign your message, and does not list it among those to send.",
      );
    return delivery;
  }

  async #deliver({ message, mailbox, outcome }: MessageDeliveryData): Promise<void> {
    const request = encodeObject(deliverBundleSchema, {
      bundle: await this.#source.readBlob(message.link),
      mailbox: await this.#source.readBlob(mailbox.link),
      ...(outcome !== undefined && { after: await this.#source.readBlob(outcome.link) }),
    });
    await this.#reading.readAfter(() => this.#source.writeRoot(request));
  }
}
