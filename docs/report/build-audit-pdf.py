#!/usr/bin/env python3
# AASS v2.0 — Full-System Audit & Enterprise Improvement Plan (body PDF).
# Monochrome by explicit user requirement ("pure text black"): the cascade
# palette's tier structure is kept, hues are constrained to a grayscale ramp.
import os, sys, hashlib, html

PDF_SKILL_DIR = '/home/z/my-project/skills/pdf'
sys.path.insert(0, os.path.join(PDF_SKILL_DIR, 'scripts'))

from reportlab.lib import colors
from reportlab.lib.pagesizes import A4
from reportlab.lib.units import inch
from reportlab.lib.enums import TA_LEFT, TA_CENTER, TA_JUSTIFY
from reportlab.lib.styles import ParagraphStyle
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfbase.pdfmetrics import registerFontFamily, stringWidth
from reportlab.platypus import (SimpleDocTemplate, Paragraph, Spacer, PageBreak,
                                Table, TableStyle, KeepTogether, CondPageBreak,
                                HRFlowable)
from reportlab.platypus.tableofcontents import TableOfContents

# ── Fonts ────────────────────────────────────────────────────────────────────
FONT_DIR = '/usr/share/fonts'
pdfmetrics.registerFont(TTFont('FreeSerif', f'{FONT_DIR}/truetype/freefont/FreeSerif.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Bold', f'{FONT_DIR}/truetype/freefont/FreeSerifBold.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-Italic', f'{FONT_DIR}/truetype/freefont/FreeSerifItalic.ttf'))
pdfmetrics.registerFont(TTFont('FreeSerif-BoldItalic', f'{FONT_DIR}/truetype/freefont/FreeSerifBoldItalic.ttf'))
pdfmetrics.registerFont(TTFont('NotoSerifSC', f'{FONT_DIR}/truetype/noto-serif-sc/NotoSerifSC-Regular.ttf'))
pdfmetrics.registerFont(TTFont('NotoSerifSC-Bold', f'{FONT_DIR}/truetype/noto-serif-sc/NotoSerifSC-Bold.ttf'))
pdfmetrics.registerFont(TTFont('DejaVuSans', f'{FONT_DIR}/truetype/dejavu/DejaVuSansMono.ttf'))
registerFontFamily('FreeSerif', normal='FreeSerif', bold='FreeSerif-Bold',
                   italic='FreeSerif-Italic', boldItalic='FreeSerif-BoldItalic')
registerFontFamily('NotoSerifSC', normal='NotoSerifSC', bold='NotoSerifSC-Bold')
registerFontFamily('DejaVuSans', normal='DejaVuSans', bold='DejaVuSans')
from pdf import install_font_fallback
install_font_fallback()

# ── Palette (cascade structure, grayscale per user's "pure text black") ─────
PAGE_BG      = colors.white
TABLE_STRIPE = colors.HexColor('#f2f2f1')   # L tier (from cascade, near-neutral)
HEADER_FILL  = colors.HexColor('#1c1c1c')   # M tier -> near-black (user: pure black)
BORDER       = colors.HexColor('#b9b9b6')   # S tier neutral gray
ACCENT       = colors.HexColor('#111111')   # XS tier -> black
TEXT_PRIMARY = colors.HexColor('#111111')
TEXT_MUTED   = colors.HexColor('#6b6b68')
TABLE_HEADER_COLOR = HEADER_FILL
TABLE_ROW_EVEN = colors.white
TABLE_ROW_ODD  = TABLE_STRIPE

# ── Page geometry ────────────────────────────────────────────────────────────
LM = RM = 0.9 * inch
TM, BM = 0.85 * inch, 0.8 * inch
AVAIL = A4[0] - LM - RM            # ~471 pt
AVAIL_H = A4[1] - TM - BM
H1_ORPHAN = AVAIL_H * 0.25
MAX_KEEP = A4[1] * 0.4

DOC_TITLE = 'AASS v2.0 — Full-System Audit & Enterprise Improvement Plan'
AUTHOR = 'AASS Engineering'

# ── Styles ───────────────────────────────────────────────────────────────────
S = {}
S['body'] = ParagraphStyle('body', fontName='FreeSerif', fontSize=10.5, leading=16,
                           alignment=TA_JUSTIFY, textColor=TEXT_PRIMARY, spaceAfter=8)
S['h1'] = ParagraphStyle('h1', fontName='FreeSerif-Bold', fontSize=19, leading=24,
                         textColor=TEXT_PRIMARY, spaceBefore=18, spaceAfter=4)
S['h2'] = ParagraphStyle('h2', fontName='FreeSerif-Bold', fontSize=13.5, leading=18,
                         textColor=TEXT_PRIMARY, spaceBefore=14, spaceAfter=6)
S['h3'] = ParagraphStyle('h3', fontName='FreeSerif-Bold', fontSize=11.5, leading=15,
                         textColor=TEXT_PRIMARY, spaceBefore=10, spaceAfter=4)
S['bullet'] = ParagraphStyle('bullet', parent=S['body'], leftIndent=16, bulletIndent=4,
                             spaceAfter=4, alignment=TA_LEFT)
S['cell'] = ParagraphStyle('cell', fontName='FreeSerif', fontSize=8.8, leading=11.6,
                           textColor=TEXT_PRIMARY, alignment=TA_LEFT)
S['cellc'] = ParagraphStyle('cellc', parent=S['cell'], alignment=TA_CENTER)
S['cellh'] = ParagraphStyle('cellh', fontName='FreeSerif-Bold', fontSize=8.8, leading=11.6,
                            textColor=colors.white, alignment=TA_LEFT)
S['cellhc'] = ParagraphStyle('cellhc', parent=S['cellh'], alignment=TA_CENTER)
S['caption'] = ParagraphStyle('caption', fontName='FreeSerif-Italic', fontSize=8.5, leading=11,
                              textColor=TEXT_MUTED, alignment=TA_CENTER, spaceBefore=3, spaceAfter=6)
S['quote'] = ParagraphStyle('quote', fontName='FreeSerif-Italic', fontSize=10.5, leading=16,
                            leftIndent=24, textColor=TEXT_PRIMARY, spaceBefore=6, spaceAfter=8)
S['stat'] = ParagraphStyle('stat', fontName='FreeSerif-Bold', fontSize=20, leading=24,
                           textColor=TEXT_PRIMARY, alignment=TA_CENTER)
S['statlab'] = ParagraphStyle('statlab', fontName='FreeSerif', fontSize=8.5, leading=11,
                              textColor=TEXT_MUTED, alignment=TA_CENTER)
S['toc_title'] = ParagraphStyle('toc_title', fontName='FreeSerif-Bold', fontSize=17,
                                leading=22, textColor=TEXT_PRIMARY, spaceAfter=10)

toc_l0 = ParagraphStyle('TOC0', fontName='FreeSerif-Bold', fontSize=10.5, leading=15, leftIndent=6)
toc_l1 = ParagraphStyle('TOC1', fontName='FreeSerif', fontSize=9.5, leading=13.5, leftIndent=22)

def esc(t):
    return html.escape(str(t), quote=False)

# ── Doc template with TOC + header/footer ────────────────────────────────────
class TocDocTemplate(SimpleDocTemplate):
    def afterFlowable(self, flowable):
        if hasattr(flowable, 'bookmark_name'):
            level = getattr(flowable, 'bookmark_level', 0)
            text = getattr(flowable, 'bookmark_text', '')
            key = getattr(flowable, 'bookmark_key', '')
            # +1: the cover page is merged in front of this body afterwards,
            # so printed page numbers must already include it.
            self.notify('TOCEntry', (level, text, self.page + 1, key))

def draw_chrome(canv, doc):
    canv.saveState()
    w, h = A4
    # header
    canv.setFont('FreeSerif', 7.5)
    canv.setFillColor(TEXT_MUTED)
    canv.drawString(LM, h - 0.55 * inch, DOC_TITLE)
    canv.setStrokeColor(ACCENT)
    canv.setLineWidth(1.1)
    canv.line(LM, h - 0.62 * inch, w - RM, h - 0.62 * inch)
    # footer
    canv.setStrokeColor(BORDER)
    canv.setLineWidth(0.5)
    canv.line(LM, 0.62 * inch, w - RM, 0.62 * inch)
    canv.setFont('FreeSerif', 7.5)
    canv.setFillColor(TEXT_MUTED)
    canv.drawString(LM, 0.45 * inch, AUTHOR)
    canv.drawRightString(w - RM, 0.45 * inch, 'Page %d' % (doc.page + 1))
    canv.restoreState()

# ── Building blocks ──────────────────────────────────────────────────────────
story = []
_h_n = [0]

def add_heading(text, style, level=0):
    key = 'h_%s' % hashlib.md5((str(level) + text).encode()).hexdigest()[:8]
    p = Paragraph('<a name="%s"/>%s' % (key, text), style)
    p.bookmark_name = key
    p.bookmark_level = level
    p.bookmark_text = text
    p.bookmark_key = key
    return p

def h1(text):
    _h_n[0] += 1
    label = '%d. %s' % (_h_n[0], text)
    head = add_heading(esc(label), S['h1'], level=0)
    rule = HRFlowable(width='100%', color=ACCENT, thickness=1.4, spaceBefore=0, spaceAfter=10)
    story.append(CondPageBreak(H1_ORPHAN))
    story.append(KeepTogether([head, rule]))

def h2(text):
    story.append(add_heading(esc(text), S['h2'], level=1))

