import type { Link } from "@estoc/object";

export interface Accounts {
  /**
   * must: an implementation keeps `acknowledgement` as the account of `identifier` unless it has
   * one in one step, so that of two requests at once only one is kept.
   */
  add(identifier: Link<unknown>, acknowledgement: Link<unknown>): Promise<boolean>;
  has(identifier: Link<unknown>): Promise<boolean>;
}

export class MemoryAccounts implements Accounts {
  readonly #accounts = new Map<Link<unknown>, Link<unknown>>();

  async add(identifier: Link<unknown>, acknowledgement: Link<unknown>): Promise<boolean> {
    if (this.#accounts.has(identifier)) return false;
    this.#accounts.set(identifier, acknowledgement);
    return true;
  }

  async has(identifier: Link<unknown>): Promise<boolean> {
    return this.#accounts.has(identifier);
  }
}
