# ACE Content Portal — เอกสารสรุประบบทั้งหมด (สำหรับพัฒนาเข้า titanentai.com)

> ตรวจจากโค้ดที่ใช้งานจริงบน /exec v92 (branch `claude/project-thread-imrosb`, commit 4d113e5) — 2026-12-20
> ขนาดโค้ด: ฝั่งเซิร์ฟเวอร์ 32 ไฟล์ ~13,000 บรรทัด (`src/server/*.gs`), ฝั่งหน้าเว็บ ~40 ไฟล์ (`src/client/*.html`)

---

## 1. ภาพรวม

ACE Content Portal คือระบบหลังบ้านของเอเจนซี VJ/MC ไลฟ์ TikTok ใช้ติดตามยอดเพชร (diamonds), KPI, การเข้างาน, ตารางกะ, ประกาศ, User Mapping (ผู้ชม/ผู้ส่งของขวัญ), การแข่ง PK และงาน HR/การเงิน (Ops Hub)

ผู้ใช้ 2 กลุ่ม:
| กลุ่ม | ล็อกอินด้วย | เห็นอะไร |
|---|---|---|
| VJ/MC | ชื่อการแสดง (Stage Name) + รหัสพนักงาน + PIN | ข้อมูลของตัวเอง: KPI, เป้ารายวัน, อันดับ, ตารางกะ, ลางาน, ประกาศ, สลิป/เอกสาร HR |
| Admin | Username + Password (+ 2FA) | ตามสิทธิ์ราย view key; `SUPER_ADMIN` เห็นทุกอย่าง + เครื่องมือระบบ |

กฎสำคัญ: VJ ที่ Employment Status ไม่ใช่ `Active` ล็อกอินไม่ได้ (ตรวจฝั่งเซิร์ฟเวอร์)

---

## 2. สถาปัตยกรรมปัจจุบัน

```
[Browser / Desktop app (Electron) / มือถือ]
        │  google.script.run (RPC)  — ทุกฟังก์ชันรับ sessionToken เป็นอาร์กิวเมนต์
        ▼
[Google Apps Script Web App]  code.gs (รวมจาก src/server)  +  index.html (SPA vanilla JS + Tailwind)
        │
        ├─ Google Sheets (ฐานข้อมูลหลัก, สเปรดชีตที่ bind อยู่)
        ├─ Script Properties (ค่าตั้งค่า JSON, คีย์ ACE_*)
        ├─ CacheService (เซสชัน, แคชการอ่านชีต 60–120 วิ, rate limit)
        ├─ Drive (รูปพื้นหลัง, avatar, ไฟล์สำรอง)
        ├─ MailApp (รายงานอีเมล, แจ้งเตือนล็อก, รีเซ็ตรหัส)
        └─ ภายนอก: Gemini API (ผู้ช่วย AI), TikTok/unavatar (รูปโปรไฟล์), BeetGames (รูปของขวัญ), LINE token (แจ้งเตือน)
```

ข้อจำกัดของ GAS ที่ควรแก้เมื่อย้ายระบบ: ไม่มี IP จริงของผู้ใช้ (IP lock ทำฝั่งเซิร์ฟเวอร์ไม่ได้), Sheets ช้า/ไม่มี transaction, quota เวลาประมวลผล 6 นาที, ไฟล์โปรเจกต์ใหญ่ (index.html ~1.9 MB)

---

## 3. โมเดลข้อมูล (ชีต → ตารางที่แนะนำ)

