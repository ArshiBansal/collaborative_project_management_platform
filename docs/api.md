# API reference

Base URL: `http://localhost:4000/api`. JSON endpoints return an `{ "error": "..." }`
message on failure. Malformed JSON request bodies return `400 Bad Request`.
Authenticated workspace endpoints require both
`Authorization: Bearer <access-token>` and `X-Organization-Id: <workspace-id>`.
The server verifies the caller's membership for every request; a client-supplied
workspace ID is never treated as authority.

<span style="color:#0f766e"><strong>Every protected workspace request</strong></span>
is scoped by the caller's current membership, not by a client-side selection alone.

> [!NOTE]
> The tables below describe the routes currently registered by the API. Email
> delivery for invitations is not configured; invitation creation returns a
> shareable link to the caller.

## Protected request flow

The health endpoint and authentication routes have their own requirements.
For a protected workspace route, the API checks the bearer token and selected
workspace membership before it evaluates permissions or accesses that
workspace's resources.

```mermaid
flowchart TD
    Request["Protected workspace request"]
    Token{"Bearer access token valid?"}
    Header{"X-Organization-Id present?"}
    Membership{"Caller belongs to workspace?"}
    Role{"Role permits operation?"}
    Input{"Request input valid?"}
    Handler["Run organization-scoped operation"]
    Reject["Reject request"]

    Request --> Token
    Token -- No --> Reject
    Token -- Yes --> Header
    Header -- No --> Reject
    Header -- Yes --> Membership
    Membership -- No --> Reject
    Membership -- Yes --> Role
    Role -- No --> Reject
    Role -- Yes --> Input
    Input -- No --> Reject
    Input -- Yes --> Handler
```

## Authentication

| Method | Path | Purpose |
|---|---|---|
| POST | `/auth/register` | Create a developer account, its first project, and an OWNER workspace |
| POST | `/auth/login` | Authenticate and list workspaces |
| POST | `/auth/refresh` | Rotate the HttpOnly refresh cookie and return a new access token |
| POST | `/auth/logout` | Revoke the current refresh session |
| GET | `/auth/me` | Return the signed-in user and memberships |
| POST | `/auth/invitations/accept` | Accept a one-time invitation as an existing signed-in account |
| GET | `/health` | API process liveness; returns `{ "status": "ok" }` |
| GET | `/health/ready` | PostgreSQL readiness; returns `503` when the database cannot be reached |

Access tokens are returned in JSON and expire after 15 minutes. Refresh sessions
last 30 days; the random refresh token is sent in the `collab_refresh` HttpOnly,
SameSite Strict cookie scoped to `/api/auth`, marked Secure in production. Only
SHA-256 hashes are persisted, and each refresh rotates the credential. New users
can include `invitationToken` when registering; an existing signed-in user
accepts a link with `/auth/invitations/accept`.

<mark style="background-color:#ccfbf1;color:#115e59">Refresh credentials rotate on use; keep the cookie in the browser and do not copy it into application logs.</mark>

The authentication route group is limited to 30 requests per IP address in each
15-minute window. JSON request bodies are limited to 1 MiB. File uploads use the
separate multipart limits listed below.

| Authentication operation | Input requirements |
|---|---|
| Register | `name` (2-80 characters), valid `email` (up to 254 characters), and `password` (10-128 characters); provide `projectName` (2-100 characters) and optional `projectDescription` (up to 1,000 characters), or a valid `invitationToken` to join an existing workspace. New projects include a board with Backlog, Ready, In progress, Code review, Testing, and Done columns. |
| Login | Valid `email` and a non-empty `password` (up to 128 characters) |
| Accept invitation | Existing signed-in user sends the invitation `token`; its email must match the signed-in account |

## Workspace and project operations

All routes below require a valid access token and workspace header.