def h3(text):
    story.append(Paragraph('<b>%s</b>' % esc(text), S['h3']))

def p(text):
    story.append(Paragraph(text, S['body']))

def bullets(items):
    for it in items:
        story.append(Paragraph(it, S['bullet'], bulletText='•'))
    story.append(Spacer(1, 4))

def spacer(n=8):
    story.append(Spacer(1, n))

def callout(text):
    box = Table([[Paragraph(text, S['quote'])]], colWidths=[AVAIL])
    box.setStyle(TableStyle([
        ('BACKGROUND', (0, 0), (-1, -1), TABLE_STRIPE),
        ('LINEBEFORE', (0, 0), (0, -1), 3, ACCENT),
        ('TOPPADDING', (0, 0), (-1, -1), 8), ('BOTTOMPADDING', (0, 0), (-1, -1), 8),
        ('LEFTPADDING', (0, 0), (-1, -1), 10), ('RIGHTPADDING', (0, 0), (-1, -1), 10),
    ]))
    story.append(KeepTogether(box))
    story.append(Spacer(1, 8))

def stat_row(stats):
    """stats: list of (big, label) — 3-4 metric callout cells in one row."""
    n = len(stats)
    gap = 10
    cw = (AVAIL - gap * (n - 1)) / n
    cells, widths = [], []
    for i, (big, lab) in enumerate(stats):
        inner = Table([[Paragraph('<b>%s</b>' % esc(big), S['stat'])],
                       [Paragraph(esc(lab), S['statlab'])]], colWidths=[cw])
        inner.setStyle(TableStyle([
            ('BACKGROUND', (0, 0), (-1, -1), TABLE_STRIPE),
            ('BOX', (0, 0), (-1, -1), 0.8, ACCENT),
            ('TOPPADDING', (0, 0), (-1, 0), 9), ('BOTTOMPADDING', (0, 1), (-1, 1), 9),
            ('TOPPADDING', (0, 1), (-1, 1), 1), ('BOTTOMPADDING', (0, 0), (-1, 0), 1),
        ]))
        cells.append(inner)
        widths.append(cw)
        if i < n - 1:
            cells.append('')
            widths.append(gap)
    outer = Table([cells], colWidths=widths, hAlign='CENTER')
    outer.setStyle(TableStyle([
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 0), ('RIGHTPADDING', (0, 0), (-1, -1), 0),
        ('TOPPADDING', (0, 0), (-1, -1), 0), ('BOTTOMPADDING', (0, 0), (-1, -1), 0),
    ]))
    story.append(KeepTogether(outer))
    story.append(Spacer(1, 10))

def table(header, rows, ratios, caption=None, align_center_cols=(), font=8.8):
    assert abs(sum(ratios) - 1.0) < 0.01, 'ratios must sum to 1'
    widths = [r * AVAIL for r in ratios]
    assert sum(widths) <= AVAIL + 0.5
    hs, cs = S['cellh'], S['cell']
    data = [[Paragraph('<b>%s</b>' % esc(c), S['cellhc'] if i in align_center_cols else hs)
             for i, c in enumerate(header)]]
    for row in rows:
        data.append([Paragraph(esc(c), S['cellc'] if i in align_center_cols else cs)
                     for i, c in enumerate(row)])
    t = Table(data, colWidths=widths, repeatRows=1, hAlign='CENTER')
    style = [
        ('BACKGROUND', (0, 0), (-1, 0), TABLE_HEADER_COLOR),
        ('GRID', (0, 0), (-1, -1), 0.4, BORDER),
        ('VALIGN', (0, 0), (-1, -1), 'TOP'),
        ('LEFTPADDING', (0, 0), (-1, -1), 5), ('RIGHTPADDING', (0, 0), (-1, -1), 5),
        ('TOPPADDING', (0, 0), (-1, -1), 4), ('BOTTOMPADDING', (0, 0), (-1, -1), 4),
    ]
    for r in range(1, len(data)):
        style.append(('BACKGROUND', (0, r), (-1, r),
                      TABLE_ROW_EVEN if r % 2 == 1 else TABLE_ROW_ODD))
    t.setStyle(TableStyle(style))
    story.append(Spacer(1, 10))
    if len(rows) <= 12 and caption:
        story.append(KeepTogether([t, Spacer(1, 4), Paragraph(esc(caption), S['caption'])]))
    else:
        story.append(t)
        if caption:
            story.append(Spacer(1, 4))
            story.append(Paragraph(esc(caption), S['caption']))
    story.append(Spacer(1, 8))

# ══════════════════════════════════════════════════════════════════════════════
# TOC
# ══════════════════════════════════════════════════════════════════════════════
toc = TableOfContents()
toc.levelStyles = [toc_l0, toc_l1]
story.append(Paragraph('<b>Table of Contents</b>', S['toc_title']))
story.append(HRFlowable(width='100%', color=ACCENT, thickness=1.2, spaceAfter=10))
story.append(toc)
story.append(PageBreak())

# ══════════════════════════════════════════════════════════════════════════════
# 1. EXECUTIVE SUMMARY
# ══════════════════════════════════════════════════════════════════════════════
h1('Executive Summary')
p('This document is the consolidated output of a full-system audit of the Automated Advance '
  'School System (AASS) — a multi-campus, Philippine K-12 private-school management platform '
  'consisting of a NestJS API (apps/api, 23 controllers, 217 endpoints), a Next.js 16 web '
  'application (apps/web, 56 static routes across 12 portals), a PostgreSQL data model '
  '(50 models, 35 enums, 46 row-level-security policies), and a shared TypeScript package. '
  'The audit was performed with six parallel investigation agents: two live browser tours '
  'covering every portal and every demo account, a frontend completeness audit split across '
  'learner-facing and staff-facing surfaces, a backend and data-model audit, and a DepEd '
  'compliance and real-school-process audit. Every claim in this document is backed by a file '
  'path, a route name, or an executed end-to-end interaction.')
p('The verdict is nuanced and must be read honestly. The v2.0 rebuild is a genuinely strong '
  'foundation: the grading pipeline (encode → finalize → review → lock → unlock request), the '
  'DepEd form suite (SF1, SF2, SF5, SF6, SF9, SF10 with print and CSV), the finance core '
  '(assessment → official-receipt series → refund/void/reissue → daybook and aging), the '
  'admissions pipeline, the secret-ballot election engine, per-campus row-level security, and '
  'an append-only audit log with before/after diffs all work end to end and passed all 339 '
  'automated tests during this audit. However, measured against the operating reality of a '
  'Philippine private school — DepEd rulebooks, GASTPE billing, sectioning week, deliberation '
  'season, tuition collection cycles, and the daily work of registrar, accounting, guidance '
  'and principal desks — the system covers roughly 50–60% of the registrar, finance and '
  'academic cycles, and almost none of student services (guidance, discipline, clinic) or '
  'HR. The single most serious compliance defect found: the DepEd Order 8 s.2015 grading '
  'weights are hardcoded at 30/50/20 for every subject, which produces incorrect grades for '
  'Science, Math (correct: 40/40/20), MAPEH and EPP/TLE (correct: 20/60/20).')
stat_row([('56', 'web routes audited'), ('217', 'API endpoints inventoried'),
          ('50', 'data models reviewed'), ('339', 'tests passing')])
stat_row([('26', 'DepEd compliance gaps'), ('9', 'learners in seed vs. real scale'),
          ('40+', 'backlog features specified'), ('0', 'SMS/email/outbound channels')])
h2('How to read this document')
p('Chapter 2 records what was verified working in this pass, including the defects found '
  'during the live tours and which of them were fixed immediately. Chapter 3 inventories what '
  'exists today. Chapters 4 to 7 are the gap analysis in four lenses: DepEd compliance, '
  'school operational processes, data model and platform engineering, and product/UX. '
  'Chapter 8 is the improvement backlog: 40+ named features with build scope, priority and '
  'effort. Chapter 9 sequences the backlog into three phases, and Chapter 10 closes with '
  'risks and governance. Everything is monochrome text and tables by design so the document '
  'can be printed, photocopied, and marked up in departmental meetings.')
callout('Bottom line: the platform is real, tested and deployable today. What it needs next '
        'is not another rewrite; it is the completion of the finance, compliance and '
        'student-life surfaces, plus the "connected control" layer (one approval inbox, one '
        'notification center, one document generator) that turns eleven portals into one '
        'school operating system.')

# ══════════════════════════════════════════════════════════════════════════════
# 2. VERIFICATION
# ══════════════════════════════════════════════════════════════════════════════
h1('Verification — What Was Tested and What Works')
h2('Method')
p('Two browser agents drove the deployed localhost build with the seeded demo accounts '
  '(student, faculty, parent, registrar, accounting, campus admin, principal, super admin, '
  'HR officer — all on the hr-main and hr-north campuses), exercising real flows: sign-in, '
  'payments, bulk assessment, audit export, SF-form generation, excuse letters, gradebook '
  'finalize and review, application wizard, and voting. Three static-analysis agents read '
  'every page component, every controller, the full Prisma schema (1,873 lines), the seed '
  '(2,313 lines), the RLS SQL, and the auth/tenancy/audit internals. The full Jest suite '
  '(20 suites, 339 tests) and both TypeScript compilers were green at the time of writing.')
