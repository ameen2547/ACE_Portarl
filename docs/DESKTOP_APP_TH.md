# แอปเดสก์ท็อป ACE Content Portal (.exe / .dmg)

แอปนี้เป็นหน้าต่างที่เปิดพอร์ทัล (ลิงก์ /exec) โดยตรง ไม่ต้องเปิดเบราว์เซอร์ โค้ดอยู่ในโฟลเดอร์ `desktop/`

## ดาวน์โหลด
- Windows: https://github.com/ameen2547/ACE_Portarl/releases/latest/download/ACE-Portal-Setup.exe
- Mac: https://github.com/ameen2547/ACE_Portarl/releases/latest/download/ACE-Portal.dmg

ปุ่มในเมนู "💻 ติดตั้งบน PC / Mac" ชี้ไปที่ลิงก์นี้แล้ว

## สร้างเวอร์ชันใหม่
GitHub > Actions > "Build desktop app" > Run workflow > ใส่เลขเวอร์ชัน (เช่น 1.0.1)
รอ ~10 นาที ไฟล์จะขึ้นในหน้า Releases เอง ลิงก์ดาวน์โหลดด้านบนจะชี้เวอร์ชันล่าสุดอัตโนมัติ

ต้องสร้างใหม่เฉพาะตอนเปลี่ยนลิงก์ /exec (แก้ `PORTAL_URL` ใน `desktop/main.js`) แก้หน้าเว็บปกติไม่ต้องสร้างแอปใหม่

## คำเตือนความปลอดภัย
แอปยังไม่ได้ "เซ็นรับรอง" ครั้งแรกเครื่องจะเตือน
- Windows: "Windows protected your PC" > More info > Run anyway
- Mac: คลิกขวาที่แอป > Open > Open หรือ System Settings > Privacy & Security > Open Anyway

ถ้าต้องการให้ไม่มีคำเตือน ต้องซื้อใบรับรอง
- Mac: Apple Developer Program 99 USD/ปี
- Windows: ใบรับรอง code signing ประมาณ 200-400 USD/ปี (หรือ Azure Trusted Signing ~10 USD/เดือน)

## อัปเดตอัตโนมัติ
- แอปเช็กหน้า Releases ทุกครั้งที่เปิด และทุก 6 ชั่วโมง ถ้ามีเวอร์ชันใหม่ (tag `desktop-vX.Y.Z` ที่สูงกว่า) จะขึ้นหน้าต่าง "มีอัปเดตใหม่" พร้อมข้อความ "มีอะไรใหม่" (ดึงจากข้อความของ Release) กด "อัปเดตเลย" ได้ทันที
- เช็กเองได้ที่เมนู ช่วยเหลือ › ตรวจหาอัปเดต (Windows กดปุ่ม Alt เพื่อให้เมนูโผล่)
- Windows: ดาวน์โหลดและแทนที่ไฟล์ .exe เดิมเอง แล้วเปิดใหม่ให้
- Mac: ดาวน์โหลด .dmg แล้วเปิดให้ ลากไอคอนไปที่ Applications แล้วเลือก "แทนที่"
- ออกเวอร์ชันใหม่: Run workflow ใส่เลขเวอร์ชันที่สูงกว่าเดิม และพิมพ์ "มีอะไรใหม่" (ใช้ ; คั่นแต่ละข้อ) หรืออัปโหลดเองที่หน้า Releases โดยตั้ง tag เป็น desktop-v1.0.1 และเขียนรายการใหม่ในช่องข้อความ ชื่อไฟล์ต้องเป็น ACE-Portal-Setup.exe, ACE-Portal.dmg, ACE-Portal-Mac-Intel.dmg
- หน้าเว็บพอร์ทัล (ฟังก์ชันใหม่ใน Apps Script) อัปเดตในแอปทันทีเมื่อ deploy ไม่ต้องออกเวอร์ชันแอปใหม่
