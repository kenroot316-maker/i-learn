/**
 * Demo-mode flag. Gates everything that advertises the seeded demo accounts —
 * prefilled sign-in credentials, the one-click demo account buttons, and copy
 * that reveals the shared demo password (sign-in page, admin user form).
 *
 * Enable with NEXT_PUBLIC_DEMO_MODE=1 (or =true); leave unset — or set to
 * anything else — in production. NEXT_PUBLIC_ variables are inlined at build
 * time, so this is a static constant in the client bundle, not a runtime read.
 */
export const DEMO_MODE =
  process.env.NEXT_PUBLIC_DEMO_MODE === '1' || process.env.NEXT_PUBLIC_DEMO_MODE === 'true';
