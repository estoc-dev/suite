# @estoc/carrier

Running a carrier, which keeps the ciphertexts sent to a mailbox until its
receiver picks them up. What it serves, and the client that reaches it, are
in `src/server.ts` and `src/client/`.

## Running with Node

`src/main.ts` runs a carrier in Node, with all it keeps in one SQLite file.
Node runs the TypeScript sources as they are, so a checkout of the
repository with its dependencies installed is all it takes:

```sh
git clone https://github.com/estoc-dev/suite.git && cd suite
pnpm install --frozen-lockfile
export CARRIER_DATABASE=/var/lib/carrier/carrier.db
node packages/carrier/src/main.ts setup
```

`main.ts setup` makes the file that the environment names, a SQLite file
that its owner alone reads, and refuses where the file is there. A setup
that fails once it has made the file leaves it, so remove the file before
running it again. The database holds a new Ed25519 Secret Key of
`@estoc/identity`, the root of the carrier's identity, and the first
identity version, which the root signs, with a record of it, so the carrier
signs as that identity from then on. It prints the identifier of the
identity. The carrier is named by that identifier, so a lost key is a lost
carrier: keep a copy of the database offline. The key is in the file
unencrypted, so whoever reads the file or a copy of it can sign as the
carrier: keep each where its owner alone reads it.

`main.ts` takes its settings from the environment:

| Variable | Setting |
|---|---|
| `CARRIER_ORIGIN` | the origin the carrier is reached at, such as `https://mail.example` |
| `CARRIER_DATABASE` | the path of the SQLite file that holds the store, with the key of the carrier in it, the accounts and the mailboxes |
| `CARRIER_PORT` | the port it listens at |
| `CARRIER_HOST` | the address it listens at; 127.0.0.1 unless set |
| `CARRIER_RETENTION_MILLISECONDS` | how long the offer of mailboxes keeps what waits; 30 days unless set |
| `CARRIER_QUOTA_BYTES` | the most bytes it lets wait at a mailbox; 64 MiB unless set |
| `CARRIER_MESSAGE_LIMIT_BYTES` | the most bytes it takes in one message; 1 MiB unless set |

It signs as the identity whose versions its database records, by its root,
which each version lists. It refuses to start without its database, when
the database records versions of no identity or of more than one, or when
it does not hold the Secret Key of the root. Once it
serves, it writes a line with its origin, where it listens and the
identifier of its identity. It speaks plain
HTTP, for a proxy in front of it that holds the TLS certificate. A mailbox
is picked up over a WebSocket at its pickup id, on which the carrier hands
each ciphertext over as it arrives, so the proxy has to pass an upgrade
through, as Caddy's `reverse_proxy` does. One process has to take both the
posts to a mailbox and the WebSockets that pick up there, as a process calls
only the WebSockets that it serves. It
writes a line
for each request it answers, with its method, its status and how long it
took, and none for a WebSocket or for the calls on it. On
SIGTERM it takes no more requests, answers those it took, and closes each
WebSocket, which fails a call on it that waits for its reply. It closes the
files once what served each WebSocket has ended.

A body comes in as the carrier reads it, a chunk at a time. Once a body goes
past the carrier's limit for it, the carrier reads no more chunks of it and
the rest is dropped, so a large body is not held in memory.

Under systemd, with Caddy in front:

```ini
# /etc/systemd/system/carrier.service
[Unit]
Description=Carrier
After=network.target

[Service]
User=carrier
WorkingDirectory=/srv/suite
ExecStart=/usr/bin/node packages/carrier/src/main.ts
Environment=CARRIER_ORIGIN=https://mail.example
Environment=CARRIER_DATABASE=/var/lib/carrier/carrier.db
Environment=CARRIER_PORT=8080
Restart=always

[Install]
WantedBy=multi-user.target
```

```
# /etc/caddy/Caddyfile
mail.example {
	reverse_proxy 127.0.0.1:8080
}
```

The database can be backed up while the carrier runs, with SQLite's online
backup. The backup holds the key of the carrier as the database does, so it
goes in a folder that its owner alone enters, written as a new file that its
owner alone reads, which takes the place of the backup before it once
SQLite has made it:

```sh
install -d -m 700 /var/backups/carrier
(umask 077 && sqlite3 -readonly /var/lib/carrier/carrier.db ".backup /var/backups/carrier/carrier.db.new") &&
  mv /var/backups/carrier/carrier.db.new /var/backups/carrier/carrier.db
```

SQLite keeps the mode of a file it writes over, so a backup made before in
a file that others read stays readable to them: remove it.

Restore it with the carrier stopped. An account that the database holds
with no record of its acknowledgement gets a new acknowledgement when its
acceptance is posted again.

`src/smoke.ts` checks a running carrier:

```sh
node packages/carrier/src/smoke.ts https://mail.example
```

It opens a mailbox there under the account of a test identity, sends it a
message, and picks the message up, with what else waits there. The identity
and the mailbox's secret key are fixed, so each run reaches the same account. While the carrier offers
mailboxes on the same terms, each run reaches the same mailbox too. A change
to `CARRIER_RETENTION_MILLISECONDS`, `CARRIER_QUOTA_BYTES` or
`CARRIER_MESSAGE_LIMIT_BYTES` makes another offer,
under which the next run opens another mailbox. Anyone who reads `smoke.ts`
can sign as that identity and pick up at that mailbox, which is all right for
an account that only tests a carrier.

## Running in Docker

`Dockerfile` builds an image of the carrier, from the root of the
repository:

```sh
docker build -f packages/carrier/Dockerfile -t carrier .
```

The image runs `main.ts` as the `node` user. It listens at port 8080 of the
container, for a proxy on the same network, and keeps its database in
`/data`. The other settings come from the environment
as above. Arguments go to `main.ts`, so the carrier is set up with:

```sh
docker run --rm -v carrier:/data carrier setup
```

With Docker Compose, from a folder that holds a checkout of the repository
at `suite`:

```yaml
services:
  carrier:
    build:
      context: suite
      dockerfile: packages/carrier/Dockerfile
    restart: unless-stopped
    environment:
      CARRIER_ORIGIN: https://mail.example
    volumes:
      - data:/data

volumes:
  data:
```

`docker compose run --rm carrier setup` sets up the carrier in that volume, and `docker compose up -d --build` serves the
checkout as it is after a pull.
