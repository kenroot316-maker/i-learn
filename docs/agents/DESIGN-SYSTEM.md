# I-LEARN Visual System — Campus

**Binding for every role, portal, and feature page.** This is the single visual contract for the product.

The visual identity is institutional, clear, and human: deep school navy for structure, a restrained teal for interaction, warm-neutral work surfaces, confident typography, and disciplined spacing. It should feel like a well-designed school information system—not a generic dashboard template or an AI-generated marketing kit.

- Tokens: `apps/web/tailwind.config.ts` + `apps/web/src/app/globals.css`
- Shared primitives: `apps/web/src/components/ui.tsx`
- Portal chrome: `apps/web/src/components/portal/shell.tsx` (`AppShell`)
- Session and roles: `apps/web/src/lib/session.tsx`, `apps/web/src/lib/portals.ts`
- All new feature pages must use the tokens and shared primitives; do not introduce a parallel palette.

## 1. Principles

1. **Institutional contrast.** The app canvas is a quiet blue-gray; working surfaces are white; fields are slightly tinted and visibly outlined. The shared navigation rail is the one deliberate navy surface. Do not use full-page dark themes or gradients.
2. **Content first.** Tables, lists, records, and forms are the primary citizens. Every visual choice should make the school task easier to scan, understand, and complete.
3. **One meaningful accent.** Deep navy anchors the brand and primary actions. Teal is reserved for links, focus, selected states, and the small number of key interactive cues. Semantic colors communicate status only.
4. **Typography carries hierarchy.** Use consistent system sans-serif typography with clear weights. Titles are confident, labels are readable, and body copy is never faint or undersized.
5. **Balanced surfaces.** White panels sit on the neutral canvas; form controls use a near-white field fill and a defined border so they do not disappear into cards. Use borders and subtle shadows, never decorative glow.
6. **Calm interaction.** Use restrained 160–200ms transitions. No spring effects, scaling on hover, or motion that distracts from the work.

## 2. Color tokens

| Token | Value | Use |
|---|---|---|
| `brand` | `#18384D` | Navigation rail, wordmark, primary actions, strong headings |
| `brand-strong` | `#122E40` | Primary action hover |
| `ink` | `#193344` | Main text |
| `ink-2` | `#536A78` | Supporting text and labels |
| `ink-3` | `#718591` | Secondary metadata only |
| `canvas` | `#F3F6F7` | App background |
| `paper` | `#FFFFFF` | Cards, dialogs, and work surfaces |
| `surface` | `#EDF2F4` | Selected navigation, grouped sections, table headers |
| `field` | `#F8FAFB` | Inputs, selects, textareas |
| `hairline` | `#D5E0E5` | Borders and dividers |
| `accent` | `#146B65` | Links, focus, selected states, active progress |
| `success` / `warning` / `danger` | semantic only | Status and validation feedback |

Text contrast must remain comfortable on both white panels and tinted surfaces. Never use the accent color as decoration on every heading or card.

## 3. Typography and number treatment

Use one local system sans-serif family everywhere: `ui-sans-serif`, `system-ui`,
`-apple-system`, `BlinkMacSystemFont`, `Segoe UI`, then `sans-serif`. The browser
selects its platform-native system face; do not introduce page-specific fonts,
remote font CDNs, decorative display faces, or monospace for ordinary numbers.

### Shared size scale

| Token | Size | Weight | Use |
|---|---:|---:|---|
| `text-page-title` | 28px | 700 | Main page heading |
| `text-section-title` | 18px | 700 | Section and major panel heading |
| `text-card-title` | 15px | 600 | Card, record, and row title |
| `text-body-lg` | 15px | 400–500 | Important body text and field values |
| `text-body` | 14px | 400–500 | Standard interface copy and controls |
| `text-table` | 14px | 400–500 | Standard table cell content |
| `text-label` | 13px | 600 | Field labels, tabs, action labels |
| `text-meta` | 12px | 400–600 | Secondary metadata, timestamps, quiet status text |
| `text-kpi` | 30px | 700 | Dashboard totals and primary numeric indicators |

Named tokens are defined in `apps/web/tailwind.config.ts`. Shared primitives
must use these tokens rather than inventing arbitrary sizes. The public landing
page may use a larger headline; the scan kiosk may use large task-specific type
because it is read at a distance. Those are intentional exceptions.

### Weights and hierarchy