h2('End-to-end flows verified working')
table(['Flow', 'Where', 'Result observed'],
      [['Parent files excuse letter → teacher approves', '/parent/children, /faculty/attendance',
        'Works end-to-end; PENDING row visible in faculty queue; approved letter renders with adviser note'],
       ['Teacher records payment → official receipt minted', '/finance/payments',
        'OR 2026-0006 minted for ₱2,500 GCash, Confirmed; appears in list and same-day daybook'],
       ['Bulk assessment by section', '/finance/assessments',
        'POST /v1/finance/assessments/bulk returns 201; idempotent — learners already holding the item are skipped'],
       ['Audit log with detail drawer + CSV export', '/admin/audit',
        'Row click opens before/after JSON drawer; Export CSV returns 200'],
       ['SF10 / SF9 / SF5 / SF6 generation', '/registrar/reports',
        'All four render with real grades (Math 93, Science 95, General Average 94); CSV endpoints 200'],
       ['Admissions wizard (5 steps)', '/apply/new',
        'Code gate → learner → level → guardian → documents → consent; submit blocked until required docs handled; tracking code issued once'],
       ['Gradebook entry, paste-from-Excel, finalize → review', '/faculty/gradebook',
        'WW/PT/QA spinbuttons compute transmuted grades live; Paste dialog matches by name/LRN; review state machine reached'],
       ['Student voting with one-time receipt', '/vote',
        'Ballot → review → confirm → receipt code; second student sees "You voted"; verification requires the code'],
       ['Network dashboard KPIs', '/admin/network',
        'Per-campus fill / collection / attendance / at-risk + org totals row renders'],
       ['Mobile layout 375 px', '/student, /faculty/gradebook, /parent, /registrar, /finance',
        'No horizontal overflow; gradebook grid scrolls internally']],
      [0.30, 0.24, 0.46],
      caption='Table 2.1 — Flows executed against the live build during this audit.')
h2('Defects found during the tours')
p('Ten defects or UX failures were surfaced by the browser tours. Four were fixed immediately '
  'in commit 7b6eef8 (marked FIXED below); the remainder are tracked in the backlog of '
  'Chapter 8 and in Table 2.2.')
table(['#', 'Finding', 'Impact', 'Status'],
      [['1', 'Wrong password on /sign-in produced no visible error (api() redirected 401 to the same page, wiping the message)',
        'Every failed login looked like nothing happened', 'FIXED — on401:"throw" option + friendly message'],
       ['2', 'React hydration error on /faculty/tasks: a div rendered inside a p (CardHeader sub) in CountStrip',
        'Console error on every task board render', 'FIXED — strip root changed to span'],
       ['3', '/admin/network nav link shown to CAMPUS_ADMIN who then gets a 403 "Insufficient role" from the API',
        'Reads as a broken product', 'FIXED — NavItem.roles filter in shell'],
       ['4', '/apply showed "Starting is closed right now" before any campus code was entered',
        'Misleads applicants into thinking admissions are shut', 'FIXED — "closed" only shown once a window was resolved'],
       ['5', 'Excuse-letter approval does not backfill an EXCUSED attendance mark when no mark exists for that date',
        'The core promise of the feature silently no-ops', 'Backlog F-01'],
       ['6', 'SF9 class set defaults to Q2 (no faculty loads) so cards render a stub notice; SF10 attendance count and adviser fields blank; SF1 demographic columns (sex/birthdate/guardian) empty',
        'Printed forms look unfinished to a principal', 'Backlog F-02/F-03'],
       ['7', 'Unlinked payments do not reduce assessment balances (no allocation step between OR and fee items)',
        'Daybook and aging disagree after any payment', 'Backlog F-10 (payment allocation engine)'],
       ['8', 'Silent 403 handling: principal visiting /admin routes is bare-redirected with no "no access" feedback',
        'Users cannot tell missing permission from a bug', 'Backlog F-20'],
       ['9', 'HR officer account has super-admin-grade RBAC but zero HR tools exist (no payroll, leave, or 201 files)',
        'Over-provisioned, under-served account', 'Backlog F-30 / F-31'],
       ['10', 'Registrar approvals queues empty in seed (no ClassRecordReview or GradeUnlockRequest rows) so the approve/dismiss flow cannot be demonstrated',
        'Demo shows an empty desk on the flagship v2 feature', 'Backlog F-40 (seed enrichment)']],
      [0.05, 0.42, 0.27, 0.26],
      caption='Table 2.2 — Defects surfaced by the live tours.', align_center_cols=(0,))
h2('Quality gates at time of writing')
bullets(['apps/api typecheck: clean. apps/web typecheck: clean.',
         'Jest: 20 suites, 339 tests, 0 failures (6.2 s).',
         'Route coverage: 56 listed vs 56 on disk, 0 missing, 0 stale (scripts/verify/browser-pass/coverage.mjs).',
         'Health: GET /v1/health returns {"status":"ok","db":"up"}.'])

# ══════════════════════════════════════════════════════════════════════════════
# 3. SYSTEM INVENTORY
# ══════════════════════════════════════════════════════════════════════════════
h1('System Inventory Today')
h2('Stack and architecture')
p('Monorepo with npm workspaces: apps/api is NestJS 11 on Express with Prisma ORM against '
  'PostgreSQL 16; apps/web is Next.js 16 (App Router, React 19, TypeScript 5) with a shared '
  'type package @aass/shared; scripts/db holds the RLS and index SQL plus a wire-protocol '
  'psql shim for the sandbox. Authentication is JWT (HS256, 12-hour expiry) with role and '
  'campus claims; tenancy is enforced per transaction via set_config(\'app.tenant_id\') and '
  'FORCE ROW LEVEL SECURITY on 46 tables. Money mutations, grade state changes and '
  'admissions decisions are written to an append-only AuditLog with denormalized actor '
  'names and before/after metadata. Official receipt numbering and student-ledger updates '
  'are serialized with Postgres advisory locks.')
h2('API surface by module')
table(['Module', 'Endpoints', 'Notable capabilities'],
      [['tasks (/student/tasks)', '33', 'Dual faculty/student surface, attempts with autosave, per-item answers, CSV board export'],
       ['elections', '27', 'Secret ballot with hash-chain ballot integrity, officer authority checks, receipt codes'],
       ['finance', '18', 'Fee items, assessments (single + bulk), payments, OR series, refund/void/reissue, daybook, aging'],
       ['attendance', '14', 'Sessions, daily sheet, QR/scan ledger, staff scans, excuse-letter awareness'],
       ['academic', '14', 'Years/terms, sections, subjects, faculty loads, schedule-conflict detection'],
       ['academic/reports', '11', 'SF9 (single + batch), SF10 (multi-year), SF5, SF6 — JSON + CSV'],
       ['admissions + public', '22', 'Windows, requirements, applications, documents, decisions; anonymous rate-limited public tracking'],
       ['faith', '14', 'Sacraments, formation events, retreats, service hours — campus-toggleable'],
       ['grading', '10', 'Class records, finalize/review/lock, unlock requests, transmutation'],
       ['enrollment', '9', 'Batch enroll with capacity guard, status moves, SF1 + CSV'],
       ['announcements', '5', 'Role audience, pinned, campus/network scope, suspension mode'],
       ['portal (student/parent)', '10', 'Children, fees, demo GCash/Maya gateway behind PAYMENTS_MOCK'],
       ['tenancy/users/profiles/media/audit/excuses/students/network/health/auth', '44', 'Org + campuses, user CRUD + reset, profile self-service, signed media URLs, audit feed + export, excuse letters, directory, network KPIs, health']],
      [0.34, 0.12, 0.54],
      caption='Table 3.1 — 23 controllers, 217 routes (agent-counted from controller decorators).', align_center_cols=(1,))
h2('Data model by domain')
table(['Domain', 'Models present', 'State'],
      [['Tenancy & calendar', 'Organization, Campus, AcademicYear, Term', 'Solid; campus = RLS tenant'],
       ['People', 'Person, User, Student, Guardian, GuardianStudent', 'Solid; no Employee/HR entity'],
       ['Curriculum', 'Subject (per campus+grade)', 'Partial; no strand/track, no subject groups, no prerequisites'],
       ['Sections & loads', 'Section (adviser, capacity), SectionSubject (schedule JSON)', 'Works; rooms are free text, no room entity'],
       ['Enrollment', 'Enrollment + status enum', 'Partial; no persisted promotion/transfer/dropout records'],
       ['Attendance', 'AttendanceRecord, AttendanceSession, AttendanceScan, StaffAttendance', 'Strong (three layers)'],
       ['Grading', 'Grade (WW/PT/QA/FINAL), ClassRecordReview, GradeUnlockRequest', 'Strong state machine; weights hardcoded'],
       ['Assessment/LMS', 'Task, TaskQuestion, TaskOption, TaskSubmission, TaskAnswer, overrides', 'Strong; no reusable question bank'],
       ['Admissions', 'AdmissionWindow, AdmissionRequirement, Application, ApplicationDocument, AdmissionEvent', 'Strongest module; no exam/score entity'],
       ['Finance', 'FeeItem, Assessment, AssessmentItem, Payment', 'Core works; no installments, discounts, scholarships, surcharges, SOA'],
       ['Communication', 'Announcement', 'Broadcast only; no notification entity, no messaging'],
       ['Faith & elections', 'SacramentRecord, FormationEvent, RetreatAttendance, ServiceHourLog; Election + 6 children', 'Complete for scope'],
       ['Governance', 'AuditLog', 'Append-only with before/after; unbounded growth'],
       ['Student services', 'None', 'MISSING: conduct, guidance, clinic, library, clubs, honors'],
       ['HR', 'None', 'MISSING: employee, leave, payroll, evaluation — role exists with no backing'],
       ['Vouchers', 'None', 'MISSING: ESC/TSS GASTPE grants and billing (RA 6728/8545)']],
      [0.22, 0.44, 0.34],
      caption='Table 3.2 — 50 models / 35 enums summarized by domain.')
