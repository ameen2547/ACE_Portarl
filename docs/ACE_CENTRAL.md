# ACE CENTRAL — โครงสร้างระบบรวม

ACE CENTRAL คือการรวมระบบ ACE ทั้งหมดไว้ในโปรเจกต์ Google Apps Script เดียว (repo นี้) ใช้ลิงก์เดียว เข้าสู่ระบบครั้งเดียว และมีเมนูเดียว ข้อมูลยังอยู่ใน Google Sheets เดิมทั้งหมด

## โครงสร้างไฟล์

| ไฟล์ | หน้าที่ |
|---|---|
| `code.gs`, `index.html` | ACE Content Portal เดิม (โมดูล `content`) และหน้าเข้าสู่ระบบกลาง |
| `core/central.gs` | ทะเบียนสเปรดชีต, ทะเบียนโมดูล, ตรวจสิทธิ์โมดูล, router `?module=` |
| `core/module_auth.html` | สคริปต์ฝั่งหน้าเว็บที่ทุกหน้าโมดูลใช้ร่วมกัน อ่าน session จากการ login ที่หน้าหลัก |
| `core/module_placeholder.html` | หน้าชั่วคราวของโมดูลที่ยังย้ายไม่เสร็จ |
| `modules/<id>/` | หน้าของแต่ละระบบที่ย้ายเข้ามาแล้ว (เปิดด้วย `?module=<id>&page=<ชื่อไฟล์>`) |

ไฟล์ทั้งหมดใน `core/` และ `modules/` ถูกส่งขึ้น Apps Script อัตโนมัติ (ดู `.claspignore`)

## สเปรดชีต

ห้ามเขียน Spreadsheet ID ลงในโค้ดโมดูล ให้เรียก `aceCentralOpen_('<key>')` แทน

| key | ข้อมูล | Script Property สำหรับเปลี่ยน ID |
|---|---|---|
| `portal` | สเปรดชีตที่ผูกกับโปรเจกต์ (Admins, Admin_Permissions, Logs) | — |
| `tracking` | vj mc all, Team Data, KPI_Targets, Team_Status, Acount Sound | `ACE_SHEET_TRACKING` |
| `userMapping` | User_Mapping, Gift_Details, Game_Rounds, Game_Sessions | `ACE_SHEET_USER_MAPPING` |
| `attendance` | Attendance_Logs, Shift_Settings, Overtime_Logs, vj mc all (สำเนาในระบบเวลาเข้างาน) | `ACE_SHEET_ATTENDANCE` |
| (roster ต้นฉบับของ Attendance) | ไฟล์ `vj mc all` ต้นฉบับที่ระบบเวลาเข้างานซิงค์รายชื่อ | `ACE_SHEET_ATTENDANCE_ROSTER` (หรือ `SOURCE_SPREADSHEET_ID` เดิม) — ไม่มีค่าเริ่มต้น ต้องตั้งเอง |

ถ้าไม่ได้ตั้ง Script Property ระบบใช้ ID เดิมที่ใช้อยู่ก่อนรวมระบบ

## การเข้าสู่ระบบและสิทธิ์

- ทุกคนเข้าสู่ระบบที่หน้าหลัก (Admin จากชีต `Admins`, VJ/MC แบบเดิม) ได้ session token ฝั่งเซิร์ฟเวอร์
- หน้าโมดูลอ่าน token เดียวกันจาก browser storage แล้วเรียก `aceCentralValidateSession(token, moduleId)`
- ฟังก์ชันฝั่งเซิร์ฟเวอร์ของโมดูลต้องเรียก `aceCentralRequireModule_(token, moduleId)` ก่อนอ่าน/เขียนข้อมูลทุกครั้ง
- สิทธิ์ Admin ต่อโมดูลกำหนดในหน้า "สิทธิ์ผู้ดูแล" เดิม ด้วย VIEW key: `modTiktok`, `modAttendance`, `modLive`, `modTracking`
- Admin ที่ไม่ได้ตั้งสิทธิ์แบบกำหนดเองจะเข้าได้ทุกโมดูลที่พร้อมใช้งาน (เหมือนเมนูเดิม)
- สถานะโมดูล: `ready` ใช้งานจริงตามสิทธิ์, `beta` ย้ายแล้วแต่เปิดเฉพาะ Super Admin เพื่อทดสอบบน `/dev`, `planned` ยังไม่ย้าย (Super Admin เห็นหน้าชั่วคราว)

## วิธีย้ายระบบเข้ามาเป็นโมดูล

