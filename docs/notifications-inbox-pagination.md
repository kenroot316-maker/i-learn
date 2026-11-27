# Notification inbox pagination

## Existing endpoint

`GET /v1/notifications?limit=20&offset=0` returns the authenticated caller's
notification page:

```json
{
  "items": [],
  "total": 0,
  "unreadCount": 0
}
```

The route requires a valid bearer session and `x-tenant-id`. The controller
passes the JWT subject to `NotificationsService.listMine`; the service pins
both `campusId` and `userId` in every count and page query. No caller-supplied
user identifier is accepted.

- `limit`: defaults to 20 and is capped at 50.
- `offset`: zero-based, defaults to 0, and is clamped to at least 0 in the
  service (the DTO also rejects negative HTTP query values).
- `unreadOnly=true`: filters `items` and `total`; `unreadCount` remains the
  unread count across the caller's full inbox.
- Ordering is newest-first by `createdAt DESC`, then `id DESC` as a stable
  tie-breaker for rows created at the same timestamp.

The Android client consumes this contract with offset pagination. The secondary
sort prevents same-timestamp rows from moving arbitrarily between pages.
Offset pagination can still overlap when new rows are inserted at the head;
the client deduplicates by notification ID and advances by the raw number of
server rows returned.

## Scope and safety

This is a read-path ordering improvement only. It adds no route, schema change,
migration, seed, or production write. Existing per-user mark-read endpoints and
tenant isolation remain unchanged.
