import type { Express, NextFunction, Request, Response } from 'express';

/**
 * Consistent security headers for both the long-running Nest entrypoint and
 * Vercel's Express serverless entrypoint. These routes serve JSON/API responses,
 * not embeddable HTML; frame embedding is therefore disabled. The scanner
 * requires same-origin camera access, which is retained explicitly.
 */
export function hardenApiExpress(app: Express): void {
  app.disable('x-powered-by');
  app.use((_req: Request, res: Response, next: NextFunction) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('X-Frame-Options', 'DENY');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(), geolocation=()');
    if (process.env.NODE_ENV === 'production') {
      res.setHeader('Strict-Transport-Security', 'max-age=31536000');
    }
    next();
  });
}