h2('Security posture')
p('Row-level security is applied and forced on 46 tables with campus scoping; Organization, '
  'Campus and Person are deliberately global, and GuardianStudent is transitive-only — an '
  'undocumented hole (backlog F-21). JWTs carry role + campus and expire in 12 hours with '
  'no refresh, rotation or revocation; the JWT secret has a development fallback that must '
  'never reach production. Rate limiting is three separate in-memory fixed-window guards '
  '(login, admissions, elections). File uploads are sniffed by magic bytes, capped at 5 MB, '
  'stored under uuid keys with HMAC-signed 15-minute URLs — but there is no virus scan and '
  'no object storage. CSV exports escape per RFC 4180 but do not neutralize formula '
  'injection (=, +, -, @ prefixes).')
h2('Seed data realism')
p('The seed is intentionally rich where features need it: three election lifecycle states, '
  'five tasks with production-computed grades, an admissions checklist per DepEd Order 017 '
  's.2025, three excuse-letter states, one refunded receipt, and two at-risk learners. It is '
  'thin everywhere scale matters: one organization, two campuses, nine learners, four '
  'sections, one academic year, grades only in Q1, and no transferred-out, dropped, '
  'graduated, waitlisted or rejected records. Pagination, SF5/SF6 rollups, deliberation and '
  'analytics therefore demo on 3–4 rows per list. Backlog F-41 addresses this.')

# ══════════════════════════════════════════════════════════════════════════════
# 4. DEPED COMPLIANCE
# ══════════════════════════════════════════════════════════════════════════════
h1('DepEd Compliance Gap Analysis')
p('The table below maps 26 regulatory and reporting requirements for a Philippine private '
  'school onto what the system supports today, with evidence. Severity reflects the risk to '
  'the school if the gap is not closed: Critical means a wrong document, wrong grade, or '
  'unbillable revenue; High means manual workarounds and audit findings; Medium means '
  'polish and completeness.')
table(['#', 'Requirement', 'DepEd reference', 'Support today (evidence)', 'Severity'],
      [['1', 'SF1 School Register', 'DO 58 s.2017', 'FULL — roster + guardian + summary, print + CSV (enrollment.service.ts)', 'Low'],
       ['2', 'SF2 Daily Attendance', 'DO 58 s.2017', 'FULL — section × month sheet (attendance.controller.ts)', 'Low'],
       ['3', 'SF3 Books / SF4 / SF7 Personnel / SF8', 'DO 58 s.2017', 'NONE — no textbook/property/personnel models', 'Medium'],
       ['4', 'SF5 / SF6 Promotion', 'DO 58 s.2017', 'FULL — section matrix + grade-level rollup, repetition rate', 'Low'],
       ['5', 'SF9 Report Card (Form 138)', 'DO 58 s.2017', 'FULL — per-learner + class set, signature blocks, remarks assistant', 'Low'],
       ['6', 'SF10 Permanent Record (Form 137)', 'DO 54 s.2016', 'CORE — multi-year chronological, finals, eligibility; no issuance register, print only (no PDF)', 'High'],
       ['7', 'Transmutation + WW/PT/QA weights', 'DO 8 s.2015', 'PARTIAL — table correct but 30/50/20 hardcoded for ALL subjects; Science/Math must be 40/40/20, MAPEH/EPP-TLE 20/60/20 (grading.service.ts)', 'CRITICAL'],
       ['8', 'MAPEH as 4 graded components averaged', 'DO 8 s.2015', 'NONE — no component/parent-child subject relation; no MAPEH subjects in seed', 'CRITICAL'],
       ['9', 'K-12 curriculum map (MELC, SHS strands, hours)', 'DO 21 s.2019', 'NONE — subjects ad-hoc per campus; no strand map or contact-hour validation', 'High'],
       ['10', 'Promotion/retention with remediation', 'DO 8 s.2015 §V', 'PARTIAL — promotionDecision() covers ≤2 fails; no remedial entity, re-grade loop, or deliberation panel', 'High'],
       ['11', '20% absence → no-credit warning', 'DO 8 s.2015', 'NONE — rates computed but no threshold engine vs school-days calendar', 'High'],
       ['12', 'Drop-out prevention (DORP) / early warning', 'DO 74 s.2010', 'PARTIAL — at-risk KPI on network dashboard; no registrar watchlist or intervention records', 'High'],
       ['13', 'Honor roll / awards', 'DO 36 s.2016', 'NONE — grep honor = 0 in API', 'High'],
       ['14', 'LRN lifecycle + LIS masterlist', 'DO 58 s.2017', 'PARTIAL — unique capture with clash 409; no bulk import/export', 'High'],
       ['15', 'EBEIS/LIS interoperability + EOSY rundown', 'EBEIS/LIS', 'NONE — export templates unbuilt', 'CRITICAL'],
       ['16', 'Form-137 school-to-school transfer', 'DO 54 s.2016', 'GOOD — SCHOOL_REQUESTS mode forbids hand-carry; no outgoing register/follow-up', 'Medium'],
       ['17', 'ESC / SHS voucher (GASTPE) tracking + billing', 'RA 6728 / RA 8545', 'NONE — no scholar/voucher model; no PEAC billing claim', 'CRITICAL'],
       ['18', 'Tuition regulation: installments, SOA, permitted fees', 'DepEd fee rules', 'PARTIAL — FeeItem→Assessment→Payment works; no installment schedules, due dates, SOA, exam-permit hold', 'High'],
       ['19', 'Child protection / anti-bullying cases', 'DO 40 s.2012', 'NONE — no safeguarding surface', 'High'],
       ['20', 'Guidance/counseling case records', 'Guidance norms', 'NONE', 'Medium'],
       ['21', 'Clinic / health records', 'School health norms', 'NONE', 'Medium'],
       ['22', 'DRRM drills', 'DRRM reporting', 'NONE (closed enum)', 'Medium'],
       ['23', 'Teacher PRC license / LET tracking', 'PRC; PAASCU', 'NONE — no license fields on staff', 'Medium'],
       ['24', 'RA 10173 data privacy', 'RA 10173 + IRR', 'PARTIAL — consent versioning, doc purge, field-level blocks, audit; no DSAR register or retention pruning', 'Medium'],
       ['25', 'Permit-to-operate / OPS-A metadata on SF headers', 'BPES/OPSA', 'NONE — campus has no permit numbers/expiry', 'Medium'],
       ['26', 'Records retention & permanence (backups)', 'DepEd records rules', 'PARTIAL — applicant-doc purge only; AuditLog/AttendanceScan unbounded; no backup/DR script', 'High']],
      [0.045, 0.21, 0.115, 0.545, 0.085],
      caption='Table 4.1 — DepEd compliance gap map (26 items).', align_center_cols=(0, 4))
h2('The two grading defects, precisely')
p('First, weights. DO 8 s.2015 prescribes Written Work / Performance Tasks / Quarterly '
  'Assessment as 30/50/20 for Languages, AP and ESP; 40/40/20 for Science and Math; and '
  '20/60/20 for MAPEH, EPP/TLE, and in SHS the applied/specialized context varies by track. '
  'AASS computes Initial Grade = WW×0.30 + PT×0.50 + QA×0.20 for every subject '
  '(grading.service.ts lines ~273-278), and the UI text states the same constants. Every '
  'Science, Mathematics, MAPEH and TLE grade currently produced is non-compliant. The fix '
  'needs a subject-group classification (per campus + grade + subject), a weight '
  'configuration surface for the registrar, gradebook recomputation, and a one-time '
  'migration of stored component grades — see backlog F-11.')
p('Second, MAPEH. Philippine schools grade Music, Arts, PE, and Health separately each '
  'quarter and average them into the MAPEH grade on the report card. There is no '
  'parent-child subject structure, no averaging rule, and the seed contains no MAPEH '
  'subjects at all, so SF9 cards cannot be issued correctly for a real class today. The '
  'same fix as F-11 must model component subjects and the quarterly averaging rule '
  '(backlog F-12).')

# ══════════════════════════════════════════════════════════════════════════════
# 5. PROCESS GAP ANALYSIS
# ══════════════════════════════════════════════════════════════════════════════
h1('Operational Process Gap Analysis')
p('Six core school processes were mapped stage by stage against the system. Support '
  'percentages are the audit agents\u2019 judgment of how much of the end-to-end process the '
  'platform carries today without spreadsheets or paper.')
