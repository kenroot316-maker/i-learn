import { SetMetadata } from '@nestjs/common';
import { Role } from '@prisma/client';

export const ROLES_KEY = 'aass:roles';

/** Restrict a route to the given canonical roles (see packages/shared roles.ts). */
export const Roles = (...roles: Role[]) => SetMetadata(ROLES_KEY, roles);
