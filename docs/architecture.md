# Architecture and design

Northstar helps corporate engineering teams plan and deliver projects in shared
workspaces. The browser uses the Express API for workspace-scoped data; PostgreSQL
is the source of truth, and Socket.IO announces changes so connected workspace
views can refresh.

![Platform architecture overview](../assets/platform-overview.svg)

*Figure 1. The browser, API, persistent data, and optional realtime infrastructure.*

## System overview

```mermaid
flowchart LR
    Browser["Next.js browser client"]
    API["Express API<br/>authentication, validation,<br/>membership and role checks"]
    DB[("PostgreSQL<br/>via Prisma")]
    Socket["Socket.IO<br/>workspace rooms"]
    Redis[("Optional Redis<br/>Socket.IO adapter")]
    Files["Local attachment storage"]
    Contracts["Shared contracts<br/>TypeScript types + Zod schemas"]

    Browser -->|"REST + access token<br/>workspace header"| API
    Browser <-->|"authenticated live updates"| Socket
    API --> DB
    API --> Files
    API --- Socket
    Socket -. "cross-instance pub/sub<br/>when REDIS_URL is set" .-> Redis
    Browser -. "build-time dependency" .-> Contracts
    API -. "build-time dependency" .-> Contracts
```

| Component | Responsibility | Important boundary |
|---|---|---|
| Next.js web app | Workspace, project, board, task, and collaboration UI | Access token is held in memory; selected workspace and project IDs are persisted for convenience, not authorization |
| Express API | REST endpoints, authentication, validation, and authorization | Resolves current membership for the requested workspace on each request |
| PostgreSQL / Prisma | Durable account, workspace, project, and activity data | Organization-scoped records carry explicit workspace identifiers |
| Shared contracts | Common TypeScript types and Zod schemas used by the web app and API | Shared validation shapes do not replace server-side authorization |
| Socket.IO | Notifies connected clients that workspace data changed | A connection must authenticate and prove workspace membership before joining a room |
| Redis adapter | Relays Socket.IO broadcasts between API instances | Optional; without it, live events are local to one API process |
| Local file adapter | Stores uploaded attachments on API-server disk | Not shared durable storage; replace it before deploying multiple API instances |

<span style="color:#2563eb"><strong>Request path:</strong></span>
the API validates input before it reads or changes workspace data.

## Workspace authorization flow

The `X-Organization-Id` header selects the workspace context; it does not grant
access. For every protected request, the server resolves the authenticated user's
membership and role for that exact organization. Resource queries then include
the authorized organization, and task moves also verify the task's project board.

```mermaid
sequenceDiagram
    actor User
    participant Web as Next.js client
    participant API as Express API
    participant DB as PostgreSQL

    User->>Web: Open a workspace view
    Web->>API: Request with Bearer token and X-Organization-Id
    API->>API: Validate access token
    API->>DB: Resolve membership for user + organization
    alt Membership exists
        DB-->>API: Membership and role
        API->>API: Validate role and request data
        API->>DB: Query or mutate organization-scoped resource
        DB-->>API: Authorized result
        API-->>Web: JSON response
    else Membership missing
        DB-->>API: No membership
        API-->>Web: Reject request without exposing another workspace's data
    end
```

> [!IMPORTANT]
> Never use an organization ID from a request body or a client-side role check as
> proof of authorization. The server-side membership check is the workspace boundary.

The Prisma schema stores `organizationId` on projects, tasks, activities, and
attachments to support explicit workspace filters and indexes. PostgreSQL foreign
keys protect the ownership graph. Composite workspace-aware foreign keys and
PostgreSQL row-level security are potential defense-in-depth improvements, not
claims about the current implementation.

## Domain model

| Area | Main records | Current behavior |
|---|---|---|
| Identity and access | User, refresh session | Password hash, short-lived JWT access token, rotating refresh credential |
| Workspace | Organization, membership | Workspace membership with OWNER, ADMIN, MEMBER, or VIEWER role |
| Collaboration | Team, invitation, label | Teams and labels belong to a workspace; invitations are single-use and expire after seven days |
| Planning | Project, board, column, task | Project creation provisions a board with Backlog, In progress, In review, and Done columns |
| Discussion | Comment, mention, attachment | Task comments support member mentions; attachments require workspace authorization |
| Audit trail | Activity | Selected writes create a workspace-scoped activity record |

Columns can be renamed, reordered, and added. A column can be deleted only when
empty, and a board always retains at least one column. Task list search supports
server-side text, priority, assignee, label, and due-date filters with cursor
pagination.

## Realtime behavior

Socket.IO authenticates the access token during handshake and checks membership
again before adding a connection to a workspace room. The connection is
disconnected when its access token expires. Removing a member evicts their
existing sockets from that workspace room.

After connecting, the browser emits `workspace:join` with the selected
organization ID. The API emits `workspace:changed` with a change `type` and an
optional `projectId`; the current web client responds by reloading workspace
data. These events signal that data changed rather than carrying full records.

> [!NOTE]
> Redis is only used when `REDIS_URL` is configured. A single API instance can
> broadcast locally without Redis; horizontal Socket.IO deployments need a
> reachable Redis service and deployment-appropriate load-balancer settings.

<mark style="background-color:#dbeafe;color:#1e3a8a">Use the deployment guide before scaling the local upload adapter across API instances.</mark>

## Related guides

Use the [API reference](api.md) for routes and request requirements,
[Security](security.md) for implemented controls and hardening gaps, and
[Deployment and operations](deployment.md) for local services and production
topology.
