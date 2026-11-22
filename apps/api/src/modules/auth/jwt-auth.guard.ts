import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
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
  /** Persisted epoch used to reject requests racing with disable/re-enable or password reset. */
  sessionGeneration?: number;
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
      sessionGeneration: account.sessionGeneration,
    } satisfies AuthUser;

    // Now that the caller is known, pin the tenant to current account data.
    // Deliberately outside the JWT verification catch: a campus mismatch must
    // surface as 403, not be swallowed into a misleading 401.
    bindTenantToUser(req.user as AuthUser);
    return true;
  }
}
