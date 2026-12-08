import { BadRequestException, ForbiddenException, Injectable, NestMiddleware } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { NextFunction, Request, Response } from 'express';

export interface TenantContext {
  /** Raw `x-tenant-id` header — the campus the caller *asks* for. */
  requestedCampusId?: string;
  /** The campus actually in force. Set only once the caller is authenticated. */
  campusId?: string;
}

export const tenantStorage = new AsyncLocalStorage<TenantContext>();

/**
 * Captures the requested tenant (campus) for the request. In Phase 1 this is
 * the `x-tenant-id` header (campus id); P1 replaces/augments it with subdomain
 * resolution and the campus claim from the Keycloak JWT (docs/04 §2).
 *
 * The header alone is NOT trusted: middleware runs before guards, so the caller
 * is still unknown here. `bindTenantToUser` reconciles the request against the
 * verified token a moment later, and only that reconciled value is what
 * `requireTenantCampusId` hands to `withTenant`.
 */
@Injectable()
export class TenantContextMiddleware implements NestMiddleware {
  use(req: Request, _res: Response, next: NextFunction) {
    const requestedCampusId =
      (req.headers['x-tenant-id'] as string | undefined)?.trim() || undefined;
    tenantStorage.run({ requestedCampusId }, () => next());
  }
}

/**
 * Pins the tenant to the authenticated caller. Called by JwtAuthGuard once the
 * bearer token has been verified — guards run inside the AsyncLocalStorage
 * scope opened by the middleware, so mutating the store here is what the
 * controller downstream will read.
 *
 * A campus-bound account (student, parent, faculty, campus admin, registrar …)
 * may only ever act within its own campus: the header may restate that campus
 * or be omitted, but naming a different one is a privilege escalation attempt
 * and is refused (matching the client, which pins such users in session.tsx).
 * A network-scoped role (SUPER_ADMIN, HR_OFFICER) is the only caller allowed to
 * select a campus, which is how the network console switches between campuses.
 *
 * Crucially, "is this caller network-scoped?" is decided by the ROLE and never
 * by `campusId` being null. Those two used to be conflated, which made a null
 * campus the price of admission to every tenant: anyone who could clear that
 * column — PATCH /users/:id accepted `campusId: null` for any role — could then
 * select any campus. Network scope is a property of the role, so a campus role
 * that somehow ends up without a campus is refused rather than promoted.
 */
const NETWORK_SCOPED_ROLES: readonly string[] = ['SUPER_ADMIN', 'HR_OFFICER'];

export function bindTenantToUser(
  user: { role?: string; campusId?: string | null } | undefined,
): void {
  const store = tenantStorage.getStore();
  // Middleware runs before authentication. An absent verified user means the
  // request is still anonymous: keep the requested header unbound and let the
  // route's auth guard decide access. Do not confuse this with an authenticated
  // campus-scoped account whose database campus is missing (which fails closed).
  if (!store || !user) return;

  const own = user.campusId ?? null;
  const requested = store.requestedCampusId;

  if (own) {
    if (requested && requested !== own) {
      throw new ForbiddenException(
        'x-tenant-id does not match the campus bound to your account.',
      );
    }
    store.campusId = own;
    return;
  }

  const networkScoped = !!user?.role && NETWORK_SCOPED_ROLES.includes(user.role);
  if (!networkScoped) {
    // A campus-scoped role with no campus is a data-integrity failure, not a
    // licence to roam. Fail closed — otherwise an account stripped of its
    // campus (or one created by a bug) silently becomes network-wide.
    throw new ForbiddenException(
      'Your account has no campus assigned. Ask an administrator to assign one.',
    );
  }

  store.campusId = requested;
}

export function requireTenantCampusId(): string {
  const campusId = tenantStorage.getStore()?.campusId;
  if (!campusId) {
    // Reaching here means a network-scoped caller hit a campus-scoped route
    // without selecting a campus. That is a client-side mistake, so it is a
    // 400 — not a 500, which would misreport it as a server fault.
    throw new BadRequestException('Missing tenant context: supply the x-tenant-id (campus id) header.');
  }
  return campusId;
}
