import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { encodeObject } from "@estoc/object";
import type { Queryable } from "@estoc/query";
import { BlobsBackend } from "@estoc/store";
import { nodeMemoryDatabase } from "@estoc/store/node";
import { TableQueryable } from "@estoc/table-queryable";
import { assert, onTestFinished } from "vitest";
import { newRecordStore } from "../../record/test/stores.ts";
import { type MailboxTerms, mailboxOfferSchema } from "../src/index.ts";
import { type Mailboxes, MemoryMailboxes } from "../src/mailboxes.ts";
import { serve } from "../src/node.ts";
import { Carrier } from "../src/server.ts";

export const memoryQueryable = (backend = new BlobsBackend(nodeMemoryDatabase())): Queryable =>
  new TableQueryable(newRecordStore(backend), nodeMemoryDatabase());

export async function makeTemporaryPath(): Promise<string> {
  const folder = await mkdtemp(join(tmpdir(), "carrier-"));
  onTestFinished(() => rm(folder, { recursive: true }));
  return join(folder, "carrier.db");
}

export const terms: MailboxTerms = { retentionMilliseconds: 60_000, quotaBytes: 4096, messageLimitBytes: 1024 };

export const offerAt = (origin: string, offeredTerms: MailboxTerms = terms) =>
  encodeObject(mailboxOfferSchema, { origin, ...offeredTerms });

interface MemoryCarrierOptions {
  readonly offeredTerms?: MailboxTerms;
  readonly clock?: { now: number };
  readonly mailboxes?: Mailboxes;
}

export function memoryCarrier({
  origin = "https://mail.example",
  offeredTerms = terms,
  clock = { now: 1_000 },
  mailboxes = new MemoryMailboxes(),
}: MemoryCarrierOptions & { readonly origin?: string } = {}) {
  return { carrier: new Carrier({ origin, terms: offeredTerms, mailboxes, now: () => clock.now }), mailboxes };
}

export async function startServer(
  handle: Carrier["fetch"],
  channelServiceAt: Carrier["channelServiceAt"] = async () => undefined,
) {
  const server = await serve({ fetch: handle, channelServiceAt }, 0);
  onTestFinished(() => server.close());
  return server;
}

export async function startCarrier(options: MemoryCarrierOptions = {}) {
  let run: ReturnType<typeof memoryCarrier> | undefined;
  const server = await startServer(
    async (request) => {
      assert.exists(run);
      return run.carrier.fetch(request);
    },
    async (pathname) => {
      assert.exists(run);
      return run.carrier.channelServiceAt(pathname);
    },
  );
  run = memoryCarrier({ ...options, origin: server.origin });
  return { ...run, origin: server.origin, close: () => server.close() };
}
