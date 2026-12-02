import {
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { authVersionForUser } from './auth-version';
import { tenantStorage } from '../../common/tenant-context';
import { JwtAuthGuard } from './jwt-auth.guard';

describe('JwtAuthGuard current-account validation', () => {
  const passwordHash = '$2a$10$previousBcryptHashForTheAccount';
  const account = {
    id: 'user-1',
    email: 'staff@example.test',
    role: 'REGISTRAR',
    campusId: 'campus-1' as string | null,
    name: 'Campus Registrar',
    active: true,
    passwordHash,
    sessionGeneration: 0,
  };
  const jwt = { verifyAsync: jest.fn() };
  const accessLookup = { findFirst: jest.fn() };
  const tx = {
    $executeRaw: jest.fn(),
    guardianCampusAccess: accessLookup,
  };
  const prisma = {
    user: { findUnique: jest.fn() },
    $transaction: jest.fn(async (callback: (client: typeof tx) => unknown) => callback(tx)),
  };
  let guard: JwtAuthGuard;
  let request: { headers: Record<string, string>; user?: unknown };

  const context = () => ({
    switchToHttp: () => ({ getRequest: () => request }),
  }) as unknown as ExecutionContext;

  beforeEach(() => {
    jest.clearAllMocks();
    request = { headers: { authorization: 'Bearer signed-token' } };
    jwt.verifyAsync.mockResolvedValue({
      sub: account.id,
      email: 'old@example.test',
      role: 'CAMPUS_ADMIN',
      campusId: 'old-campus',
      name: 'Old account name',
      authVersion: authVersionForUser(account.passwordHash, account.role, account.campusId, 0),
    });
    prisma.user.findUnique.mockResolvedValue({ ...account });
    accessLookup.findFirst.mockResolvedValue({ id: 'guardian-campus-access-1' });
    tx.$executeRaw.mockResolvedValue(1);
    guard = new JwtAuthGuard(jwt as never, prisma as never);
  });

  it('uses current database role and campus, not stale JWT profile claims', async () => {
    await expect(guard.canActivate(context())).resolves.toBe(true);
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: account.id },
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
    expect(request.user).toEqual({
      sub: account.id,
      email: account.email,
      role: account.role,
      campusId: account.campusId,
      name: account.name,
    });
  });

  it('revokes a previously issued token immediately after a password reset', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...account,
      passwordHash: '$2a$10$newBcryptHashAfterPasswordReset',
    });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revokes a previously issued token when the user role changes', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({
      sub: account.id,
      role: account.role,
      campusId: account.campusId,
      authVersion: authVersionForUser(account.passwordHash, 'CAMPUS_ADMIN', account.campusId),
    });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revokes a previously issued token when the user is moved to another campus', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({
      sub: account.id,
      role: account.role,
      campusId: account.campusId,
      authVersion: authVersionForUser(account.passwordHash, account.role, 'campus-old'),
    });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects legacy sessions without a session version so credentials are renewed once', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({ sub: account.id, role: account.role });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('permanently revokes an old token after the account is deactivated and later reactivated', async () => {
    // The user is active again, but the persisted generation has advanced
    // twice (disable, then re-enable). The original generation-0 JWT must
    // remain invalid instead of becoming usable again.
    prisma.user.findUnique.mockResolvedValueOnce({
      ...account,
      active: true,
      sessionGeneration: 2,
    });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects deleted accounts', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects deactivated accounts', async () => {
    prisma.user.findUnique.mockResolvedValueOnce({ ...account, active: false });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects tokens with no subject', async () => {
    jwt.verifyAsync.mockResolvedValueOnce({ role: account.role });

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('rejects an invalid JWT before looking up an account', async () => {
    jwt.verifyAsync.mockRejectedValueOnce(new Error('invalid signature'));

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('requires a bearer token', async () => {
    request.headers = {};

    await expect(guard.canActivate(context())).rejects.toBeInstanceOf(UnauthorizedException);
    expect(jwt.verifyAsync).not.toHaveBeenCalled();
  });

  it('does not turn database outages into invalid-credential responses', async () => {
    prisma.user.findUnique.mockRejectedValueOnce(new Error('database unavailable'));

    await expect(guard.canActivate(context())).rejects.toThrow('database unavailable');
  });

  it('allows a parent to select a granted campus without changing the account home campus', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...account,
      role: 'PARENT',
      campusId: 'campus-home',
    });
    jwt.verifyAsync.mockResolvedValueOnce({
      sub: account.id,
      authVersion: authVersionForUser(account.passwordHash, 'PARENT', 'campus-home', 0),
    });
    request.headers['x-tenant-id'] = 'campus-destination';
    const store: { requestedCampusId: string; campusId?: string } = { requestedCampusId: 'campus-destination' };

    await tenantStorage.run(store, () => guard.canActivate(context()));

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(accessLookup.findFirst).toHaveBeenCalledWith({
      where: {
        userId: account.id,
        campusId: 'campus-destination',
        revokedAt: null,
        guardian: { is: { userId: account.id } },
        campus: { is: { status: 'ACTIVE' } },
      },
      select: { id: true },
    });
    expect(store.campusId).toBe('campus-destination');
    expect(request.user).toEqual({
      sub: account.id,
      email: account.email,
      role: 'PARENT',
      campusId: 'campus-home',
      name: account.name,
    });
  });

  it('refuses a parent campus switch without an active GuardianCampusAccess record', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...account,
      role: 'PARENT',
      campusId: 'campus-home',
    });
    jwt.verifyAsync.mockResolvedValueOnce({
      sub: account.id,
      authVersion: authVersionForUser(account.passwordHash, 'PARENT', 'campus-home', 0),
    });
    accessLookup.findFirst.mockResolvedValueOnce(null);
    request.headers['x-tenant-id'] = 'unrelated-campus';
    const store: { requestedCampusId: string; campusId?: string } = { requestedCampusId: 'unrelated-campus' };

    await expect(
      tenantStorage.run(store, () => guard.canActivate(context())),
    ).rejects.toThrow('no active access to the requested campus');
    expect(store.campusId).toBeUndefined();
  });

  it('does not need a membership lookup when a parent uses their home campus', async () => {
    prisma.user.findUnique.mockResolvedValue({
      ...account,
      role: 'PARENT',
      campusId: 'campus-home',
    });
    jwt.verifyAsync.mockResolvedValueOnce({
      sub: account.id,
      authVersion: authVersionForUser(account.passwordHash, 'PARENT', 'campus-home', 0),
    });
    request.headers['x-tenant-id'] = 'campus-home';
    const store: { requestedCampusId: string; campusId?: string } = { requestedCampusId: 'campus-home' };

    await tenantStorage.run(store, () => guard.canActivate(context()));

    expect(prisma.$transaction).not.toHaveBeenCalled();
    expect(store.campusId).toBe('campus-home');
  });
});
