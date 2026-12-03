import { access, open } from "node:fs/promises";
import { ed25519, identityKit } from "@estoc/identity";
import { GenerateKeyTask, Keyring } from "@estoc/keyring";
import { peopleFunctions } from "@estoc/people";
import { arrivalFunctions, FunctionTable, SqliteBackend, Store, Tasks } from "@estoc/store";
import { nodeDatabases } from "@estoc/store/node";
import { mailboxServiceFunctions } from "./acknowledgements.ts";
import { serve } from "./node.ts";
import { loadMailboxService } from "./server.ts";
import { SetUpNotaryTask } from "./set-up-notary-task.ts";
import { SqliteAccounts, SqliteMailboxes } from "./sqlite.ts";

const DAY = 24 * 60 * 60 * 1000;
const MIB = 1024 * 1024;

const [command, ...rest] = process.argv.slice(2);
if (command === undefined) await start();
else if (command === "setup" && rest.length === 0) await setUp();
else {
  console.error("Usage: main.ts, or main.ts setup, each set up by the environment");
  process.exitCode = 1;
}

async function start(): Promise<void> {
  const origin = settingNamed("MAILBOX_ORIGIN");
  const database = settingNamed("MAILBOX_DATABASE");
  const port = Number(settingNamed("MAILBOX_PORT"));
  const terms = {
    retentionMilliseconds: Number(process.env.MAILBOX_RETENTION_MILLISECONDS ?? 30 * DAY),
    quotaBytes: Number(process.env.MAILBOX_QUOTA_BYTES ?? 64 * MIB),
    messageLimitBytes: Number(process.env.MAILBOX_MESSAGE_LIMIT_BYTES ?? MIB),
  };
  // why: SQLite makes a file that is missing, which would be a service that is not set up.
  await access(database);
  const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
  const accounts = new SqliteAccounts(database);
  const mailboxes = new SqliteMailboxes(database);
  const store = new Store(
    backend,
    new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]),
  );
  const service = await loadMailboxService(new Keyring(identityKit.secretKeys), {
    origin,
    tasks: new Tasks(store, Date.now),
    accounts,
    mailboxes,
    terms,
  });
  const server = await serve(
    {
      fetch: (request) => logAnswerTo(request, () => service.fetch(request)),
      connect: (request) => logAnswerTo(request, () => service.connect(request)),
    },
    port,
    process.env.MAILBOX_HOST,
  );
  const stop = async () => {
    await server.close();
    for (const file of [backend, accounts, mailboxes]) file.close();
  };
  process.once("SIGTERM", stop).once("SIGINT", stop);
  // why: whoever waits for this line can ask it to stop from then on, so it comes once the signals are heard.
  console.log(`${origin} is served at ${server.origin} as ${service.identifier}`);
}

async function logAnswerTo<A>(request: Request, answer: () => Promise<A>): Promise<A> {
  const since = performance.now();
  let status = 500;
  try {
    const given = await answer();
    status = given instanceof Response ? given.status : 101;
    return given;
  } finally {
    console.log(`${request.method} ${status} ${Math.round(performance.now() - since)} ms`);
  }
}

async function setUp(): Promise<void> {
  const database = settingNamed("MAILBOX_DATABASE");
  // why: the database holds the key of the service, and SQLite gives the files it makes beside a
  // database the database's mode.
  await (await open(database, "wx", 0o600)).close();
  const backend = new SqliteBackend(nodeDatabases({ blobsFile: { path: database } }));
  try {
    const store = new Store(
      backend,
      new FunctionTable([...arrivalFunctions, ...peopleFunctions, ...mailboxServiceFunctions]),
    );
    const tasks = new Tasks(store, Date.now);
    const root = await tasks.run(new GenerateKeyTask(identityKit.secretKeys, ed25519));
    const signedIdentity = await tasks.run(new SetUpNotaryTask(new Keyring(identityKit.secretKeys), root.link));
    console.log(signedIdentity.identity.identifier);
  } finally {
    backend.close();
  }
}

function settingNamed(name: string): string {
  const value = process.env[name];
  if (value === undefined) throw new Error(`${name} is not set`);
  return value;
}
