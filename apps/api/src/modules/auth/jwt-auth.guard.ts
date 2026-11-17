import { CanActivate, ExecutionContext, Injectable, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { bindTenantToUser } from '../../common/tenant-context';

export interface AuthUser {
  sub: string;
  email: string;
  role: string;
  campusId?: string | null;
  name?: string;
}

@Injectable()
export class JwtAuthGuard implements CanActivate {
  constructor(private readonly jwt: JwtService) {}

  async canActivate(ctx: ExecutionContext): Promise<boolean> {
    const req = ctx.switchToHttp().getRequest();
    const header = req.headers['authorization'] as string | undefined;
    if (!header?.startsWith('Bearer ')) {
      throw new UnauthorizedException('Missing bearer token');
    }
    try {
      req.user = await this.jwt.verifyAsync(header.slice(7));
    } catch {
      throw new UnauthorizedException('Invalid or expired token');
    }
    // Now that the caller is known, pin the tenant to them. Deliberately
    // outside the try/catch above: a campus mismatch must surface as 403, not
    // be swallowed into a misleading 401.
    bindTenantToUser(req.user as AuthUser);
    return true;
  }
}
