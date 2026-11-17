# AASS Design System — "Lucerne" (Apple-inspired, clean white + black)

**Binding for every agent.** This is the single visual contract for all portals.
Tokens and primitives live in code — use them, never redefine them.

- Tokens: `apps/web/tailwind.config.ts` + `apps/web/src/app/globals.css`
- Icons: `apps/web/src/components/icons.tsx` (SF Symbols-inspired line icons, 24×24
  stroke grid, round caps, `currentColor`) — **78 icons.** Before adding one, check
  the set: `clipboardCheck, clipboard, docText, doc, send, inbox, checkCircle, clock,
  pencil, list, filter, download, upload, chartBar, megaphone, calendar,
  graduationCap` already exist and the Phase 2 surfaces need them. Added for
  elections/attendance/tasks: `ballot, trophy, radio, hourglass, scan, qrCode,
  camera, fingerprint, userCheck, signature, image, timer, paperclip, target`.
- Primitives: `apps/web/src/components/ui.tsx`
- Portal chrome: `apps/web/src/components/portal/shell.tsx` (`AppShell`, `PageHeader`)
- Session/roles: `apps/web/src/lib/session.tsx`, `apps/web/src/lib/portals.ts`

## 1. Principles

1. **White canvas, black ink.** Pure `#ffffff` surfaces, `#1d1d1f` text. Never dark backgrounds, never gradients (except the wordmark halo — none). Depth comes from hairlines + soft shadows, never color fills.
2. **Content first.** Generous whitespace beats decoration. A page = `PageHeader` + content sections. No hero banners inside portals.
3. **One accent, used sparingly.** Accent blue `#0071e3` is for links, focus rings, selection, and live/active states only. Buttons are BLACK (primary), white-with-border (secondary), or plain text (ghost). Semantic: success `#1a7f37`, warning `#b25000`, danger `#e30000`.
4. **Calm motion.** 200ms `cubic-bezier(0.25, 0.1, 0.25, 1)` for hover/active. No scale on hover, no bouncing. Modals/overlays fade+rise 4px. Skeletons shimmer softly.
5. **Apple geometry.** Cards `rounded-2xl` (16px), controls `rounded-[10px]`, pills/badges `rounded-full`. Hairline borders `border-hairline` (rgba(0,0,0,0.08)).

## 2. Color tokens (Tailwind)

| Token | Value | Use |
|---|---|---|
| `ink` | `#1d1d1f` | primary text, primary buttons |
| `ink-2` | `#6e6e73` | secondary text, subtitles |
| `ink-3` | `#86868b` | tertiary text, table headers |
| `surface` | `#f5f5f7` | section backgrounds, hover fills, table stripes |
| `hairline` | `rgba(0,0,0,0.08)` | borders |
| `accent` | `#0071e3` | links, focus, selection |
| `success` / `warning` / `danger` | as above | status text + badge tints |

Badge tones map: gray→`surface`+`ink-2`, green, red, amber, blue. Use `Badge` from ui.tsx.

## 3. Typography

- Font stack is already global (`-apple-system, SF Pro…, Segoe UI, Roboto`). **Never** set font-family yourself.
- Page title: `text-[28px] font-semibold tracking-tight` (via `PageHeader`).
- Section title: `text-[17px] font-semibold tracking-tight`.
- Body: `text-[15px]` / `text-sm`. Meta/captions: `text-[13px] text-ink-2`. Table headers: `text-xs uppercase tracking-[0.06em] text-ink-3 font-medium`.
- Numbers/KPIs: `text-[28px] font-semibold tracking-tight` with `tabular-nums`.

## 4. Spacing & layout

- Portal content: `px-8 py-8`, max width `max-w-[1200px]`.
- Page rhythm: header → 24px → content. Between sections: 32px (`mt-8`), between cards in a grid: 16px (`gap-4`).
- Cards: `Card` (white, hairline, `rounded-2xl`, `shadow-apple` on hover only if interactive).
- Grids: KPIs `grid gap-4 sm:grid-cols-2 lg:grid-cols-4`; lists `lg:grid-cols-2`; forms single-column `max-w-md`.

