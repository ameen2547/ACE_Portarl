import html
import json
import os
import sys

from reportlab.lib import colors
from reportlab.lib.enums import TA_CENTER
from reportlab.lib.pagesizes import A4
from reportlab.lib.styles import getSampleStyleSheet, ParagraphStyle
from reportlab.lib.units import mm
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.platypus import SimpleDocTemplate, Paragraph, Spacer, PageBreak, KeepTogether


data_file, output_dir = sys.argv[1:3]
with open(data_file, encoding='utf-8') as f:
    guide = json.load(f)

# Leelawadee has Thai coverage; Microsoft YaHei covers Simplified Chinese and Latin.
fonts = {
    'th': ('C:/Windows/Fonts/leelawad.ttf', 'C:/Windows/Fonts/leelawdb.ttf'),
    'en': ('C:/Windows/Fonts/tahoma.ttf', 'C:/Windows/Fonts/tahomabd.ttf'),
    'zh': ('C:/Windows/Fonts/msyh.ttc', 'C:/Windows/Fonts/msyhbd.ttc'),
}
os.makedirs(output_dir, exist_ok=True)

for lang, suffix in [('th', 'TH'), ('en', 'EN'), ('zh', 'ZH')]:
    regular_path, bold_path = fonts[lang]
    pdfmetrics.registerFont(TTFont(f'Guide-{lang}', regular_path, subfontIndex=0 if regular_path.endswith('.ttc') else 0))
    pdfmetrics.registerFont(TTFont(f'Guide-{lang}-Bold', bold_path, subfontIndex=0 if bold_path.endswith('.ttc') else 0))
    pdfmetrics.registerFontFamily(f'Guide-{lang}', normal=f'Guide-{lang}', bold=f'Guide-{lang}-Bold', italic=f'Guide-{lang}', boldItalic=f'Guide-{lang}-Bold')
    d = guide[lang]
    styles = getSampleStyleSheet()
    base = ParagraphStyle('GuideBody', parent=styles['BodyText'], fontName=f'Guide-{lang}', fontSize=9.3, leading=14, textColor=colors.HexColor('#26344d'), spaceAfter=4)
    title = ParagraphStyle('GuideTitle', parent=styles['Title'], fontName=f'Guide-{lang}-Bold', fontSize=22, leading=28, textColor=colors.HexColor('#291854'), alignment=TA_CENTER, spaceAfter=8)
    subtitle = ParagraphStyle('GuideSubtitle', parent=base, fontSize=10, leading=15, alignment=TA_CENTER, textColor=colors.HexColor('#596780'), spaceAfter=15)
    h2 = ParagraphStyle('GuideH2', parent=styles['Heading2'], fontName=f'Guide-{lang}-Bold', fontSize=15, leading=20, textColor=colors.HexColor('#483080'), spaceBefore=6, spaceAfter=6)
    h3 = ParagraphStyle('GuideH3', parent=styles['Heading3'], fontName=f'Guide-{lang}-Bold', fontSize=10.5, leading=14, textColor=colors.HexColor('#1a3459'), spaceBefore=7, spaceAfter=2)
    small = ParagraphStyle('GuideSmall', parent=base, fontSize=8, leading=11, textColor=colors.HexColor('#65748a'), alignment=TA_CENTER)

    def para(text, style):
        value = str(text)
        if lang == 'th':
            value = value.replace('简体中文', 'ภาษาจีน')
        elif lang == 'en':
            value = value.replace('ไทย', 'Thai').replace('简体中文', 'Chinese')
        else:
            value = value.replace('ไทย', '泰语')
        return Paragraph(html.escape(value).replace('\n', '<br/>'), style)

    story = [Spacer(1, 5*mm), para(d['title'], title), para(d['lead'], subtitle), para(d['commonTitle'], h2), para(d['commonLead'], base)]
    for i, topic in enumerate(d['common'], 1):
        story.append(KeepTogether([para(f'{i}. {topic[0]}', h3), para(topic[1], base), Spacer(1, 2*mm)]))
    story.append(PageBreak())
    for idx, role in enumerate(d['roles']):
        if idx:
            story.append(PageBreak())
        story.append(para(role['name'], h2))
        story.append(para(role['desc'], base))
        for topic in role['topics']:
            story.append(KeepTogether([para(topic[0], h3), para(topic[1], base), Spacer(1, 2*mm)]))
    story.append(Spacer(1, 5*mm))
    story.append(para(d['permissions'], base))
    story.append(Spacer(1, 4*mm))
    story.append(para(d['footer'], small))

    out = os.path.join(output_dir, f'ACE-LIVE-Tracking-Guide-{suffix}.pdf')
    doc = SimpleDocTemplate(out, pagesize=A4, rightMargin=18*mm, leftMargin=18*mm, topMargin=17*mm, bottomMargin=17*mm, title=d['title'], author='ACE LIVE Tracking')
    doc.build(story)
    print(f'{out} ({os.path.getsize(out)} bytes)')