| Method | Path | Purpose |
|---|---|---|
| GET | `/members` | List workspace members |
| POST | `/members` | Add an existing account by email (OWNER/ADMIN; only OWNER may grant ADMIN) |
| PATCH | `/members/:membershipId/role` | Change a member role (OWNER/ADMIN; OWNER controls ADMIN roles) |
| DELETE | `/members/:membershipId` | Remove a member and clear assignments/team memberships |
| GET | `/invitations` | List active invitations (OWNER/ADMIN) |
| POST | `/invitations` | Create a seven-day shareable invitation link (OWNER/ADMIN) |
| DELETE | `/invitations/:invitationId` | Revoke a pending invitation (OWNER/ADMIN) |
| GET | `/teams` | List teams and their members |
| POST | `/teams` | Create a team |
| PATCH | `/teams/:teamId` | Update a team |
| DELETE | `/teams/:teamId` | Delete a team (OWNER/ADMIN) |
| POST | `/teams/:teamId/members` | Add a workspace member to a team (OWNER/ADMIN) |
| DELETE | `/teams/:teamId/members/:userId` | Remove a team member (OWNER/ADMIN) |
| GET | `/labels` | List workspace task labels |
| POST | `/labels` | Create a workspace label |
| PATCH | `/labels/:labelId` | Update a label |
| DELETE | `/labels/:labelId` | Delete a label and its task links |
| GET | `/projects` | List projects in the selected workspace |
| POST | `/projects` | Create a project with an optional repository URL and technology stack, plus a software delivery board |
| PATCH | `/projects/:projectId` | Update project details, repository, or technology stack |
| DELETE | `/projects/:projectId` | Delete a project and its tasks/attachments (OWNER/ADMIN) |
| GET | `/projects/:projectId/board` | Read a project board, columns, and their tasks |
| PATCH | `/projects/:projectId/board` | Rename a project board |
| POST | `/projects/:projectId/columns` | Add a board column |
| PATCH | `/columns/:columnId` | Rename a column |
| DELETE | `/columns/:columnId` | Delete an empty column, keeping at least one |
| POST | `/projects/:projectId/columns/reorder` | Reorder every column on a board |
| POST | `/projects/:projectId/tasks` | Create a feature, bug, chore, docs item, or technical spike with optional acceptance criteria and PR/MR URL |
| GET | `/projects/:projectId/tasks` | Search/filter work items with cursor pagination (`q`, `type`, `priority`, `assigneeId`, `labelId`, `due`, `cursor`, `limit`) |
| PATCH | `/tasks/:taskId` | Update task type, description, acceptance criteria, PR/MR URL, priority, due date, assignee, or labels |
| POST | `/tasks/:taskId/move` | Move a task to a column on its project board |
| DELETE | `/tasks/:taskId` | Delete a task |
| GET | `/tasks/:taskId/comments` | List comments |
| POST | `/tasks/:taskId/comments` | Add a comment and optional workspace-member mentions |
| PATCH | `/comments/:commentId` | Edit a comment as its author or a workspace admin |
| DELETE | `/comments/:commentId` | Delete a comment as its author or a workspace admin |
| GET | `/tasks/:taskId/attachments` | List attachment metadata |
| POST | `/tasks/:taskId/attachments` | Upload one JPG, PNG, WebP, or PDF (multipart field `file`, max 5 MB) |
| GET | `/tasks/:taskId/attachments/:attachmentId` | Download a workspace-authorized attachment |
| GET | `/activity` | Read the latest 50 workspace activity records; optionally filter by `projectId` |

Invite links are returned only when created; email delivery is not configured.
OWNER, ADMIN, and MEMBER roles can perform ordinary writes; VIEWER is read-only.
OWNER/ADMIN restrictions and author-only comment operations are called out on
their routes above. Only an OWNER may grant or change an ADMIN role. Unknown or
out-of-workspace project, task, and attachment IDs return not found rather than
revealing another team's records.

### Write-field constraints

