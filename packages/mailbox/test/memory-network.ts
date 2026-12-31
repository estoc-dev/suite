import { type DataObject, encodeObject } from "@estoc/object";
import { schema, string } from "@estoc/schema";
import { hex } from "@scure/base";
import { mailboxSchema, type Route, type Transport, UndeliveredMessage } from "../src/index.ts";

export interface Faults {
  readonly deliversTwice?: boolean;
  readonly isLatestFirst?: boolean;
  readonly isLost?: (deliveryIndex: number) => boolean;
}

export interface Queue {
  readonly name: string;
  readonly transport: DataObject;
  mailbox(key: Uint8Array): DataObject<typeof mailboxSchema>;
  take(): Uint8Array[];
  takeOne(): Uint8Array;
  turnBack(kind: UndeliveredMessage["kind"]): void;
  takeAgain(): void;
  failOnce(error: Error): void;
  holdAnswers(): void;
  giveAnswers(): void;
  attemptCount(): number;
}

interface QueueState {
  readonly waiting: Uint8Array[];
  turnedBackAs?: UndeliveredMessage["kind"];
  failure?: Error;
  heldAnswers?: { readonly given: Promise<void>; give(): void };
  attemptCount: number;
}

export const transportSchema = schema("Memory transport", { name: string() });

export class MemoryNetwork {
  readonly transport: Transport<typeof transportSchema>;
  readonly #faults: Faults;
  readonly #queues = new Map<string, QueueState>();
  #deliveries = 0;

  constructor(faults: Faults = {}) {
    this.#faults = faults;
    this.transport = { schema: transportSchema, routeTo: ({ name }) => this.#routeTo(name) };
  }

  queue(): Queue {
    // why: a random name, so that a mailbox taken to another network names no queue there rather
    // than someone else's.
    const name = hex.encode(crypto.getRandomValues(new Uint8Array(16)));
    const state: QueueState = { waiting: [], attemptCount: 0 };
    const { waiting } = state;
    const transport = encodeObject(transportSchema, { name });
    this.#queues.set(name, state);
    const take = () => {
      const takenCiphertexts = waiting.splice(0);
      return this.#faults.isLatestFirst ? takenCiphertexts.reverse() : takenCiphertexts;
    };
    return {
      name,
      transport,
      mailbox: (key) => encodeObject(mailboxSchema, { key, transport }),
      take,
      takeOne: () => {
        const takenCiphertexts = take();
        const [ciphertext] = takenCiphertexts;
        if (ciphertext === undefined || takenCiphertexts.length > 1)
          throw new Error(`${takenCiphertexts.length} messages arrived, not one`);
        return ciphertext;
      },
      turnBack: (kind) => {
        state.turnedBackAs = kind;
      },
      takeAgain: () => {
        delete state.turnedBackAs;
      },
      failOnce: (error) => {
        state.failure = error;
      },
      holdAnswers: () => {
        const { promise, resolve } = Promise.withResolvers<void>();
        state.heldAnswers = { given: promise, give: resolve };
      },
      giveAnswers: () => {
        state.heldAnswers?.give();
        delete state.heldAnswers;
      },
      attemptCount: () => state.attemptCount,
    };
  }

  #routeTo(name: string): Route {
    const state = this.#queues.get(name);
    if (state === undefined) throw new UndeliveredMessage("gone", `no queue is named ${name}`);
    return { deliver: (ciphertext) => this.#deliver(state, ciphertext) };
  }

  async #deliver(state: QueueState, ciphertext: Uint8Array): Promise<void> {
    const { waiting, turnedBackAs, failure } = state;
    state.attemptCount += 1;
    if (failure !== undefined) {
      delete state.failure;
      throw failure;
    }
    if (turnedBackAs !== undefined) throw new UndeliveredMessage(turnedBackAs, "the queue turns it back");
    if (this.#faults.isLost?.(this.#deliveries++)) return;
    waiting.push(ciphertext);
    if (this.#faults.deliversTwice) waiting.push(ciphertext);
    await state.heldAnswers?.given;
  }
}