table(['Process', 'Support', 'What works', 'Missing stages'],
      [['a. Enrollment / admissions', '~75%',
        'Public wizard → window/slot caps → document checklist → registrar queue → decision → auto-provision → LRN capture → batch enroll → SF1',
        'Entrance-exam & interview scheduling with scores (EXAM_SCHEDULED status has no backing entity); reservation fee / slot hold; finance-first assessment at enrollment; waitlist sequencing; online application-fee payment'],
       ['b. Registrar yearly cycle', '~55%',
        'AY/term setup, sections + capacity + adviser, loads with conflict check, SF1/2/5/6/9/10, status moves, 360° profile',
        'Sectioning tool (balanced auto-assign); transferee credit evaluation; EOSY checklist & rundown; deliberation panel sign-off; graduation/honors lists; transfer-out credential checklist; SF10 issuance register; masterlist import'],
       ['c. Finance yearly cycle', '~55%',
        'Fee schedule → manual/bulk assessment → payments w/ OR series → confirm/refund/void/reissue → OR daybook → aging + CSV',
        'Installment/billing-period schedules with due dates; SOA issuance per period; late surcharges; promissory notes; exam-permit / finance hold at recollection; discounts/scholarships/ESC vouchers; income reporting; real payment-gateway rails'],
       ['d. Academic daily cycle', '~60%',
        'Schedule → attendance (manual + scan) → class record → finalize/review/lock → unlock requests → SF9 release → SF5/SF6',
        '20% absence enforcement; at-risk → intervention → remediation/summer → re-grade loop; deliberation sign-off on SF5; GWA-based honors; quarter-close ceremony (release dates, parent acknowledgment)'],
       ['e. Student services', '~10%',
        'Faith formation module; student elections; at-risk KPI only',
        'Guidance case handling; discipline (minor/major offenses, sanctions, DO 40 CPC); clinic/health; counseling referrals; clubs & organizations; honor roll; co-curricular records'],
       ['f. HR / faculty', '~10%',
        'Accounts + RBAC, teaching loads, staff attendance scans, announcements',
        'Employee 360 / 201 file; PRC-LET license tracking; hiring docs; weekly-load & overload computation; substitutions; leaves & service credits; evaluation; INSET/seminars'],
       ['g. Communication', '~40%',
        'Announcements (role audience, pinning, scope), emergency-suspension banner, parent portal polling, excuse-letter messaging',
        'Any outbound channel (SMS/email — zero today); absent-today parent push; PTC scheduling; direct messaging; delivery confirmation']],
      [0.16, 0.075, 0.37, 0.395],
      caption='Table 5.1 — Seven school processes vs system support.', align_center_cols=(1,))

# ══════════════════════════════════════════════════════════════════════════════
# 6. DATA MODEL & PLATFORM GAPS
# ══════════════════════════════════════════════════════════════════════════════
h1('Data Model & Platform Gap Analysis')
h2('Missing entities (no model at all)')
p('The following entities were confirmed absent from schema.prisma. Each row names the '
  'domain owner and why a school cannot run that function on the current schema.')
table(['Domain', 'Missing entities', 'Consequence today'],
      [['Discipline & safety', 'ConductCase (DO 40 s.2012), SafeguardingReport, IncidentReport', 'Discipline lives on paper; no CPC-ready records; nothing to audit'],
       ['Guidance & health', 'GuidanceRecord, Referral, ClinicVisit, Immunization, HealthScreening', 'Counselor and clinic invisible to the system; no follow-up trail'],
       ['Library & assets', 'LibraryBook, Borrowal, Asset, Custodian, InventoryCount', 'SF3 impossible; property accountability manual'],
       ['Canteen / transport', 'MealLedger/CanteenPOS, TransportRoute, Rider manifest', 'Out of scope of any screen'],
       ['HR', 'Employee (201 file), EmployeeDoc, LeaveRequest, PayrollRun, Payslip, FacultyEvaluation, ProfessionalDev, SubstitutionRecord', 'HR_OFFICER role exists with literally nothing to manage'],
       ['Finance depth', 'TuitionPlan, InstallmentSchedule, Discount, Scholarship, EscVoucher, Surcharge, PromissoryNote, Soa, RefundLedger', 'Billing is a lump-sum receipt book; no due dates → no aging of installments, no late fees, no GASTPE claims'],
       ['Learner movement', 'PromotionRecord, TransferIn/Out (docs, dates, school), DropoutCase, RemedialClass, InterventionRecord, HonorRoll/Award', 'SF5/SF6 computed on the fly; transfers/dropouts are bare enum values without dates/reasons'],
       ['Curriculum', 'CurriculumMap, Strand/Track, Prerequisite, SubjectGroup/Component, ClassRecordWeight config', 'DO 8 weights and MAPEH averaging unmodellable (see ch. 4)'],
       ['Scheduling', 'Room, MasterSchedule, Substitute assignment', 'Room is a free-text field; no clash prevention at DB level'],
       ['Communication', 'Notification (per-user read state), DirectMessage/Thread, SmsOutbox, EmailOutbox', 'Notification bell is hardcoded "You\u2019re all caught up" (shell.tsx)'],
       ['Records service', 'DocumentRequest (good moral, honorable dismissal, transfer credential), IssuanceRegister', 'Registrar fulfills certificates fully offline'],
       ['Alumni & PTA', 'AlumniRecord, PtaFee', 'No alumni trail; PTA fees mix with tuition']],
      [0.17, 0.42, 0.41],
      caption='Table 6.1 — Confirmed-missing entities by domain.')
h2('Cross-cutting engineering gaps')
table(['Area', 'Today', 'Enterprise requirement'],
      [['Auth', 'JWT HS256, 12 h fixed expiry, no refresh/rotation/revocation; stale claims after role change; JWT_SECRET has dev fallback', 'Access + refresh with rotation; revocation on password reset / role change; secrets manager; optional OIDC/SSO'],
       ['Passwords', 'bcrypt(10); admin-chosen ≥10 chars; no self-service change, history, expiry, or lockout; every seed account shares one password', 'Policy classes + self-service change + first-login force-change + per-account lockout'],
       ['Rate limiting', '3 hand-rolled in-memory fixed windows; restart clears; per-instance only', 'Distributed store (Redis already in docker-compose, unused), global throttler, per-account limits'],
       ['HTTP hardening', 'ValidationPipe whitelist+transform; single CORS origin', 'helmet, compression, global exception filter + uniform error envelope, request IDs, OpenAPI'],
       ['File upload', 'Magic-byte sniff, 5 MB cap, sha256, uuid keys, signed URLs, PDF as attachment', 'Virus scan (PDF explicitly unsanitised), object storage (MinIO present, unused), retention enforcement'],
       ['CSV exports', 'RFC 4180 escaping everywhere', 'Formula-injection guard for =, +, -, @ prefixes (Excel-facing reports)'],
       ['Background jobs', 'NONE — no scheduler/queue anywhere', 'Billing runs, surcharge accrual, report batches, admission-doc purge (already promised by a config field), election auto-close, audit pruning, reminders'],
       ['Integrations', 'PAYMENTS_MOCK demo gateway only; no email/SMS; no LIS/EBEIS export; no SSO', 'GCash/Maya/PayMongo webhooks; SMS/email gateways (absence, balance, approval alerts); DepEd LIS/EBEIS export; GASTPE PEAC billing'],
       ['DB lifecycle', 'prisma db push + re-runnable RLS/index SQL; no migrations directory', 'prisma migrate history, migration CI gate, RLS folded into deploy'],
       ['Backup / DR', 'docker-compose volume only; no pg_dump/PITR config; no restore drill', 'Scheduled backups + PITR on Neon/prod + documented restore drill (SF10 permanence!)'],
       ['Observability', '/health (db ping) and Nest default logger', 'Structured logs, metrics, error tracking, request IDs'],
       ['Pagination', 'Several unbounded or hard-capped lists: /academic years-sections-subjects-faculty-loads (no take), /students (100), /users (300), /finance/payments (500, no skip), audit feed (500)', 'Standard envelope (page, size, total) on all list surfaces; admin overview tiles currently derive from capped endpoints and will silently miscount at scale'],
       ['API consistency', 'Mixed response shapes; 15 of ~17 mutating modules audit — gaps: POST /students (PII create), media upload, org create; DELETE /announcements/:id relies on in-handler check under an ALL_ROLES decorator', 'Uniform envelope + error codes; audit every PII/money mutation; explicit role arrays on destructive routes']],
      [0.13, 0.44, 0.43],
      caption='Table 6.2 — Platform hardening gaps.')
h2('Row-level security holes (small, real)')
bullets(['GuardianStudent has no campusId, no policy, and no documentation — it is only guarded transitively by parent joins inside withTenant(). Any future plain query leaks cross-campus parent-child links. Fix: add policy + document (F-21).',
         'users.controller directory queries run outside withTenant(); app-level scopeWhere is the only scoping. The SQL itself calls app-level filtering "a second layer, not a replacement".',
         'Announcement and ElectionBallot network rows are visible to all tenants by design — documented, but worth revisiting when communications gains per-user data.'])

