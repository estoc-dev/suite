import type { Link } from "@estoc/object";
import type { Backend } from "./backend.ts";
import type { KeptOutcomes } from "./kept-outcomes.ts";

export class MemoryBackend implements Backend {
  readonly #blobs = new Map<Link<unknown>, Uint8Array>();

  async get(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#blobs.get(link);
  }

  async has(link: Link<unknown>): Promise<boolean> {
    return this.#blobs.has(link);
  }

  async put(blobs: ReadonlyMap<Link<unknown>, Uint8Array>): Promise<void> {
    for (const [link, bytes] of blobs) if (!this.#blobs.has(link)) this.#blobs.set(link, bytes);
  }

  async *blobs(start = 0): AsyncIterable<Link<unknown>> {
    yield* [...this.#blobs.keys()].slice(start);
  }
}

type Step = `${Link<unknown>} ${Link<unknown>}`;

export class MemoryKeptOutcomes implements KeptOutcomes {
  readonly #outcomes = new Map<Step, Uint8Array>();
  readonly #rows = new Map<Link<unknown>, Uint8Array>();

  async outcomeOf(mapping: Link<unknown>, input: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#outcomes.get(`${mapping} ${input}`);
  }

  async rowAt(link: Link<unknown>): Promise<Uint8Array | undefined> {
    return this.#rows.get(link);
  }

  async keep(
    mapping: Link<unknown>,
    input: Link<unknown>,
    outcome: Uint8Array,
    rows: ReadonlyMap<Link<unknown>, Uint8Array>,
  ): Promise<void> {
    for (const [link, bytes] of rows) this.#rows.set(link, bytes);
    this.#outcomes.set(`${mapping} ${input}`, outcome);
  }
}
