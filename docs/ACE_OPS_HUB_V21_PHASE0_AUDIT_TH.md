# ACE Operations Hub V2.1 · PHASE 0 Audit + Phase 1 (Smart KPI)

เอกสารนี้ตอบหัวข้อ 19, 20 และ 25 ของ Master Prompt ตรวจจาก source code ใน repo `ACE_Portarl` สาขา `main` (commit `e39c7a9`, 2026-12-20) อ่านจากโค้ดเท่านั้น ยังไม่ได้เปิด Google Sheets จริง ชื่อชีตและ header ด้านล่างจึงเป็น "ชื่อที่โค้ดคาดหวัง" ซึ่งต้องให้เจ้าของระบบยืนยันกับไฟล์จริง

---

## 1. Existing System Audit

### 1.1 สถาปัตยกรรมปัจจุบัน

```
Google Sheets (Spreadsheet ที่ bind กับ Apps Script)
   │  อ่านผ่าน getCachedSheetValues_ (CacheService, TTL ≤ 120 วิ)
   ▼
code.gs  ← build จาก src/server/*.gs (30 ไฟล์, ~11,900 บรรทัด)
   │  google.script.run (RPC + session token ใน CacheService)
   ▼
index.html ← build จาก src/client/*.html (38 ไฟล์, ~21,000 บรรทัด, Tailwind static + vanilla JS)
   │
   ├─ Web App /exec (production, deployment เดิม ห้ามเปลี่ยน URL)
   ├─ /dev (ทดสอบ)
   └─ Desktop app (Electron wrapper, desktop/)
```