# ══════════════════════════════════════════════════════════════════════════════
# 7. PRODUCT & UX GAPS
# ══════════════════════════════════════════════════════════════════════════════
h1('Product & UX Gap Analysis')
h2('Systemic findings (both audits)')
table(['Finding', 'Evidence', 'Why it matters'],
      [['No table utilities anywhere learner- or staff-side: no search/sort/pagination/CSV on rosters, users, students, payments, assessments', 'grep sort(|searchQuery|pageSize across learner components = 0 matches; users page renders take-300; payments take-500 client-filtered', 'Works at 9 learners, fails at 900'],
       ['Print support asymmetric: SF sheets + OR receipt print; learners/parents cannot print SF9, schedule, statements; no SOA anywhere', 'Only @media print blocks: finance/ReceiptModal.tsx, registrar/ReportsPanel.tsx', 'Parents ask the office for paper the portal could print'],
       ['Notification center is decorative — bell always says "You\u2019re all caught up"; no per-user notification model', 'shell.tsx:397', 'Parents learn of approvals only by polling pages'],
       ['Real-time is polling only (vote 3 s, suspension banner 60 s); no websocket/SSE anywhere', 'use-poll.ts; shell.tsx:320', 'Acceptable now; document it and revisit for queues/scans'],
       ['100% hardcoded English; html lang="en"; no Filipino copy for consent/suspension/announcements', 'app/layout.tsx', 'Compliance and family reach for DepEd-facing notices'],
       ['Approval queues siloed across 5 places: registrar approvals (grading only), faculty excuse desk, faith service logs, admissions decisions, payment confirmations', 'approvals/page.tsx:94-96', 'No single inbox; nothing counts into a nav badge'],
       ['Zero charts/trends on any dashboard — tiles and tables only', 'network/page.tsx, admin/page.tsx', 'Principals see numbers, not movement'],
       ['Forms lack a schema-validation layer (no zod/react-hook-form parity with API DTOs); dates/phones unvalidated; no double-submit guards beyond busy flags', 'apply _components/fields; various', 'Client/server drift and avoidable 400s'],
       ['a11y partial: good primitives (focus-visible, aria-labels, roles) but no skip links, no modal focus trap, no aria-live for async errors', 'ui.tsx:426', 'Enterprise + DepEd accessibility expectations'],
       ['Dead-end nav: shell logo links to public landing for signed-in users', 'shell.tsx:77', 'Users round-trip sign-in to get home'],
       ['Multi-campus switching: header switcher for SA/HR only; no campus-context banner on deep pages', 'shell.tsx:88; session.tsx:74-99', 'Cross-campus work is error-prone'],
       ['Data layer: no cache/dedup (student home fires 5 parallel GETs); 401 handler hard-redirects losing route context', 'use-api.ts; api.ts', 'Slowness and lost place']],
      [0.36, 0.30, 0.34],
      caption='Table 7.1 — Cross-cutting UX/platform findings.')
h2('Missing pages inventory (confirmed absent)')
table(['Role', 'Missing page / capability', 'Value'],
      [['Student', '360 profile with contacts/docs; per-subject grade drill-in; calendar/agenda; self-filed excuse; honors/awards view; SF9 report-card view & print', 'Student sees the same record the school sees'],
       ['Parent', 'Grade-change history per child; teacher/adviser directory; consent & waiver forms; PTC booking; per-child alert inbox; SF10/Form-137 request desk', 'Trust through transparency; fewer office calls'],
       ['Faculty', 'Seating chart; per-student intervention log; homeroom/advisory desk (SF2 sign-off, character grades); class broadcast composer; lesson planner; remediation tracker', 'Advisers stop living in spreadsheets'],
       ['Registrar', 'Master timetable builder (visual grid); sectioning tool; room management; LRN import/export; section capacity planning; deliberation panel; honor-roll printing; document request desk (good moral, honorable dismissal, transfer credential, enrollment cert); EOSY close checklist; SF3/SF4/SF7/SF8; withdrawal clearance with reason codes; discipline & guidance consoles', 'Completes the registrar\u2019s year'],
       ['Finance', 'SOA issuance + installments; discount/scholarship/ESC management; exam-permit issuance gated on balance; OR-series management & audit; promissory notes; penalties automation; bookkeeping exports (journal/cashbook); applicant tuition calculator', 'The real collection cycle'],
       ['Admin/HR', 'Staff 201 file (PRC no., LET, eligibility, TIN, degree, hire date); payroll; leave management + approval; hiring/onboarding; campus permit-to-operate metadata; org notification config; bulk user import; master school calendar; backup/DR status page; DSAR register', 'Closes HR and compliance desks'],
       ['Principal/Owner', 'Cross-campus drill-down lists behind network KPIs; enrollment-vs-target; teacher coverage/overload; SF-readiness gauge; approval inbox counts', 'The "one control room" the owner asked for']],
      [0.115, 0.565, 0.32],
      caption='Table 7.2 — Missing pages by role.')

# ══════════════════════════════════════════════════════════════════════════════
# 8. IMPROVEMENT BACKLOG
# ══════════════════════════════════════════════════════════════════════════════
h1('Improvement Backlog — Features & Build Specs')
p('Every item below has an ID (used by the roadmap in Chapter 9), a priority (P0 = '
  'compliance or money-critical, P1 = core operations, P2 = quality and reach, P3 = '
  'polish), a named feature, a concrete build description, and an effort estimate '
  '(S ≤ 3 days, M ≈ 1–2 weeks, L ≈ 2–6 weeks, XL > 6 weeks of one engineer).')
h2('A. Compliance-critical corrections')
table(['ID', 'Pri', 'Feature', 'Build spec', 'Effort'],
      [['F-11', 'P0', 'Configurable DO 8 grading weights + subject groups',
        'SubjectGroup classification per campus+grade (Lang/AP-ESP 30/50/20, Sci/Math 40/40/20, MAPEH/EPP-TLE 20/60/20); ClassRecordWeight config table; registrar config UI; gradebook + transmutation recompute; one-time migration; tests per group', 'L'],
       ['F-12', 'P0', 'MAPEH component subjects + quarterly averaging',
        'Parent/child Subject relation; component grade entry view; average rule in class record and SF9; seed MAPEH subjects; SF9 renders MAPEH row correctly', 'M'],
       ['F-13', 'P0', 'LIS/EBEIS-style exports + LRN masterlist',
        'Learner masterlist CSV in LIS column order (LRN 12-digit validation, name order, birthdate format); SF1 export alignment; validation gate listing rejects before download; LRN bulk import with report', 'M'],
       ['F-14', 'P0', 'ESC / TSS voucher (GASTPE) tracking + billing',
        'EscVoucherGrant model (learner, level, SY, amount, claim status); negative-fee voucher line on assessments; PEAC billing claim CSV; reconciliation view per SY', 'L'],
       ['F-15', 'P1', 'Honor roll per DO 36 s.2016',
        'GWA computation (≥90 with honors, ≥95 with high honors, ≥98 with highest honors; no grade <75); quarterly + graduation honors; printable list; display on SF9 and student portal', 'M'],
       ['F-16', 'P1', 'Attendance 20% rule + drop-out early warning',
        'School-days calendar per term; per-learner absence % with 20% threshold flag; registrar watchlist endpoint; parent notification (in-app now, SMS later); DORP-style InterventionRecord', 'M'],
       ['F-17', 'P1', 'Remediation & deliberation workflow',
        'RemedialClass entity (subject, learner, dates, re-grade); re-grade pipeline updating class record; deliberation panel UI (faculty + principal sign-off) before SF5 final; retention decision record persisted', 'L'],
       ['F-18', 'P1', 'SF10 permanence: issuance register + PDF',
        'IssuanceRegister (who requested, when, purpose, receiving school); server-side PDF rendering of SF10; request-desk page for registrar; attach to transfer-out checklist', 'M'],
       ['F-19', 'P2', 'Child protection & discipline records (DO 40 s.2012)',
        'ConductCase with offense classification (minor/major), CPC-role-gated visibility, sanctions, resolution; audit-on-read; guidance referral hand-off', 'L'],
       ['F-22', 'P2', 'Campus compliance metadata',
        'Permit-to-operate / OPS-A recognition numbers + expiry on Campus; DepEd school ID on SF headers; expiry alerts', 'S']],
      [0.06, 0.05, 0.22, 0.60, 0.07],
      caption='Table 8.1 — Compliance backlog.', align_center_cols=(0, 1, 4))
h2('B. Finance depth')
table(['ID', 'Pri', 'Feature', 'Build spec', 'Effort'],
      [['F-10', 'P0', 'Payment allocation engine',
        'Allocate each Payment across AssessmentItems (oldest-due first, manual override); balance recompute; daybook/aging consistency; backfill existing data', 'L'],
       ['F-30', 'P0', 'Installment schedules + SOA',
        'TuitionPlan + InstallmentSchedule (due dates per term/month); generate from fee schedule at enrollment; SOA print/PDF per learner per period; parent-visible SOA', 'L'],
       ['F-31', 'P1', 'Discounts, scholarships, surcharges',
        'Discount/Scholarship models (sibling, honor, employee, ESC via F-14); assessment-time application with approver; late-payment Surcharge accrual job', 'L'],
       ['F-32', 'P1', 'Exam permit / finance hold',
        'Hold flag per learner per quarter when balance > threshold; faculty recollection view shows permit status; registrar can clear with note; fully audited', 'M'],
       ['F-33', 'P2', 'Promissory notes & collection follow-ups',
        'PromissoryNote (schedule, signer, status); follow-up tasks; daybook annotations', 'M'],
       ['F-34', 'P2', 'Real payment gateway',
        'PayMongo/GCash/Maya webhook integration behind existing gateway abstraction; webhook signature validation; auto-confirm + OR minting; reconciliation report', 'L'],
       ['F-35', 'P2', 'Bookkeeping exports',
        'Receipts journal / cashbook CSV per period; per-collector summary; month/YTD ranges beyond single-day daybook', 'M']],
      [0.06, 0.05, 0.22, 0.60, 0.07],
      caption='Table 8.2 — Finance backlog.', align_center_cols=(0, 1, 4))
