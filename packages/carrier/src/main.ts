import { serve } from "./node.ts";
import { Carrier } from "./server.ts";
import { SqliteMailboxes } from "./sqlite.ts";

const DAY = 24 * 60 * 60 * 1000;
const MIB = 1024 * 1024;

const origin = settingNamed("CARRIER_ORIGIN");
const port = Number(settingNamed("CARRIER_PORT"));
const terms = {
  retentionMilliseconds: Number(process.env.CARRIER_RETENTION_MILLISECONDS ?? 30 * DAY),
  quotaBytes: Number(process.env.CARRIER_QUOTA_BYTES ?? 64 * MIB),
  messageLimitBytes: Number(process.env.CARRIER_MESSAGE_LIMIT_BYTES ?? MIB),
};
const mailboxes = new SqliteMailboxes(settingNamed("CARRIER_DATABASE"));
const carrier = new Carrier({ origin, terms, mailboxes, now: Date.now });
const server = await serve(
  {
    async fetch(request) {
      const since = performance.now();
      let status = 500;
      try {
        const response = await carrier.fetch(request);
        status = response.status;
        return response;
      } finally {
        console.log(`${request.method} ${status} ${Math.round(performance.now() - since)} ms`);
      }
    },
    channelServiceAt: (pathname) => carrier.channelServiceAt(pathname),
  },
  port,
  process.env.CARRIER_HOST,
);
const stop = async () => {
  await server.close();
  mailboxes.close();
};
process.once("SIGTERM", stop).once("SIGINT", stop);
// why: whoever waits for this line can ask it to stop from then on, so it comes once the signals are heard.
console.log(`${origin} is served at ${server.origin}`);

function settingNamed(name: string): string {
  const value = process.env[name];
  if (value === undefined) throw new Error(`${name} is not set`);
  return value;
}
