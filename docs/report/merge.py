#!/usr/bin/env python3
"""Merge cover + body into the final audit PDF, normalizing pages to A4."""
from pypdf import PdfReader, PdfWriter

A4_W, A4_H = 595.28, 841.89

def normalize(page):
    w, h = float(page.mediabox.width), float(page.mediabox.height)
    if abs(w - A4_W) > 0.1 or abs(h - A4_H) > 0.1:
        page.scale_to(A4_W, A4_H)
    return page

writer = PdfWriter()
writer.add_page(normalize(PdfReader('/home/z/my-project/docs/report/cover.pdf').pages[0]))
for pg in PdfReader('/home/z/my-project/docs/report/body.pdf').pages:
    writer.add_page(normalize(pg))
writer.add_metadata({
    '/Title': 'AASS v2.0 - Full-System Audit & Enterprise Improvement Plan',
    '/Author': 'Z.ai', '/Creator': 'Z.ai',
    '/Subject': 'Consolidated six-agent audit of the AASS school system: verification, DepEd compliance gaps, process/data/UX gap analysis, and the phased enterprise improvement backlog.',
})
out = '/home/z/my-project/docs/report/AASS-System-Audit-and-Improvement-Plan-v2.pdf'
with open(out, 'wb') as f:
    writer.write(f)
print('OK ->', out, len(writer.pages), 'pages')