h2('C. Student life, safety & services')
table(['ID', 'Pri', 'Feature', 'Build spec', 'Effort'],
      [['F-01', 'P0', 'Excuse letter → attendance backfill',
        'Approval creates EXCUSED mark when none exists (or converts P/A within same day); adds category (sick/appt/family) + attachment upload; student/parent see outcome', 'S'],
       ['F-20', 'P1', 'Guidance & counseling records',
        'GuidanceRecord + Referral with restricted roles; at-risk list (F-16) can open referrals; session log with follow-up dates', 'M'],
       ['F-23', 'P2', 'Clinic / health records',
        'ClinicVisit, Immunization, HealthScreening with RA 10173-grade audit-on-read; nurse desk page; emergency contact card on 360 profile', 'M'],
       ['F-24', 'P2', 'Clubs & co-curricular',
        'Organization/Club + membership + activity log; feeds student 360 and SF-appropriate fields; adviser roles', 'M'],
       ['F-25', 'P2', 'Parent-teacher conference booking',
        'PTCSlot per section; parent self-booking; teacher day view; reminder via notification center', 'M'],
       ['F-26', 'P3', 'Alumni & PTA fees',
        'AlumniRecord on graduation batch; PtaFee as separate fee category with own ledger/reports', 'S']],
      [0.06, 0.05, 0.22, 0.60, 0.07],
      caption='Table 8.3 — Student services backlog.', align_center_cols=(0, 1, 4))
h2('D. HR & personnel')
table(['ID', 'Pri', 'Feature', 'Build spec', 'Effort'],
      [['F-40', 'P0', 'Employee 201 file (ship or strip HR role)',
        'Employee entity (employeeNo, PRC license no + expiry, LET rating, eligibility, TIN, degree/units, hire date, status); 201-doc checklist; HR desk page; license-expiry alerts; if descoped, strip HR admin RBAC', 'M'],
       ['F-41', 'P1', 'Leave management',
        'LeaveRequest (type, credits, dates, status) + approval queue in approval center; service-credit balance; monthly summary', 'M'],
       ['F-42', 'P2', 'Payroll-lite',
        'PayrollRun + Payslip (basic, loads/overload from teaching loads, deductions, tax helper); printable payslip; year-to-date summary — integrate BIR-ready fields later', 'XL'],
       ['F-43', 'P2', 'Faculty evaluation & INSET',
        'Evaluation instrument (rubric) per period; INSET/seminar attendance records; PAASCU-ready evidence export', 'L'],
       ['F-44', 'P2', 'Substitutions & coverage',
        'SubstitutionRecord on absent faculty loads; coverage calendar on admin dashboard; notify substitute via notification center', 'S']],
      [0.06, 0.05, 0.22, 0.60, 0.07],
      caption='Table 8.4 — HR backlog.', align_center_cols=(0, 1, 4))
h2('E. The connected control layer (all-in-one)')
table(['ID', 'Pri', 'Feature', 'Build spec', 'Effort'],
      [['F-50', 'P0', 'Notification center (in-app)',
        'Notification model (per-user, type, payload, readAt); generators on: grade posted/locked, excuse decision, payment confirmed, approval due, absence today, announcement; bell shows real unread; per-portal inbox page; prune job', 'L'],
       ['F-51', 'P1', 'Unified approval center',
        'Single inbox over existing state machines: class-record reviews, unlock requests, excuse letters, admissions decisions, payment confirmations, service logs, (later leave); nav badge counts; bulk actions with notes; everything audited', 'M'],
       ['F-52', 'P1', 'Document generator center',
        'Template-driven certificates (good moral, enrollment cert, honorable dismissal, transfer credential, promissory note) with issuance register; PDF via SF10 pipeline', 'L'],
       ['F-53', 'P1', 'SMS / email outbox (optional gateways)',
        'SmsOutbox/EmailOutbox tables + provider adapter; opt-in per campus; priority templates: absent-today, balance reminder, approval ready, suspension notice; delivery log', 'L'],
       ['F-54', 'P1', 'Master school calendar',
        'SchoolHoliday/ActivityCalendar per campus + AY; drives attendance thresholds (F-16), schedule views, portal agenda widgets, admin dashboard strip', 'M'],
       ['F-55', 'P1', 'Master control dashboard for owner/principal',
        'Extend /admin/network: enrollment vs target, collection rate vs plan, attendance trend sparkline, at-risk drill-down list, teacher coverage, SF-readiness gauge, approval-inbox counts, per-campus drill-down pages; CSV export', 'M'],
       ['F-56', 'P2', 'Sectioning tool',
        'Auto-assign applicants/students to sections balanced by sex, GWA, and capacity; drag-and-drop overrides; capacity planning view per level; batch commit with audit', 'L'],
       ['F-57', 'P2', 'Master timetable builder',
        'Visual weekly grid per section/room/faculty; drag loads; room entity with capacity; DB-level clash constraints; publish to portals', 'L'],
       ['F-58', 'P2', 'Filipino/i18n baseline',
        'i18n layer + bilingual copy for consent, suspension, announcements, parent-facing letters; lang switcher; keep numbers/dates en-PH', 'M'],
       ['F-59', 'P2', 'Learner print pack',
        'Print CSS + SF9 view, schedule, OR receipts, SOA for student/parent portals', 'M']],
      [0.06, 0.05, 0.22, 0.60, 0.07],
      caption='Table 8.5 — Connected-control backlog.', align_center_cols=(0, 1, 4))
h2('F. Platform engineering & data')
table(['ID', 'Pri', 'Feature', 'Build spec', 'Effort'],
      [['F-60', 'P0', 'Migration history + backup/DR',
        'Adopt prisma migrate; fold RLS + indexes into migration gate; nightly pg_dump to durable storage + PITR on Neon; documented restore drill (protects SF10s)', 'M'],
       ['F-61', 'P0', 'Background job engine',
        '@nestjs/schedule or Redis-backed queue: admission-doc purge (config field already promises it), surcharge accrual, report batches, election auto-close, audit pruning, notification dispatch', 'M'],
       ['F-62', 'P1', 'API consistency layer',
        'Pagination envelope on all list endpoints; uniform error shape + global exception filter; helmet + compression; CSV formula-injection guard; audit POST /students + media; explicit roles on DELETE /announcements/:id', 'M'],
       ['F-63', 'P1', 'Auth hardening',
        'Refresh-token rotation + revocation; remove JWT dev-secret fallback; self-service password change; first-login force-change; per-account lockout counters (Redis)', 'M'],
       ['F-64', 'P1', 'RLS completion',
        'GuardianStudent policy + documentation; revisit users.controller scoping; add read-audit for sensitive surfaces (grades, conduct, health)', 'S'],
       ['F-65', 'P2', 'Object storage + virus scan',
        'MinIO/S3 driver behind media abstraction; ClamAV scan on upload; retention policy per doc class', 'M'],
       ['F-66', 'P2', 'Observability',
        'Structured JSON logs + request IDs; metrics endpoint; error tracking (Sentry-compatible); slow-query logging', 'M'],
       ['F-67', 'P2', 'Question bank & rubrics',
        'Reusable QuestionBank across tasks/terms; rubric-graded questions; per-item analytics on task grading', 'L'],
       ['F-68', 'P2', 'Seed realism pack',
        'Scale to ~300 learners/4 levels/prior AY + graduated/transferred/dropped cohorts; MAPEH + SHS-strand subjects; historical terms with grades; fills all pagination/SF5/analytics demos', 'M'],
       ['F-69', 'P3', 'Offline resilience',
        'Scan-station offline queue; service-worker shell for portals; conflict-safe sync for attendance', 'L']],
      [0.06, 0.05, 0.22, 0.60, 0.07],
      caption='Table 8.6 — Platform & data backlog.', align_center_cols=(0, 1, 4))

# ══════════════════════════════════════════════════════════════════════════════
# 9. ROADMAP
# ══════════════════════════════════════════════════════════════════════════════
h1('Phased Roadmap')
p('The backlog sequences into three phases. Phase 1 makes the school defensible — grades '
  'become compliant, money becomes attributable, data survives disaster. Phase 2 completes '
  'the operating cycles a school feels weekly. Phase 3 builds the connected control layer '
  'and reach. Each phase lists its features, the exit criteria that define done, and the '
  'KPIs that prove value.')
h2('Phase 1 — Compliance & correctness (weeks 0–6)')
table(['Item', 'Why first'],
      [['F-11 + F-12 (DO 8 weights, MAPEH)', 'Every report card produced today is non-compliant for Sci/Math/MAPEH/TLE; this is the audit\u2019s single worst finding'],
       ['F-10 (payment allocation)', 'Daybook and aging disagree today; money questions must have one answer'],
       ['F-01 (excuse → EXCUSED backfill)', 'Small fix closing a visible broken promise'],
       ['F-13 (LIS export + LRN)', 'Registrar can leave spreadsheets for DepEd reporting'],
       ['F-60 + F-61 (migrations, backups, jobs)', 'Data permanence and the executor for promised purges'],
       ['F-64 (RLS completion)', 'Close the one undocumented hole now while cheap'],
       ['F-02/F-03 (SF9 default term, SF10/SF1 field blanks)', 'Printed forms must look finished'],
       ['F-40 (employee 201 or strip HR RBAC)', 'No over-provisioned accounts without a module'],
       ['F-68 (seed realism)', 'Everything else demos honestly at scale']],
      [0.42, 0.58],
      caption='Table 9.1 — Phase 1 contents. Exit criteria: SF9 issued for a MAPEH class is correct per DO 8; a payment left the daybook\u2019s balance equal to aging\u2019s; LIS masterlist validates; nightly backup restores in a drill; 339+ tests still green.')
