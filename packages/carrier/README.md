# @estoc/carrier

Running a carrier, which keeps the ciphertexts sent to a mailbox until its
receiver picks them up. What it serves, and the client that reaches it, are
in `src/server.ts` and `src/client/`.

## Running with Node

`src/main.ts` runs a carrier in Node, with the mailboxes and what waits at
them in one SQLite file. Node runs the TypeScript sources as they are, so a
checkout of the repository with its dependencies installed is all it takes:

```sh
git clone https://github.com/estoc-dev/suite.git && cd suite
pnpm install --frozen-lockfile
export CARRIER_ORIGIN=https://mail.example
export CARRIER_DATABASE=/var/lib/carrier/carrier.db
export CARRIER_PORT=8080
node packages/carrier/src/main.ts
```

`main.ts` takes its settings from the environment:

| Variable | Setting |
|---|---|
| `CARRIER_ORIGIN` | the origin the carrier is reached at, such as `https://mail.example` |
| `CARRIER_DATABASE` | the path of the SQLite file that holds the mailboxes, which is made if it is missing |
| `CARRIER_PORT` | the port it listens at |
| `CARRIER_HOST` | the address it listens at; 127.0.0.1 unless set |
| `CARRIER_RETENTION_MILLISECONDS` | how long the offer of mailboxes keeps what waits; 30 days unless set |
| `CARRIER_QUOTA_BYTES` | the most bytes it lets wait at a mailbox; 64 MiB unless set |
| `CARRIER_MESSAGE_LIMIT_BYTES` | the most bytes it takes in one message; 1 MiB unless set |

The carrier has no identity and signs nothing: what its origin answers over
TLS is the carrier's. Its offer of mailboxes is made of its origin and of the
last three settings, so a change of one of them makes another offer, and a
mailbox opened before stays on the terms it was opened on. A Mailbox names
the url it was opened at, so when a carrier moves to another origin, those who
hold a Mailbox opened before still post and pick up at the former one.

Once it serves, it writes a line with its origin and where it listens. It
speaks plain HTTP, for a proxy in front of it that holds the TLS
certificate. A mailbox is picked up over a WebSocket at the url that senders
post to, on which the carrier hands each ciphertext over as it arrives, so
the proxy has to pass an upgrade through, as Caddy's `reverse_proxy` does.
One process has to take both the posts to a mailbox and the WebSockets that
pick up there, as a process calls only the WebSockets that it serves. It
writes a line for each request it answers, with its method, its status and
how long it took, and none for a WebSocket or for the calls on it. On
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

The database holds no secret key. Whoever reads it learns the public keys of
the mailboxes and the ciphertexts that wait at them. It can be backed up while
the carrier runs, with SQLite's online backup:

```sh
sqlite3 -readonly /var/lib/carrier/carrier.db ".backup /var/backups/carrier.db.new" &&
  mv /var/backups/carrier.db.new /var/backups/carrier.db
```

Restore it with the carrier stopped.

`src/smoke.ts` checks a running carrier:

```sh
node packages/carrier/src/smoke.ts https://mail.example
```

It opens a mailbox there, sends it a message, and picks the message up, with
what else waits there. The mailbox's secret key is fixed, so each run reaches
the same mailbox, which stays on the terms it was first opened on. Anyone who
reads `smoke.ts` can pick up at that mailbox, which is all right for one that
only tests a carrier.

## Running in Docker

`Dockerfile` builds an image of the carrier, from the root of the
repository:

```sh
docker build -f packages/carrier/Dockerfile -t carrier .
```

The image runs `main.ts` as the `node` user. It listens at port 8080 of the
container, for a proxy on the same network, and keeps its database in
`/data`. The other settings come from the environment
as above:

```sh
docker run -e CARRIER_ORIGIN=https://mail.example -v carrier:/data carrier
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

`docker compose up -d --build` serves the checkout as it is after a pull.