### 3.1 ข้อมูลหลัก
| ชีตปัจจุบัน | หน้าที่ | คอลัมน์สำคัญ | ตารางแนะนำ |
|---|---|---|---|
| `vj mc all` | ทะเบียน VJ/MC + PIN | Name, Stage Name, Team, Role, Shift, ID TikTok, Employment Status, Employee ID, PIN (เก็บเป็นข้อความธรรมดา) | `vj` (hash PIN!) |
| ชีตรายเดือน (ชื่อ = เดือน) | ยอดเพชรรายวัน/รายเดือน | A=Team, E=Stage Name, F=ยอดเพชรเดือน, คอลัมน์ถัดไป=รายวัน; ข้ามแถว total/รวม/target | `diamond_daily (vj_id, date, diamonds)` |
| `KPI Targets` / `KPI_Targets` | เป้า KPI รายเดือน | Month, Stage/Team, Target | `kpi_target` |
| `Team Data` | ข้อมูลทีม | Team, หัวหน้า, สถานะ (ยุบทีม) | `team` |
| `Admins` | บัญชีแอดมิน | Username, Password, Name, Role | `admin_user` (hash + 2FA) |
| `Admin_Permissions` | สิทธิ์ราย view | Username, view keys | `admin_permission` |
| `Access_Control` | บล็อกบัญชี/IP | User, Status, Reason | `access_rule` |
| `User_Login_Tracking` / `ACE_Login_Tracking` | ล็อกการเข้าใช้ + ล็อกอัตโนมัติเมื่อหายนาน | User, Last Login, Status (ACTIVE / AUTO_BLOCKED / MANUAL_BLOCKED / SCHEDULED_OFF / TEAM_DISABLED) | `login_tracking` |
| `Logs` | ล็อกกิจกรรม | Time, User, Action, Detail | `activity_log` |
| `Audit_Log` | ล็อกการแก้ไขสำคัญของแอดมิน | Time, Actor, Action, Target, Before/After | `audit_log` |
| `System_Errors` | error ฝั่ง client/server | Time, Source, Message, Stack | `system_error` |

### 3.2 ฟีเจอร์
| ชีต | ใช้กับ |
|---|---|
| `Attendance` / `Attendance_Data` (+ชีตภายนอก) | เวลาเข้า–ออกงาน, แก้ไขรายบุคคล/อัปโหลดเป็นชุด |
| `Leave_Requests` | ลางาน/สลับกะ (VJ ยื่น → แอดมินอนุมัติ) |
| `Shift_Calendar` | ตารางกะ/วันหยุดรายวัน |
| `Calendar_Events` | กิจกรรมในปฏิทิน |
| `Announcements`, `Announcement_Reads` | ประกาศ + การยืนยันอ่าน |
| `User_Mapping`, `User_Mapping_History`, `User_Mapping_Avatars` | ผูก TikTok ผู้ชม/ผู้ส่งของขวัญ กับ VJ |
| `Gift_Details` | รายการของขวัญ (เชื่อม User Mapping + รูปของขวัญ) |
| `Goals` | เป้าหมายส่วนตัว/ทีม |
| `VJ_Profiles`, `Team_Status` | โปรไฟล์ VJ, สถานะทีม |
| `Acount Sound` | บัญชีเสียง/อุปกรณ์ (รหัสซ่อน แสดงเมื่อมีสิทธิ์) |
| `Assistant_Chat_Log`, `Assistant_Usage_Log`, `Assistant_Feedback_Log` | ผู้ช่วย AI |
| `ACE_Live_Queue` | คิวไลฟ์รายสัปดาห์ |
| `ACE_Hub_Records`, `ACE_Hub_Actions`, `ACE_Hub_Notifications` | Ops Hub (คำขอ, HR, payroll, ทรัพย์สิน, ชุดยูนิฟอร์ม, รับสมัคร, งบประมาณ) |
| `System_Updates` | changelog/เวอร์ชัน |

