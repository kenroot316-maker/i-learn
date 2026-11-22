import { BadRequestException, ConflictException, HttpException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcryptjs';
import { RateLimiter } from '../../common/rate-limiter';
import { AuthController } from './auth.controller';
import { authVersionForUser } from './auth-version';

describe('AuthController self-service password change', () => {
  const currentPassword = 'Current-Password-42';
  const newPassword = 'New-Strong-Password-57';
  const user = {
    id: 'user-1',
    email: 'admin@example.test',
    name: 'Network Administrator',
    role: 'SUPER_ADMIN',
    campusId: null as string | null,
    active: true,
    passwordHash: '',
    sessionGeneration: 0,
  };

  const prisma = {
    $transaction: jest.fn(),
    user: {
      findUnique: jest.fn(),
      updateMany: jest.fn(),
    },
  };
  const jwt = { signAsync: jest.fn() };
  const transactionClient = { user: { updateMany: jest.fn() } };
  const audit = { write: jest.fn(), writeInTransaction: jest.fn() };
  let controller: AuthController;

  const request = {
    user: {
      sub: 'user-1',
      email: user.email,
      role: 'SUPER_ADMIN',
      campusId: null,
      name: user.name,
    },
  };

  beforeEach(async () => {
    RateLimiter.reset();
    jest.clearAllMocks();
    user.passwordHash = await bcrypt.hash(currentPassword, 10);
    prisma.user.findUnique.mockResolvedValue({ ...user });
    prisma.user.updateMany.mockResolvedValue({ count: 1 });
    transactionClient.user.updateMany = prisma.user.updateMany;
    prisma.$transaction = jest.fn(async (operation: (tx: typeof transactionClient) => unknown) => operation(transactionClient));
    audit.write.mockResolvedValue(undefined);
    audit.writeInTransaction.mockResolvedValue(undefined);
    controller = new AuthController(prisma as never, jwt as never, audit as never);
  });

  it('limits retries for one account without locking other users behind the same campus IP', async () => {
    jwt.signAsync.mockResolvedValue('signed-token');
    const ip = '198.51.100.25';
    const dto = { email: user.email, password: currentPassword };

    for (let attempt = 0; attempt < 5; attempt += 1) {
      await controller.login(dto, { ip } as never);
    }

    await expect(controller.login(dto, { ip } as never)).rejects.toMatchObject({
      status: 429,
    });

    // A different account behind the same NAT still gets its own retry budget.
    const other = await controller.login(
      { email: 'other@example.test', password: currentPassword },
      { ip } as never,
    );
    expect(other.accessToken).toBe('signed-token');
  });

  it('keeps the source-IP ceiling generous for a campus NAT while retaining a hard cap', () => {
    for (let attempt = 0; attempt < 60; attempt += 1) {
      RateLimiter.check('login:ip:198.51.100.26', 60, 60_000);
    }
    expect(() => RateLimiter.check('login:ip:198.51.100.26', 60, 60_000)).toThrow(HttpException);
  });

  it('issues tokens bound to the current password hash, role and campus', async () => {
    jwt.signAsync.mockResolvedValue('signed-token');

    const result = await controller.login(
      { email: ' Admin@Example.Test ', password: currentPassword },
      { ip: '203.0.113.8' } as never,
    );

    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { email: 'admin@example.test' },
    });
    expect(jwt.signAsync).toHaveBeenCalledWith(expect.objectContaining({
      sub: user.id,
      role: 'SUPER_ADMIN',
      campusId: null,
      authVersion: authVersionForUser(user.passwordHash, 'SUPER_ADMIN', null, 0),
    }));
    expect(result).toMatchObject({
      accessToken: 'signed-token',
      user: { id: user.id, email: user.email, role: 'SUPER_ADMIN', campusId: null },
    });
    expect(JSON.stringify(result)).not.toContain(user.passwordHash);
  });

  it('changes only the authenticated user password and writes a secret-free audit event', async () => {
    const result = await controller.changePassword(
      { currentPassword, newPassword },
      request,
    );

    expect(result).toEqual({ success: true });
    expect(prisma.user.findUnique).toHaveBeenCalledWith({
      where: { id: request.user.sub },
      select: {
        id: true,
        email: true,
        name: true,
        campusId: true,
        active: true,
        passwordHash: true,
        sessionGeneration: true,
      },
    });
    const update = prisma.user.updateMany.mock.calls[0][0];
    expect(update.where).toEqual({
      id: request.user.sub,
      active: true,
      passwordHash: user.passwordHash,
      sessionGeneration: user.sessionGeneration,
    });
    expect(await bcrypt.compare(newPassword, update.data.passwordHash)).toBe(true);
    expect(update.data.passwordHash).not.toBe(newPassword);
    expect(update.data.sessionGeneration).toEqual({ increment: 1 });
    expect(audit.writeInTransaction).toHaveBeenCalledWith(transactionClient, {
      campusId: null,
      userId: request.user.sub,
      actorName: user.name,
      action: 'user.password_changed',
      entity: 'User',
      entityId: request.user.sub,
      meta: { method: 'self-service' },
    });
    expect(JSON.stringify(audit.writeInTransaction.mock.calls)).not.toContain(currentPassword);
    expect(JSON.stringify(audit.writeInTransaction.mock.calls)).not.toContain(newPassword);
  });

  it('rejects a stale password change if a reset, deactivation, or competing change wins first', async () => {
    prisma.user.updateMany.mockResolvedValueOnce({ count: 0 });

    await expect(
      controller.changePassword({ currentPassword, newPassword }, request),
    ).rejects.toBeInstanceOf(ConflictException);

    expect(prisma.user.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: user.id,
        active: true,
        passwordHash: user.passwordHash,
        sessionGeneration: user.sessionGeneration,
      },
    }));
    expect(audit.writeInTransaction).not.toHaveBeenCalled();
  });

  it('rolls back the password change when the audit append fails', async () => {
    audit.writeInTransaction.mockRejectedValueOnce(new Error('audit store unavailable'));

    await expect(
      controller.changePassword({ currentPassword, newPassword }, request),
    ).rejects.toThrow('audit store unavailable');

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.user.updateMany).toHaveBeenCalledTimes(1);
    expect(audit.writeInTransaction).toHaveBeenCalledWith(
      transactionClient,
      expect.objectContaining({
        action: 'user.password_changed',
        entityId: user.id,
      }),
    );
  });

  it('rejects an incorrect current password without writing a new hash', async () => {
    await expect(
      controller.changePassword(
        { currentPassword: 'Wrong-current-password', newPassword },
        request,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('rejects a short or known-default new password', async () => {
    await expect(
      controller.changePassword({ currentPassword, newPassword: 'short' }, request),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      controller.changePassword(
        { currentPassword, newPassword: 'ChangeMe_123' },
        request,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
  });

  it('rejects reusing the current password', async () => {
    await expect(
      controller.changePassword(
        { currentPassword, newPassword: currentPassword },
        request,
      ),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('throttles password verification before performing database or bcrypt work', async () => {
    for (let i = 0; i < 5; i += 1) {
      RateLimiter.check(`password-change:${request.user.sub}`, 5, 5 * 60_000);
    }

    await expect(
      controller.changePassword({ currentPassword, newPassword }, request),
    ).rejects.toBeInstanceOf(HttpException);
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });

  it('rejects deleted or inactive accounts', async () => {
    prisma.user.findUnique.mockResolvedValueOnce(null);
    await expect(
      controller.changePassword({ currentPassword, newPassword }, request),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    prisma.user.findUnique.mockResolvedValueOnce({ ...user, active: false });
    await expect(
      controller.changePassword({ currentPassword, newPassword }, request),
    ).rejects.toBeInstanceOf(UnauthorizedException);

    expect(prisma.user.updateMany).not.toHaveBeenCalled();
    expect(audit.write).not.toHaveBeenCalled();
  });
});
