import type { Keyring } from "@estoc/keyring";
import { blobsOf, encodeObject, LinkValue, readObject } from "@estoc/object";
import type { Reading, Task, TaskOutcome } from "@estoc/store";
import { servicesOf } from "./locations.ts";
import { loadNotary, type Notary } from "./notary.ts";
import {
  accountOfferSchema,
  formOf,
  type MailboxTerms,
  mailboxOfferSchema,
  type ServiceData,
  serviceSchema,
} from "./schemas.ts";
import type { ServiceOrigin } from "./service-origin.ts";

export class SignCurrentServiceTask implements Task<Notary> {
  readonly #keyring: Pick<Keyring, "signerFor">;
  readonly #origin: ServiceOrigin;
  readonly #terms: MailboxTerms;

  constructor(keyring: Pick<Keyring, "signerFor">, origin: ServiceOrigin, terms: MailboxTerms) {
    this.#keyring = keyring;
    this.#origin = origin;
    this.#terms = terms;
  }

  async outcomeAt(reading: Reading): Promise<TaskOutcome<Notary>> {
    const notary = await loadNotary(this.#keyring, reading);
    const identity = new LinkValue(notary.identifier);
    const { retentionMilliseconds, quotaBytes, messageLimitBytes } = this.#terms;
    const offers = [
      encodeObject(accountOfferSchema, { identity }),
      encodeObject(mailboxOfferSchema, { identity, retentionMilliseconds, quotaBytes, messageLimitBytes }),
    ];
    const [latest] = await servicesOf(notary.identifier, reading);
    const previous = latest === undefined ? undefined : (await readObject(reading, latest.object, serviceSchema)).data;
    const next: ServiceData = {
      origin: this.#origin.toString(),
      at: reading.at,
      offers: offers.map(({ link }) => new LinkValue(link)),
    };
    if (previous !== undefined && formOf(previous) === formOf(next)) return { output: notary };
    const service = encodeObject(serviceSchema, next);
    const { batch } = await notary
      .signTask(
        service,
        offers.flatMap((offer) => blobsOf(offer)),
      )
      .outcomeAt(reading);
    return { output: notary, batch };
  }
}