### 3.3 ค่าตั้งค่า (Script Properties → ตาราง `setting(key, json)`)
`ACE_SESSION_POLICY_V1` (อายุเซสชันมือถือ/เดสก์ท็อป), `ACE_INACTIVE_BLOCK_POLICY_V1`, `ACE_LOGIN_TRACKING_SETTINGS_V2`, `ACE_2FA_POLICY_V1`, `ACE_2FA_V1_<user>`, `ACE_ADMIN_CUSTOM_ROLES_V1`, `ACE_ADMIN_ROLE_ASSIGNMENTS_V1`, `ACE_DAILY_TARGET_V1`, `ACE_PK_SEASON6_V1_*`, `ACE_HUB_ROLES_V1`, `ACE_SMART_KPI_FLAG_V1`, `ACE_WEB_ACCESS_V1`, `ACE_PORTAL_LOGIN_CONTENT_V1`, `ACE_RESOURCE_IDS_V1`, `ACE_BACKUP_SETTINGS_V1`, `ACE_EMAIL_REPORT_SETTINGS_V1`, `ACE_DAILY_ALERT_SETTINGS_V1`, `ACE_FILTER_EXCLUDE_RESIGNED`, `ACE_FILTER_EXCLUDE_DISSOLVED_TEAMS`
ความลับ (ย้ายไป secret manager): `ACE_ASSISTANT_GEMINI_API_KEY`, `ACE_LINE_CHANNEL_TOKEN`, `ACE_EULERSTREAM_API_KEY`

---

## 4. การยืนยันตัวตนและสิทธิ์

- **ล็อกอิน VJ** `verifyAndGetPersonalData(stageName, pin, month, ip, device, token, deviceType, employeeId)`: อ่านชีต VJ สด → ตรวจ PIN + Employee ID + สถานะ Active + login tracking → สร้าง token (hex 64 ตัว) เก็บใน cache `ACE_SESSION_<token>`
- **ล็อกอินแอดมิน**: ตรวจ `Admins` → 2FA (TOTP + backup codes) ถ้านโยบายบังคับ
- **Rate limit**: ผิด 8 ครั้ง ล็อก 15 นาที (คีย์ = SHA-256 ของ type|user)
- **เซสชัน**: อายุแยกมือถือ/เดสก์ท็อป ตั้งได้; `touchSession` ต่ออายุ; ดู/เพิกถอนเซสชันทุกอุปกรณ์ได้ (`getMySessions`, `revokeUserSessionsForAdmin`)
- **Guard ฝั่งเซิร์ฟเวอร์**: `requireSession_` → `requireAdminView_(token, ip, viewKey)` → `requireAdminSubview_` → `requireSuperAdminSession_`
- **Role**: `SUPER_ADMIN`, `ADMIN`, Custom role (ชุด view key), Hub roles: HR / FINANCE / TEAM_LEAD / RECRUITER / ASSET
- **Login tracking**: VJ ไม่เข้าระบบเกิน N วัน → AUTO_BLOCKED; แอดมินบล็อกเอง/ตั้งวันหยุด/ปิดทั้งทีมได้; ส่งอีเมลเตือนก่อนล็อก
- **Desktop gate**: เบราว์เซอร์บนคอมถูกบังคับให้ใช้แอปเดสก์ท็อป (มือถือใช้ได้), มี passcode `?web=` และสวิตช์ปิด gate สำหรับ Super Admin
- **Watermark**: ลายน้ำทแยง (โลโก้ + user id · employee id) เมื่อล็อกอิน

---

## 5. โมดูลและ API ฝั่งเซิร์ฟเวอร์

> ทุกฟังก์ชันรับ `sessionToken` (และมักรับ `ipAddress`) แล้วคืน `{success, message?, ...data}` — แปลงเป็น REST ได้ตรง ๆ เช่น `POST /api/leave-requests`

