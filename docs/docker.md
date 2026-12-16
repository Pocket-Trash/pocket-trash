# Local Containers

Local infrastructure that should not be installed on the host runs in
containers: Postgres for the apps and database commands, and the Redis queue
that the scraper and Discord bot use through BullMQ.

Scripts use Docker if it is installed, then Podman. Set
`CONTAINER_ENGINE=docker` or `CONTAINER_ENGINE=podman` to choose one. The two
engines keep separate containers and data, so scripts never switch by
themselves when the selected engine is stopped.

## Docker or OrbStack on macOS

OrbStack is the recommended runtime on macOS.

1. Install OrbStack from [orbstack.dev](https://orbstack.dev).
2. Open OrbStack once so it can install and start its Docker-compatible runtime.
3. Confirm Docker is available:

```sh
docker version
```

## Podman on Linux

Rootless Podman works without a compose provider or a background service:

```sh
sudo apt install podman
podman info
```

Containers stop when you log out or reboot. The development commands start them
again. `scripts/e2e-mutations.sh` still needs Docker Compose.

## Postgres

Commands that use a database start two containers and reuse them:

| Container | Port on `127.0.0.1` | Purpose |
| --- | --- | --- |
| `pocket-trash-postgres` | 4010 | Postgres 17, with data in a volume of the same name |
| `pocket-trash-postgres-proxy` | 4011 | WebSocket proxy that the Neon driver needs |

They keep running after Ctrl+C. The proxy shares the network of the Postgres
container, so to stop or remove them, name the proxy first. If Postgres restarts
alone, the next command replaces the proxy.

Connect a SQL client to
`postgresql://postgres:pocket_trash@127.0.0.1:4010/pocket_trash`. See
[Local Databases](./database.md#local-databases) for setup and selectors.

To delete every local database, remove both containers and the volume. With
Podman, use `podman` in place of `docker`:

```sh
docker rm -f pocket-trash-postgres-proxy
docker rm -f pocket-trash-postgres
docker volume rm pocket-trash-postgres
```

## Scraper Redis

Run the scraper local dev flow from the repo root:

```sh
pnpm dev:scraper
```

That command starts or reuses a Redis container named
`pocket-trash-scraper-redis`, maps host port `4008` to the container Redis port, and
runs `apps/scraper` with:

```dotenv
REDIS_URL=redis://localhost:4008
```

Override the local Redis port when needed:

```sh
SCRAPER_REDIS_PORT=6380 pnpm dev:scraper
```

Manual scraper commands use the same Redis helper, so this also starts or reuses
the local container:

```sh
pnpm scraper:scrape -- autmog
```

The helper does not delete Redis data. To remove the local scraper Redis
container and its data, use your engine's command:

```sh
docker rm -f -v pocket-trash-scraper-redis
podman rm -f -v pocket-trash-scraper-redis
```

Published ports cannot change on an existing container. If
`pocket-trash-scraper-redis` was created before the scraper Redis port moved to
`4008`, remove it once as shown above and rerun `pnpm dev:scraper` or
`pnpm scraper:scrape -- autmog`.
