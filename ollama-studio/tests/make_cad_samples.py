#!/usr/bin/env python3
"""Test-only: make two sample PDFs for the PDF -> DXF converter test (needs reportlab + Pillow).
  vector.pdf  a CAD-style vector page: a 300 pt wide room labelled "10 m", a circle, text
  scan.pdf    the same kind of plan as a 300 dpi scanned image, with red handwriting
"""
import sys, os
from reportlab.pdfgen import canvas
from reportlab.lib.pagesizes import A4
from PIL import Image, ImageDraw

out = sys.argv[1] if len(sys.argv) > 1 else "."
c = canvas.Canvas(os.path.join(out, "vector.pdf"), pagesize=A4)  # 595 x 842 pt
c.setLineWidth(1.5)
c.rect(100, 400, 300, 200)               # room: 300 pt wide, 200 pt tall
c.line(250, 400, 250, 600)               # inner wall
c.circle(175, 500, 30)                   # a column
c.setStrokeColorRGB(1, 0, 0); c.line(100, 380, 400, 380)  # red dimension line
c.setFont("Helvetica", 12); c.drawString(230, 365, "10 m")
c.drawString(120, 620, "SALLE DE CONFERENCE")
c.showPage(); c.save()

W, H = 2550, 3300  # US letter at 300 dpi
img = Image.new("RGB", (W, H), "white")
d = ImageDraw.Draw(img)
d.rectangle([400, 800, 2100, 1900], outline="black", width=4)    # outer walls
d.rectangle([420, 820, 2080, 1880], outline="black", width=3)    # inner face
d.line([1200, 800, 1200, 1900], fill="black", width=4)          # partition
d.arc([1200, 1500, 1500, 1800], 180, 270, fill="black", width=2)  # door swing
d.line([400, 2000, 2100, 2000], fill="black", width=2)          # dimension line (1700 px)
for x in (400, 2100): d.line([x, 1980, x, 2020], fill="black", width=2)
d.line([600, 1100, 900, 1400], fill=(220, 20, 30), width=6)      # red handwriting
d.line([900, 1100, 600, 1400], fill=(220, 20, 30), width=6)
img.save(os.path.join(out, "scan.png"))
c = canvas.Canvas(os.path.join(out, "scan.pdf"), pagesize=(612, 792))
c.drawImage(os.path.join(out, "scan.png"), 0, 0, 612, 792)
c.showPage(); c.save()
print("ok")