| โมดูล (ไฟล์) | ฟังก์ชันสาธารณะ |
|---|---|
| Entry / Web access (00) | `doGet`, `aceGetDeploymentMode`, `getWebAccessSettings`, `saveWebAccessSettings`, `translatePortalUiBatch` |
| เวอร์ชัน (01) | `getSystemVersionInfo`, `saveSystemVersionInfo` |
| เซสชัน, ล็อก, login tracking (02) | `get/saveDataFilterSettingsForAdmin`, `getAccountSoundAccounts`, `saveAccountSoundAccount`, `revealAccountSoundPassword`, `get/saveLoginTrackingPolicyForAdmin`, `getLoginTrackingForAdmin`, `unblockLoginTrackingAccount`, `saveLoginTrackingSettingsForAdmin`, `saveLoginTrackingTeamRule`, `setLoginTrackingAccountRule`, `get/saveSessionPolicyForAdmin`, `endSession`, `touchSession`, `recordModuleUsage`, `recordUserActivity`, `recordInterfaceActivity`, `cleanupSystemLogs`, `getSystemLogsForAdmin` |
| Access control (03) | `updateAccessRule`, `updateAccessRulesBatch` |
| ผู้ใช้/สิทธิ์/หน้า login (04) | `getTeamProfileManagementData`, `updateTeamProfileData`, `validatePortalSession`, `getAdminPermissionSettings`, `createAdminPortalAccount`, `saveAdminPermissionSettings`, `saveAceCustomRole`, `deleteAceCustomRole`, `getPortalLoginContent`, `getPortalLoginBackgroundImage`, `save/clearPortalBackgroundImageForAdmin`, `get/savePortalContentForAdmin`, `createPortalShareLink`, `getPortalSharePreview`, `recordPortalShareOpen`, `getLoginBootstrapData` |
| ประกาศ (05) | `createAnnouncement`, `recordAnnouncementRead` |
| ข้อมูลหลัก (06) | `getAdminOperationalReportData` (+ helper `getAllMonthData_`, `getKPIMap_`) |
| KPI เทียบ / AI / TikTok (07) | `getKpiComparisonData`, `getAssistantHistoricalData`, `askAssistantWithGemini`, `saveAssistantChatExchange`, `getAssistantChatLogs`, `recordAssistantUsage/Feedback`, `getAssistantUsageStats`, `set/removeAssistantGeminiApiKey`, `getTikTokVjDirectory`, `getTikTokVjProfileDetail`, `scanTikTokLiveBatch`, `getTikTokClipPreview` |
| เข้างาน (08) | `uploadBulkAttendance`, `saveSingleAttendanceRecord` |
| ล็อกอิน + แดชบอร์ด (09) | `verifyAndGetPersonalData`, `getAdminDashboardData`, `getAdminDashboardExtras`, `getAdminEmployeeHistoryData`, `getPasswordAccountPage`, `getPasswordAuditHistory`, `getVjPasswordForAdmin` |
| User Mapping / ของขวัญ (10) | `getUserMappingData`, `getUserMappingAvatarData`, `saveUserMappingRecord`, `deleteUserMappingRecord`, `getGiftDetailsData` |
| เครื่องมือระบบ (11) | `get/save/testSystemResource*`, `runAceNightlyBackup`, `get/saveBackupSettingsForAdmin`, `runBackupNowForAdmin`, `reportClientError`, `getSystemErrorsForAdmin`, `clearSystemErrorsForAdmin` |
| รายงานอีเมล (12) | `runAceScheduledReport`, `get/saveReportScheduleForAdmin`, `previewReportForAdmin`, `sendReportNowForAdmin` |
| ลางาน (13) | `getMyLeaveRequests`, `submitLeaveRequest`, `cancelLeaveRequest`, `getLeaveRequestsForAdmin`, `reviewLeaveRequest` |
| ส่งออกรายงาน (14) | `exportReportDocument` (Excel/PDF, rate limit) |
| โปรไฟล์/อันดับ/รีเซ็ตรหัส (15) | `getMyProfile`, `saveMyProfile`, `getMonthlyVjRanking`, `getShiftCalendar`, `requestPasswordReset`, `checkPasswordResetToken`, `completePasswordReset`, `runAceLockWarningEmails`, `getAccountsNearLockForAdmin` |
| แคช (16) | `onEdit`, `aceOnSpreadsheetChange`, `warmPortalCache` |
| แจ้งเตือน/สุขภาพระบบ (17) | `getMyNotifications`, `getSystemHealthForAdmin`, `repairSystemTriggersForAdmin` |
| ปฏิทิน (18) | `saveCalendarEvent`, `deleteCalendarEvent` |
| เซสชันผู้ใช้ (19) | `reportAceActivity`, `getAllActiveSessionsForAdmin`, `getMySessions`, `signOutMySession`, `getUserSessionsForAdmin`, `revokeUserSessionsForAdmin` |
| แจ้งเตือนรายวัน (20) | `runAceDailyAlerts`, `get/saveDailyAlertSettingsForAdmin`, `previewDailyAlertForAdmin`, `sendDailyAlertNowForAdmin` |
| เป้าหมาย (21) | `getGoals`, `saveGoal` |
| Audit (22) | `getAuditLogForAdmin` |
| 2FA (23) | `getMy2faStatus`, `start2faSetup`, `confirm2faSetup`, `disable2fa`, `regenerate2faBackupCodes`, `get2faOverviewForAdmin`, `reset2faForAdmin`, `set2faPolicyForAdmin` |
| สถิติการใช้ (24) | `getUsageStatsForAdmin` |
| เป้ารายวัน (25) | `getDailyTargetSettings`, `saveDailyTargetSettings` |
| PK Season (26) | `getPkSeason`, `savePkSeason` |
| ตารางกะ (27) | `saveShiftSchedule` |
| ประสิทธิภาพ (28) | `aceReportClientPerf`, `getPerformanceReportForAdmin`, `clearPerformanceStatsForAdmin` |
| Smart KPI (29) | `getSmartKpiAnalytics`, `setSmartKpiFeatureFlag` |
| คิวไลฟ์ (30) | `getLiveQueue`, `saveLiveQueue`, `replaceLiveQueue`, `setLiveQueueStatus`, `checkLiveQueueCompleteness`, `confirmLiveQueue`, `suggestLiveQueuePeople` |
| Ops Hub (31) | `getHubBootstrap`, `listHubRecords`, `getHubRecordHistory`, `saveHubRecord`, `actHubRecord`, `importHubPayLines`, `getHubNotifications`, `markHubNotificationsRead`, `getHubRoles`, `setHubRoles`, `getHubHealth` |