| Resource | Key input constraints |
|---|---|
| Project | Name 2-100 characters; description up to 1,000; repository URL must use HTTP(S); up to 12 unique technology tags of 1-40 characters; color is a six-digit hex value |
| Board and columns | Board name 2-100 characters; column name 1-60; reorder accepts 1-20 unique column IDs |
| Task | Title 1-180; description up to 5,000; type `FEATURE`, `BUG`, `CHORE`, `DOCS`, or `SPIKE` (defaults to `FEATURE`); acceptance criteria up to 2,000; optional HTTP(S) PR/MR URL; priority `LOW`, `MEDIUM`, `HIGH`, or `URGENT` (defaults to `MEDIUM`); up to 10 unique label IDs |
| Comment | Body 1-4,000 characters; up to 50 unique workspace-member mention IDs |
| Team and label | Team name 2-80 and description up to 500; label name 1-40; colors are six-digit hex values |
| Member and invitation | Email must be valid; role is `ADMIN`, `MEMBER`, or `VIEWER` and defaults to `MEMBER` |

<u>Use the exact workspace ID in `X-Organization-Id` for each request.</u>
The header chooses the context; it is not an authorization credential.

| Request concern | Required input or behavior |
|---|---|
| Authentication | `Authorization: Bearer <access-token>` |
| Workspace context | `X-Organization-Id: <workspace-id>` |
| JSON failures | `{ "error": "..." }` response shape |
| JSON body size | Maximum 1 MiB |
| Authentication rate limit | 30 requests per IP address per 15 minutes on `/api/auth` |
| Upload | Multipart field `file`; one JPG, PNG, WebP, or PDF; maximum 5 MB |
| Task list | Optional `q`, `priority`, `assigneeId`, `labelId`, `due`, `cursor`, and `limit` query parameters; see details below |

### Task-list filters and paging

| Parameter | Accepted values and behavior |
|---|---|
| `q` | Case-insensitive search in title and description; up to 120 characters |
| `priority` | `LOW`, `MEDIUM`, `HIGH`, or `URGENT` |
| `assigneeId`, `labelId` | Filter by the selected workspace member or label ID |
| `due` | `overdue`, `upcoming` (due within the next seven days), or `none` |
| `cursor` | Task ID from the previous page's `nextCursor` |
| `limit` | Integer from 1 to 100; defaults to 30 |

Results are ordered newest first by creation time, then task ID. The response
contains `tasks`, `pageSize`, and `nextCursor`; `nextCursor` is `null` when
there is no next page. An unknown or out-of-project cursor returns `400`.

## Common error responses

All error responses include an `error` message. Schema-validation failures also
include an `issues` object with field-level details.
Every response includes an `X-Request-Id` header that can be used to correlate
an unexpected server error with its structured API log entry. Logs include the
request method, route, request ID, and error type, but never request bodies or
authentication credentials.

| Status | Typical cause |
|---|---|
| 400 | Invalid input, query, cursor, or upload |
| 401 | Missing or expired authentication |
| 403 | The caller's role cannot perform the operation |
| 404 | Workspace or resource is unavailable to the caller |
| 409 | A unique value, such as an email or name, is already in use |
| 500 | Unexpected server error; response uses a generic message |

## Examples

> [!TIP]
> Obtain an access token through `/auth/login`, then send both authentication
> headers on the protected request. Never use an example token as a real credential.

```http
GET /api/projects HTTP/1.1
Host: localhost:4000
Authorization: Bearer <access-token>
X-Organization-Id: <workspace-id>
```

```http
POST /api/projects/<project-id>/tasks
Host: localhost:4000
Authorization: Bearer <access-token>
X-Organization-Id: <workspace-id>
Content-Type: application/json

{
  "title": "Review the launch checklist",
  "description": "Check the final copy and links.",
  "priority": "HIGH"
}
```

*The path examples are relative to the API base URL shown above.*

## Related guides

[Architecture and design](architecture.md) explains the tenant
boundary and realtime flow. For deployment constraints, see
[Deployment and operations](deployment.md); for security controls and known
gaps, see [Security](security.md).