- Use 400 for normal reading copy, 500 for emphasis inside body text, 600 for
  labels and card/row titles, and 700 for page/section titles and KPI totals.
- Use sentence case. Do not make all text bold; contrast is created by a small
  number of deliberate hierarchy levels.
- Keep body line-height at 1.5 or above; do not compress paragraphs to fit.
- Meaningful text should not fall below 12px, except tiny initials or explicitly
  approved dense/at-distance controls.

### Numbers, grades, dates, and money

- The global UI uses **lining figures and tabular (fixed-width) numerals**.
  All numbers therefore align consistently by default, not only when a page
  author remembers a utility class.
- Tables and financial columns remain right-aligned where numeric comparison
  matters, with tabular figures retained.
- Use a responsive 24–30px bold scale for primary dashboard totals; use normal table/body scale for
  row-level grades, fees, student counts, dates, and balances.
- Do not enlarge every number indiscriminately. Hierarchy follows meaning:
  KPI totals are prominent; grades and transaction values remain easy to scan
  beside their labels and row context.
- Dates, currency, decimal precision, and percentages must retain their
  domain-specific formatting. Typography changes must never change values or
  rounding.

The signed-in workspace layer enforces heading and table hierarchy across every role portal. Tiny legacy 10–11px utilities are lifted to 12px in workspaces; public, voting, and scan surfaces remain outside this rule. Two-column forms stack to one column on narrow screens, compact three/four-column summaries reduce to two columns, and StatCard metric groups deliberately use two columns on phones. Mobile fields remain at least 16px to avoid iOS Safari input zoom.

## 4. Spacing and layout

- Use an 8px rhythm: 8 / 16 / 24 / 32 / 40px. Use 4px only for tight icon or inline alignment.
- Portal content: responsive horizontal padding (`px-4` on narrow screens, `sm:px-8` on desktop), vertical spacing 24–32px, content width up to 1440px.
- Cards: 16px radius, 20–24px padding, visible hairline border, subtle panel shadow.
- Forms: group related fields, keep labels directly above controls, use consistent 16px vertical rhythm, and avoid full-width fields when the form is naturally narrow.
- Toolbars: search, filters, and one primary action aligned consistently; secondary actions belong in row menus.
- Data tables: same header treatment, row height, cell padding, and numeric alignment in every portal.

## 5. Components

Use `Button`, `IconButton`, `Input`, `Field`, `Textarea`, `Select`, `Toggle`, `Card`, `CardHeader`, `Badge`, `Table`, `THead`, `TBody`, `TR`, `TH`, `TD`, `Modal`, `Menu`, `Tabs`, `EmptyState`, `Spinner`, `Skeleton`, `Avatar`, `StatCard`, `ProgressBar`, and `ErrorNote` from `components/ui.tsx`.

- Primary buttons are navy with white text; secondary buttons are white with a clear border; accent is for focused/link actions, not every CTA.
- All text fields use the same near-white fill, 1px border, 10px radius, and teal focus treatment.
- Cards use a consistent white surface and subtle shadow; avoid stacking cards inside cards without a clear information hierarchy.
- Badges are restrained, text-first status indicators. Never use them as decorative labels.
- Tables share the same neutral header, readable row text, subtle separators, and tabular numeric alignment.

## 6. Portal chrome

Every signed-in portal uses the shared `AppShell`: navy sidebar, white top bar, neutral canvas, and consistent content padding. No role should implement its own sidebar or top navigation.

- The sidebar uses white text on navy. Section labels are subdued; inactive links are quiet white; the active item uses a restrained translucent white surface and remains clearly readable.
- The top bar stays white with the navy wordmark, campus selector, notifications, and user menu.
- Main page content sits on the same canvas in every portal. Panels and fields establish the working hierarchy.
- Responsive mobile navigation retains the same navy identity and accessible focus behavior.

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
4. **Typography carries hierarchy.** Weight (400/500/600) and size (28/18/15/14/13/12) do the work.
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

✅ Do: navy navigation and primary actions; teal focus and links; warm-neutral canvas; white work panels; visibly tinted fields; strong readable labels; consistent table density; restrained borders and shadows.
❌ Don't: gradients, glass effects, glowing cards, giant decorative icon grids, randomly colored headings, faint white-on-white fields, mixed font families, oversized rounded pills everywhere, or marketing layouts inside role workspaces.

A design should look considered because its hierarchy, spacing, and data presentation are precise—not because it contains decorative elements.