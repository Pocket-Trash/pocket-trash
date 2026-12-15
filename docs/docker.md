# Local Containers

Local infrastructure that should not be installed on the host runs in
containers. For scraper and Discord bot development, a container runs the Redis
queue used by BullMQ.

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
