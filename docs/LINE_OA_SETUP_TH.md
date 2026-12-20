# 💚 เชื่อม LINE OA รายบุคคล

## ตั้งค่าครั้งแรก (Super Admin)
1. LINE Developers > เลือก Provider > Messaging API channel ของ LINE OA
2. แท็บ Messaging API > Channel access token (long-lived) > Issue แล้วคัดลอก
3. ACE Portal > เมนู 💚 LINE OA · สรุป > ส่วน "ตั้งค่า" > วาง token, ใส่ LINE OA ID (เช่น @123abcd) > บันทึก
4. คัดลอก Webhook URL ที่ระบบแสดง ไปวางใน LINE Developers > Webhook URL > เปิด Use webhook
5. LINE Official Account Manager > ตอบกลับอัตโนมัติ: ปิด "ข้อความตอบกลับอัตโนมัติ" เพื่อไม่ให้ตอบซ้อนกับระบบ

Token เก็บใน Script Properties (`ACE_LINE_CHANNEL_TOKEN`) ไม่ถูกส่งไปหน้าเว็บ
ปุ่ม Verify ใน LINE Developers อาจแจ้ง error เพราะ Apps Script ตอบแบบ redirect แต่รับข้อความได้ปกติ

## ผู้ใช้ผูก LINE
เมนู 💚 LINE ของฉัน > สร้างรหัสผูก LINE > แอดเพื่อน OA > พิมพ์รหัส 6 หลักในแชท (ใช้ได้ 15 นาที ครั้งเดียว)
คำสั่งในแชท: `ยอด`, `สถานะ`, `ยกเลิก`

## ข้อความที่ระบบส่ง
- สรุปยอดส่วนตัวรายวัน (เปิดในตั้งค่า เลือกเวลาได้) แอดมินที่ผูกได้สรุปทั้งระบบ
- ผลคำขอลา/สลับกะ
- ประกาศใหม่ (ปิดไว้เป็นค่าเริ่มต้น เพราะใช้โควตามาก)
- แอดมินส่งข้อความหาคน/ทีม/ทุกคน

การตอบกลับคำสั่งในแชทไม่เสียโควตา ส่วนข้อความ push นับโควตารายเดือนของ OA (ดูได้ในหน้าสรุป)

## ความปลอดภัย
Apps Script อ่าน header `X-Line-Signature` ไม่ได้ จึงใช้กุญแจลับใน Webhook URL แทน ถ้า URL หลุด ให้กด "เปลี่ยน Webhook URL ใหม่"