Deploy: `npm run build` → clasp push (scripts/*.ps1 หรือ GitHub Actions) → อัปเดต deployment เดิมเป็นเวอร์ชันใหม่ Rollback = ชี้ deployment กลับเวอร์ชันก่อนหน้า

### 1.2 ไฟล์ฝั่งเซิร์ฟเวอร์ (src/server)

| ไฟล์ | บรรทัด | ฟังก์ชัน | หน้าที่หลัก |
|---|---:|---:|---|
| 00-entry.gs | 148 | 7 | doGet, include, bootstrap |
| 01-system-version.gs | 93 | 4 | เวอร์ชันระบบ |
| 02-helpers-sessions-login.gs | 1311 | 82 | helper, session, login tracking, writeLog_, trigger ล้าง log |
| 03-access-control.gs | 239 | 11 | ล็อก ID/IP, รายชื่อเดือน, KPI map |
| 04-users-permissions-portal.gs | 872 | 43 | สิทธิ์แอดมิน (view/subview/team/VJ scope), portal content |
| 05-announcements.gs | 282 | 7 | ประกาศ |
| 06-core-data.gs | 363 | 4 | **getAllMonthData_** (ยอดรายวัน/รายเดือน), รายงาน OP |
| 07-kpi-compare-assistant-tiktok.gs | 791 | 21 | เทียบ KPI, ผู้ช่วย AI (Gemini), TikTok directory |
| 08-attendance.gs | 494 | 14 | Attendance (ไฟล์แยก ID `1xiQ…`) |
| 09-login-dashboards.gs | 1029 | 16 | login VJ/แอดมิน, dashboard, รหัสผ่าน |
| 10-user-mapping-gifts.gs | 1291 | 28 | User Mapping, ของขวัญ, trigger archive รายวัน |
| 11-system-tools.gs | 529 | 37 | backup, System_Errors, ตั้ง trigger |
| 12-email-report.gs | 436 | 28 | รายงานอีเมล |
| 13-leave-requests.gs | 333 | 20 | ลา/สลับกะ, aceSafeEndpoint_ |
| 14-report-export.gs | 177 | 9 | export |
| 15-team-community.gs | 657 | 38 | โปรไฟล์, Shift_Calendar, aceRequireAnySession_ |
| 16-data-cache.gs | 491 | 32 | cache ชีต, Script Properties memo |
| 17–24 | — | — | แจ้งเตือน/health, ปฏิทิน, sessions, daily alerts, goals, audit log, 2FA, usage |
| 25-daily-target.gs | 74 | 5 | ยอดขั้นต่ำรายวัน |
| 26-pk-season.gs | 190 | 13 | PK ACE STAR LEGACY S6 |
| 27-shift-editor.gs | 105 | 4 | จัดตารางกะ |
| 28-performance.gs | 178 | 10 | Performance metrics |
| **29-smart-kpi.gs (ใหม่)** | 334 | 12 | Smart KPI & Predictive Analytics |

### 1.3 Sheets ที่โค้ดอ้างถึง (ต้องยืนยันกับไฟล์จริง)

| ชีต | ใช้โดย | Header ที่โค้ดคาดหวัง |
|---|---|---|
| ชีตรายเดือน (`DECEMBER 2026`, `ธันวาคม 2569`, `2026-12` ฯลฯ) | getAllMonthData_ | A=Team, B=Shift, C=วันทำงาน, D=วันลา, E=Stage Name, F=Monthly, G..AK = วันที่ 1–31 |
| `vj mc all` | roster, login | Name, Stage Name, Team, Role, …, Shift, ID TikTok, PIN, Employment Status, Employee ID |
| `KPI_Targets` | getKPIMap_ | VJ/Name, Target, Month |
| `Admins`, `Admin_Permissions` | login/สิทธิ์ | Name, PIN, Role, Employee ID |
| `Access_Control`, `User_Login_Tracking`, `ACE_Login_Tracking` | ความปลอดภัย | — |
| `Announcements`, `Announcement_Reads`, `System_Updates` | ประกาศ/เวอร์ชัน | — |
| `Attendance_Logs`, `Attendance_Data`, `Attendance`, `Shift_Settings` | เวลาเข้างาน | (ไฟล์ Attendance แยก) |
| `Leave_Requests`, `Shift_Calendar`, `Calendar_Events`, `VJ_Profiles`, `Goals`, `Team_Status`, `Team Data` | ฟีเจอร์ทีม | สร้างอัตโนมัติเมื่อยังไม่มี |
| `User_Mapping`, `User_Mapping_History`, `User_Mapping_Avatars`, `Gift_Details` | User Mapping | — |
| `Logs`, `Audit_Log`, `System_Errors` | log | — |
| `Assistant_Usage_Log`, `Assistant_Feedback_Log`, `Assistant_Chat_Log` | ผู้ช่วย AI | — |
| `Acount Sound` (สะกดตามเดิม), `OP_Team_Config`, `ACEB_Export_Metadata` | อื่นๆ | — |

ไม่พบสูตร (formula) ที่โค้ดเขียนลงชีต ยอดคำนวณใน JS ทั้งหมด สูตรที่อยู่ในชีตจริง (ถ้ามี) ต้องให้เจ้าของส่งตัวอย่าง

### 1.4 Triggers

| Handler | เวลา | ตั้งโดย |
|---|---|---|
| cleanupSystemLogs | ทุกวัน 03:00 | 02-helpers |
| archiveUserMappingDailySnapshotJob_ | ทุกวัน 01:00 | 10-user-mapping |
| runAceNightlyBackup / รายงานอีเมล / daily alerts | ตามตั้งค่า | 11-system-tools (aceSyncDailyTrigger_ ลบก่อนสร้าง กันซ้ำ) |
| lock warning | 09:00 | 11-system-tools |

Smart KPI **ไม่เพิ่ม trigger**

### 1.5 Script Properties หลัก

`ACE_SESSION_POLICY_V1`, `ACE_LOGIN_TRACKING_SETTINGS_V2`, `ACE_RESOURCE_IDS_V1`, `ACE_DAILY_TARGET_V1`, `ACE_PK_SEASON6_V1_*`, `ACE_2FA_*`, `ACE_WEB_ACCESS_V1`, `ACE_ASSISTANT_GEMINI_API_KEY`, `ACE_LINE_CHANNEL_TOKEN` ฯลฯ (รวม ~70 key) ใหม่: `ACE_SMART_KPI_FLAG_V1`

### 1.6 Permissions

- VJ: session ประเภท VJ เห็นข้อมูลตัวเอง เข้าได้เฉพาะ Employment Status = Active
- ADMIN: role `SUPER_ADMIN` หรือ `ADMIN` + policy (allowedViews / allowedSubViews / allowedTeams / allowedVjs) ผ่าน `requireAdminView_`, `adminTeamAllowed_`, `adminVjAllowed_`
- 2FA สำหรับแอดมิน, IP lock บังคับฝั่ง server ไม่ได้จริง (GAS ไม่รู้ IP จริง)

### 1.7 ระบบเรียกเก็บค่าสมาชิก

ค้นคำว่า subscription / membership / billing / checkout / payment ทั้ง repo **ไม่พบ** ระบบขายแพ็กเกจ (คำว่า checkout ที่พบคือเวลาออกงานใน Attendance) จึงไม่มีอะไรต้องถอด

### 1.8 สถานะ Test baseline (ก่อนแก้)

`npm test` บน main: 139 tests, ผ่าน 136, ไม่ผ่าน 3 (มีอยู่ก่อนแล้ว ไม่เกี่ยวกับงานนี้)
1. build.test #12: build ใส่โลโก้ SVG ลง index.html แต่ test เทียบกับไฟล์ดิบ
2. data-speed #37: test เรียก `window` ใน vm ที่ไม่มี window
3. user-mapping #124: mock ไม่มี `Utilities.DigestAlgorithm.SHA_256`

หลังเพิ่ม Smart KPI: 145 tests, ผ่าน 142, ไม่ผ่าน 3 ตัวเดิม (เพิ่ม 6 test ใหม่ ผ่านทั้งหมด)

---

## 2. Feature Gap Matrix

| หัวข้อ Master Prompt | สถานะ | ของเดิมที่ใช้ได้ | หมายเหตุ |
|---|---|---|---|
| 2 Centralized Dashboard | Extend | overall/team/individual, mgmtReport | Smart KPI ผู้บริหาร (ทำแล้ว) |
| 3 People Management | Extend | vj mc all, VJ_Profiles, employeeHistory | ต้องมี master ห้อง/ช่อง LIVE |
| 4 MC Scheduling & Queue | Extend | Shift_Calendar, shift editor | ขาด MC queue, conflict detection |
| 5 TikTok LIVE Data | Extend | TikTok directory/snapshot, User Mapping | ใช้เฉพาะช่องของ ACE เอง (PDPA/ToS) |
| 6 KPI, Leaderboard, Missions | Extend | KPI_Targets, vjRanking, daily target, goals | missions ใช้ daily target activities |
| 7 Attendance & Queue Confirm | Extend | Attendance_Logs, leave | ขาด queue confirmation |
| 8 HR | Extend | employeeHistory, leave | ขาดสัญญา/เอกสาร |
| 9 Workflow & Approval | New (บางส่วน Extend) | Leave_Requests มี approve | ต้องทำ engine กลาง |
| 10 Payroll/Commission/Bonus | New | — | **ต้องได้สูตรจริงจาก HR/Finance ก่อน** |
| 11 Recruitment | New | — | P2 |
| 12 Asset/Uniform/Procurement | New | — | P2 |
| 13 PK & Event | Existing | PK S5/S6 | ขาดกติกาจริง S6 |
| 14 AI Assistant | Existing/Extend | Gemini assistant (redact ข้อมูล) | ต้องมี human review |
| 15 Notification Center | Existing/Extend | annStats, LINE token, daily alerts | — |
| 16 Roles & Security | Existing | RBAC + 2FA + audit log | — |
| 17 UI/UX | Existing | menu groups, mobile redesign, dark mode | — |
| 18 DB/API/Performance | Existing | cache, perf monitor | — |
| **21 Smart KPI & Predictive** | **New → ทำแล้วใน PR นี้** | getAllMonthData_ + KPI_Targets | ดูหัวข้อ 5 |
| Subscription/SaaS | Not Applicable | — | ไม่มีในโค้ด |

---

## 3. Business Rules / ข้อมูลที่ยังขาด (ต้องให้เจ้าของยืนยัน)

1. ~~หน่วยยอด~~ ยืนยันแล้ว: เพชร · มีคอลัมน์ coins/รายได้บาทแยกหรือไม่
2. ~~วันทำงาน~~ ยืนยันแล้ว: นับตามปฏิทิน · Smart KPI ใช้ "วันตามปฏิทิน" เป็นตัวหาร (rule `calendar-day pace`) ถ้าบริษัทนับเฉพาะวันทำงานตาม roster ต้องบอกกฎ (วันหยุดประจำสัปดาห์, วันลา)
3. **Cutoff ข้ามคืน**: ยอดหลังเที่ยงคืนนับเป็นวันไหน (ตอนนี้ใช้วันตามคอลัมน์ในชีต)
4. ~~Target default~~ ยืนยันแล้ว (2026-12-20): ให้เลือกได้ Super Admin เลือกในหน้า Smart KPI ว่า VJ ไม่มีเป้า = N/A หรือ 100,000 แบบหน้าเดิม
5. คอลัมน์ C/D (วันทำงาน/วันลา) ในชีตรายเดือนใครกรอกและอัปเดตเมื่อไร
6. กฎ Bonus / Commission / Payroll, กติกา PK S6, กฎ MC Queue และ Shift
7. Header จริงของไฟล์ Attendance (ID `1xiQ…`)
8. เกณฑ์ความเสี่ยงที่องค์กรต้องการ (ปัจจุบันใช้ค่าเริ่มต้นในหัวข้อ 5.3)

---

## 4. แผน Development Phases

| Phase | สถานะ | ขอบเขต |
|---|---|---|
| 0 | ✅ เอกสารนี้ | Audit, gap, mapping, แผน |
| 1 (P0) | 🟡 ส่วน Smart KPI เสร็จใน PR นี้ | Smart KPI, Forecast, Risk, Productivity, Contribution, Trend, Missing data, Data parity, Executive · ที่เหลือ: Master data ห้อง/ช่อง, Import |
| 2 (P0) | รอ | MC/VJ Scheduling, Conflict, Queue Confirmation, Attendance integration (ต่อ Smart KPI ให้ใช้วันทำงานจริง) |
| 3 (P1) | รอ | Workflow/Approval engine, HR, Notification |
| 4 (P1) | รอกฎจริง | Payroll prep, Bonus, Payslip |
| 5 (P2) | รอ | PK, Recruitment, Asset, Uniform, Procurement |
| 6 (P2) | รอ | AI automation, PWA, System health |

---

## 5. Phase 1 · Smart KPI & Predictive Analytics (ส่งมอบใน PR นี้)

### 5.1 ไฟล์ใหม่ / ไฟล์ที่แก้

| ไฟล์ | ประเภท | ผลกระทบ |
|---|---|---|
| `src/server/29-smart-kpi.gs` | ใหม่ | RPC 2 ตัว + engine คำนวณ (pure function) |
| `src/client/39-smart-kpi.js.html` | ใหม่ | หน้าต่าง Smart KPI 9 แท็บ + CSS ของตัวเอง |
| `tests/smart-kpi.test.js` | ใหม่ | 6 test |
| `src/client/39-y-menu-groups.js.html` | แก้ 1 คำ | เพิ่ม key `smartKpi` ในกลุ่มเมนู "ยอดและ KPI" |
| `src/client/39-z-adaptive-nav.js.html` | แก้ 1 คำ | ไอคอน/ชื่อสั้น `smartKpi` สำหรับแถบล่างมือถือ |
| `code.gs`, `index.html` | build output | สร้างจาก `npm run build` |

ไม่มีการแก้ฟังก์ชันเดิม เชื่อมเมนูด้วย wrapper (`switchAdminTab`, `getAceMoreMenuItems`, `renderAceSidebar`) แบบเดียวกับโมดูลเดิม ถ้าลบ 2 ไฟล์ใหม่ออก ระบบกลับเป็นแบบเดิมทันที

### 5.2 RPC

| ฟังก์ชัน | สิทธิ์ | ผล |
|---|---|---|
| `getSmartKpiAnalytics(month, token, ip)` | แอดมิน: Super Admin หรือมีสิทธิ์ view ใดใน smartKpi/overall/team/individual/kpiReport/staffReport · แอดมินจำกัดทีมเห็นเฉพาะทีม/VJ ที่มีสิทธิ์ | `{meta, result:{rows, teams, org, contribution, trend}, parity}` |
| `setSmartKpiFeatureFlag(enabled, token, ip, device)` | Super Admin | เปิด/ปิดโมดูล (Super Admin ยังเห็นได้ตอนปิด) เขียน log `SMART_KPI_FLAG` |

### 5.3 กฎการคำนวณ (rule version `smart-kpi-1.0`)

- **Business date** Asia/Bangkok · เดือนปัจจุบัน: วันปิดยอด = วันที่ 1 ถึงเมื่อวาน วันนี้เป็น partial (นับในยอดจริง แต่ไม่ใช้คำนวณอัตราเฉลี่ย)
- **Missing** = ช่องว่าง, `-`, N/A → null (ไม่ใช่ 0) · **True zero** = กรอกเลข 0
- **Target** = KPI_Targets ของเดือนนั้น ไม่มีหรือ ≤ 0 → N/A (ไม่หารศูนย์)
- Expected to date = Target × วันปิดยอด ÷ วันในเดือน
- Achievement = Actual ÷ Target · Pace = Actual ÷ Expected
- Required daily = (Target − Actual) ÷ วันที่เหลือ (รวมวันนี้)
- Forecast = Actual + อัตรา × วันอนาคต · Conservative = P25 รายวัน · Base = (เฉลี่ยทั้งเดือน + เฉลี่ย 7 วันล่าสุด) ÷ 2 · Optimistic = P75
- Risk: ถึงเป้า / ตามแผน (Pace ≥ 100% และ Base ≥ เป้า) / เฝ้าระวัง (Pace ≥ 85% หรือ Base ≥ 95%) / เสี่ยง (Pace ≥ 60% หรือ Base ≥ 75%) / วิกฤต
- Alert ยอด 0 ติดกัน ≥ 3 วันล่าสุด
- Productivity Score = 50% Achievement (cap 150%) + 30% percentile ค่าเฉลี่ยต่อวันที่มียอด + 20% ความสม่ำเสมอ
- Contribution: สัดส่วนทีม/คน + Top 20%
- Trend: เทียบเดือนก่อนช่วงวันเดียวกัน (MTD)
- Team/Org: รวมยอดจริง/เป้าเฉพาะคนที่มีเป้าเมื่อคิด % (denominator ชัดเจน)
- Data parity: เทียบคอลัมน์ Monthly กับผลรวมรายวัน รายงานอย่างเดียว
- ทุกหน้าแสดง scope, period, unit, source, rule version, snapshot time, provisional

### 5.4 วิธีติดตั้ง (Staging ก่อน)

1. `npm ci && npm run build && npm test`
2. push ไป /dev (`npm run gas:push:dev`) ทดสอบด้วยบัญชี Super Admin → เมนู "ยอดและ KPI" → 🧠 Smart KPI
3. ตรวจแท็บ "ตรวจข้อมูล" ว่ายอดตรงกับรายงานเดิม
4. เมื่อพร้อม อัปเดต **deployment เดิม** ของ /exec เป็นเวอร์ชันใหม่ (ห้ามสร้าง deployment ใหม่)

### 5.5 Migration / Rollback

- ไม่มี migration: ไม่สร้างชีต ไม่เขียนข้อมูล ไม่เพิ่ม trigger (Dry run = ไม่จำเป็น)
- ปิดฉุกเฉิน: Super Admin กดปุ่ม 🟢/⚪ ในหน้า Smart KPI (Feature Flag)
- Rollback: ชี้ /exec กลับเวอร์ชันก่อนหน้า หรือ revert PR

### 5.6 QA Test Cases

| # | กรณี | Expected | Actual | Status |
|---|---|---|---|---|
| 1 | ช่องว่าง/“-” ไม่ถูกนับเป็น 0, วันนี้ไม่ใช่วันปิดยอด | missing=[3,4], zero=[2], expected=400, pace=75% | ตรง | ✅ (automated) |
| 2 | ไม่มีเป้า / เป้า 0 | N/A ไม่หารศูนย์ ไม่ใช้ 100,000 | ตรง | ✅ |
| 3 | ระดับความเสี่ยง, 0 ติดกัน, Pareto | ontrack / critical / streak 3 | ตรง | ✅ |
| 4 | ชื่อชีต EN / ไทย พ.ศ. / ตัวเลข | แปลงเป็นปี ค.ศ. ถูก | ตรง | ✅ |
| 5 | RPC: แอดมินได้ meta + trend, token ผิดถูกปฏิเสธ, ไม่สร้างชีต, flag เฉพาะ Super Admin | ตามนั้น | ตรง | ✅ |
| 6 | เมนูเชื่อมครบ | มี openAceSmartKpi + smartKpi | ตรง | ✅ |
| 7 | Render 9 แท็บใน Chromium (ข้อมูลจำลอง 30 คน) | ไม่มี JS error | ไม่มี error | ✅ (manual) |
| 8 | UAT กับข้อมูลจริงบน /dev | ยอดตรงรายงานเดิม | — | ⏳ รอเจ้าของ |

### 5.7 Security checklist

- [x] ทุก RPC ตรวจ session + role ฝั่ง server
- [x] แอดมินจำกัดทีมเห็นเฉพาะทีม/VJ ที่มีสิทธิ์
- [x] VJ เรียกไม่ได้
- [x] ไม่ส่ง PIN/เบอร์/ข้อมูลส่วนตัวออกไป (ส่งแค่ชื่อในวงการ, ทีม, ยอด)
- [x] HTML escape ทุกค่าที่มาจากชีต
- [x] CSV กัน formula injection
- [x] เปลี่ยน flag เขียน log

**ยังไม่ประกาศ Production Ready** จนกว่าจะผ่าน UAT กับข้อมูลจริง (ข้อ 8)

---

## 6. Phase 2 · คิว LIVE MC/VJ + ยืนยันคิว (ส่งมอบใน PR เดียวกัน)

| ไฟล์ | ประเภท |
|---|---|
| `src/server/30-live-queue.gs` | ใหม่: RPC getLiveQueue, saveLiveQueue, replaceLiveQueue, setLiveQueueStatus, checkLiveQueueCompleteness, confirmLiveQueue, suggestLiveQueuePeople |
| `src/client/39-live-queue.js.html` | ใหม่: หน้าต่าง 🗓️ คิว LIVE (แอดมินจัดคิว / VJ ดูคิวตัวเอง) |
| `tests/live-queue.test.js` | ใหม่: 5 test |
| `39-y-menu-groups`, `39-z-adaptive-nav` | เพิ่ม key `liveQueue` |

- ชีตใหม่ `ACE_Live_Queue` สร้างเองเมื่อบันทึกคิวแรก (ไม่แก้ชีตเดิม) · 1 แถว = 1 คนใน 1 คิว
- สถานะ: DRAFT → PUBLISHED → WORKED → CONFIRMED → LOCKED (Super Admin) · ยกเลิกยืนยันต้องมีเหตุผล · LOCKED แก้ไม่ได้ · REPLACED / CANCELLED เก็บประวัติไว้
- ตรวจชนฝั่งเซิร์ฟเวอร์ใน LockService: คนเดียวกันซ้อนเวลา, ห้องเดียวกันมีตำแหน่งเดียวกันซ้อน (บันทึกได้ถ้ากดยืนยัน), ลาที่อนุมัติแล้ว, วันหยุดใน Shift_Calendar · ต่อกันพอดีไม่ชน · คิวข้ามเที่ยงคืนนับวันทำงานตามวันเริ่ม
- เสนอชื่อ: hard = ไม่ชน/ไม่ลา/ไม่หยุด · soft = ทีมเดียวกัน + ชั่วโมงคิว 7 วันน้อย · แสดงเหตุผลและคนที่ไม่ว่าง · ระบบไม่บันทึกเอง
- ยืนยันคิว: ตรวจยอดรายวัน (ชีตเดือน) + สแกนเข้างาน (Attendance) ถ้าขาดต้องใส่ Exception reason ไม่งั้นยืนยันเฉพาะที่ครบ · ทุกการกระทำเขียน log
- ยังไม่มี: drag & drop, copy/recurring schedule, ความจุห้อง > 1, กฎเวลาพัก (ต้องได้กฎจากเจ้าของ)

---

## 7. Phase 3–6 · 🏢 Operations Hub (PR เดียวกัน)

ไฟล์ใหม่: `src/server/31-ops-hub.gs`, `src/client/39-ops-hub.js.html`, `tests/ops-hub.test.js` (8 test) · ไฟล์เดิมแก้แค่ key เมนู `opsHub`

ชีตใหม่ (สร้างเมื่อเขียนครั้งแรก): `ACE_Hub_Records`, `ACE_Hub_Actions` (audit ทุกการกระทำ), `ACE_Hub_Notifications`
บทบาทเสริม (Super Admin ตั้งในแท็บ 👥 บทบาท, เก็บใน Script Property `ACE_HUB_ROLES_V1`): HR, FINANCE, TEAM_LEAD (แอดมินทุกคนตามทีม), RECRUITER, ASSET

| Phase | โมดูล | สิ่งที่ทำได้ |
|---|---|---|
| 3 | คำขอและอนุมัติ | OT, เบิกค่าใช้จ่าย, แก้เวลาเข้างาน, สลับคิว, แจ้งขาดคิว, ขอซื้อ, ทั่วไป · DRAFT→SUBMITTED→IN_REVIEW→APPROVED/REJECTED/RETURNED/CANCELLED · หลายขั้นตามบทบาท · เส้นทาง snapshot พร้อมเวอร์ชัน · กันอนุมัติตัวเอง, คนเดียวอนุมัติได้ขั้นเดียว, กัน stale edit (rev), inbox "รอฉันอนุมัติ" |
| 3 | เอกสาร HR | ใบเตือน/ความประพฤติ/สัญญา/หนังสือรับรอง · พนักงานรับทราบ/อุทธรณ์ · HR พิจารณา · รหัสตรวจสอบเอกสาร |
| 3 | แจ้งเตือน | ในแอป, ยังไม่อ่าน, อ่านทั้งหมด · ไม่ใส่ยอดเงินในข้อความ |
| 4 | เตรียมเงินเดือน | งวด OPEN→REVIEW (HR)→APPROVED (Finance คนละคน)→เผยแพร่สลิป→LOCKED · กรอก/นำเข้าจาก Excel (ข้ามแถวซ้ำ) · สรุปรายได้/หัก/สุทธิ · หน่วยบาทเก็บเป็นสตางค์ · พนักงานเห็นเฉพาะของตัวเองหลังเผยแพร่ · **ไม่มีสูตรคำนวณ: รอกฎจริงจาก HR/Finance** |
| 5 | รับสมัครงาน | pipeline สมัคร→คัดกรอง→ออดิชัน→สัมภาษณ์→เสนองาน→รับ/ไม่รับ (ต้องมีเหตุผล) · คะแนนหลายกรรมการ · ระยะเก็บข้อมูล 1 ปี |
| 5 | ทรัพย์สิน | ทะเบียน + รหัสไม่ซ้ำ · ยืม/คืน/ซ่อม/หาย/ปลด/ตรวจนับ · ประวัติ |
| 5 | ยูนิฟอร์ม | สต็อกตามไซซ์ · เบิก/คืน/แจ้งหาย/เพิ่ม/ตัดสต็อก · สต็อกไม่ติดลบ |
| 5 | งบประมาณ | วงเงิน/จองแล้ว/รออนุมัติ/คงเหลือ · คำขอซื้อที่เกินงบอนุมัติไม่ได้ |
| 6 | สถานะระบบ | จำนวนต่อโมดูล, คำขอค้าง > 3 วัน, งบใกล้หมด, ชุดหมด, ข้อมูลผู้สมัครหมดอายุ, ขนาดชีตใหม่ |

ยังไม่ทำ (ต้องการข้อมูล/การตัดสินใจจากเจ้าของ): สูตรเงินเดือน/ภาษี/ประกันสังคม, PDF สลิป, ส่งอีเมล/LINE จาก Hub, delegation, parallel approval, ผังองค์กร, ฟอร์มสมัครงานสาธารณะ (ต้องตัดสินเรื่องเปิดหน้าให้คนนอก)
