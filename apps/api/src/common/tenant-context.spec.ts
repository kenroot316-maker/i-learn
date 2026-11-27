import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  bindTenantToUser,
  requireTenantCampusId,
  tenantStorage,
  TenantContextMiddleware,
} from './tenant-context';

describe('TenantContextMiddleware and authenticated campus binding', () => {
  const campusUser = (role: string, campusId: string | null) => ({
    sub: `qa-${role.toLowerCase()}`,
    role,
    campusId,
  });

  it('pins a campus-scoped account to its database campus when the header is omitted', () => {
    tenantStorage.run({}, () => {
      bindTenantToUser(campusUser('REGISTRAR', 'campus-alpha'));
      expect(requireTenantCampusId()).toBe('campus-alpha');
    });
  });

  it('allows an explicit header that matches the authenticated campus', () => {
    tenantStorage.run({ requestedCampusId: 'campus-alpha' }, () => {
      bindTenantToUser(campusUser('STUDENT', 'campus-alpha'));
      expect(requireTenantCampusId()).toBe('campus-alpha');
    });
  });

  it.each([
    ['SUPER_ADMIN', 'campus-alpha'],
    ['CAMPUS_ADMIN', 'campus-alpha'],
    ['REGISTRAR', 'campus-alpha'],
    ['PRINCIPAL', 'campus-alpha'],
    ['DEAN', 'campus-alpha'],
    ['FACULTY', 'campus-alpha'],
    ['STUDENT', 'campus-alpha'],
    ['PARENT', 'campus-alpha'],
    ['ACCOUNTING', 'campus-alpha'],
    ['FFC', 'campus-alpha'],
    ['HR_OFFICER', 'campus-alpha'],
  ])('%s cannot select a different campus from its authenticated campus', (role, ownCampus) => {
    tenantStorage.run({ requestedCampusId: 'campus-beta' }, () => {
      expect(() => bindTenantToUser(campusUser(role, ownCampus))).toThrow(ForbiddenException);
    });
  });

  it('returns an explicit 403 for a campus-bound role whose DB campus is missing', () => {
    tenantStorage.run({ requestedCampusId: 'campus-beta' }, () => {
      expect(() => bindTenantToUser(campusUser('REGISTRAR', null))).toThrow(ForbiddenException);
    });
  });

  it.each(['STUDENT', 'PARENT', 'FACULTY', 'CAMPUS_ADMIN', 'REGISTRAR', 'PRINCIPAL', 'DEAN', 'ACCOUNTING', 'FFC'])(
    '%s with no campus cannot become network-scoped',
    (role) => {
      tenantStorage.run({}, () => {
        expect(() => bindTenantToUser(campusUser(role, null))).toThrow(ForbiddenException);
      });
    },
  );

  it.each(['SUPER_ADMIN', 'HR_OFFICER'])(
    '%s may select one campus only because the authenticated role is network-scoped',
    (role) => {
      tenantStorage.run({ requestedCampusId: 'campus-beta' }, () => {
        bindTenantToUser(campusUser(role, null));
        expect(requireTenantCampusId()).toBe('campus-beta');
      });
    },
  );

  it.each(['SUPER_ADMIN', 'HR_OFFICER'])(
    '%s without a selected campus cannot call a campus-required route',
    (role) => {
      tenantStorage.run({}, () => {
        bindTenantToUser(campusUser(role, null));
        expect(() => requireTenantCampusId()).toThrow(BadRequestException);
      });
    },
  );

  it('does not let a campus-null non-network user select a tenant', () => {
    tenantStorage.run({ requestedCampusId: 'campus-alpha' }, () => {
      expect(() => bindTenantToUser(campusUser('PARENT', null))).toThrow(ForbiddenException);
    });
  });

  it('ignores unauthenticated headers until the verified user is bound', () => {
    tenantStorage.run({ requestedCampusId: 'campus-beta' }, () => {
      expect(() => requireTenantCampusId()).toThrow(BadRequestException);
      bindTenantToUser(undefined);
      expect(() => requireTenantCampusId()).toThrow(BadRequestException);
    });
  });

  it('reads the requested campus from the HTTP header but does not trust it as the bound campus', () => {
    const middleware = new TenantContextMiddleware();
    const request = { headers: { 'x-tenant-id': ' campus-beta ' } } as never;
    const response = {} as never;

    let requested: string | undefined;
    let bound: string | undefined;
    middleware.use(request, response, () => {
      requested = tenantStorage.getStore()?.requestedCampusId;
      bound = tenantStorage.getStore()?.campusId;
    });

    expect(requested).toBe('campus-beta');
    expect(bound).toBeUndefined();
  });

  it('isolates simultaneous tenant contexts from each other', async () => {
    const read = (requestedCampusId: string, userCampusId: string) =>
      tenantStorage.run({ requestedCampusId }, async () => {
        await Promise.resolve();
        bindTenantToUser(campusUser('FACULTY', userCampusId));
        await Promise.resolve();
        return requireTenantCampusId();
      });

    const results = await Promise.all([
      read('campus-alpha', 'campus-alpha'),
      read('campus-beta', 'campus-beta'),
    ]);

    expect(results).toEqual(['campus-alpha', 'campus-beta']);
  });
});
