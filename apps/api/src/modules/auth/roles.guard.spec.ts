import 'reflect-metadata';
import { ExecutionContext, ForbiddenException } from '@nestjs/common';
import { Role } from '@prisma/client';
import { AdmissionsController } from '../admissions/admissions.controller';
import { AcademicController } from '../academic/academic.controller';
import { AttendanceController } from '../attendance/attendance.controller';
import { AuditController } from '../audit/audit.controller';
import { EnrollmentController } from '../enrollment/enrollment.controller';
import { ExcusesController } from '../excuses/excuses.controller';
import { FaithController } from '../faith/faith.controller';
import { FinanceController } from '../finance/finance.controller';
import { NetworkController } from '../network/network.controller';
import { PortalController } from '../portal/portal.controller';
import { StudentsController } from '../students/students.controller';
import { TenancyController } from '../tenancy/tenancy.controller';
import { RolesGuard } from './roles.guard';
import { ROLES_KEY } from './roles.decorator';

const ALL_ROLES = Object.values(Role);
type RoleName = (typeof ALL_ROLES)[number];

describe('RolesGuard — canonical 11-role authorization matrix', () => {
  const reflector = { getAllAndOverride: jest.fn() };
  const guard = new RolesGuard(reflector as never);
  let request: { user?: { role?: string } };

  const context = (handler: Function = jest.fn(), controller: Function = jest.fn()) =>
    ({
      getHandler: () => handler,
      getClass: () => controller,
      switchToHttp: () => ({ getRequest: () => request }),
    }) as unknown as ExecutionContext;

  const check = (required: Role[], role: string | undefined) => {
    reflector.getAllAndOverride.mockReturnValue(required);
    request = role ? { user: { role } } : {};
    return guard.canActivate(context());
  };

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('uses exactly the eleven Prisma roles as the only canonical role values', () => {
    expect(ALL_ROLES).toHaveLength(11);
    expect(new Set(ALL_ROLES).size).toBe(11);
    expect(ALL_ROLES).toEqual(
      expect.arrayContaining([
        Role.SUPER_ADMIN,
        Role.CAMPUS_ADMIN,
        Role.REGISTRAR,
        Role.PRINCIPAL,
        Role.DEAN,
        Role.FACULTY,
        Role.STUDENT,
        Role.PARENT,
        Role.ACCOUNTING,
        Role.FFC,
        Role.HR_OFFICER,
      ]),
    );
  });

  const policies: Array<{ name: string; allowed: Role[] }> = [
    { name: 'Finance office', allowed: [Role.ACCOUNTING, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN] },
    { name: 'Faith Formation', allowed: [Role.FFC, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN] },
    { name: 'Network overview', allowed: [Role.SUPER_ADMIN, Role.HR_OFFICER] },
    { name: 'Governance audit', allowed: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.HR_OFFICER, Role.PRINCIPAL] },
    { name: 'Admissions and SIS read', allowed: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN] },
    { name: 'Admissions and SIS write', allowed: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR] },
    { name: 'Academic catalogue read', allowed: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.FACULTY] },
    { name: 'Academic setup write', allowed: [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR] },
    { name: 'Student portal private routes', allowed: [Role.STUDENT] },
    { name: 'Parent portal private routes', allowed: [Role.PARENT] },
    { name: 'Student/parent finance statement route', allowed: [Role.ACCOUNTING, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.STUDENT, Role.PARENT] },
    { name: 'Excuse submit', allowed: [Role.PARENT, Role.SUPER_ADMIN] },
    { name: 'Excuse review', allowed: [Role.FACULTY, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.CAMPUS_ADMIN, Role.SUPER_ADMIN] },
  ];

  it.each(policies)('$name is evaluated against every canonical role', ({ allowed }) => {
    ALL_ROLES.forEach((role) => {
      if (allowed.includes(role)) {
        expect(check(allowed, role)).toBe(true);
      } else {
        expect(() => check(allowed, role)).toThrow(ForbiddenException);
      }
    });
  });

  it('fails closed for a missing user or an unknown role', () => {
    const required = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN];
    expect(() => check(required, undefined)).toThrow(ForbiddenException);
    expect(() => check(required, 'UNKNOWN_ROLE')).toThrow(ForbiddenException);
  });

  it('allows a route with no role metadata, leaving authentication to JwtAuthGuard', () => {
    expect(check([], Role.STUDENT)).toBe(true);
    expect(check([], undefined)).toBe(true);
  });

  it('reads required roles from the handler before the controller class', () => {
    const handler = jest.fn();
    const controller = jest.fn();
    reflector.getAllAndOverride.mockReturnValue([Role.REGISTRAR]);
    request = { user: { role: Role.REGISTRAR } };

    expect(guard.canActivate(context(handler, controller))).toBe(true);
    expect(reflector.getAllAndOverride).toHaveBeenCalledWith(ROLES_KEY, [handler, controller]);
  });
});

