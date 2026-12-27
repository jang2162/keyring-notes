# Deploy with Docker

This guide runs Keyring Notes on a server with Docker Compose and makes it reachable from your other devices.

It is for people who host the server. For a first local try, [Getting started](../getting-started.md) is shorter.

## Upgrade from 0.15.1 or earlier

Versions after 0.15.1 need PostgreSQL next to the notes. The Compose file starts it for you. Your notes, history, settings and tokens stay in the same files.

**Do this once, before you update:**

1. Make a backup in Settings → **Backup & restore** and download it.
2. Edit `.env`:

   | In `.env` now | Change to |
   | --- | --- |
   | (new) | `POSTGRES_PASSWORD=` a long random value, for example from `openssl rand -hex 24` |
   | `KEYRING_PUBLIC_URL` | `PUBLIC_URL` |

   `KEYRING_PORT` and `KEYRING_BIND` in `.env` are the host port and address. Keep them.

3. Run `git pull && docker compose up -d --build`.
4. Log in again in each browser. Apps and agents stay connected.

Only if you set these yourself, in your own Compose file, an override file or the shell that runs the server:

| Old name | New name |
| --- | --- |
| `KEYRING_HOST` | `HOST` |
| `KEYRING_PORT` | `PORT` |
| `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`, `AWS_REGION` | `KEYRING_S3_ACCESS_KEY_ID`, `KEYRING_S3_SECRET_ACCESS_KEY`, `KEYRING_S3_REGION` |

If `POSTGRES_PASSWORD` is missing, `docker compose` stops and the old server keeps running. If an old name is left, the new server lists it in its log and does not start. In both cases your notes are not changed.