h2('Phase 2 — Operating cycles (weeks 6–14)')
table(['Item', 'Outcome'],
      [['F-30/F-31/F-32 (installments, SOA, discounts, exam-permit hold)', 'The real tuition cycle: bill → collect → hold permits → remit'],
       ['F-15/F-16/F-17 (honors, 20% rule, remediation + deliberation)', 'The academic year closes properly: recognition day, retention decisions with panels'],
       ['F-50 + F-51 (notification center + approval center)', 'Nothing waits unnoticed; five queues become one inbox'],
       ['F-14 (ESC/GASTPE billing)', 'Voucher revenue claimable'],
       ['F-18 (SF10 issuance + PDF)', 'Transfer documents controlled'],
       ['F-54/F-55 (school calendar, master dashboard)', 'Owner sees the whole school in one screen'],
       ['F-62/F-63 (API consistency, auth hardening)', 'Enterprise hardening before scale'],
       ['F-56 or F-57 (sectioning OR timetable)', 'Pick by which pain is worse in March: sectioning week or timetable clashes']],
      [0.42, 0.58],
      caption='Table 9.2 — Phase 2 contents. Exit criteria: a full term runs end-to-end in-system (enrollment → assessment → SOA → collection with holds → grades → deliberation → SF9 with honors), and every approval arrives in one inbox with a notification.')
h2('Phase 3 — Connected school (weeks 14–26)')
table(['Item', 'Outcome'],
      [['F-19/F-20/F-23 (discipline, guidance, clinic)', 'Student-safety surfaces with gated visibility'],
       ['F-41/F-42/F-43/F-44 (leave, payroll-lite, evaluation, substitutions)', 'HR desk ships for real'],
       ['F-52/F-53 (document center, SMS/email)', 'The school talks to parents outside the portal'],
       ['F-56 + F-57 (sectioning + timetable)', 'Both scheduling tools'],
       ['F-34 (real gateway), F-65/F-66 (object storage, observability)', 'Production infrastructure maturity'],
       ['F-24/F-25/F-26/F-58/F-59/F-67/F-69', 'Clubs, PTC, alumni, Filipino copy, print pack, question bank, offline'],
       ['Remaining Medium compliance rows (SF3/4/7/8, DRRM, DSAR register, PRC tracking at scale)', 'Compliance completeness for accreditations (PAASCU)']],
      [0.42, 0.58],
      caption='Table 9.3 — Phase 3 contents. Exit criteria: notifications reach parents by SMS/email; discipline and health records exist behind proper gates; payroll-lite pays a test run; the school can host a PAASCU-style visit with system-generated evidence.')

# ══════════════════════════════════════════════════════════════════════════════
# 10. RISKS & GOVERNANCE
# ══════════════════════════════════════════════════════════════════════════════
h1('Risks & Governance')
table(['Risk', 'Likelihood', 'Impact', 'Mitigation'],
      [['Grade migration (F-11) touches stored WW/PT/QA rows', 'Certain', 'High if sloppy', 'Additive tables first; recompute behind a feature flag; dry-run report before commit; keep old weights queryable in audit'],
       ['Payment allocation backfill rewrites balances', 'Certain', 'High', 'Ledger-style allocation rows (never mutate originals); replayable backfill script; reconcile daybook vs aging in CI'],
       ['Schema churn on a live school', 'Medium', 'High', 'prisma migrate with reviewed migrations; RLS re-arm in deploy gate; staging campus on Neon'],
       ['Scope hunger — 40+ features requested by design', 'High', 'Medium', 'Phase gates above; each phase ships user-visible wins; frozen list in docs prevents silent expansion'],
       ['Outbound SMS/email compliance (PH Data Privacy)', 'Medium', 'Medium', 'Opt-in consent captured at enrollment already; templates logged; DSAR register in Phase 3'],
       ['Key-person risk on sandbox', 'Medium', 'High', 'This document + worklog.md + the project zip are the recovery kit; sandbox-pg-recover.sh restores DB in one command'],
       ['Mock gateway confusion in demos', 'Low', 'Medium', 'PAYMENTS_MOCK is labeled in UI; F-34 replaces it before real money']],
      [0.30, 0.12, 0.12, 0.46],
      caption='Table 10.1 — Delivery risks.', align_center_cols=(1, 2))
h2('Definition of done for every backlog item')
bullets(['Feature works end-to-end in the browser for the named roles, with loading, empty, error and mobile states.',
         'Jest coverage for new rules; both typechecks clean; route coverage script extended for new pages.',
         'Audit record on every mutation of money, grades or PII; RLS policy for any new tenant table.',
         'Docs updated: PERMISSION-MATRIX.md rows, this document\u2019s status column, worklog.md entry.',
         'Demo data added to seed so the feature can be shown to the school without setup.'])
h2('Artifacts produced by this audit')
table(['Artifact', 'Location'],
      [['This report (PDF + generator script)', 'docs/report/'],
       ['Agent worklog (6 task entries)', 'worklog.md'],
       ['Quick-win fixes (4 defects)', 'commit 7b6eef8'],
       ['Project archive (source, excluding node_modules/.next/dist)', 'web /downloads/aass-project-v2.zip on the deployed site'],
       ['Deployed environments', 'Local (ports 3000/4000) and Vercel + Neon (credentials in gitignored .env.vercel.*)']],
      [0.45, 0.55],
      caption='Table 10.2 — Where everything lives.')

# ══════════════════════════════════════════════════════════════════════════════
# 11. APPENDIX
# ══════════════════════════════════════════════════════════════════════════════
h1('Appendix — Accounts, Routes, Reference')
h2('A. Demo accounts (password ChangeMe_123)')
table(['Role', 'Account', 'Lands on'],
      [['Student', 'maria@ / juan@ / angel@ / pedro@aass.local (pedro = hr-north)', '/student'],
       ['Faculty', 'faculty@ / faculty2@aass.local', '/faculty'],
       ['Parent', 'parent@ / parent2@aass.local', '/parent'],
       ['Registrar', 'registrar@aass.local', '/registrar'],
       ['Campus admin', 'campusadmin@aass.local', '/admin'],
       ['Principal', 'principal@aass.local', '/registrar (read) '],
       ['Super admin', 'superadmin@aass.local', '/admin (+network)'],
       ['HR officer', 'hr@aass.local', '/admin (see F-40)'],
       ['Accounting', 'accounting@aass.local', '/finance']],
      [0.2, 0.5, 0.3],
      caption='Table 11.1 — Seeded logins on both local and Vercel builds.')
h2('B. Route inventory by portal (56 routes)')
table(['Portal', 'Routes'],
      [['Public', '/  /sign-in  /apply  /apply/new  /apply/status  /apply/submitted'],
       ['Admin', '/account  /dashboard  /admin  /admin/announcements  /admin/attendance  /admin/audit  /admin/network  /admin/campuses  /admin/elections  /admin/staff  /admin/users  /faith  /faith/reports  /faith/retreats  /faith/sacraments  /faith/service'],
       ['Faculty', '/faculty  /faculty/announcements  /faculty/attendance  /faculty/classes  /faculty/gradebook  /faculty/students  /faculty/tasks  /scan'],
       ['Registrar', '/registrar  /registrar/academic  /registrar/admissions  /registrar/announcements  /registrar/enrollment  /registrar/reports  /registrar/approvals  /registrar/students'],
       ['Finance', '/finance  /finance/assessments  /finance/fees  /finance/payments  /finance/reports'],
       ['Parent', '/parent  /parent/announcements  /parent/children  /parent/payments'],
       ['Student', '/student  /student/announcements  /student/attendance  /student/faith  /student/fees  /student/grades  /student/schedule  /student/tasks  /vote']],
      [0.16, 0.84],
      caption='Table 11.2 — Full static route list (scripts/verify/browser-pass/route-list.mjs).')
h2('C. Priority summary (top 10 for the next sprint)')
table(['#', 'Item', 'Priority'],
      [['1', 'F-11 DO 8 grading weights per subject group', 'P0'],
       ['2', 'F-12 MAPEH components + averaging', 'P0'],
       ['3', 'F-10 payment allocation engine', 'P0'],
       ['4', 'F-01 excuse → EXCUSED backfill', 'P0'],
       ['5', 'F-60 migrations + backups + DR drill', 'P0'],
       ['6', 'F-50 notification center (in-app)', 'P0'],
       ['7', 'F-13 LIS masterlist export + LRN import', 'P0'],
       ['8', 'F-61 background jobs (incl. doc purge)', 'P0'],
       ['9', 'F-64 RLS completion (GuardianStudent)', 'P0'],
       ['10', 'F-30 installments + SOA', 'P0']],
      [0.06, 0.74, 0.20],
      caption='Table 11.3 — If you only do ten things this month, do these.', align_center_cols=(0,))
p('End of report. Generated from the six-agent audit of AASS v2.0; all file references are '
  'relative to the repository root. The companion artifacts (worklog, fixes, archive) are '
  'listed in Table 10.2.')

# ── Build ────────────────────────────────────────────────────────────────────
out = '/home/z/my-project/docs/report/body.pdf'
doc = TocDocTemplate(out, pagesize=A4,
                     leftMargin=LM, rightMargin=RM, topMargin=TM, bottomMargin=BM,
                     title=DOC_TITLE, author='Z.ai', creator='Z.ai',
                     subject='Full-system audit and enterprise improvement plan for the AASS school system')
doc.multiBuild(story, onFirstPage=draw_chrome, onLaterPages=draw_chrome)
print('body pages:', doc.page)
print('OK ->', out)
