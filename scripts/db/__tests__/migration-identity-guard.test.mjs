import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeMigrationIdentity } from '../migration-identity-guard.mjs';

const safeIdentity = {
  session_role: 'aass_migrator',
  role_name: 'aass_migrator',
  rolcanlogin: true,
  rolsuper: false,
  rolcreatedb: false,
  rolcreaterole: false,
  rolreplication: false,
  rolbypassrls: false,
  rolinherit: false,
  public_schema_owner: 'aass_migrator',
  can_create_public: true,
  public_objects_not_owned: 0,
  public_routines_not_owned: 0,
  public_types_not_owned: 0,
};

const safeRuntime = {
  rolname: 'aass_app',
  rolcanlogin: true,
  rolsuper: false,
  rolcreatedb: false,
  rolcreaterole: false,
  rolreplication: false,
  rolbypassrls: false,
  rolinherit: false,
  can_use_public: true,
  can_create_public: false,
  can_create_database: false,
  public_objects_owned: 0,
  public_tables_missing_dml: 0,
  public_tables_with_extra_privileges: 0,
  public_sequences_missing_privileges: 0,
};

function fakeClient({
  identity = safeIdentity,
  runtimeRoles = [safeRuntime],
  roleMemberships = [],
} = {}) {
  return {
    async query(sql) {
      if (sql.includes('public_schema_owner')) return { rows: identity ? [identity] : [] };
      if (sql.includes('public_tables_missing_dml')) return { rows: runtimeRoles };
      if (sql.includes('FROM pg_auth_members')) return { rows: roleMemberships };
      throw new Error('Unexpected SQL in guard test: ' + sql.slice(0, 80));
    },
  };
}

test('accepts a separate non-privileged migration role and DML-only runtime role', async () => {
  const result = await assertSafeMigrationIdentity(fakeClient());
  assert.deepEqual(result, { migrationRole: 'aass_migrator', runtimeRoles: ['aass_app'] });
});

test('rejects a session that has SET ROLEd into the migration identity', async () => {
  await assert.rejects(
    assertSafeMigrationIdentity(fakeClient({
      identity: { ...safeIdentity, session_role: 'postgres' },
    })),
    /authenticate directly/,
  );
});

test('rejects missing migration role', async () => {
  await assert.rejects(assertSafeMigrationIdentity(fakeClient({ identity: null })), /could not resolve/);
});

test('rejects privileged migration role attributes', async () => {
  await assert.rejects(
    assertSafeMigrationIdentity(fakeClient({ identity: { ...safeIdentity, rolbypassrls: true } })),
    /BYPASSRLS/,
  );
});

test('rejects an inherited migration role', async () => {
  await assert.rejects(
    assertSafeMigrationIdentity(fakeClient({ identity: { ...safeIdentity, rolinherit: true } })),
    /INHERIT/,
  );
});

test('rejects a migration role that does not own the public schema', async () => {
  await assert.rejects(
    assertSafeMigrationIdentity(fakeClient({ identity: { ...safeIdentity, public_schema_owner: 'postgres' } })),
    /does not own the public schema/,
  );
});

test('rejects public objects, routines, and custom types owned by another role', async () => {
  for (const field of ['public_objects_not_owned', 'public_routines_not_owned', 'public_types_not_owned']) {
    await assert.rejects(
      assertSafeMigrationIdentity(fakeClient({ identity: { ...safeIdentity, [field]: 1 } })),
      /not migration-owned/,
    );
  }
});

test('rejects a missing runtime identity', async () => {
  await assert.rejects(assertSafeMigrationIdentity(fakeClient({ runtimeRoles: [] })), /no recognized application runtime role/);
});

test('rejects runtime database/schema CREATE, object ownership, and extra table privileges', async () => {
  for (const patch of [
    { can_create_database: true },
    { can_create_public: true },
    { public_objects_owned: 1 },
    { public_tables_with_extra_privileges: 1 },
    { rolinherit: true },
  ]) {
    await assert.rejects(
      assertSafeMigrationIdentity(fakeClient({ runtimeRoles: [{ ...safeRuntime, ...patch }] })),
      /runtime role/,
    );
  }
});

test('rejects runtime roles missing DML or sequence privileges', async () => {
  for (const patch of [
    { public_tables_missing_dml: 1 },
    { public_sequences_missing_privileges: 1 },
  ]) {
    await assert.rejects(
      assertSafeMigrationIdentity(fakeClient({ runtimeRoles: [{ ...safeRuntime, ...patch }] })),
      /runtime role/,
    );
  }
});

test('rejects every inbound or outbound membership touching a protected login', async () => {
  const cases = [
    // The migration login must not be able to SET ROLE into a separate owner.
    [{ member_role: 'aass_migrator', granted_role: 'i_learn_owner' }],
    // INHERIT FALSE does not prevent SET ROLE when SET is granted.
    [{ member_role: 'aass_app', granted_role: 'i_learn_owner' }],
    // No other login may be granted a path to assume either protected login.
    [{ member_role: 'deployment_user', granted_role: 'aass_migrator' }],
    [{ member_role: 'deployment_user', granted_role: 'aass_app' }],
  ];
  for (const roleMemberships of cases) {
    await assert.rejects(
      assertSafeMigrationIdentity(fakeClient({ roleMemberships })),
      /inbound or outbound role memberships/,
    );
  }
});
