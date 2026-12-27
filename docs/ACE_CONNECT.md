# ลิงก์สั้นจาก ACE Connect

ปุ่ม **แชร์หน้านี้** ส่งลิงก์สั้นจาก [ACE Connect](https://go.acecn.workers.dev) แทนลิงก์ยาวของ Apps Script และดูจำนวนคลิกได้ใน ACE Connect โค้ดอยู่ใน `src/server/41-ace-connect.gs`

## ตั้งค่า (ครั้งเดียว)

1. ACE Connect > API Keys > สร้าง key ชื่อ `ACE Portal` เลือกสิทธิ์ `links.create` อย่างเดียว ไม่ต้องจำกัด IP
2. โปรเจกต์ Apps Script ของ ACE Portal > การตั้งค่าโปรเจ็กต์ > Script Properties > เพิ่ม `ACE_CONNECT_API_KEY` เป็น key นั้น ห้ามใส่ในชีต ในโค้ด หรือส่งในแชท
3. ถ้าที่อยู่ของ ACE Connect เปลี่ยน ให้เพิ่ม `ACE_CONNECT_URL` เป็นที่อยู่ใหม่ เช่น `https://go.example.com`

ไม่ตั้งค่า = ปุ่มแชร์ใช้ลิงก์เดิม

## กติกา

- ลิงก์สั้นใช้ได้ 30 วัน ผู้รับยังต้องเข้าสู่ระบบและมีสิทธิ์เปิดหน้านั้น
- ย่อได้เฉพาะลิงก์แชร์ที่ผู้ใช้คนนั้นเพิ่งสร้าง ลิงก์เปิดใช้งานบัญชีและลิงก์อื่นที่ใช้ยืนยันตัวไม่ถูกย่อ
- ชื่อผู้แชร์ไม่ถูกส่งไป ACE Connect
- ถ้า ACE Connect ไม่ตอบ จะได้ลิงก์ยาวตามเดิม และระบบเว้น 5 นาทีก่อนลองใหม่

ทดสอบ: `npm run build && node --test tests/ace-connect.test.js`
