import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeMigrationIdentity } from '../migration-identity-guard.mjs';

const safeIdentity = {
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
  can_use_public: true,
  can_create_public: false,
  public_objects_owned: 0,
  public_tables_missing_dml: 0,
  public_tables_with_truncate: 0,
  public_sequences_missing_privileges: 0,
};

function fakeClient({
  identity = safeIdentity,
  runtimeRoles = [safeRuntime],
  memberships = new Set(),
} = {}) {
  return {
    async query(sql, values = []) {
      if (sql.includes('public_schema_owner')) return { rows: identity ? [identity] : [] };
      if (sql.includes('public_tables_missing_dml')) return { rows: runtimeRoles };
      if (sql.includes('pg_has_role')) {
        return { rows: [{ member: memberships.has(values[0] + '->' + values[1]) }] };
      }
      throw new Error('Unexpected SQL in guard test: ' + sql.slice(0, 80));
    },
  };
}

test('accepts a separate non-privileged migration role and DML-only runtime role', async () => {
  const result = await assertSafeMigrationIdentity(fakeClient());
  assert.deepEqual(result, { migrationRole: 'aass_migrator', runtimeRoles: ['aass_app'] });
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

test('rejects runtime schema CREATE, object ownership, and TRUNCATE', async () => {
  for (const patch of [
    { can_create_public: true },
    { public_objects_owned: 1 },
    { public_tables_with_truncate: 1 },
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

test('rejects role membership in either direction', async () => {
  await assert.rejects(
    assertSafeMigrationIdentity(fakeClient({
      memberships: new Set(['aass_migrator->aass_app']),
    })),
    /must not be members/,
  );
});
