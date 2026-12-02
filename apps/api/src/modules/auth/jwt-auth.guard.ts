import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { PrismaService } from '../../common/prisma.service';
import { bindTenantToUser } from '../../common/tenant-context';
import { authVersionMatches } from './auth-version';

export interface AuthUser {
  sub: string;
  email: string;
  role: string;
  campusId?: string | null;
  name?: string;
}

interface VerifiedClaims {
  sub?: string;
  iat?: number;
  authVersion?: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(
    private readonly jwt: JwtService,
    private readonly prisma: PrismaService,
  ) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header = req.headers['authorization'] as string | undefined;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }

    let claims: VerifiedClaims;
    try {
      claims = await this.jwt.verifyAsync<VerifiedClaims>(header.slice(7));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }

    if (!claims?.sub || typeof claims.sub !== 'string') {
      throw new UnauthorizedException('Invalid or expired token');
    }

    // Always resolve the account at request time. This immediately enforces
    // deactivation, deletion, role changes and campus reassignment across
    // serverless instances instead of trusting stale JWT profile claims.
    const account = await this.prisma.user.findUnique({
      where: { id: claims.sub },
      select: {
        id: true,
        email: true,
        role: true,
        campusId: true,
        name: true,
        active: true,
        passwordHash: true,
        sessionGeneration: true,
      },
    });
    if (!account || !account.active) {
      throw new UnauthorizedException('This account is inactive or no longer available.');
    }

    // Legacy tokens did not carry authVersion and must be renewed once after
    // this release. New tokens are bound to a fingerprint of the stored
    // password hash + current role + campus; resets and privilege changes
    // invalidate them immediately without storing a session table.
    if (!authVersionMatches(account.passwordHash, account.role, account.campusId, claims.authVersion, account.sessionGeneration)) {
      throw new UnauthorizedException('Your session is no longer valid. Please sign in again.');
    }

    req.user = {
      sub: account.id,
      email: account.email,
      role: account.role,
      campusId: account.campusId,
      name: account.name,
    } satisfies AuthUser;

    // Parents remain campus-bound by default, but a completed transfer may
    // grant explicit access to another campus while siblings remain at home.
    // Verify the requested campus against GuardianCampusAccess before tenant
    // binding. The membership table itself has FORCE RLS, so this check runs
    // in a transaction pinned to the requested campus.
    let bindingUser = req.user as AuthUser;
    const requestedCampusId =
      (req.headers['x-tenant-id'] as string | undefined)?.trim() || undefined;
    if (
      account.role === 'PARENT' &&
      account.campusId &&
      requestedCampusId &&
      requestedCampusId !== account.campusId
    ) {
      const access = await this.prisma.$transaction(async (tx) => {
        await tx.$executeRaw`SELECT set_config('app.tenant_id', ${requestedCampusId}, true)`;
        return tx.guardianCampusAccess.findFirst({
          where: {
            userId: account.id,
            campusId: requestedCampusId,
            revokedAt: null,
            guardian: { is: { userId: account.id } },
            campus: { is: { status: 'ACTIVE' } },
          },
          select: { id: true },
        });
      });
      if (!access) {
        throw new ForbiddenException(
          'Your guardian account has no active access to the requested campus.',
        );
      }
      // Used only for tenant binding. req.user keeps the account's actual home
      // campus so authVersion and account identity remain unchanged.
      bindingUser = { ...bindingUser, campusId: requestedCampusId };
    }

    // A campus mismatch must surface as 403, not be swallowed into a 401.
    bindTenantToUser(bindingUser);
    return true;
  }
}
