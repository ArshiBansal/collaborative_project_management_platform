# <img src="assets/northstar-typing.svg" alt="Northstar typing banner" width="100%">

<div align="center">

![Northstar](apps/web/public/favicon.svg)

**Northstar** is a secure, multi-tenant project workspace for software teams.

[![Node.js](https://img.shields.io/badge/Node.js-20+-2F6F9F?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Next.js](https://img.shields.io/badge/Next.js-15-0F172A?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![Express](https://img.shields.io/badge/Express-5-334155?logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-6-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![License](https://img.shields.io/badge/License-MIT-0F766E)](LICENSE)

</div>

> [!TIP]
> **New here?** Start with [Local setup](#-quick-start), then open
> [http://localhost:3000](http://localhost:3000).

---

## Table of contents

1. [Overview](#overview)
2. [Feature map](#feature-map)
3. [System architecture](#system-architecture)
4. [Technology stack](#technology-stack)
5. [Repository structure](#repository-structure)
6. [Quick start](#-quick-start)
7. [Environment configuration](#environment-configuration)
8. [API and authorization](#api-and-authorization)
9. [Testing and quality](#testing-and-quality)
10. [Security](#security)
11. [Deployment](#deployment)
12. [Current limitations](#current-limitations)
13. [Documentation](#documentation)
14. [Contributing and license](#contributing-and-license)

---

# Overview

Northstar combines *workspace management*, **software delivery planning**, and
team collaboration in one full-stack TypeScript application.

```mermaid
flowchart LR
    A["User"] --> B["Next.js web app"]
    B --> C{"Authenticated request?"}
    C -->|"Yes"| D["Express API"]
    C -->|"No"| E["Sign in or register"]
    D --> F[("PostgreSQL")]
    D --> G["Socket.IO"]
    G -->|"workspace:changed"| B
    D --> H["Attachment storage"]

    style A fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    style B fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    style D fill:#e0f2fe,stroke:#0284c7,color:#075985
    style F fill:#dcfce7,stroke:#16a34a,color:#166534
    style G fill:#cffafe,stroke:#0891b2,color:#164e63
    style H fill:#e2e8f0,stroke:#64748b,color:#334155
```

<mark style="background-color:#dbeafe;color:#1e3a8a">The browser is a UI convenience; every protected API operation is authorized by the server.</mark>

---

# Feature map

| Area | Included capabilities |
|---|---|
| **Accounts** | Registration, login, logout, 15-minute access tokens, 30-day rotating refresh sessions |
| **Workspaces** | Tenant isolation, membership, invitations, teams, labels, and workspace activity |
| **Roles** | `OWNER`, `ADMIN`, `MEMBER`, and read-only `VIEWER` |
| **Projects** | Project details, repository URL, technology tags, color, and editable software boards |
| **Boards** | Configurable columns, ordering, task movement, and native drag-and-drop |
| **Tasks** | Feature, bug, chore, docs, and spike types; priority, due date, assignee, labels, acceptance criteria, and PR/MR links |
| **Views** | Searchable board and cursor-paginated task list; server-side text and field filters |
| **Collaboration** | Task comments, workspace-member mentions, author/admin edit controls, and attachments |
| **Realtime** | Authenticated workspace rooms and live invalidation events; optional Redis fan-out |
| **Accessibility** | Responsive UI and keyboard-accessible task move controls |

### Task workflow

```mermaid
sequenceDiagram
    actor Member
    participant UI as Next.js
    participant API as Express
    participant DB as PostgreSQL
    participant RT as Socket.IO

    Member->>UI: Create or move a task
    UI->>API: Bearer token + workspace header
    API->>DB: Verify membership, role, and tenant scope
    DB-->>API: Authorized
    API->>DB: Persist task change
    API->>RT: Broadcast workspace:changed
    RT-->>UI: Refresh workspace data
    API-->>UI: Updated JSON
```

> [!NOTE]
> Realtime events carry change hints rather than complete workspace records.
> They trigger a fresh, authorized reload.

---

# System architecture

<p align="center">
  <img src="assets/platform-overview.svg" alt="Northstar platform architecture diagram" width="100%">
</p>

*Figure 1 — Browser, API, PostgreSQL, Socket.IO, Redis, and attachment boundaries.*

## Component responsibilities

| Component | Responsibility | Key boundary |
|---|---|---|
| **Next.js 15 web app** | Workspace, project, board, task, comment, and settings UI | Access tokens remain in memory; persisted IDs do not grant authorization |
| **Express 5 API** | REST endpoints, authentication, Zod validation, membership and role checks | Resolves membership for every protected workspace request |
| **Prisma 6** | Schema, migrations, generated client, and typed database access | PostgreSQL remains the source of truth |
| **PostgreSQL 16** | Accounts, workspaces, projects, tasks, comments, files, and activity | Organization IDs are enforced explicitly in tenant-aware queries |
| **Shared contracts** | TypeScript types and Zod schemas used across packages | Shared schemas do not replace API authorization |
| **Socket.IO** | Workspace-scoped live invalidation events | Authentication and membership are checked before joining a room |
| **Redis 7** | Optional cross-instance Socket.IO pub/sub | Required for live fan-out across multiple API processes |
| **Attachment adapter** | Authenticated JPG, PNG, WebP, and PDF uploads up to 5 MB | Uses local API disk today; not durable object storage |

## Domain model

```mermaid
erDiagram
    USER ||--o{ MEMBERSHIP : belongs
    ORGANIZATION ||--o{ MEMBERSHIP : contains
    ORGANIZATION ||--o{ PROJECT : owns
    PROJECT ||--o{ BOARD : contains
    BOARD ||--o{ BOARD_COLUMN : has
    BOARD_COLUMN ||--o{ TASK : holds
    TASK ||--o{ COMMENT : discusses
    TASK ||--o{ ATTACHMENT : includes
    TASK }o--o{ LABEL : tagged
    ORGANIZATION ||--o{ TEAM : organizes
    ORGANIZATION ||--o{ INVITATION : sends
    ORGANIZATION ||--o{ ACTIVITY : audits
```

## Authorization flow

```mermaid
flowchart TD
    Request["Protected API request"] --> Token{"Valid bearer token?"}
    Token -->|"No"| Reject["401 Unauthorized"]
    Token -->|"Yes"| Header{"Workspace header present?"}
    Header -->|"No"| RejectHeader["400 or 404"]
    Header -->|"Yes"| Membership{"Current membership exists?"}
    Membership -->|"No"| RejectTenant["403 or 404"]
    Membership -->|"Yes"| Role{"Role permits action?"}
    Role -->|"No"| RejectRole["403 Forbidden"]
    Role -->|"Yes"| Schema{"Zod input valid?"}
    Schema -->|"No"| RejectInput["400 Bad Request"]
    Schema -->|"Yes"| Operation["Organization-scoped operation"]

    style Request fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    style Operation fill:#dcfce7,stroke:#16a34a,color:#166534
    style Reject fill:#e2e8f0,stroke:#64748b,color:#334155
    style RejectHeader fill:#e2e8f0,stroke:#64748b,color:#334155
    style RejectTenant fill:#e2e8f0,stroke:#64748b,color:#334155
    style RejectRole fill:#e2e8f0,stroke:#64748b,color:#334155
    style RejectInput fill:#e2e8f0,stroke:#64748b,color:#334155
```

<u>The `X-Organization-Id` header chooses the workspace context; it is not itself an authorization credential.</u>

---

# Technology stack

| Layer | Technology | Purpose |
|---|---|---|
| Frontend | Next.js 15, React 19 | App router pages, layouts, dialogs, boards, and task views |
| API | Express 5, TypeScript 5.7 | REST endpoints and middleware |
| Validation | Zod 3 | Request body and query schema validation |
| Database | PostgreSQL 16, Prisma 6 | Persistent relational data and migrations |
| Realtime | Socket.IO 4, Redis 7 adapter | Workspace notifications and optional multi-instance pub/sub |
| Authentication | bcrypt, JSON Web Tokens | Password hashing, access tokens, and refresh sessions |
| Uploads | Multer | Multipart file handling with size and type controls |
| Shared code | pnpm workspace, project contracts | Cross-service types and validation |
| Testing | Node test runner, Playwright | Unit/security tests and browser end-to-end flows |
| Operations | Docker Compose, GitHub Actions | Local infrastructure and CI |

---

# Repository structure

```text
.
├── apps/
│   ├── api/
│   │   ├── prisma/             # Schema, migrations, and seed script
│   │   ├── src/
│   │   │   ├── config/         # Environment and database configuration
│   │   │   ├── middleware/     # Security, logging, and error handling
│   │   │   ├── modules/        # Domain schemas and route implementations
│   │   │   └── realtime/       # Authenticated Socket.IO integration
│   │   └── tests/              # Unit and integration test areas
│   └── web/
│       ├── src/app/            # Next.js routes and layouts
│       ├── src/components/     # Shared UI components
│       ├── src/features/       # Auth, workspace, projects, boards, and tasks
│       ├── src/lib/            # API client and formatting helpers
│       └── public/             # Static assets
├── assets/                     # README diagrams and images
├── docs/                       # API, architecture, security, and deployment guides
├── packages/
│   ├── config/                 # Shared TypeScript and ESLint configuration
│   └── contracts/              # Shared API types and Zod schemas
├── scripts/check-env.ps1       # Environment sanity check
├── tests/e2e/                  # Playwright journeys
├── compose.yaml                # PostgreSQL and Redis development services
├── package.json                # Workspace scripts
├── pnpm-workspace.yaml         # pnpm workspace definition
└── .env.example                # Local environment template
```

---

# 🚀 Quick start

## Prerequisites

| Requirement | Minimum / pinned version |
|---|---|
| Node.js | 20+ |
| pnpm | 9.15.0 |
| Docker | Docker with Compose support |
| Browser | Modern Chromium, Firefox, or Safari |

## PowerShell setup

```powershell
# 1. Create local environment files
Copy-Item .env.example .env
Copy-Item .env.example apps\api\.env

# 2. Replace replace-me secrets before starting the app
docker compose up -d postgres redis
corepack enable
pnpm install

# 3. Generate Prisma client and apply migrations
pnpm db:generate
pnpm db:migrate

# 4. Optional sample account and workspace
pnpm db:seed

# 5. Run the web app and API
pnpm dev
```

Open <http://localhost:3000>. The API is available at
<http://localhost:4000/api>; process liveness is at
<http://localhost:4000/api/health>.

<div align="center">

```mermaid
flowchart LR
    E[".env configuration"] --> S["Docker services"]
    S --> I["pnpm install"]
    I --> P["Prisma generate + migrate"]
    P --> D["pnpm dev"]
    D --> W["Web :3000"]
    D --> A["API :4000"]

    style E fill:#dbeafe,stroke:#2563eb
    style S fill:#ede9fe,stroke:#7c3aed
    style P fill:#dcfce7,stroke:#16a34a
    style D fill:#cffafe,stroke:#0891b2
```

</div>

> [!WARNING]
> The example password and JWT secret are for local development only.
> Replace them before using the project outside a disposable environment.

---

# Environment configuration

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Prisma PostgreSQL connection string |
| `POSTGRES_USER` | PostgreSQL compose username |
| `POSTGRES_PASSWORD` | PostgreSQL compose password |
| `POSTGRES_DB` | PostgreSQL database name |
| `JWT_ACCESS_SECRET` | Random access-token secret; minimum 32 characters |
| `APP_ORIGIN` | Exact browser origin allowed by CORS |
| `API_PORT` | API listen port; default `4000` |
| `NODE_ENV` | Set to `production` for deployed behavior |
| `REDIS_URL` | Optional Socket.IO Redis pub/sub URL |
| `NEXT_PUBLIC_API_URL` | Public API origin used by the web build |
| `DEMO_EMAIL` | Optional first-run seed account email |
| `DEMO_PASSWORD` | Optional seed password; minimum 10 characters |

> [!IMPORTANT]
> Keep populated `.env` files private and out of version control.
> Run `pnpm db:seed` only with explicitly chosen seed credentials.

### Local ports

| Service | Address |
|---|---|
| Web application | `http://localhost:3000` |
| API | `http://localhost:4000` |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |

---

# API and authorization

The API base is **`/api`**. JSON failures use:

```json
{
  "error": "Human-readable error message"
}
```

## Protected request headers

```http
Authorization: Bearer <access-token>
X-Organization-Id: <workspace-id>
```

| Resource group | Main endpoints |
|---|---|
| Authentication | `POST /api/auth/register`, `/login`, `/refresh`, `/logout`, `GET /api/auth/me` |
| Workspaces | `GET/POST /api/members`, invitation and team routes |
| Projects | `GET/POST/PATCH/DELETE /api/projects` |
| Boards | Board read/update, column CRUD, and column reorder |
| Tasks | Task CRUD, move, search/filter, and cursor pagination |
| Collaboration | Comments, mentions, attachments, and activity |
| Health | `GET /api/health`, `GET /api/health/ready` |

### Role matrix

| Operation | OWNER | ADMIN | MEMBER | VIEWER |
|---|:---:|:---:|:---:|:---:|
| View workspace and projects | ✅ | ✅ | ✅ | ✅ |
| Create and edit ordinary work items | ✅ | ✅ | ✅ | — |
| Manage teams, labels, and invitations | ✅ | ✅ | — | — |
| Change member roles | OWNER-only | Limited | — | — |
| Delete project | ✅ | ✅ | — | — |

> [!NOTE]
> Invitation links are returned for sharing; email delivery is not configured.
> Access tokens expire after 15 minutes. Refresh credentials rotate on use.

Full details: [API reference](docs/api.md).

---

# Testing and quality

## Available checks

```powershell
pnpm lint
pnpm test
pnpm build
pnpm test:e2e
```

Install Playwright Chromium once:

```powershell
pnpm exec playwright install chromium
```

## Test coverage areas

| Suite | What it validates |
|---|---|
| API unit tests | Attachment storage, contracts, request errors, security, role, and refresh behavior |
| API integration area | Reserved for isolated PostgreSQL-backed integration tests |
| Web tests | Shared web test area |
| Playwright E2E | Authentication, project workflow, and workspace API journeys |
| CI | Lint, unit tests, contract build, API build, and web build |

> [!TIP]
> Point E2E tests at a disposable database. Playwright journeys register users
> and create workspaces and should not run against production data.

---

# Security

<mark style="background-color:#dbeafe;color:#1e3a8a"><strong>Security boundary:</strong> authorization is enforced by the API on every protected request.</mark>

## Implemented controls

- **bcrypt** password hashing with cost 12.
- Short-lived access JWTs held in web-app memory.
- 48-byte random refresh credentials stored only as SHA-256 hashes.
- HttpOnly, SameSite Strict refresh cookies; Secure in production.
- ~~Client-selected roles are ignored~~ — membership and role come from the API database.
- Workspace membership and role checks on protected operations.
- Organization-scoped project, task, comment, and attachment queries.
- Random, hashed, seven-day, single-use invitation tokens.
- Helmet security headers, strict CORS, no-store API responses, and request IDs.
- Zod validation, 1 MiB JSON limits, and separate 5 MB upload limits.
- Upload MIME allowlisting, basic signature checks, opaque names, and authorized downloads.
- Authenticated Socket.IO membership checks and member eviction.

<div align="center">

| Security concern | Implemented | Remaining work |
|---|:---:|---|
| Password sessions | ✅ | Account recovery and verified email |
| Workspace authorization | ✅ | Tenant-aware composite constraints and RLS defense in depth |
| Realtime | ✅ | Shared Redis pub/sub for scaled deployments |
| Attachments | ✅ | Private object storage, malware scanning, and retention |
| Rate limiting | ✅ | Shared distributed limiter store |
| Operations | Partial | Monitoring, backups, restore drills, and audit export |

</div>

> [!CAUTION]
> The current upload adapter writes to `apps/api/uploads/` on API-server disk.
> Replace it before a multi-instance or durable production deployment.

Read the complete [Security checklist](docs/security.md).

---

# Deployment

## Local topology

```mermaid
flowchart LR
    Browser["Browser"] --> Web["Next.js :3000"]
    Browser --> API["Express :4000"]
    API --> DB[("PostgreSQL :5432")]
    API -. "optional" .-> Redis[("Redis :6379")]
    API --> Disk["Local uploads"]

    style Browser fill:#dbeafe,stroke:#2563eb
    style Web fill:#ede9fe,stroke:#7c3aed
    style API fill:#cffafe,stroke:#0891b2
    style DB fill:#dcfce7,stroke:#16a34a
    style Redis fill:#e2e8f0,stroke:#64748b
    style Disk fill:#f1f5f9,stroke:#64748b
```

## Production checklist

| Area | Required action |
|---|---|
| HTTPS | Serve the web app and API over encrypted connections |
| Origins | Set `APP_ORIGIN` to the exact production UI origin |
| Secrets | Use a unique, randomly generated JWT secret of at least 32 characters |
| Database | Use managed PostgreSQL and `prisma migrate deploy` |
| Web API URL | Set `NEXT_PUBLIC_API_URL` at web build time |
| Attachments | Replace local disk storage with private object storage |
| Realtime | Configure Redis and verify load-balancer Socket.IO behavior |
| Rate limits | Use a shared distributed limiter store across API instances |
| Operations | Configure logs, alerting, backups, restore drills, secrets, and TLS |
| Data | Never commit `.env` files, uploads, credentials, or real user data |

<u>Do not use `prisma migrate dev` in production.</u>

> [!IMPORTANT]
> A successful local setup is **not** production readiness.

See [Deployment and operations](docs/deployment.md).

---

# Current limitations

| Status | Limitation |
|---|---|
| ~~Not designed for serverless uploads~~ | Attachments are stored on API-server disk |
| ~~Not emailed automatically~~ | Invitations use shareable links |
| ~~Not included~~ | Reminder notifications and scheduled delivery |
| ~~Not included~~ | Email/account recovery and verified email |
| ~~Not distributed~~ | Default auth and rate-limit stores are process-local |
| ~~Not provisioned~~ | Production object storage and malware scanning |
| ~~Not a production guarantee~~ | Monitoring, retention, audit export, and backup policy |

---

# Documentation

| Guide | Description |
|---|---|
| [Architecture and design](docs/architecture.md) | System boundaries, domain model, realtime flow |
| [API reference](docs/api.md) | Routes, validation, filters, errors, and examples |
| [Security checklist](docs/security.md) | Controls, protection map, and production gaps |
| [Deployment and operations](docs/deployment.md) | Local setup, environment variables, and production topology |

---

# Contributing and license

Contributions should preserve **server-side authorization**, **tenant isolation**,
and the existing workspace API patterns.

Before submitting changes:

1. Run `pnpm lint` and `pnpm test`.
2. Run `pnpm build`.
3. Run Playwright E2E checks against disposable local services.
4. Update the relevant guide in [docs/](docs/) for behavior or deployment changes.

This project is licensed under the [MIT License](LICENSE).

<div align="center">

*Built for teams that plan clearly, collaborate openly, and deliver iteratively.*

</div>
