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
