# Cross-agent API contracts — single source of truth

Endpoints one agent builds and another consumes. Shapes are binding; add
fields only additively. Change requests go through the message board
(`REQUEST` to ORCHESTRATOR). Each contract lists: route, roles, response
shape, and owner.

All routes are under the global prefix `/v1` (web `api()` helper adds it).
All endpoints require `Authorization: Bearer <jwt>`; tenant endpoints require
the `x-tenant-id` header (campus id) — `api()` attaches both automatically
from the session, so web pages just call `api('/students')` etc.

## ANNOUNCE — owner: AGENT-ADMIN (implemented)

`GET /announcements?limit=` — roles: any authenticated. Returns the caller's
visible announcements (audience has "ALL" or the caller's role), pinned
first, then newest first:

```json
[{
  "id": "cuid", "title": "string", "body": "string",
  "audience": ["ALL" | RoleKey], "pinned": true,
  "publishedAt": "ISO", "authorName": "string",
  "scope": "network" | "campus"
}]
```

`POST /announcements` — roles SUPER_ADMIN (network via `"campusId": null` or
campus by id), CAMPUS_ADMIN (own campus only). Body
`{ title, body, audience?, campusId?, pinned? }` → single row, same shape.
`DELETE /announcements/:id` → `{ ok: true }` (author, network admin, or
owning campus admin). Consumers: ACADEMIC (registrar+faculty pages),
COMMUNITY (student+parent pages) — render `scope` as a small badge only when
meaningful (e.g. "All campuses" on network rows).

## AUDIT — owner: AGENT-ADMIN (implemented)

`GET /audit?q=&entity=&action=&campusId=&limit=` — roles SUPER_ADMIN,
HR_OFFICER (all campuses + network rows; optional `campusId` filter),
CAMPUS_ADMIN (own campus only):

```json
[{ "id", "campusId": string|null, "actorName", "action", "entity",
   "entityId": string|null, "meta": object|null, "createdAt": "ISO" }]
```

`AuditService.write({ campusId|null, userId, actorName, action, entity,
entityId?, meta? })` — import `AuditModule` (exports `AuditService`) and call
it after every successful mutation. Action naming: `<domain>.<verb>` in
past tense (`enrollment.created`, `grade.locked`, `payment.recorded`).

## STUDENTS — owner: foundation (implemented; ACADEMIC extends)

`GET /students` — campus-scoped (RLS), `{ id, lrn, campusId, person: {
firstName, lastName, … } }[]`, newest first, take 100.
`POST /students { firstName, lastName, lrn? }` → created row.
AGENT-ACADEMIC may extend the list endpoint with query params (search/level)
and add `GET /students/:id` 360-profile inside the `students` module folder —
append to the existing controller; do not restructure it.

## TENANCY — owner: foundation + AGENT-ADMIN extension

`GET /tenancy/campuses` → all campuses (`{ id, name, slug, levelTypes,
faithFormationEnabled, … }[]`) — session bootstrap uses this.
AGENT-ADMIN adds: `GET /tenancy/campuses/:id` (detail + counts) and
`PATCH /tenancy/campuses/:id` (SUPER_ADMIN; name, faithFormationEnabled,
featureFlags, levelTypes). Consumer: /admin Campuses pages; the M11 toggle
lives here. Contract for PATCH response: the updated campus row.

## PORTAL (student/parent self-service) — owner: AGENT-COMMUNITY

All under `GET /portal/...`, roles STUDENT (me/*) and PARENT (children/*),
campus-scoped via withTenant. Shapes = the return values of the builders in
`modules/portal/portal-data.ts` (profile / schedule / grades / attendance /
finance / faith / children / childDetail — read that file; it is done).
Self-service mock pay: `POST /portal/me/payments { assessmentId, amount,
method: GCASH|MAYA }` → PENDING payment; `POST /portal/me/payments/:id/confirm`
→ CONFIRMED (mock gateway).

## Module registration

Every feature module is registered ONLY inside its portal module:
`admin-portal.module.ts` (users, announcements, audit), `academic-portal.module.ts`
(academic, enrollment, attendance, grading), `community-portal.module.ts`
(portal, finance, faith). app.module.ts already imports the three portals —
no other wiring needed.