**To go back,** put the old names back in `.env`, check out the earlier version and run `docker compose up -d --build --remove-orphans`. Notes written on the newer version are kept. If you moved the data folders, [move them back](back-up-and-restore.md#move-the-data-folders) first.

## How the Compose setup works

- `docker-compose.yml` has the app (`keyring`), its database (`postgres`), two short tasks that prepare the database and exit (`migrate`, `grant`), and an optional SeaweedFS service under the `s3` profile. The SeaweedFS service is off by default.
- The image is built on your server from the repository code each time you run `up`. There is no registry image.
- The repository ships no web server or reverse proxy. Bring your own (nginx, Traefik, Caddy and so on).
- Settings go in `.env`. Server-only changes to the Compose file go in `compose.override.yaml`, which Git ignores.

Requirements: Docker with Compose v2 and BuildKit. The override example below uses `!reset`, which needs Docker Compose 2.24.4 or later (`docker compose version`).

## Choose how you reach the server

By default the port is published on `127.0.0.1` only. Pick one setup.

| Setup | Compose files, in this order | Required keys |
| --- | --- | --- |
| **A. Behind an HTTPS reverse proxy** | `docker-compose.yml`, `compose.override.yaml` | `POSTGRES_PASSWORD`, `PUBLIC_URL` |
| **B. This machine or a VPN only** | `docker-compose.yml` | `POSTGRES_PASSWORD` (on a VPN also `KEYRING_BIND`, `KEYRING_ALLOWED_HOSTS`) |

### Setup A: behind a reverse proxy

Write `compose.override.yaml` on the server. It closes the host port and joins the proxy's network. `ports` and `networks` are merged with the base file, so the example replaces them with `!reset` and `!override`.

```yaml
services:
  keyring:
    ports: !reset []            # close the host port; reach the app through the proxy only
    networks: !override
      - default
      - proxy

networks:
  proxy:
    name: ${PROXY_NETWORK:?PROXY_NETWORK is required}
    external: true              # the proxy's network; it must already exist on the server
```

Then:

1. Check that the proxy's network exists with `docker network ls`.
2. Set the file order in `.env`, so `docker compose up -d` reads both files without `-f`:

   ```bash
   COMPOSE_FILE=docker-compose.yml:compose.override.yaml
   ```

3. Check the merged result with `docker compose config --no-interpolate`. The `keyring` service must have no `ports` and two networks, `default` and `proxy`.
4. In your proxy, forward to `keyring:8787` and pass `Host` through unchanged. The server rejects host names it does not accept with 421. Also send `X-Forwarded-Proto: https`, because the login cookie's `Secure` flag and passkey checks depend on it. Do not buffer or compress `/api/events`, and keep its read timeout above 25 seconds. nginx needs no extra setting for this.

> [!WARNING]
> Without `--no-interpolate`, `docker compose config` prints every value from `.env`, including the S3 secret key and the encryption key. Do not paste that output anywhere.

### Let shared links through the proxy

[Shared notes](share-notes.md) open at `/s/…` without signing in to the app. If your proxy adds its own login (basic auth, SSO), exclude `/s/` from it, and nothing else. Without that, readers see the proxy's login.

- Don't cache `/s/`. The server sends `Cache-Control: private, no-store`.
- Addresses under `/s/` are secrets. Leave them out of the access log if others can read it.
- If you don't want to share notes from this server, set `KEYRING_SHARING=0`.

For nginx with basic auth:

```nginx
location /s/ {
    auth_basic off;
    access_log off;
    proxy_pass http://keyring:8787;
    proxy_set_header Host $host;
    proxy_set_header X-Forwarded-Proto https;
}
```

### Setup B: this machine or a VPN

Keep the default port binding. For a VPN such as Tailscale, set these in `.env`:

```bash
KEYRING_BIND=<VPN address>
KEYRING_ALLOWED_HOSTS=<VPN address or host name>
```

With Tailscale you can also add HTTPS inside the tailnet with `tailscale serve --bg 8787`.

## Fill in `.env`

```bash
cp .env.example .env
```

Edit `.env`. Do not commit it. Every key is listed in [Configuration](../configuration.md). The ones most servers set:

- `POSTGRES_PASSWORD` (required): the database password. Make one with `openssl rand -hex 24`. It is set when the database is first created. To change it later, run `docker compose exec postgres psql -U postgres -c '\password postgres'`, put the same value in `.env` and run `docker compose up -d`.
- `PUBLIC_URL`: the https address people use. Only this host name is accepted (DNS rebinding protection), and the login cookie gets `Secure`.
- `KEYRING_DATA_DIR`: a host folder for the vault, config and backups. Without it, a named volume is used. Create the folder first, or Docker creates it owned by root and the app cannot write to it:

  ```bash
  sudo install -d -o 1000 -g 1000 /srv/keyring-notes/data
  ```

  On macOS (Docker Desktop or Colima), a host folder is shared through VirtioFS. There a note can briefly read as missing while it is being saved, so use the default named volume.

- `TZ`: the time zone for scheduled jobs and automatic backups.

Every page is served with security headers such as a Content Security Policy and `X-Frame-Options: DENY`.

## Choose S3 storage (optional)

S3-compatible storage keeps backups off the server and can hold large attachments. See [Back up and restore](back-up-and-restore.md) for what it does. Pick one way to provide it.

| Way | What to do |
| --- | --- |
| **Use an S3 you already have** | Set `KEYRING_S3_BUCKET`, `KEYRING_S3_ACCESS_KEY_ID` and `KEYRING_S3_SECRET_ACCESS_KEY`. For AWS, add `KEYRING_S3_REGION`. For R2, MinIO and others, add `KEYRING_S3_ENDPOINT` too |
| **Run the bundled SeaweedFS** | Set `COMPOSE_PROFILES=s3`, `KEYRING_S3_ENDPOINT=http://seaweedfs:8333`, `KEYRING_S3_PATH_STYLE=1`, a bucket name, and a key ID and secret (long random values). They become the SeaweedFS S3 account, and SeaweedFS creates the bucket. Its port is not published on the host |

With the `s3` profile on, if the key ID, secret or bucket name is empty, the `seaweedfs` container logs the reason and exits. Without that check SeaweedFS would start with no authentication. Do not turn the profile on when you use your own S3.

## Start the server

```bash
docker compose config --quiet    # check the files and .env; prints only errors
docker compose up -d             # build the image from the repository and start it
docker compose logs keyring      # shows the setup code on the first run
```

Open the server in a browser, then enter the setup code and a new password. The admin CLI runs inside the container, for example `docker compose exec keyring keyring agent list`.

## Update

Settings → **Updates** tells you when a new release is out. Make a backup in Settings → **Backup & restore** first, then:

```bash
git pull && docker compose up -d --build
```

While the container restarts, saves from open web sessions, app sync and agent batch writes are interrupted. Update when nobody is writing.

The `migrate` service updates the database before the server starts. If you use your own PostgreSQL, run `keyring migrate` first. A server with pending migrations doesn't start and doesn't touch your notes.

To go back to the previous version, check out its tag and run `docker compose up -d --build`. The database needs no change. Going back to 0.17.1 or earlier, which don't know about [shared notes](share-notes.md), closes all shared links. After you update again, they open, except for notes that were deleted, or changed by an agent, in the meantime.

When you build behind a proxy that re-signs TLS, such as a corporate proxy, pass its CA certificate as a build secret. It is not kept in the image.

```bash
docker build --secret id=extra_ca,src=<CA.pem> .
```

## Where the data lives

The vault, config and backups are all in `/data` inside the container: the named volume `<project>_keyring-data` by default, or the `KEYRING_DATA_DIR` folder. To move the notes from the named volume to a host folder, download a backup, set `KEYRING_DATA_DIR`, start again and restore the backup in Settings → **Backup & restore**.

The database has its own named volume, `<project>_postgres-data`, or the `KEYRING_PG_DATA_DIR` folder. For now it holds only the server's own records, not your notes, so backups do not include it. If it is lost, start again with an empty one and nothing is missing.

A server first installed on a version after 0.15.1 keeps its files in `/data/orgs/<organization ID>/`.

## Use a PostgreSQL you already have

PostgreSQL 16 or later works. Create a database, then point the three services at it in `compose.override.yaml` and drop the bundled one. `POSTGRES_PASSWORD` in `.env` is the password of the login that `migrate` uses.

```yaml
services:
  postgres: !reset null
  migrate:
    environment:
      DATABASE_URL: postgres://postgres@db.example.com:5432/keyring
    depends_on: !reset {}
  grant:
    environment:
      DATABASE_URL: postgres://postgres@db.example.com:5432/keyring
  keyring:
    environment:
      DATABASE_URL: postgres://keyring_app@db.example.com:5432/keyring
```

`grant` creates the `keyring_app` login with the same password, so the first login must be allowed to create roles.

## Next steps

- [Deploy with Komodo](deploy-with-komodo.md): the same setup as a Komodo Stack.
- [Manage the server](manage-the-server.md): the admin console, passwords and passkeys.
- [Troubleshooting](../troubleshooting.md)
