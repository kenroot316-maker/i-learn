#!/usr/bin/env bun
/**
 * Minimal `psql` shim — pure Postgres wire-protocol client (simple Query mode).
 *
 * Why this exists: the sandbox's portable Postgres (/home/z/pg, zonky binaries)
 * ships ONLY initdb/pg_ctl/postgres — no psql client. `npm run db:rls`
 * (scripts/db/apply-rls.mjs) needs a psql binary to run 001-rls.sql /
 * 002-indexes.sql, which contain DO $$ blocks (statement-by-statement splitting
 * on semicolons is NOT safe). This shim speaks enough of the frontend protocol
 * to run those files.
 *
 * Supported flags (the subset apply-rls.mjs uses):
 *   -h HOST  -p PORT  -U USER  -d DBNAME  -f FILE  -c SQL  --version
 *   -v NAME=VALUE (accepted, ignored)   -X (accepted, ignored)
 * Auth: trust, cleartext, and MD5 (password via $PGPASSWORD).
 * Error handling: any ErrorResponse → nonzero exit (ON_ERROR_STOP semantics);
 * the failing batch rolls back server-side (simple protocol implicit txn).
 *
 * Install/activate (idempotent):
 *   cp scripts/db/psql-shim.mjs /home/z/pg/bin/psql && chmod +x /home/z/pg/bin/psql
 *   export PSQL_BIN=/home/z/pg/bin/psql   # or rely on $PATH
 */
import net from 'node:net';
import crypto from 'node:crypto';

/* ------------------------------ arg parsing ------------------------------ */
const args = process.argv.slice(2);
let host = process.env.PGHOST ?? 'localhost';
let port = String(process.env.PGPORT ?? '5432');
let user = process.env.PGUSER ?? 'aass_owner';
let database = process.env.PGDATABASE ?? 'aass';
let file: string | null = null;
let command: string | null = null;

for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--version') { console.log('psql (PostgreSQL) 16.4 (wire-protocol shim)'); process.exit(0); }
  else if (a === '-h') host = args[++i] ?? host;
  else if (a === '-p') port = args[++i] ?? port;
  else if (a === '-U') user = args[++i] ?? user;
  else if (a === '-d') database = args[++i] ?? database;
  else if (a === '-f') file = args[++i] ?? null;
  else if (a === '-c') command = args[++i] ?? null;
  else if (a === '-v' || a === '-X' || a === '-q') i++; // skip value / ignored
}

const sql = command ?? (file ? await Bun.file(file).text() : await Bun.stdin.text());
if (!sql.trim()) process.exit(0);

/* --------------------------- protocol primitives -------------------------- */
type Msg = { type: string; body: Buffer };

function startupBuffer(): Buffer {
  const params = Buffer.from(`user\0${user}\0database\0${database}\0`, 'utf8');
  const body = Buffer.concat([Buffer.from([0, 3, 0, 0]), params, Buffer.from([0])]);
  const head = Buffer.alloc(4);
  head.writeInt32BE(body.length + 4, 0);
  return Buffer.concat([head, body]);
}

function queryBuffer(text: string): Buffer {
  const bytes = Buffer.byteLength(text, 'utf8');
  const body = Buffer.concat([Buffer.from('Q', 'ascii'), int32(bytes + 5), Buffer.from(text, 'utf8'), Buffer.from([0])]);
  return body;
}

function passwordBuffer(payload: string): Buffer {
  const bytes = Buffer.byteLength(payload, 'utf8');
  const body = Buffer.concat([Buffer.from('p', 'ascii'), int32(bytes + 5), Buffer.from(payload, 'utf8'), Buffer.from([0])]);
  return body;
}

function int32(n: number): Buffer {
  const b = Buffer.alloc(4);
  b.writeInt32BE(n, 0);
  return b;
}

/* -------------------------------- connection ------------------------------ */
const conn = net.createConnection({ host, port: Number(port) });
conn.setNoDelay(true);