งานตั้งเวลา (cron): สำรองข้อมูลทุกคืน, รายงานอีเมล, แจ้งเตือนรายวัน, อีเมลเตือนก่อนล็อก, ล้างล็อกเก่า, trigger `aceOnSpreadsheetChange` ล้างแคชเมื่อชีตเปลี่ยน

---

## 6. หน้าจอ (view keys)

**แอดมิน**
- ภาพรวม: `overall`, `team`, `individual`, `vjRanking`, `mgmtReport`
- วิเคราะห์: `kpiCompare`, `kpiReport`, `smartKpi`, `staffReport`, `dailyReview`, `opSummary`, `tiktokLive`, `assistantSummary`, `pkSeason`, `legacyCompetition`
- งานประจำ: `shiftCalendar`, `liveQueue`, `attendance`, `leaveRequests`, `summary`
- คน/HR: `opsHub`, `employeeHistory`, `accountSound`, `userMap`, `password`
- ประกาศ: `annCreate`, `annStats`
- ระบบ: `accessControl`, `loginTracker`, `version`, `portalContent`, `logs`, `systemTools` (Errors, Backup, Email, Health, Performance, Sessions, 2FA, Audit)
- บัญชี: `myAccount`, `desktopInstall`, `versionCheck`, `install`, `theme`, `logout`

**VJ**: `perf` (KPI + คาดการณ์สิ้นเดือน + เหรียญ), `dailyTarget`, `ranking`, `pkSeason`, `assistantSummary`, `shifts`, `liveQueue`, `att`, `leave`, `profile`, `opsHub` (สลิป/เอกสาร HR), `userMap`, `ann`

UX: 3 ภาษา TH/EN/ZH (`scripts/i18n/ui-th-en-zh.tsv`), dark mode, bottom nav ปรับตามการใช้งาน, routing ด้วย hash (`#admin/overall`), PWA/แอปเดสก์ท็อป Electron

