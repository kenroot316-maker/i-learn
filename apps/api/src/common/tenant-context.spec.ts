import { BadRequestException, ForbiddenException } from '@nestjs/common';
import {
  bindTenantToUser,
  requireTenantCampusId,
  tenantStorage,
  TenantContextMiddleware,
} from './tenant-context';

describe('TenantContextMiddleware and authenticated tenant binding', () => {
  it('captures the requested campus but does not trust it as the active tenant', (done) => {
    const middleware = new TenantContextMiddleware();
    middleware.use(
      { headers: { 'x-tenant-id': ' campus-requested ' } } as never,
      {} as never,
      () => {
        expect(tenantStorage.getStore()).toEqual({
          requestedCampusId: 'campus-requested',
        });
        expect(() => requireTenantCampusId()).toThrow(BadRequestException);
        done();
      },
    );
  });

  it('pins a campus account to its database-bound campus when the header is omitted', () => {
    tenantStorage.run({}, () => {
      bindTenantToUser({ role: 'FACULTY', campusId: 'campus-own' });
      expect(requireTenantCampusId()).toBe('campus-own');
    });
  });

  it('rejects a campus header that attempts to select another campus', () => {
    tenantStorage.run({ requestedCampusId: 'campus-other' }, () => {
      expect(() =>
        bindTenantToUser({ role: 'FACULTY', campusId: 'campus-own' }),
      ).toThrow(ForbiddenException);
    });
  });

  it('fails closed when a campus-scoped role has no campus assignment', () => {
    tenantStorage.run({ requestedCampusId: 'campus-other' }, () => {
      expect(() =>
        bindTenantToUser({ role: 'CAMPUS_ADMIN', campusId: null }),
      ).toThrow(ForbiddenException);
    });
  });

  it.each(['SUPER_ADMIN', 'HR_OFFICER'])(
    'allows the network role %s to select a requested campus',
    (role) => {
      tenantStorage.run({ requestedCampusId: 'campus-selected' }, () => {
        bindTenantToUser({ role, campusId: null });
        expect(requireTenantCampusId()).toBe('campus-selected');
      });
    },
  );

  it.each(['SUPER_ADMIN', 'HR_OFFICER'])(
    'keeps network role %s tenant-less until it explicitly selects a campus',
    (role) => {
      tenantStorage.run({}, () => {
        bindTenantToUser({ role, campusId: null });
        expect(() => requireTenantCampusId()).toThrow(BadRequestException);
      });
    },
  );

  it('does not let an unauthenticated caller bind a requested campus', () => {
    tenantStorage.run({ requestedCampusId: 'campus-spoofed' }, () => {
      bindTenantToUser(undefined);
      expect(() => requireTenantCampusId()).toThrow(BadRequestException);
    });
  });
});
