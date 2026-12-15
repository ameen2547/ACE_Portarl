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
from reportlab.platypus import Flowable, Table, TableStyle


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

class PortalMockup(Flowable):
    """A language-aware, illustrative ACE screen map (no production data)."""
    def __init__(self, role, lang, labels):
        super().__init__()
        self.role, self.lang, self.labels = role, lang, labels
        self.width, self.height = 495, 142

    def draw(self):
        c = self.canv
        c.setFillColor(colors.HexColor('#f4f6fc')); c.setStrokeColor(colors.HexColor('#d8e0ed'))
        c.roundRect(0, 0, self.width, self.height, 10, fill=1, stroke=1)
        c.setFillColor(colors.HexColor('#171e43')); c.roundRect(5, self.height-29, self.width-10, 24, 7, fill=1, stroke=0)
        c.setFillColor(colors.white); c.setFont(f'Guide-{self.lang}-Bold', 8)
        c.drawString(15, self.height-21, f"ACE LIVE Tracking  ·  {self.role}")
        # Sidebar and active menu item
        c.setFillColor(colors.HexColor('#111a31')); c.roundRect(8, 8, 116, self.height-43, 7, fill=1, stroke=0)
        c.setFont(f'Guide-{self.lang}-Bold', 7); c.setFillColor(colors.HexColor('#c4b5fd'))
        c.drawString(16, self.height-48, self.role)
        c.setFont(f'Guide-{self.lang}', 6.5)
        for i, label in enumerate(self.labels[:4]):
            y = self.height-64-i*18
            c.setFillColor(colors.HexColor('#6d45bc' if i == 0 else '#202a43'))
            c.roundRect(13, y-4, 106, 14, 4, fill=1, stroke=0)
            c.setFillColor(colors.white)
            c.drawString(18, y, shorten(label, f'Guide-{self.lang}', 93))
        # Main panel, filters and representative report cards
        c.setFillColor(colors.white); c.setStrokeColor(colors.HexColor('#e0e7f0'))
        c.roundRect(132, 8, self.width-140, self.height-43, 7, fill=1, stroke=1)
        c.setFillColor(colors.HexColor('#182238')); c.setFont(f'Guide-{self.lang}-Bold', 9)
        c.drawString(146, self.height-50, shorten(self.labels[0] if self.labels else self.role, f'Guide-{self.lang}-Bold', 300))
        c.setFillColor(colors.HexColor('#f1f4f9')); c.roundRect(146, self.height-71, self.width-172, 13, 4, fill=1, stroke=0)
        c.setFillColor(colors.HexColor('#64748b')); c.setFont(f'Guide-{self.lang}', 6.5)
        c.drawString(153, self.height-67, shorten(self.labels[1] if len(self.labels)>1 else self.role, f'Guide-{self.lang}', 300))
        gap=8; card_w=(self.width-170-gap*2)/3
        for i, color in enumerate(['#a78bfa','#38bdf8','#34d399']):
            x=146+i*(card_w+gap)
            c.setFillColor(colors.white); c.setStrokeColor(colors.HexColor('#e0e7f0'))
            c.roundRect(x, 17, card_w, 35, 5, fill=1, stroke=1)
            c.setFillColor(colors.HexColor(color)); c.roundRect(x+8, 41, 25, 4, 2, fill=1, stroke=0)
            c.setFillColor(colors.HexColor('#dce4ef')); c.roundRect(x+8, 31, card_w-18, 3, 1, fill=1, stroke=0)
            c.roundRect(x+8, 23, card_w-35, 3, 1, fill=1, stroke=0)

def shorten(value, font, width):
    value = str(value)
    while value and pdfmetrics.stringWidth(value, font, 6.5) > width:
        value = value[:-2] + '…' if len(value) > 1 else ''
    return value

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

    flow_titles = [item[0] for item in d['common'][:4]]
    flow_labels = [[Paragraph(f'<b>{i+1}</b>', base), Paragraph(html.escape(t), base)] for i,t in enumerate(flow_titles)]
    flow_table = Table([flow_labels], colWidths=[(174*mm)/4]*4, rowHeights=[19*mm])
    flow_table.setStyle(TableStyle([
        ('BACKGROUND',(0,0),(-1,-1),colors.HexColor('#f5f3ff')),('BOX',(0,0),(-1,-1),.6,colors.HexColor('#d8d0f0')),
        ('INNERGRID',(0,0),(-1,-1),.5,colors.HexColor('#ddd6fe')),('VALIGN',(0,0),(-1,-1),'MIDDLE'),
        ('LEFTPADDING',(0,0),(-1,-1),5),('RIGHTPADDING',(0,0),(-1,-1),5),('TOPPADDING',(0,0),(-1,-1),4),('BOTTOMPADDING',(0,0),(-1,-1),4)
    ]))
    story = [Spacer(1, 5*mm), para(d['title'], title), para(d['lead'], subtitle), para(d['commonTitle'], h2), para(d['commonLead'], base)]
    for i, topic in enumerate(d['common'], 1):
        story.append(KeepTogether([para(f'{i}. {topic[0]}', h3), para(topic[1], base), Spacer(1, 2*mm)]))
    story.extend([Spacer(1, 2*mm), flow_table, Spacer(1, 2*mm), para({'th':'ลำดับเริ่มต้นใช้งาน','en':'Typical getting-started flow','zh':'基本使用流程'}[lang], small)])
    story.append(PageBreak())
    for idx, role in enumerate(d['roles']):
        if idx:
            story.append(PageBreak())
        story.append(para(role['name'], h2))
        story.append(para(role['desc'], base))
        story.append(PortalMockup(role['name'], lang, [topic[0] for topic in role['topics']]))
        story.append(para({'th':'ภาพจำลองหน้าระบบประกอบการเรียนรู้ · ข้อมูลในภาพเป็นตัวอย่าง','en':'Illustrative screen layout · all values shown are examples','zh':'系统界面示意图 · 图中数据仅为示例'}[lang], small))
        story.append(Spacer(1, 3*mm))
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
