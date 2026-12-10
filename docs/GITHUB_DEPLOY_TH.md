# อัปโหลดขึ้น Apps Script อัตโนมัติจาก GitHub (/dev)

Workflow `.github/workflows/deploy-gas-dev.yml` จะรันเทสต์แล้วส่ง `code.gs`, `index.html`, `appsscript.json` ขึ้น Apps Script ทุกครั้งที่มีการ push เข้า `main` (หรือกดรันเองที่แท็บ Actions) โดยอัปเดตเฉพาะ URL `/dev` เท่านั้น ไม่แตะ `/exec`

## ตั้งค่าครั้งเดียว

1. เปิด Apps Script API ที่ https://script.google.com/home/usersettings แล้วสลับเป็น "เปิด" (ใช้บัญชีเดียวกับที่เป็นเจ้าของโปรเจกต์ Apps Script)
2. สร้างไฟล์สิทธิ์ของ clasp ผ่าน Google Cloud Shell (ไม่ต้องติดตั้งอะไรในเครื่อง)
   - เปิด https://shell.cloud.google.com ด้วยบัญชีเดียวกัน
   - พิมพ์ `npx @google/clasp@3.4.1 login --no-localhost` แล้วกด Enter (ถ้าถาม `Ok to proceed?` ตอบ `y`)
   - เปิดลิงก์ที่แสดง เลือกบัญชี กดอนุญาต
   - เบราว์เซอร์จะไปหน้าที่เปิดไม่ได้ (localhost) ให้คัดลอก URL ทั้งบรรทัดจากแถบที่อยู่ กลับมาวางใน Cloud Shell แล้วกด Enter
   - พิมพ์ `cat ~/.clasprc.json` แล้วคัดลอกข้อความทั้งหมดที่ได้ (ตั้งแต่ `{` ถึง `}`)
3. ใส่ Secret ใน GitHub: Settings → Secrets and variables → Actions → New repository secret
   - Name: `CLASPRC_JSON`
   - Secret: วางข้อความจากข้อ 2
4. ไปแท็บ Actions → "Deploy to Apps Script (/dev)" → Run workflow เพื่อทดสอบ

ไฟล์ `.clasprc.json` เทียบเท่ารหัสผ่านบัญชี Google ห้ามส่งให้ใคร ห้ามใส่ใน Git ถ้าหลุด ให้ถอนสิทธิ์ที่ https://myaccount.google.com/permissions

## ข้อควรรู้

- การ push จะเขียนทับโค้ดทั้งหมดในโปรเจกต์ Apps Script ปลายทาง (ไฟล์ที่ไม่มีใน repo จะถูกลบ)
- โค้ดใช้ `SpreadsheetApp.getActiveSpreadsheet()` จึงต้องเป็นโปรเจกต์ที่ผูกกับ Google Sheet หลัก (สร้างจากในชีต: ส่วนขยาย → Apps Script) ถ้าเป็นโปรเจกต์แบบแยกเดี่ยวจาก script.google.com หน้าเว็บจะหาชีตไม่เจอ
- บัญชีที่รันต้องมีสิทธิ์เข้าถึง Spreadsheet ID และโฟลเดอร์ Drive ที่กำหนดไว้ใน `code.gs`
- เปลี่ยนปลายทางได้โดยตั้ง Repository variable ชื่อ `GAS_SCRIPT_ID`
