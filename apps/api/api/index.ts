/**
 * Vercel serverless entrypoint for the AASS API.
 *
 * WHY THIS EXISTS: `src/main.ts` boots a long-running server with
 * `app.listen(PORT)` — the right shape for local dev, docker and Railway-style
 * hosts, but not for Vercel functions, which invoke an exported request
 * handler per (warm) instance. This file builds the SAME Nest application
 * (same AppModule, same `v1` global prefix, same ValidationPipe, same CORS)
 * on an `ExpressAdapter` and exports it as a serverless handler instead.
 *
 * Shape (per the NestJS + @vendia/serverless-express pattern):
 *   express()  →  ExpressAdapter  →  NestFactory.create(AppModule, adapter)
 *   →  app.init()  (no listen)  →  serverlessExpress({ app: expressApp })
 *
 * The Nest app is built ONCE per lambda instance and cached in a module-level
 * promise, so a warm invocation pays ~0ms of bootstrap; a cold invocation pays
 * the Nest init + Prisma connect, which is what `maxDuration` has to absorb.
 * `PrismaService` lives in that same module scope, so the database connection
 * pool is reused across invocations of one instance — pair this with the Neon
 * POOLED connection string (`?pgbouncer=true&connection_limit=1`).
 *
 * Path handling: `vercel.json` rewrites `/(.*)` → `/api`, so the function
 * receives the ORIGINAL request path (`/v1/...`) — the global prefix stays
 * `v1` and nothing here strips or re-adds it.
 *
 * `src/main.ts` is also kept aligned for local and long-running-host use.
 */
import 'reflect-metadata';
import express from 'express';
import { ValidationPipe } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { ExpressAdapter } from '@nestjs/platform-express';
import { AppModule } from '../src/app.module';
import { hardenApiExpress } from '../src/common/api-security';

/** Mirrors src/main.ts. */
const GLOBAL_PREFIX = 'v1';

const expressApp = express();
// Vercel overwrites X-Forwarded-For with the public client IP. Trust exactly
// the single platform proxy hop (never `true`), so req.ip used by the
// login limiter reflects the client rather than a shared internal edge address.
expressApp.set('trust proxy', 1);
const adapter = new ExpressAdapter(expressApp);

type InvokeHandler = (req: unknown, res: unknown) => Promise<unknown>;

let handlerPromise: Promise<InvokeHandler> | undefined;

async function buildHandler(): Promise<InvokeHandler> {
  const app = await NestFactory.create(AppModule, adapter, {
    // Lambda logs are billed bytes; Nest's bootstrap banner is noise there.
    logger: false,
  });
  app.setGlobalPrefix(GLOBAL_PREFIX);
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  hardenApiExpress(expressApp);

  const configuredOrigins = process.env.CORS_ORIGIN
    ?.split(',')
    .map((value) => value.trim())
    .filter(Boolean);

  if (process.env.NODE_ENV === 'production' && !configuredOrigins?.length) {
    throw new Error('CORS_ORIGIN must be configured explicitly in production.');
  }

  const allowedOrigins = configuredOrigins?.length
    ? configuredOrigins
    : ['http://localhost:3000'];

  app.enableCors({
    // cors accepts a callback for an allowlist; a comma-separated string is not
    // a valid list and would be emitted as an invalid Access-Control-Allow-Origin.
    origin: (
      origin: string | undefined,
      callback: (error: Error | null, allow?: boolean) => void,
    ) => {
      callback(null, !origin || allowedOrigins.includes(origin));
    },
    credentials: true,
  });

  // Initialise the dependency graph and mount middleware on expressApp.
  // Deliberately NO app.listen — the platform owns the socket.
  await app.init();
  // The Express instance IS a (req, res) handler — Vercel invokes Node
  // functions with plain request/response pairs (NOT Lambda events), so the
  // serverless-express lambda-event wrapper is wrong here: its event-source
  // sniffer throws "Unable to determine event source" on every request.
  // Returning expressApp directly keeps the Nest middleware/router intact.
  return expressApp as unknown as InvokeHandler;
}

/**
 * Cached bootstrap. A failed cold start clears the promise so the next
 * invocation retries instead of caching the failure forever.
 */
function getHandler(): Promise<InvokeHandler> {
  if (!handlerPromise) {
    handlerPromise = buildHandler().catch((error) => {
      handlerPromise = undefined;
      throw error;
    });
  }
  return handlerPromise;
}

/** The per-invocation entry Vercel calls; awaits the cached Nest app. */
async function handler(req: unknown, res: unknown): Promise<unknown> {
  const invoke = await getHandler();
  return invoke(req, res);
}

// ---- export surface -------------------------------------------------------
// export default compiles to exports.default; the explicit module.exports
// assignments make the CJS surface unambiguous for every resolver style.
// @vercel/node accepts module.exports, module.exports.default, or
// module.exports.handler — all three point at the same function here.
export default handler;

(module as { exports: Record<string, unknown> }).exports = handler as unknown as Record<
  string,
  unknown
>;
const exported = (module as { exports: Record<string, unknown> }).exports;
exported.default = handler;
exported.handler = handler;