---

## 7. กฎธุรกิจสำคัญ

1. หน่วย KPI = เพชร (diamonds); pace คิดตามวันปฏิทิน (calendar-day) — ยอดคาดการณ์ = ยอดถึงวันนี้ ÷ วันที่ผ่านไป × วันในเดือน
2. เป้าไม่มี: เลือกโหมดได้ (N/A หรือค่า default 100,000 แบบเดิม) — Super Admin ตั้ง
3. เป้ารายวันขั้นต่ำ: แสดงแดง/เขียวต่อวัน
4. ตัวกรองข้อมูล: ตัด VJ ที่ลาออก / ทีมที่ยุบได้
5. User Mapping แยกตาม VJ+ทีม (ชื่อซ้ำต่างทีมได้)
6. ลางานที่อนุมัติ ถูกรวมเข้าข้อมูลเข้างานตอนอ่าน
7. Payroll ใน Ops Hub ยังไม่มีสูตร (รอกฎ HR จริง); กติกา PK S6 ยังไม่ได้รับของจริง

---

## 8. แนวทางพัฒนาเข้า titanentai.com

titanentai.com เป็นเว็บ Angular SPA (มีแอปมือถือ TITAN MCN บน App Store/Play Store) จึงแนะนำ:

| ชั้น | แนะนำ |
|---|---|
| Frontend | สร้างเป็น Angular feature module ต่อหน้าจอใน §6; ใช้ view key เดิมเป็น route + permission |
| Backend | REST/GraphQL API (Node/NestJS หรือที่ทีมใช้อยู่) แปลงฟังก์ชันใน §5 ทีละโมดูล |
| DB | PostgreSQL ตาม §3; ตารางเชิงเวลาเช่น `diamond_daily` ใส่ index (vj_id, date) |
| Auth | JWT/refresh token, bcrypt/argon2 สำหรับ PIN+รหัส, TOTP 2FA, IP จริงจาก reverse proxy (ทำ IP lock ได้จริง) |
| Jobs | cron/queue แทน GAS triggers |
| ไฟล์ | S3/R2 แทน Drive |

**ลำดับการย้ายที่แนะนำ**
1. ทะเบียน VJ + ทีม + แอดมิน + Auth/สิทธิ์
2. นำเข้ายอดเพชรรายเดือน (สคริปต์อ่านชีตเดือนเดิม → `diamond_daily`) + KPI Targets → แดชบอร์ด VJ/แอดมิน
3. เข้างาน, ลางาน, ตารางกะ, ประกาศ
4. User Mapping + Gift Details
5. Smart KPI, คิวไลฟ์, PK Season, Ops Hub
6. เครื่องมือระบบ (ล็อก, audit, backup, health) — บางส่วนใช้บริการของแพลตฟอร์มแทนได้

**ช่องโหว่/หนี้ทางเทคนิคที่ไม่ควรยกไปด้วย**
- PIN VJ เก็บแบบข้อความธรรมดา (เจ้าของเลือกไว้เพื่อให้แอดมินดูได้) → ระบบใหม่ควร hash และใช้ "รีเซ็ต" แทน "ดู"
- IP lock ใช้ IP ที่ client ส่งมา (ปลอมได้)
- การหาคอลัมน์ชีตด้วยชื่อหัวหลายแบบ (`STGE NAME`/`STAGE NAME`/ไทย) → ใช้ schema ตายตัว
- ฟังก์ชันใหญ่ไฟล์เดียว, แคช 60–120 วิทำข้อมูลช้ากว่าจริง

---

## 9. ที่มา
- Repo: `ameen2547/ACE_Portarl` — โค้ดต้นฉบับใน `src/server`, `src/client`; เอกสารเพิ่มเติมใน `docs/` (PROJECT_GUIDE, FEATURES_2026_12_TH, ACE_OPS_HUB_V21_PHASE0_AUDIT_TH)