## 5. Components (use these — do not hand-roll)

`Button` (primary/secondary/ghost/danger/accent × sm/md/lg, `loading`), `IconButton`, `Input`+`Field`, `Textarea`, `Select`+`Field`, `Toggle` (iOS switch — feature flags), `Card` + `CardHeader`, `Badge`, `Table/THead/TBody/TR/TH/TD`, `Modal`, `Menu` (dropdown), `Tabs` (segmented control), `EmptyState`, `Spinner`, `Skeleton`, `Avatar` (initials), `StatCard`, `ProgressBar`, `PageHeader` (title/subtitle/actions).

Patterns:
- **Toolbar**: search input (`Input` w/ leading search icon) + filters (`Select`) + primary action (`Button`) — 12px gap, aligned end.
- **Row actions**: `IconButton` ghost style, or a `Menu` triggered by ellipsis.
- **Money**: `₱1,234.50` — `formatPeso()` in `lib/format.ts`.
- **Dates**: `formatDate('MMM d, yyyy')` in `lib/format.ts`.
- **Status**: always a `Badge` with the correct tone; define a `statusTone()` helper per domain.

## 6. Portal chrome

Every portal page sits inside `AppShell` (portal layout owns it — one `layout.tsx` per route group, wrapping `SessionProvider` + `AppShell` with the portal key from `lib/portals.ts`). The shell provides: top navbar (wordmark, campus switcher for SUPER_ADMIN, notifications, user menu), left sidebar (nav from `lib/portals.ts` — extend it ONLY by appending your portal's entries; it is partitioned per portal, agents don't collide), content area.

- Sidebar item: 20px icon + 14px label, `rounded-[8px]`, active = `bg-surface font-medium text-ink`, inactive `text-ink-2 hover:bg-surface`.
- Never render your own navbar/sidebar. Never `p-*` the shell content yourself beyond the standard `px-8 py-8 max-w-[1200px] mx-auto` wrapper.

## 7. Interaction rules

- Every destructive action confirms via `Modal` (title, consequence, danger button, cancel).
- Every mutation sets a busy state (`loading` prop / disabled) and surfaces errors inline (`text-danger text-[13px]`), never `alert()`.
- Empty lists get `EmptyState` with a clear call-to-action — never blank space.
- Forms validate with HTML5 `required` + inline messages; submit on Enter.
- Tables: 48px min row height, `hover:bg-surface/60`, sticky header on long tables, right-align numbers.
- URL is state: list→detail navigation uses real routes (`/registrar/students/[id]`), not hidden state. Query params (`?tab=`) for tabs.

## 8. Accessibility

Focus ring: `focus-visible:ring-2 focus-visible:ring-accent focus-visible:ring-offset-2` (baked into primitives). Icon-only buttons carry `aria-label`. Contrast: never lighter than `ink-3` for meaningful text. Motion respects nothing fancy — keep it under 250ms.

## 9. Enterprise standard — the anti-"AI look" rules (BINDING)

This product must look like it was designed by a senior product team (benchmark: Stripe
Dashboard, Linear, Apple Business Essentials, Notion). Every screen is judged against these.

**Hard rules — violations fail review:**

1. **Information density over decoration.** These are working back-office tools. Tables, lists,
   and forms are the primary citizens. One decorative element per page maximum (e.g. a single
   StatCard row). No marketing-style layouts inside portals — no heroes, no centered taglines,
   no icon-wall grids.
2. **Grid discipline.** Everything aligns to an 8pt rhythm (padding 12/16/24/32/40; gaps 8/16/24).
   Card padding 20px (`p-5`), table cell padding 14px vertical (`py-3.5`), header spacing per §4.
   Adjacent pages must have identical chrome positions — a user's eye should never re-learn a layout.
3. **Color is data, not decoration.** Text is ink/ink-2/ink-3. Color appears ONLY as: status
   (Badge tones), interactive affordance (accent links/focus), or a single black primary action
   per view. Never color a heading, never tint a card background, never gradient anything.
4. **Typography carries hierarchy.** Weight (400/500/600) and size (28/17/15/13/12) do the work.
   Sentence case everywhere — "Enroll student", NOT "Enroll Student". Never uppercase body text;
   uppercase only 11–12px section labels (`tracking-[0.08em]`).
