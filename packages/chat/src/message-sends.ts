import {
  type Client,
  type CurrentReading,
  combineStates,
  type Failure,
  HeldState,
  type PageState,
  type ReadingState,
  Submission,
  type SubmissionState,
  selectLastValue,
} from "@estoc/app";
import { type MessageDeliveryData, messageSchema } from "@estoc/correspondence";
import type { identitySchema } from "@estoc/identity";
import { signObjectSchema } from "@estoc/keyring";
import { deliverBundleSchema } from "@estoc/mailbox";
import { type BlobAt, type DataObject, encodeObject, type Link, type TaggedObject } from "@estoc/object";

/**
 * - why: `awaited` is told apart from `sending`, as a request whose outcome failed to be written has none although
 *   nothing sends it any more.
 * - why: `sendAgain` is left out while the store fails to be read, as it starts from what was read of the message: the
 *   mailbox it goes to next, and the outcome that the user asks again on seeing.
 */
export type MessageSend =
  | { readonly kind: "sending" }
  | { readonly kind: "accepted" }
  | { readonly kind: "awaited"; readonly failure: Failure | undefined }
  | {
      readonly kind: "notSent";
      readonly failure: Failure | undefined;
      readonly sendAgain: (() => void) | undefined;
    }
  | {
      readonly kind: "refused" | "unknown";
      readonly problem: string | undefined;
      readonly failure: Failure | undefined;
      readonly sendAgain: (() => void) | undefined;
    };

export interface WrittenMessage {
  readonly from: Link<DataObject<typeof identitySchema>>;
  readonly to: Link<DataObject<typeof identitySchema>>;
  readonly body: BlobAt<TaggedObject>;
}

interface DeliveriesValue {
  readonly messageDeliveries: readonly MessageDeliveryData[];
}

type DeliveriesReading = Pick<CurrentReading<DeliveriesValue>, "current" | "subscribe" | "findAfter" | "readAfter">;

/** why: each ask is held by the request to sign its message, as the message has no link before it is signed. */
export class MessageSends implements PageState<ReadonlyMap<Link<unknown>, MessageSend>> {
  readonly #source: Pick<Client, "readBlob" | "writeRoot">;
  readonly #reading: DeliveriesReading;
  readonly #asks = new HeldState<ReadonlyMap<Link<unknown>, SubmissionState>>(new Map());
  readonly #sends: PageState<ReadonlyMap<Link<unknown>, MessageSend>>;

  constructor(source: Pick<Client, "readBlob" | "writeRoot">, reading: DeliveriesReading) {
    this.#source = source;
    this.#reading = reading;
    this.#sends = combineStates(reading, this.#asks, (state, asks) => this.#describeSends(state, asks));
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
    // why: no outcome is given even where the row that is read names one, as only the user asks again on seeing one.
    this.#ask(request.link, async () => this.#deliver(await signing, undefined));
    await signing;
  }

  #describeSends(
    state: ReadingState<DeliveriesValue>,
    asks: ReadonlyMap<Link<unknown>, SubmissionState>,
  ): ReadonlyMap<Link<unknown>, MessageSend> {
    const deliveries = selectLastValue(state)?.messageDeliveries ?? [];
    return new Map(
      deliveries.map((delivery) => {
        const { message, signRequest, outcome } = delivery;
        const sendAgain = () => {
          const send = this.current.get(message.link);
          if (send === undefined || !("sendAgain" in send) || send.sendAgain !== sendAgain)
            throw new Error("a message is sent again only from what is told of it now");
          this.#ask(signRequest.link, () => this.#deliver(delivery, outcome));
        };
        return [
          message.link,
          describeSend(delivery, asks.get(signRequest.link), state.kind === "read" ? sendAgain : undefined),
        ];
      }),
    );
  }

  #ask(signRequest: Link<unknown>, run: () => Promise<void>): void {
    const ask = new Submission();
    ask.subscribe(() => {
      this.#asks.current = new Map(this.#asks.current).set(signRequest, ask.current);
    });
    void ask.run(run);
  }

  #sign(request: DataObject<typeof signObjectSchema>): Promise<MessageDeliveryData> {
    return this.#reading.findAfter(
      () => this.#source.writeRoot(request),
      ({ messageDeliveries }) => messageDeliveries.find(({ signRequest }) => signRequest.link === request.link),
      "Nothing was sent. This store was asked to sign your message, and does not list it among those to send.",
    );
  }

  async #deliver(
    { message, mailbox }: MessageDeliveryData,
    seenOutcome: MessageDeliveryData["outcome"],
  ): Promise<void> {
    const request = encodeObject(deliverBundleSchema, {
      bundle: await this.#source.readBlob(message.link),
      mailbox: await this.#source.readBlob(mailbox.link),
      ...(seenOutcome !== undefined && { after: await this.#source.readBlob(seenOutcome.link) }),
    });
    await this.#reading.readAfter(() => this.#source.writeRoot(request));
  }
}

function describeSend(
  { awaitedBundle, outcome, isAccepted, problem }: MessageDeliveryData,
  ask: SubmissionState | undefined,
  sendAgain: (() => void) | undefined,
): MessageSend {
  if (isAccepted === true) return { kind: "accepted" };
  if (ask?.isRunning === true) return { kind: "sending" };
  const failure = ask?.failure;
  if (awaitedBundle !== undefined) return { kind: "awaited", failure };
  if (outcome === undefined) return { kind: "notSent", failure, sendAgain };
  return { kind: isAccepted === undefined ? "unknown" : "refused", problem, failure, sendAgain };
}
