# <span style="color:#2563eb">NORTHSTAR</span>

<div align="center">

[![Node.js](https://img.shields.io/badge/Node.js-20+-2D7D46?logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![Next.js](https://img.shields.io/badge/Next.js-15-111827?logo=nextdotjs&logoColor=white)](https://nextjs.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-336791?logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Prisma](https://img.shields.io/badge/Prisma-ORM-2D3748?logo=prisma&logoColor=white)](https://www.prisma.io/)
[![Socket.IO](https://img.shields.io/badge/Socket.IO-Realtime-1F2937?logo=socketdotio&logoColor=white)](https://socket.io/)
[![License](https://img.shields.io/badge/License-MIT-4F46E5)](LICENSE)

**A project management platform built for software teams.**

*Plan features, organize Kanban boards, collaborate on tasks, and track delivery together.*

[<kbd>Get Started</kbd>](#-quick-start) [<kbd>Architecture</kbd>](#-architecture) [<kbd>API Reference</kbd>](docs/api.md) [<kbd>Documentation</kbd>](#-documentation)

</div>

---

> [!IMPORTANT]
> Northstar is a full-stack project planning application for software teams. Invitation links are shared manually,
> uploaded files are stored on the API server's local disk, and automated reminders are not implemented.

## <span style="color:#0891b2">At a Glance</span>

| Developer projects | Team collaboration | Engineering |
|:--|:--|:--|
| <mark style="background-color:#dbeafe;color:#1e3a8a">Developer-first projects</mark> | OWNER, ADMIN, MEMBER, and VIEWER roles | Next.js and Express |
| Searchable Kanban boards | Invitations and teams | PostgreSQL with Prisma |
| Drag-and-drop task movement | Comments, mentions, and labels | Zod shared contracts |
| Responsive keyboard-friendly UI | Attachments and activity history | Socket.IO with optional Redis |

<details>
<summary><strong>View the complete feature list</strong></summary>

- **Authentication** — registration, login, logout, short-lived access tokens, and rotating refresh sessions
- **Developer onboarding** — create an account and your first technical project together, ready with a delivery board
- **Collaboration spaces** — isolated project collections with role-based permissions and member management
- **Software projects** — connect a repository, describe the technology stack, and coordinate contributors
- **Engineering work items** — track features, bugs, chores, documentation, and technical investigations
- **Delivery boards** — Backlog, Ready, In progress, Code review, Testing, and Done workflows
- **Tasks** — acceptance criteria, PR/MR links, priority, due date, assignee, labels, search, and filters
- **Collaboration** — comments, member mentions, attachments, invitations, teams, and activity
- **Realtime** — authenticated Socket.IO workspace rooms and optional Redis cross-instance pub/sub
- **Developer experience** — shared contracts, unit and integration tests, Playwright journeys, and CI

</details>

---

## <span style="color:#7c3aed">Why Northstar?</span>

Northstar gives software developers the planning tools they need, with a workspace boundary that is
enforced by the API:

```mermaid
mindmap
  root((Northstar))
    Plan
      Projects
      Kanban boards
      Priorities
      Due dates
    Collaborate
      Members
      Teams
      Mentions
      Comments
    Operate
      Role permissions
      Activity trail
      Attachment controls
    Scale
      Shared contracts
      PostgreSQL
      Redis pub/sub
```

<u>Workspace context is never granted by a client-side role or organization ID.</u>
The server resolves membership on every protected request.

---

## <span style="color:#059669">Platform Tour</span>

### Project workflow

```mermaid
flowchart LR
    A["Create developer account and project"] --> B["Invite collaborators"]
    B --> C["Plan features and issues"]
    C --> D["Configure board"]
    D --> E["Add tasks"]
    E --> F["Assign and label"]
    F --> G["Move through columns"]
    G --> H["Discuss and attach"]
    H --> I["Track activity"]

    style A fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    style C fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    style G fill:#d1fae5,stroke:#059669,color:#065f46
    style I fill:#cffafe,stroke:#0891b2,color:#164e63
```

### Role model

| Role | Workspace scope | Write access |
|:--|:--|:--|
| **OWNER** | Full control, including administrator roles | ✅ Full access |
| **ADMIN** | Member, project, and collaboration management | ✅ Broad access |
| **MEMBER** | Assigned participation and project work | ✅ Standard writes |
| **VIEWER** | Read-only workspace participation | No write access |

### Request lifecycle

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js
    participant API as Express API
    participant DB as PostgreSQL
    participant Realtime as Socket.IO

    User->>Web: Perform workspace action
    Web->>API: Bearer token + workspace header
    API->>API: Validate token, input, role, and membership
    API->>DB: Organization-scoped operation
    DB-->>API: Authorized result
    API-->>Realtime: Broadcast workspace change
    Realtime-->>Web: Refresh workspace data
    API-->>Web: JSON response
```

> [!NOTE]
> The API still verifies workspace membership when an access token is valid.
> A selected workspace is **context**, not authorization.

---

## <span style="color:#2563eb">Architecture</span>

<div align="center">
<img src="assets/platform-overview.svg" alt="Northstar platform architecture diagram" width="100%" />
</div>

```mermaid
flowchart LR
    Browser["Next.js browser client"]
    API["Express REST API"]
    Contracts["Shared Zod contracts"]
    DB[("PostgreSQL")]
    Socket["Socket.IO rooms"]
    Redis[("Optional Redis")]
    Files["Local attachments"]

    Browser -->|"REST + access token"| API
    Browser <-->|"Workspace changes"| Socket
    API --> DB
    API --> Files
    API --- Socket
    Socket -. "Pub/sub adapter" .-> Redis
    Contracts -. "Shared types" .-> Browser
    Contracts -. "Shared validation" .-> API

    style Browser fill:#dbeafe,stroke:#2563eb,color:#1e3a8a
    style API fill:#ede9fe,stroke:#7c3aed,color:#4c1d95
    style DB fill:#d1fae5,stroke:#059669,color:#065f46
    style Redis fill:#cffafe,stroke:#0891b2,color:#164e63
```

| Component | Responsibility | Boundary |
|:--|:--|:--|
| **Next.js web app** | Workspaces, projects, boards, tasks, and collaboration UI | Access tokens stay in memory; UI selections are convenience state |
| **Express API** | REST endpoints, validation, authentication, and authorization | Verifies membership for the requested workspace |
| **PostgreSQL + Prisma** | Accounts, workspaces, projects, tasks, and activity | Prisma models carry tenant and ownership relationships |
| **Shared contracts** | Common TypeScript types and Zod schemas | Validation supports the UI but never replaces API authorization |
| **Socket.IO** | Workspace-scoped change notifications | Connections authenticate and join only authorized rooms |
| **Redis** | Cross-instance Socket.IO event relay | Optional for horizontal API deployments |
| **Local file adapter** | JPG, PNG, WebP, and PDF attachment storage | Replace with private durable object storage for production scale |

> [!CAUTION]
> The current attachment adapter writes to the API server's local disk.
> It is not shared storage across multiple API instances.

---

## <span style="color:#0891b2">Tech Stack</span>

### Frontend

- **Next.js 15** App Router
- **React** and **TypeScript**
- Responsive CSS
- Accessible controls and keyboard task moves

### Backend

- **Node.js 20+**
- **Express**
- **Prisma**
- **Zod**
- **Socket.IO**

### Data and infrastructure

| Service | Development | Purpose |
|:--|:--|:--|
| PostgreSQL | Docker Compose | Primary application data |
| Redis | Docker Compose | Optional realtime pub/sub |
| pnpm | Corepack / global install | Monorepo and package scripts |
| Playwright | Chromium browser | End-to-end authentication journeys |

---

## <span style="color:#7c3aed">Repository Map</span>

```text
collaborative_project_management_platform/
├── apps/
│   ├── web/             # Next.js application
│   └── api/             # Express API and Prisma data layer
├── packages/
│   ├── contracts/       # Shared TypeScript types and Zod schemas
│   └── config/          # Shared TypeScript and lint configuration
├── tests/e2e/           # Playwright browser journeys
├── docs/                # Architecture, API, security, and deployment
├── assets/              # README diagrams and media
├── scripts/             # Environment helpers
├── .github/workflows/   # Continuous integration
├── compose.yaml         # PostgreSQL and Redis services
└── package.json         # Workspace scripts
```

---

## <span style="color:#059669">Quick Start</span>

### 1. Prerequisites

| Requirement | Minimum |
|:--|:--|
| Node.js | **20+** |
| pnpm | **9.15.0** |
| Docker Desktop | Docker Compose v2 |
| Browser | Chromium-based or Firefox-compatible for testing |

### 2. Configure environment files

```powershell
Copy-Item .env.example .env
Copy-Item .env.example apps\api\.env
```

Before startup, replace the example database password and `JWT_ACCESS_SECRET`.
Use a random secret with **at least 32 characters**.

<mark style="background-color:#d1fae5;color:#065f46">Keep real `.env` files private and use production-specific secrets outside local development.</mark>

### 3. Start services

```powershell
docker compose up -d postgres redis
corepack enable
pnpm install
pnpm db:generate
pnpm db:migrate
pnpm db:seed
pnpm dev
```

| Service | Address |
|:--|:--|
| Web application | <http://localhost:3000> |
| API | <http://localhost:4000> |
| PostgreSQL | `localhost:5432` |
| Redis | `localhost:6379` |

### 4. Optional demo account

Set both values in `apps/api/.env` before running `pnpm db:seed`:

```env
DEMO_EMAIL=demo@example.com
DEMO_PASSWORD=<at-least-10-characters>
```

The seed creates sample project data only when the demo settings are configured.

---

## <span style="color:#2563eb">Available Commands</span>

| Command | Purpose |
|:--|:--|
| `pnpm dev` | Start the web app and API in parallel |
| `pnpm build` | Build contracts, API, and web app |
| `pnpm lint` | Run ESLint across the workspace |
| `pnpm test` | Generate the Prisma client and run API tests |
| `pnpm test:e2e` | Run Playwright browser tests |
| `pnpm db:generate` | Generate the Prisma client |
| `pnpm db:migrate` | Apply development database migrations |
| `pnpm db:seed` | Seed optional demo project data |

Install Chromium once before the browser suite:

```powershell
pnpm exec playwright install chromium
```

---

## <span style="color:#059669">Security and Deployment</span>

The implementation includes:

- Short-lived bearer access tokens
- SHA-256-hashed, rotating refresh credentials
- HttpOnly, SameSite Strict refresh cookies
- Workspace membership checks on protected routes
- Role-based route permissions
- Zod request validation and JSON/body limits
- Auth-route request throttling
- Organization-scoped resource queries

> [!WARNING]
> Before production deployment:
>
> - Set `NODE_ENV=production`
> - Serve the app over HTTPS
> - Generate a unique 32+ character JWT secret
> - Set `APP_ORIGIN` to the exact web origin
> - Deploy migrations with `prisma migrate deploy`
> - Replace local attachment disk storage with private object storage

---

## <span style="color:#7c3aed">Documentation</span>

| Guide | Description |
|:--|:--|
| [Architecture](docs/architecture.md) | Tenant boundaries, domain model, realtime flow |
| [API reference](docs/api.md) | Routes, headers, filters, and response shapes |
| [Security](docs/security.md) | Controls, assumptions, and hardening gaps |
| [Deployment](docs/deployment.md) | Local services and production topology |

---

## <span style="color:#0891b2">Scope and known gaps</span>

The current implementation includes registration and login, workspace roles, projects, delivery boards,
task search and filters, comments, mentions, attachments, invitation links, activity history, and realtime refresh.

- Invitation links are generated for manual sharing; the application does not send invitation email.
- Attachments are stored on local API disk; production object storage and multi-instance shared files are not included.
- Automated reminders, external integrations, and notification delivery are intentionally out of scope.
- Completion percentages shown in the app are calculated from the selected project's tasks; this is not a product-readiness score.
- See the [deployment guide](docs/deployment.md) for operational limitations before any production deployment.

## <span style="color:#2563eb">Environment configuration</span>

Copy `.env.example` to `.env` and `apps\api\.env` for local setup, then replace the example database password and
JWT secret. `DATABASE_URL`, `JWT_ACCESS_SECRET`, `APP_ORIGIN`, and `API_PORT` configure the API;
`NEXT_PUBLIC_API_URL` configures the web app. `POSTGRES_USER`, `POSTGRES_PASSWORD`, and `POSTGRES_DB` configure
the Compose database. `REDIS_URL` and `DEMO_EMAIL` / `DEMO_PASSWORD` are optional.

For Windows, open this folder in VS Code and run the documented PowerShell commands in its integrated terminal.
See [deployment and operations](docs/deployment.md) for variable details, local startup, and production gaps.

## <span style="color:#2563eb">Contributing</span>

Contributions should preserve the workspace boundary and existing behavior.
Before submitting a change:

1. Run `pnpm lint` **and** correct relevant diagnostics.
2. Run `pnpm test` for the covered backend behavior.
3. Run `pnpm build` for the affected workspace.
4. Run `pnpm test:e2e` for user-visible flows.

> [!TIP]
> Start with the architecture guide, then use the API reference to understand
> route contracts and workspace permission boundaries.

---

<div align="center">

<sub>Built for collaborative planning — secured by server-side workspace boundaries.</sub>

**[⬆ Back to top](#northstar)**

</div>
