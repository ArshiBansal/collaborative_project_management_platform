# Security

<span style="color:#1d4ed8"><strong>Security boundary:</strong></span>
authorization is enforced by the API on every protected request; the interface
provides convenience, not access control.

> [!IMPORTANT]
> This document describes implemented safeguards and production gaps. It is not
> a security certification or a guarantee that a deployment is safe by default.

## Implemented safeguards

- Passwords use bcrypt with cost 12; passwords are never returned by API responses.
- Access JWTs expire after 15 minutes and are held in web-app memory; the client
  requests a refresh every 12 minutes while signed in. Refresh credentials are
  48-byte random values; sessions last 30 days, store only SHA-256 hashes, and
  rotate the credential on use.
- Refresh cookies are HttpOnly, SameSite Strict, scoped to `/api/auth`, and secure
  in production. Keep the web app and API on the same site so the cookie policy works.
- Authentication endpoints allow 30 requests per IP address per 15-minute
  window. The limiter uses its in-process default store, so counts are not shared
  across multiple API instances.
- Helmet sets common HTTP security headers, `X-Powered-By` is disabled, API
  responses use `Cache-Control: no-store`, and CORS allows only `APP_ORIGIN`.
- Request payloads use explicit Zod schemas and length/type limits.
- Every workspace API request checks current membership and role. Resource queries
  filter by organization; task moves cannot target a column in another project.
- Invitation tokens are random, stored only as hashes, expire after seven days,
  require an exact email match, and are claimed once. Comment mentions and
  assignees are validated against workspace memberships. Comment edits/deletes are
  restricted to the author and workspace admins.
- Socket.IO rooms also verify workspace membership and disconnect when the
  handshake access token expires; removing a member evicts their existing sockets
  from that workspace room.
- Uploads are limited to one file and 5 MB, allowlisted by MIME type and checked
  against basic file signatures, named with opaque random storage keys, downloaded
  only after workspace authorization, and served as attachments with `nosniff`.

## Protection map

```mermaid
flowchart TD
    Request["Incoming request"]
    Token{"Valid access token?"}
    Member{"Current workspace membership?"}
    Role{"Role permits this action?"}
    Validate{"Input schema and limits pass?"}
    Data["Organization-scoped data operation"]
    Reject["Reject without exposing another workspace's data"]

    Request --> Token
    Token -- No --> Reject
    Token -- Yes --> Member
    Member -- No --> Reject
    Member -- Yes --> Role
    Role -- No --> Reject
    Role -- Yes --> Validate
    Validate -- No --> Reject
    Validate -- Yes --> Data
```

| Control | Implemented behavior | Boundary to remember |
|---|---|---|
| Passwords and sessions | bcrypt password hashes; short-lived access JWT; hashed, rotating refresh credential | Configure a strong production secret and protect cookie transport with HTTPS |
| Workspace access | Membership and role checks on protected API requests | A workspace ID or role shown by the client never grants access |
| Realtime access | Handshake authentication and membership check before joining a workspace room | Configure Redis and load balancing when running multiple API instances |
| File attachments | Size/type checks, signature check, opaque name, authorized download | Current storage is local disk; add private durable storage and malware scanning before production use |

<mark style="background-color:#e0e7ff;color:#312e81">Treat uploaded files, workspace IDs, and invitation tokens as untrusted input at every boundary.</mark>

## Before production

1. Use HTTPS and a randomly generated secret of at least 32 characters. Keep
   `.env` files and database credentials out of version control.
2. Set `APP_ORIGIN` to the exact production UI origin and `NODE_ENV=production`.
3. Replace local disk upload storage with private object storage, enforce retention,
   scan uploads, and configure backup/access policies.
4. Add account recovery and verified email before accepting real customer accounts.
5. Add email delivery for invitations; invitations currently use shareable links
   and are not emailed automatically.
6. Add audit-log retention/export policies, operational monitoring, backup/restore
   drills, and integration tests against an isolated PostgreSQL database.
7. Configure a shared rate-limit store before running multiple API instances;
    review tenant-aware composite constraints, CSRF assumptions, proxy settings,
    and dependency advisories for the actual deployment environment.

> [!CAUTION]
> The API server stores attachments on its own disk today. A production rollout
> must address storage durability, privacy, scanning, and access policy; Redis
> does not replace file storage.

*Review every item against the actual hosting environment before launch.*

## Related guides

For the API's request flow and limits, see the [API reference](api.md).
[Architecture and design](architecture.md) describes the workspace boundary and
realtime checks; [Deployment and operations](deployment.md) covers production
topology and storage.
