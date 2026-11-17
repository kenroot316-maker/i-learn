# Browser pass

The only layer in this repo that renders the interface. The other three matrices
(`elections.mjs`, `tasks.mjs`, `attendance.mjs`) prove the **API**; this proves the
**pages**, and the two are not the same thing.

> **A 200 is not a render.** On the first real run of this pass, **15 of 16 routes
> were dead** — every one from a single uncaught
> `TypeError: (0 , l.campusHasFeature) is not a function` — and **every one returned
> HTTP 200**, because Next serves the route shell whether or not the client bundle
> then crashes. Any earlier claim that a page was "verified through the API it calls
> and a 200 on the route shell" measured only the server.

## Running it

Both servers must be up first — API on `:4000`, web on `:3000`:

```bash
npm run build                  # shared + api + web
npm run start -w apps/api &    # node dist/src/main.js
npm run start -w apps/web &    # next start -p 3000
node scripts/verify/browser-pass/shots.mjs
```

Output lands in `.browser-pass/` (gitignored): one full-page PNG per route plus
`results.json` with every measured value.

> **Restart the web server after every `apps/web` build.** A `next start` left running
> across a rebuild serves a chunk set that no longer matches its manifest and kills
> every route. The rebuilt chunk comes back byte-identical with a statically correct
> module graph, so this reads as a bundle bug and is not one — see
> `docs/agents/SESSION-STATE.md`.

## What it measures

Per route, at 1440px and again at 400px:

- uncaught exceptions and console/Log errors
- an error boundary — `/Application error|Unhandled Runtime Error|…/` in the body
- images that failed to decode
- **horizontal overflow, measured by actually scrolling** and reading
  `window.scrollX` back, never by `documentElement.scrollWidth - clientWidth`
  (a wide table inside `TableWrap` is a descendant scroll container, and the naive
  expression invents hundreds of pixels of phantom overflow — see `overflow.mjs`)
- the document status, recorded for information only

It signs in as four roles (`CAMPUS_ADMIN`, `FACULTY`, `STUDENT`, `PARENT`) and resolves
real ids for the detail routes so those pages render content rather than an empty shell.
The parent's child id comes from **their own** `/portal/children` — a parent sees only
their own children, so the admin-visible student list is not the same set — and the
harness picks the child with the most tasks, so the Tasks panel renders rows rather than
its empty state.

One route declares an `expect` regex (`/parent/children/[id]`, on a string unique to
`ChildTasks.tsx`). A page can render cleanly and still be missing the panel under test,
so for that route "no flags" is not enough. Be careful when adding one: the parent
panel's visible *title* also appears in `student/Tasks.tsx` as a loading fallback, so
asserting on it would pass for the wrong reason.

> **Reseed before demoing.** A database the `tasks.mjs` matrix has already run on holds
> its residue as **PUBLISHED** tasks, and published tasks are parent-visible — measured
> 2026-10-13: 8 PUBLISHED of 10, of which 4 were titled `Verification …`. A parent's
> Tasks panel therefore lists tasks named `Verification closed 1791901544332`. This is
> demo-data hygiene, not a product defect.

## What it does not measure — and `modals.mjs`

A route screenshots cleanly whether or not any **modal** inside it is usable. A form
whose panel is taller than the viewport can strand its own title above the fold and its
submit button below it, with nothing to scroll — and every check above passes, because
the page underneath is fine.

`modals.mjs` opens a modal and asks the only question that matters: *can this be filled
in?* It scrolls to the top and checks the title and first field are on screen, then
scrolls to the bottom and checks the last field and the submit button are. Reachability
is never inferred from `scrollHeight` arithmetic — it scrolls, and reads the rects back,
for the same reason the horizontal test scrolls.

```bash
node scripts/verify/browser-pass/modals.mjs            # must pass
node scripts/verify/browser-pass/modals.mjs --break    # must FAIL: undoes the fix in-page
```

> **Run `--break` after touching this file.** It reinstates the pre-fix layout and
> expects every overflowing modal to be judged unusable; if any is not, the probe has
> lost its teeth and its OK means nothing. A modal that *fits* the viewport is not
> counted either way — there was nothing to get wrong.

It also reports whether the page scrolls sideways **before** the modal opens, so a
pre-existing fault cannot be mistaken for one the modal introduced. (Found this way:
`/admin/users` scrolls sideways at 400px with no modal open at all — real, pre-existing,
and on a route `shots.mjs` does not cover. It is **fixed** as of 2026-10-14; it turned
out to be the `sr-only` containing-block defect described below.)

## `overflow.mjs` — and the `mobile: false` constraint

`overflow.mjs <route> [email] [width]` names the element that overflows instead of
leaving it to be guessed from a screenshot. It loads the route at the given width
(default 400) and lists every element whose right edge lands past the viewport, widest
first, so the culprit is named rather than inferred from a picture.