let stage: 'startup' | 'auth' | 'query' | 'done' = 'startup';
let errorSeen: string | null = null;
let pendingPassword = false;

function readMessages(buf: Buffer): { msgs: Msg[]; rest: Buffer } {
  const msgs: Msg[] = [];
  let off = 0;
  while (buf.length - off >= 5) {
    const type = String.fromCharCode(buf[off]);
    const len = buf.readInt32BE(off + 1);
    if (buf.length - off < 1 + len) break;
    msgs.push({ type, body: buf.subarray(off + 5, off + 1 + len) });
    off += 1 + len;
  }
  return { msgs, rest: buf.subarray(off) };
}

function md5Hex(s: string): string {
  return crypto.createHash('md5').update(s, 'utf8').digest('hex');
}

function handle(msgs: Msg[]): boolean {
  for (const m of msgs) {
    switch (m.type) {
      case 'R': { // Authentication
        const code = m.body.readInt32BE(0);
        if (code === 0) { /* ok */ }
        else if (code === 3) pendingPassword = true; // cleartext
        else if (code === 5) { // md5 — respond immediately
          const salt = m.body.subarray(4, 8);
          const pw = process.env.PGPASSWORD ?? '';
          conn.write(passwordBuffer('md5' + md5Hex(md5Hex(pw + user) + salt.toString('hex'))));
        }
        else if (code === 10) { console.error('psql-shim: SASL auth not supported — use trust/md5'); process.exit(2); }
        else { console.error(`psql-shim: unsupported auth code ${code}`); process.exit(2); }
        break;
      }
      case 'E': { // ErrorResponse
        errorSeen = parseError(m.body);
        break;
      }
      case 'N': break; // NoticeResponse — ignore
      case 'S': case 'K': break; // ParameterStatus / BackendKeyData
      case 'C': { // CommandComplete — print tag like psql does
        const tag = m.body.toString('utf8', 0, m.body.length - 1);
        if (tag) console.log(tag);
        break;
      }
      case 'T': case 'D': break; // RowDescription / DataRow — not printed
      case 'Z': // ReadyForQuery — end of current phase
        return true;
      case 'I': break; // EmptyQueryResponse
      default: break;
    }
  }
  return false;
}

function parseError(body: Buffer): string {
  const parts: string[] = [];
  let off = 0;
  while (off < body.length && body[off] !== 0) {
    const code = String.fromCharCode(body[off]);
    let end = off + 1;
    while (end < body.length && body[end] !== 0) end++;
    const val = body.toString('utf8', off + 1, end);
    if (code === 'M' || code === 'S' || code === 'C') parts.push(val);
    off = end + 1;
  }
  return parts.join(': ') || 'unknown error';
}

let buf = Buffer.alloc(0);
conn.on('connect', () => {
  conn.write(startupBuffer());
});
conn.on('data', (chunk: Buffer) => {
  buf = Buffer.concat([buf, chunk]);

  if (pendingPassword) {
    pendingPassword = false;
    conn.write(passwordBuffer(process.env.PGPASSWORD ?? ''));
  }

  const { msgs, rest } = readMessages(buf);
  buf = rest;
  if (msgs.length === 0) return;

  const ready = handle(msgs);
  if (!ready) return;

  if (stage === 'startup') {
    if (errorSeen) { console.error(`psql-shim: connection failed — ${errorSeen}`); conn.end(); process.exit(2); }
    stage = 'query';
    conn.write(queryBuffer(sql));
  } else if (stage === 'query') {
    stage = 'done';
    conn.end();
    if (errorSeen) { console.error(`psql-shim: ${errorSeen}`); process.exit(1); }
    process.exit(0);
  }
});

conn.on('error', (err) => {
  console.error(`psql-shim: could not connect to ${host}:${port} as ${user}/${database} — ${err.message}`);
  process.exit(2);
});

setTimeout(() => { console.error('psql-shim: timeout waiting for server'); process.exit(2); }, 15000).unref();
