/**
 * Parse and compare the target of the sacramental backfill connection.
 * Production apply requires an exact host + database-name + port fingerprint.
 */
const POSTGRES_PROTOCOLS = new Set(['postgres:', 'postgresql:']);

export function parsePostgresBackfillTarget(databaseUrl) {
  try {
    const parsed = new URL(databaseUrl);
    if (!POSTGRES_PROTOCOLS.has(parsed.protocol) || !parsed.hostname) return null;
    const database = decodeURIComponent(parsed.pathname.replace(/^\\/+/, ''));
    const port = parsed.port || '5432';
    if (!database || !/^\\d+$/.test(port)) return null;
    const numericPort = Number(port);
    if (!Number.isInteger(numericPort) || numericPort < 1 || numericPort > 65535) return null;
    return { host: parsed.hostname.toLowerCase(), database, port: String(numericPort) };
  } catch {
    return null;
  }
}

export function matchesExpectedBackfillTarget(databaseUrl, expected) {
  const actual = parsePostgresBackfillTarget(databaseUrl);
  const host = typeof expected?.host === 'string' ? expected.host.trim().toLowerCase() : '';
  const database = typeof expected?.database === 'string' ? expected.database.trim() : '';
  const port = typeof expected?.port === 'string' ? expected.port.trim() : '';
  if (!actual || !host || !database || !port) return false;
  return actual.host === host && actual.database === database && actual.port === port;
}
