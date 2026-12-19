import EmbeddedPostgres from 'embedded-postgres';
const pg = new EmbeddedPostgres({
  databaseDir: '/home/z/pgdata',
  user: 'postgres',
  password: 'postgres',
  port: 5433,
  persistent: true,
});
await pg.initialise();
await pg.start();
await pg.createDatabase('ilearn_test');
console.log('PG READY on 5433');
process.exit(0);
