# Configuration

This page lists every environment variable the server reads and every key the Docker Compose `.env` file takes.

It is for people who run the server. Settings that live in the vault (theme, vault language, daily notes and so on) are in [Customize settings](how-to/customize-settings.md).

## Server environment variables

Set these in the environment of `pnpm start`, or in `.env` when you use Docker Compose. With Docker, only the variables listed in [Which variables reach the container](#which-variables-reach-the-container) are passed in.

| Variable | Type | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | secret | (required) | PostgreSQL address, for example `postgres://keyring_app@localhost:5432/keyring`. The password can be in the address or in `PGPASSWORD`. The Compose file sets this for you |
| `MIGRATE_ON_START` | `true` or `false` | `false` | `true` brings the database up to date when the server starts. The `DATABASE_URL` login must be allowed to change the schema |
| `KEYRING_DATA` | path | (none; `/data` in Docker) | If set, the vault, config, backups and packages go to `<DATA>/orgs/<organization ID>/`, and plugins to `<DATA>/plugins`. If `<DATA>/vault`, `<DATA>/config`, `<DATA>/backups` or `<DATA>/packages` already exists (0.15.1 or earlier), those folders are used instead |
| `KEYRING_VAULT` | path | `./vault` | Vault folder |
| `KEYRING_CONFIG` | path | `./config/keyring.json` | Password hash, agent token hashes, permission tables and backup settings. Keep it outside the vault |
| `KEYRING_BACKUP_DIR` | path | `./backups` | Backup file folder |
| `KEYRING_INDEX` | path | `<vault>/.keyring/index.db` | Search index. It is a cache: delete it and it is rebuilt on the next start |
| `KEYRING_PLUGINS_DIR` | path | `./plugins` (`<DATA>/plugins` when `KEYRING_DATA` is set) | Widget plugin folder |
| `KEYRING_PACKAGES_DIR` | path | `./market-cache` (`packages` next to the vault when `KEYRING_DATA` is set) | Downloaded marketplace packages. It is a cache: the server downloads the locked packages again when they are missing |
| `HOST` | address | `127.0.0.1` | Bind address |
| `PORT` | number | `8787` | Port |
| `PUBLIC_URL` | URL | (none) | The https address you reach the server at. Only requests for this host name are accepted, and the login cookie gets `Secure` |
| `KEYRING_ALLOWED_HOSTS` | list | host of `PUBLIC_URL` | Host names to accept, comma-separated. When set, only this list is accepted, so include the host of `PUBLIC_URL` too. `localhost`, `127.0.0.1` and `::1` are always accepted |
| `KEYRING_LANG` | `en` or `ko` | follows `LANG` | Server language: server error text, logs, the CLI, and vault text before a vault language is chosen. A value set in Settings → **Language** → **Server language** takes precedence |
| `KEYRING_UPDATE_URL` | URL | GitHub `releases/latest` | Update check URL. An empty value turns the check off |
| `KEYRING_BACKUP_SCHEDULER` | `0` or `1` | `1` | `0` turns off automatic backups |
| `KEYRING_SCHEDULER` | `0` or `1` | `1` | `0` turns off scheduled jobs (webhooks) |
| `KEYRING_SHARING` | `0` or `1` | `1` | `0` turns off [sharing notes with a link](how-to/share-notes.md). Links you already sent stop opening, and the menu disappears. Turning it back on opens them again |
| `KEYRING_FETCH_ALLOW_PRIVATE` | `0` or `1` | (none) | `1` lets URL collection reach private and loopback addresses, such as an internal wiki. Blocked by default to prevent server-side request forgery (SSRF) |
| `KEYRING_MARKET_ALLOW_HTTP` | `0` or `1` | (none) | `1` lets the server download marketplace repositories over plain `http:`. Anyone who can edit the vault's shared settings can then make the server fetch unencrypted addresses |
| `KEYRING_MARKET_ALLOW_PRIVATE` | `0` or `1` | (none) | `1` lets the server download marketplace repositories from private and loopback addresses, such as a repository on your home network. Anyone who can edit the vault's shared settings can then point the server at your internal network. Separate from `KEYRING_FETCH_ALLOW_PRIVATE` |
| `KEYRING_WEBHOOK_ALLOW_PRIVATE` | `0` or `1` | `1` | `0` keeps webhooks from being sent to private and loopback addresses. Set it if the owner account should not be able to reach your internal network through the server |
| `KEYRING_EMBED_URL` | URL | (none) | OpenAI-compatible `/embeddings` URL for semantic search. Needs `KEYRING_EMBED_MODEL` too |
| `KEYRING_EMBED_MODEL` | text | (none) | Embedding model name |
| `KEYRING_EMBED_KEY` | secret | (none) | Embedding API key, sent as `Authorization: Bearer` |
| `KEYRING_S3_BUCKET` | text | (none) | S3-compatible bucket. Setting it, with keys, turns on remote backups |
| `KEYRING_S3_ACCESS_KEY_ID` | secret | (none) | Access key ID. |
| `KEYRING_S3_SECRET_ACCESS_KEY` | secret | (none) | Secret access key. |
| `KEYRING_S3_REGION` | text | `us-east-1` | Region. Use `auto` for Cloudflare R2. |
| `KEYRING_S3_ENDPOINT` | URL | AWS S3 | Endpoint of another store such as R2 or MinIO. When set, path-style addressing is used |
| `KEYRING_S3_PATH_STYLE` | `0` or `1` | `1` when `KEYRING_S3_ENDPOINT` is set | Path-style addressing |
| `KEYRING_S3_PREFIX` | text | `keyring/` | Key prefix inside the bucket |
| `KEYRING_S3_BLOBS` | `0` or `1` | `0` | `1` stores large attachments in S3 instead of Git |
| `KEYRING_S3_BLOB_MIN_KB` | number | `256` | Size threshold for `KEYRING_S3_BLOBS`, in KB |
| `KEYRING_S3_ENCRYPTION_KEY` | secret | (none) | If set, backups and attachments are encrypted before upload. Lose it and the encrypted data cannot be opened |
| `KEYRING_S3_ENCRYPTION_KEY_FILE` | path | (none) | Read the encryption key from this file instead. With Docker this is a path inside the container, so put the file under `/data`. It must be readable by the container user (uid 1000) |

Where the table says `0` or `1`, `false` and `true` work too. A secret can also come from a file: add `_FILE` to its name and give the path, for example `KEYRING_EMBED_KEY_FILE`. If a value is wrong, the server does not start and the log says what to fix.

Each setting has one name. If the environment still has a name used by 0.15.1 or earlier, the server lists it and does not start. See [Upgrade from 0.15.1 or earlier](how-to/deploy-with-docker.md#upgrade-from-0151-or-earlier).

`KEYRING_PASSWORD` is read by the CLI only.

## Docker Compose `.env` keys

`docker-compose.yml` reads these keys from `.env`. Copy `.env.example` to `.env` and edit it.

| Key | Default | Description | Example |
| --- | --- | --- | --- |
| `COMPOSE_FILE` | `docker-compose.yml` | Compose files to layer, joined with `:` | `docker-compose.yml:compose.override.yaml` |
| `POSTGRES_PASSWORD` | (required) | Database password, used by both database logins | |
| `KEYRING_PG_DATA_DIR` | named volume `postgres-data` | Host folder for the database | `/srv/keyring-notes/postgres` |
| `KEYRING_BIND` | `127.0.0.1` | Host address the port is published on | `100.64.0.10` |
| `KEYRING_PORT` | `8787` | Host port. Inside the container the server always listens on `8787` | |
| `KEYRING_DATA_DIR` | named volume `keyring-data` | Host folder for the vault, config and backups. Create it first: `sudo install -d -o 1000 -g 1000 <path>` | `/srv/keyring-notes/data` |
| `PROXY_NETWORK` | (none) | External network shared with your reverse proxy, read by the example `compose.override.yaml` | |
| `TZ` | `Asia/Seoul` | Time zone for scheduled jobs and automatic backups | `Europe/Berlin` |
| `COMPOSE_PROFILES` | (none) | `s3` also starts the bundled SeaweedFS | `s3` |
| `SEAWEEDFS_DATA_DIR` | named volume `seaweedfs-data` | Host folder for SeaweedFS data | `/srv/keyring-notes/seaweedfs` |
| `SEAWEEDFS_IMAGE` | `chrislusf/seaweedfs` | SeaweedFS image, to pin a version | |

### Which variables reach the container

Only keys listed under `environment:` in `docker-compose.yml` reach the container:

- `DATABASE_URL` and `PGPASSWORD` (set by the Compose file)
- `PUBLIC_URL`, `KEYRING_ALLOWED_HOSTS`, `KEYRING_FETCH_ALLOW_PRIVATE`, `KEYRING_MARKET_ALLOW_HTTP`, `KEYRING_MARKET_ALLOW_PRIVATE`, `KEYRING_WEBHOOK_ALLOW_PRIVATE`
- every `KEYRING_S3_*` variable in the table above
- `KEYRING_EMBED_URL`, `KEYRING_EMBED_MODEL`, `KEYRING_EMBED_KEY`
- `KEYRING_SCHEDULER`, `KEYRING_BACKUP_SCHEDULER`, `KEYRING_SHARING`
- `KEYRING_UPDATE_URL`, `KEYRING_LANG` (passed only when they appear in `.env`, because an empty value means something different from no value)
- `TZ`

The image fixes `KEYRING_DATA` and `HOST`, and the vault, config, backup, plugin, package and index paths all sit under `/data`.

> [!NOTE]
> Inside the container, `localhost` is the container itself. A `KEYRING_EMBED_URL` that points to a model running on the host needs the host's address instead.

## Marketplace server

The marketplace server, its `keyring-market` command and its environment variables (`MARKET_*`) live in a separate repository, keyring-notes-marketplace. The app does not read these variables. See [Run your own marketplace](https://github.com/jang2162/keyring-notes-marketplace/blob/main/docs/manual/en/how-to/run-a-marketplace.md).

## Next steps

- [Deploy with Docker](how-to/deploy-with-docker.md): put these keys to use on a server.
- [Back up and restore](how-to/back-up-and-restore.md): S3 storage and encryption in detail.
