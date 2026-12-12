# Deployment and operations

## Local development

The repository pins pnpm 9.15.0 and requires Node.js 20 or newer. `compose.yaml`
provides PostgreSQL 16 and Redis 7 for local development; it does **not** run the
web app or API. The application processes run with the repository's pnpm scripts.

Create the root and API environment files from `.env.example`, replace the
example database password and JWT secret, then run the local setup commands
from the repository root:

```powershell
Copy-Item .env.example .env
Copy-Item .env.example apps\api\.env
docker compose up -d postgres redis
corepack enable
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm dev
```

Keep the example secrets within local development; never commit populated
environment files.

### Environment variables

| Variable | Purpose and behavior |
|---|---|
| `DATABASE_URL` | PostgreSQL connection string used by Prisma |
| `POSTGRES_USER`, `POSTGRES_PASSWORD`, `POSTGRES_DB` | Compose database credentials/name; change the example password |
| `JWT_ACCESS_SECRET` | Required random secret, at least 32 characters |
| `APP_ORIGIN` | Exact browser origin allowed by API CORS; defaults to `http://localhost:3000` |
| `API_PORT` | API listen port; defaults to `4000` |
| `NODE_ENV` | Set to `production` for deployed API behavior, including Secure refresh cookies |
| `REDIS_URL` | Optional Socket.IO adapter connection; required for cross-instance realtime |
| `NEXT_PUBLIC_API_URL` | Public API origin injected into the web app at build time; defaults to `http://localhost:4000` |
| `DEMO_EMAIL`, `DEMO_PASSWORD` | Optional seed account; provide both to enable demo seeding |

```mermaid
flowchart LR
  Env["Configure .env files"]
  Services["docker compose up<br/>postgres + redis"]
  Setup["pnpm install<br/>generate + migrate"]
  Apps["pnpm dev<br/>Next.js + Express"]
  Browser["http://localhost:3000"]

  Env --> Services --> Setup --> Apps --> Browser
```

<span style="color:#0f766e"><strong>Local services:</strong></span>
PostgreSQL is required; Redis is optional for a single API process.

The API stores uploaded files in `apps/api/uploads/`; this directory is ignored
by Git. It must be backed up with the database for local deployments.
`REDIS_URL` is optional for one API process and enables Socket.IO pub/sub when
using more than one API process.

Compose stores PostgreSQL and Redis data in named volumes. `docker compose down`
stops the local services without removing those volumes; `docker compose down -v`
also deletes the stored data. Redis must be reachable when `REDIS_URL` is set,
because the API connects to it before listening.

| Local service | Address |
|---|---|
| Web app | `http://localhost:3000` |
| API | `http://localhost:4000` |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |

The API liveness route is `http://localhost:4000/api/health` and returns
`{ "status": "ok" }`; it reports API-process liveness only. The readiness route
is `http://localhost:4000/api/health/ready`; it checks PostgreSQL connectivity
and responds with HTTP `503` when the database is unavailable.

For browser and API-backed end-to-end tests, keep `pnpm dev` running in one
terminal and run `pnpm test:e2e` in another. The API tests use
`http://localhost:4000` by default; set `API_URL` when the API runs elsewhere.
The tests register users and create workspaces, so point the API at a disposable
development database rather than a database containing data you need to keep.

## Production checklist

| Area | Production requirement |
|---|---|
| Web and API | Build and serve both over HTTPS |
| Origins and secrets | Set `APP_ORIGIN` to the exact browser origin, `NODE_ENV=production`, and use a unique random JWT secret |
| Web API endpoint | Set `NEXT_PUBLIC_API_URL` to the public API origin at web build time when it is not `http://localhost:4000` |
| Database | Use managed PostgreSQL and run `prisma migrate deploy` as a release step |
| Attachments | Replace local disk storage with private durable object storage before running multiple API instances |
| Realtime scaling | Set `REDIS_URL` for the Socket.IO Redis adapter and verify load-balancer behavior for the selected transport |
| Authentication throttling | Use a shared rate-limit store across API instances; the current default store is process-local |
| Operations | Configure backups, restore drills, health checks, logging/alerting, TLS termination, secrets, and proxy-aware rate limits |
| Data handling | Never commit environment files, uploaded files, credentials, or real user data |

<u>Do not use `prisma migrate dev` in production.</u>

> [!IMPORTANT]
> A successful local setup is not production readiness: the current attachment
> adapter writes to API-server disk, and the repository does not include the
> production object-storage integration.

### Runtime topology

```mermaid
flowchart TB
  Client["Browser"]
  Web["Next.js web app<br/>HTTPS"]
  API1["Express API instance"]
  API2["Optional additional API instance"]
  DB[("Managed PostgreSQL")]
  Redis[("Redis pub/sub<br/>when scaling realtime")]
  Storage[("Private object storage<br/>required production integration")]

  Client --> Web
  Client --> API1
  Client --> API2
  API1 --> DB
  API2 --> DB
  API1 -. "realtime adapter" .-> Redis
  API2 -. "realtime adapter" .-> Redis
  API1 -. "replace local disk adapter" .-> Storage
  API2 -. "replace local disk adapter" .-> Storage
```

*The diagram shows deployment responsibilities, not services provisioned by this repository.*

## Related guides

See [Architecture and design](architecture.md) for service boundaries,
[Security](security.md) for the current safeguards and production gaps, and the
[API reference](api.md) for endpoint behavior.