describe('Roles decorators on actual API controllers', () => {
  const actualRoles = (controller: Function, method: string): Role[] => {
    const handler = controller.prototype[method];
    expect(handler).toBeDefined();
    const roles = Reflect.getMetadata(ROLES_KEY, handler) as Role[] | undefined;
    expect(roles).toBeDefined();
    return roles!;
  };

  const assertActualMatrix = (controller: Function, method: string, expected: Role[]) => {
    expect([...actualRoles(controller, method)].sort()).toEqual([...expected].sort());
  };

  it('restricts Finance Office and its statement route according to its explicit role policy', () => {
    assertActualMatrix(FinanceController, 'overview', [
      Role.ACCOUNTING, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN,
    ]);
    assertActualMatrix(FinanceController, 'studentStatement', [
      Role.ACCOUNTING, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.STUDENT, Role.PARENT,
    ]);
  });

  it('keeps Faith Formation and network overview role-restricted', () => {
    assertActualMatrix(FaithController, 'overview', [
      Role.FFC, Role.SUPER_ADMIN, Role.CAMPUS_ADMIN,
    ]);
    assertActualMatrix(NetworkController, 'summary', [Role.SUPER_ADMIN, Role.HR_OFFICER]);
    assertActualMatrix(TenancyController, 'listCampuses', [Role.SUPER_ADMIN, Role.HR_OFFICER]);
  });

  it('keeps governance audit and academic leadership read-only boundaries', () => {
    assertActualMatrix(AuditController, 'list', [
      Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.HR_OFFICER, Role.PRINCIPAL,
    ]);
    assertActualMatrix(AcademicController, 'listYears', [
      Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.FACULTY,
    ]);
    assertActualMatrix(AcademicController, 'createYear', [
      Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR,
    ]);
  });

  it('keeps SIS and Admissions read/write roles distinct', () => {
    const read = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN];
    const write = [Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR];
    assertActualMatrix(EnrollmentController, 'list', read);
    assertActualMatrix(EnrollmentController, 'create', write);
    assertActualMatrix(AdmissionsController, 'windows', read);
    assertActualMatrix(AdmissionsController, 'decide', write);
  });

  it('limits attendance and student/parent portal routes', () => {
    const attendanceRead = [
      Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.FACULTY,
    ];
    const attendanceOversight = [
      Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN,
    ];
    assertActualMatrix(AttendanceController, 'roster', attendanceRead);
    assertActualMatrix(AttendanceController, 'staffDay', attendanceOversight);
    assertActualMatrix(PortalController, 'me', [Role.STUDENT]);
    assertActualMatrix(PortalController, 'children', [Role.PARENT]);
    assertActualMatrix(StudentsController, 'list', [
      Role.SUPER_ADMIN, Role.CAMPUS_ADMIN, Role.REGISTRAR, Role.PRINCIPAL,
      Role.DEAN, Role.FACULTY, Role.ACCOUNTING,
    ]);
  });

  it('exposes the defined excuse submit, read, and review roles', () => {
    assertActualMatrix(ExcusesController, 'submit', [Role.PARENT, Role.SUPER_ADMIN]);
    assertActualMatrix(ExcusesController, 'mine', [Role.PARENT]);
    assertActualMatrix(ExcusesController, 'decide', [
      Role.FACULTY, Role.REGISTRAR, Role.PRINCIPAL, Role.DEAN, Role.CAMPUS_ADMIN, Role.SUPER_ADMIN,
    ]);
  });
});