**`mobile: false` is a hard constraint, not a preference. Do not "restore" `mobile:
true`.** Both this tool and `shots.mjs` set the phone viewport with
`Emulation.setDeviceMetricsOverride { width: 400, mobile: false }`. With `mobile: true`,
Chrome widens the **layout** viewport to fit the content — a requested width of 400
reports `window.innerWidth === 646` — so the overflow is absorbed before it can be seen
and `scrollX` can never move. The check then answers "no overflow" for **every** page it
is pointed at. That was measured on `/admin/users` across `mobile: true` with
`deviceScaleFactor` 1 and 2 and with explicit `screenWidth`/`screenHeight`; all report
`innerWidth 646` and no scroll. With `mobile: false` the same viewport reports
`innerWidth 400` and the overflow is observed correctly. **A probe that cannot fail is
not evidence** — this project already shipped one (the `mobile: true` bug, which made
the README's "no horizontal page scroll at 400px" true by construction), so the line in
both files carries a comment explaining why it is what it is.

### `--break`: the control that proves it can still fail

`--break` injects a deliberately unclipped **900px box** into `document.body` and
requires the check to report it. It is the same discipline `modals.mjs --break` gets:
green only means something if the instrument can go red.

```bash
node scripts/verify/browser-pass/overflow.mjs /admin/users          # expect clean
node scripts/verify/browser-pass/overflow.mjs /admin/users --break  # expect real overflow
```

Measured 2026-10-14 on `/admin/users` at 400px: without `--break`,
`documentElement.scrollWidth=390`, `window.scrollX→0`, **0** unclipped offenders. With
`--break`, the injected box **is** detected — `window.scrollX→500`, verdict
`YES — real overflow` — so the tool still has teeth. `--break` may appear anywhere on
the command line; it is stripped before positional parsing.

### Reading the verdict line

The verdict distinguishes three states, and the middle one is why
`documentElement.scrollWidth` alone is never trusted:

- `YES — real overflow` — the page actually scrolls sideways (measured by setting
  `scrollLeft`/`scrollX` and reading it back).
- `NO — the page does not scroll and nothing overflows it` — clean.
- `NO — the page does not scroll; the N listed element(s) are clipped by an ancestor`
  — elements stick out of their own box, but a scroll container between them and `BODY`
  clips them, so the **page** is fine. This is not a failure; it is what a wide table
  inside `TableWrap` looks like by design. An earlier version of this line did not
  separate the two `NO` cases — it lumped both under a "scrollWidth false positive" —
  so the current wording says plainly which one applies.

The culprit list also no longer counts an element's **own** `scrollWidth` when that
element is itself a scroll container (`overflow-x: auto|scroll|hidden`). For a
scroller, `scrollWidth > clientWidth` is the whole point, so counting it named the
`TableWrap` as the culprit on a page that did not overflow at all — measured
2026-10-14. An element's own scroll width is evidence only when the element cannot
scroll its own content, i.e. when it overflows its parent.

## `routes.mjs` — the sweep, for the routes `shots.mjs` cannot reach

```bash
node scripts/verify/browser-pass/routes.mjs        # 400px; exits 1 if any route overflows
node scripts/verify/browser-pass/routes.mjs 1440   # any width
```

`shots.mjs` checks overflow on the 17 routes it can drive through a flow. That is the
set it can **reach**, not the set that exists — so "no horizontal scroll at 400px" was
only ever true of those 17, and `/admin/users` sat outside them overflowing the whole
time. `routes.mjs` closes that gap: every **static** route under `apps/web/src/app`,
each loaded under a role that can see it, one Chrome, the same honest scroll-and-read-
back test as `overflow.mjs`.

It found its first two real bugs the day the `mobile: false` correction landed:
`/faculty/tasks/[id]` at **109px** and `/faculty/attendance` at **10–20px**, both
non-wrapping toolbars. That is the argument for keeping it, and the reason it lives in
the repo rather than in `%TEMP%` — a check nobody can re-run is not evidence.

Two limits, stated rather than implied:

- **Static routes only.** A dynamic segment (`/faculty/tasks/[id]`) has no fixed URL to
  sweep; those are covered by `shots.mjs`, which resolves a real id first.
- **One width, one role per route.** A wide net, not a proof about every page state — an
  open tab or a modal can lay out differently.

The list is the **whole** static set — **49 routes**, verified 2026-10-14 as
`49/49 routes with no phone-width overflow at 400px`, exit 0. That includes `/` and
`/sign-in`, which carry the **`public` pseudo-role**: for those two the sweep clears
storage instead of seeding a token, because seeding a session makes the app redirect away
from the page under test. They were left out of the first version of this tool, which
made the two pages every family hits first the only unmeasured ones — the exact failure
mode the tool exists to prevent, committed by the tool itself.

Keep the route list in step with `find apps/web/src/app -name page.tsx`. A route missing
from that list is a route this tool silently does not cover, which is precisely the
failure mode it was written to fix.

The measurement it shares with `overflow.mjs` is the same one `overflow.mjs --break`
controls for, so the control covers both.

## Files

| File | Use |
|---|---|
| `shots.mjs` | The pass. 17 routes × screenshot + assertions. |
| `modals.mjs` | Opens a modal and checks the form inside it is actually fillable. |
| `overflow.mjs` | Names the element that overflows, when one really does; `--break` injects a 900px box to prove it can be seen. |
| `routes.mjs` | Sweeps every static route at phone width; exits non-zero if any overflows. |
| `diag.mjs` | One route's exceptions, console errors and failed requests, verbatim. |

## Configuration

| Env | Default |
|---|---|
| `AASS_API` | `http://localhost:4000/v1` |
| `AASS_WEB` | `http://localhost:3000` |
| `AASS_PASSWORD` | `ChangeMe_123` |
| `AASS_CDP_PORT` | `9222` (`shots.mjs`), `9333` (`overflow.mjs`), `9444` (`diag.mjs`), `9446` (`modals.mjs`), `9448` (`routes.mjs`) |
| `AASS_BROWSER` | auto-discovered Chrome, then Edge |

No npm dependency: Node 18+ ships a global `WebSocket`, which is all the DevTools
Protocol needs.

> **In git bash, pass routes with `MSYS_NO_PATHCONV=1`.** Otherwise `/admin/elections`
> is rewritten into a Windows path and the navigation fails on an invalid URL.