1. คัดลอก Code.gs ของระบบเดิมไปที่ `modules/<id>/<id>.gs` และ HTML ไปที่ `modules/<id>/`
2. ลบ `doGet` ของระบบเดิม และเปลี่ยนชื่อฟังก์ชันที่ชนกัน (ใส่ prefix ของโมดูล)
3. เปลี่ยน `SpreadsheetApp.openById(...)` / `getActiveSpreadsheet()` เป็น `aceCentralOpen_('<key>')`
4. เปลี่ยนระบบ login เดิมเป็น `AceCentral.ready(...)` ในหน้าเว็บ และ `aceCentralRequireModule_` ในเซิร์ฟเวอร์
5. เปลี่ยน `status` ของโมดูลใน `ACE_CENTRAL_MODULES_` เป็น `ready` หลังทดสอบบน `/dev`

## ลำดับการย้าย

1. ✅ Core: router, login กลาง, ทะเบียนสเปรดชีตและโมดูล
2. ✅ TikTok User Management (`modules/tiktok`, สถานะ `beta`) — `tiktok-vj-management` เลิกใช้ เพราะเป็นเวอร์ชันเก่าของระบบนี้
3. ✅ ACE Attendance (`modules/attendance`, สถานะ `beta`)
4. ✅ ACE LIVE MC (`modules/live`, สถานะ `beta`)
5. ACE Tracking (`ace-tracking-system`)
6. รวมบัญชี `Admin_Users` เข้าชีต `Admins` และปิดลิงก์ระบบเก่า

## โมดูล tiktok

- สร้างจาก `tiktok-user-management` ด้วย `python3 scripts/port/port_tiktok.py <โฟลเดอร์ repo เดิม> modules/tiktok` (รันซ้ำได้ถ้าระบบเดิมมีการแก้ไขก่อนปิด)
- ฟังก์ชันทั้งหมดใส่ prefix `tk` / `TK_`, ลบ `doGet` และ `checkLogin` (ไม่มีหน้า login แยก และไม่มีบัญชี admin/admin1234 เริ่มต้นอีก)
- หน้าเว็บเรียกเซิร์ฟเวอร์ผ่าน `tiktokCall(token, ชื่อฟังก์ชัน, args)` เท่านั้น ซึ่งตรวจ login กลางก่อนทุกครั้ง และใส่ชื่อผู้ใช้จาก session ลง log/การอัปโหลดแทนค่าที่ส่งมาจาก browser
- ข้อมูลยังอยู่ในสเปรดชีต `userMapping` เดิม (User_Mapping, Gift_Details, Game_Sessions, Game_Rounds, Logs)
- เมื่อทดสอบบน `/dev` ผ่านแล้ว เปลี่ยน `status` ของ `tiktok` ใน `core/central.gs` เป็น `ready` แล้วกำหนดสิทธิ์ `modTiktok` ให้ Admin ที่ต้องใช้

## โมดูล live

- สร้างจาก `ace-live-tracking-mc` ด้วย `python3 scripts/port/port_live.py <โฟลเดอร์ repo เดิม> modules/live` (ใช้ `scripts/port/portlib.py` ร่วมกัน)
- ลบหน้า login ของชีต `Admin_Users` ใช้ login กลางแทน และปุ่มออกจากระบบพากลับหน้าหลัก
- ชื่อผู้แก้ KPI / ผู้สร้างรายงาน Google Docs มาจาก session; การลบ KPI ตรวจ Role จาก session (เฉพาะ Super Admin ตามกติกาเดิม ซึ่งระบบเดิมไม่ได้ตรวจจริง)
- แก้ข้อผิดพลาดไวยากรณ์ในซอร์สเดิม (ขึ้นบรรทัดใหม่กลางข้อความในส่วนสร้าง Google Docs)
- ข้อมูลอยู่ในสเปรดชีต `tracking` เดิม

## โมดูล attendance

- สร้างจาก `ACE-ATD_PORTRAL` ด้วย `python3 scripts/port/port_attendance.py <โฟลเดอร์ repo เดิม> modules/attendance`
- ลบ login พนักงาน/แอดมินของระบบเดิม ใช้ login กลางแทน และแปลงสิทธิ์ดังนี้
  - Super Admin (ชีต `Admins`) → Super Admin ของระบบเวลาเข้างาน
  - Admin → Admin
  - VJ/MC → พนักงาน โดยจับคู่ Stage Name กับชีต `vj mc all` ของระบบเวลาเข้างาน (บัญชี Resigned / Locked เข้าไม่ได้เหมือนเดิม)
- การตรวจสิทธิ์ภายในของระบบเดิม (`isAuthorizedUser_`) ยังทำงานเหมือนเดิม แต่ใช้ session จาก login กลาง
- ต้องตั้ง Script Property `ACE_SHEET_ATTENDANCE_ROSTER` (ค่าเดียวกับ `SOURCE_SPREADSHEET_ID` ของโปรเจกต์เดิม) เพื่อให้ปุ่มซิงค์รายชื่อทำงาน
- หน้าจัดการบัญชี Admin_Users และรหัสผ่านพนักงานของระบบเดิมยังอยู่ จะย้าย/ปิดในขั้นรวมบัญชี