5. **Real domain content.** Filipino names (Maria Santos, Juan Dela Cruz), real LRNs, ₱ amounts,
   DepEd vocabulary (WW/PT/QA, SF1–SF10, Q1–Q4), CHED programs (BSIT, BSED). Placeholder text is
   a functional hint ("Search name or LRN"), never lorem ipsum, never "John Doe".
6. **Numbers are tabular.** Any column of figures uses `tabular-nums`; amounts `₱`-formatted
   right-aligned; counts without decimals; dates `formatDate` (Oct 9, 2026).
7. **Icons are vocabulary, not decoration.** One icon per nav item / empty state / stat card.
   Never stack icons in rows, never icon+heading+paragraph triplets as filler cards.
8. **Restraint in states.** Loading = skeleton matching final layout (not spinners over blank
   pages). Empty = one line + one action. Success = quiet (row updates, badge flips). Errors =
   inline near the control, red only for the message text.
9. **No chrome clutter.** Max 1 primary button per toolbar. Secondary actions live in row
   ellipsis menus. Filters collapse into `Select` controls — never exposed filter chip walls.
10. **Consistency beats variety.** If the Registrars' table looks one way, the Finance table
    looks identical: same row height, same header style, same badge placement. Reuse, never
    re-imagine: identical page → identical `PageHeader` + toolbar + table structure.

**Before marking a page done, audit it:** could a screenshot of this page sit next to Stripe's
dashboard without embarrassment? If anything looks "template-y", "generated", or decorated for
its own sake — redo it simpler and denser.

### 9.11 Named exceptions to §9.1 (do NOT "correct" these)

§9.1 forbids marketing-style heroes inside portals. **A small number of exceptions are
granted below, and each is deliberate and narrowly scoped.** Do not remove one during a
cleanup pass, and do not generalize it to other pages — a new exception is added here
first, with its constraint, or not at all.

| Exception | Surface | Why | Constraint |
|---|---|---|---|
| **Branded election banner card** | `/vote/[id]` | The product owner explicitly asked for a full-page branded election page with a campus-uploaded image and a description area. A student-council election is a genuinely public-facing campus event, not a back-office task. | It is a **banner card inside a standard `Card`**, not a full-bleed hero: a 16:6 image with title, description, countdown, and turnout overlaid or directly beneath it, **followed by dense normal content** (candidate gallery, rules, ballot entry). Marketing treatment stops at the card's edge — the `PageHeader` + content rhythm resumes below it. |
| **Reaction glyphs** | `ReactionBar` on `/vote/[id]` | §10 forbids emoji *in UI chrome*. A reaction is **user-generated content**: the glyph is the message the voter is sending, in the same category as a candidate's name or slogan, not decoration on a control. The API stores a stable key (`clap`, `heart`, …) and `REACTION_GLYPH` maps it for display, so the vocabulary stays closed. | The glyph appears **only inside the reaction button and nowhere else** — never as an icon substitute in nav, headers, buttons, empty states, or error copy. `REACTION_GLYPH` in `components/vote/types.ts` is the single allowed source; adding a glyph anywhere else is still a §10 violation. |

Everything else on `/vote/**` obeys §9 as written. The election **admin** surfaces
(`/admin/elections`) are ordinary back-office pages with **no** banner treatment.

The `/scan` ID-station kiosk is also a named exception, but only to **§4 and §8**
(scale and density): it is designed to be read from two metres on a tablet, so it uses
oversized type and a single enormous focused input with high-contrast accept/reject
feedback. It is not a marketing page — it is a tool at tool scale.

## 10. Do / Don't

✅ Do: white cards on `bg-surface` sections; black primary buttons; hairline dividers; SF-style icons at 20px (sidebar) / 16px (inline); `tracking-tight` on all headings; `tabular-nums` on tables of numbers.
❌ Don't: dark mode, drop shadows on text, colored page backgrounds, custom fonts, icon libraries/CDNs, gradients, rounded-none, border-2+, `text-xs` below 12px, emoji in UI chrome.
