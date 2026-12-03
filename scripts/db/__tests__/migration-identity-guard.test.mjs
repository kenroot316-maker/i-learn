import test from 'node:test';
import assert from 'node:assert/strict';
import { assertSafeMigrationIdentity } from '../migration-identity-guard.mjs';

function fakePrisma(identity, { runtimeRoles = [], memberships = {} } = {}) {
  return {
    async $queryRawUnsafe(sql, roleName) {
      if (sql.includes('FROM pg_roles r')) return identity ? [identity] : [];
      if (sql.includes("rolname IN ('i_learn_app', 'aass_app')")) {
        return runtimeRoles.map((rolname) => ({ rolname }));
      }
      if (sql.includes('pg_has_role')) return [{ is_member: Boolean(memberships[roleName]) }];
      throw new Error('Unexpected SQL in migration identity test');
    },
  };
}

const safe = {
  role_name: 'i_learn_migrator',
  rolsuper: false,
  rolcreatedb: false,
  rolcreaterole: false,
  rolreplication: false,
  rolbypassrls: false,
  can_create_public: true,
  can_create_database: true,
  app_schema_exists: false,
  can_create_app: false,
  app_routines_not_owned: 0,
  objects_not_owned: 0,
};

test('accepts a dedicated least-privilege owner with no runtime membership', async () => {
  await assert.doesNotReject(() => assertSafeMigrationIdentity(fakePrisma(safe)));
});

test('rejects privileged role attributes before checking ownership', async () => {
  const prisma = fakePrisma({ ...safe, rolcreatedb: true, rolbypassrls: true });
  await assert.rejects(
    () => assertSafeMigrationIdentity(prisma),
    /forbidden attributes: CREATEDB, BYPASSRLS/,
  );
});

test('rejects missing CREATE on public', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma({ ...safe, can_create_public: false })),
    /missing CREATE on public schema/,
  );
});

test('rejects public objects not owned by the migration role', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma({ ...safe, objects_not_owned: 2 })),
    /2 public tables\/views\/sequences are not owned/,
  );
});

test('rejects membership in an application runtime role', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma(safe, {
      runtimeRoles: [{ rolname: 'i_learn_app' }],
      memberships: { i_learn_app: true },
    })),
    /member of runtime role i_learn_app/,
  );
});

test('rejects connecting directly as an application runtime identity', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma({ ...safe, role_name: 'aass_app' }, {
      runtimeRoles: [{ rolname: 'aass_app' }],
    })),
    /connected role aass_app is an application runtime identity/,
  );
});

test('rejects missing database CREATE when app schema must be created', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma({ ...safe, can_create_database: false })),
    /missing CREATE on database to create app schema/,
  );
});

test('rejects an existing app schema without CREATE privilege', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma({
      ...safe, app_schema_exists: true, can_create_app: false,
    })),
    /missing CREATE on existing app schema/,
  );
});

test('rejects app functions owned by another role', async () => {
  await assert.rejects(
    () => assertSafeMigrationIdentity(fakePrisma({
      ...safe, app_schema_exists: true, can_create_app: true, app_routines_not_owned: 1,
    })),
    /1 app routines are not owned/,
  );
});
