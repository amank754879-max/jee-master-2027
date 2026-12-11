# Phase 2 Engineering Audit, Setup & Executed Test Report

**Audit Date:** 11 December 2026 (Asia/Kolkata)
**Package Version:** 2.0.0

---

## 1. Phase 2 Audit Findings & Fixes Applied

| Audit Area | Bugs Identified in v1.0 | Fixes Implemented in v2.0 |
| :--- | :--- | :--- |
| **1. Adaptive Study Planner** | Static modulo chapter rotation ignored student mastery, difficulty flags, low accuracy, pending mistakes, overdue revisions, and `dailyTargetHours`. | Replaced with `computeAdaptiveChapterPool()`, `pickAdaptiveRevisionChapters()`, and `scaleBlocksToBudget()`: skips already mastered units (`Completed` + ≥80% mastery), prioritizes Difficult/low-accuracy/mistake-heavy units, pulls overdue/due revisions into daily revision slots, scales blocks to `dailyTargetHours` (2–12h), preserves daily question practice, tracks `manuallyEdited` flags, and adds an **Adaptive Refresh** button with overwrite confirmation. |
| **2. Supabase Cloud Sync & SQL** | (a) Frontend sent `camelCase` fields to `snake_case` Postgres columns; (b) `user_profiles` used `id text primary key default 'user_config'` (single-user collision); (c) `daily_plans` delete queried `id` instead of `date`; (d) no JWT expiry check or `refresh_token` flow; (e) one-way push only (no cloud-to-local download or LWW conflict resolution); (f) untouched local default chapters had `updatedAt = now()` beating cloud records; (g) no client-side `service_role` key rejection. | Built central `DataManager.toCloud()` / `fromCloud()` serializer across all 8 synced tables; changed `user_profiles` PK to `user_id uuid primary key`; added `on_conflict` per table and `date`-keyed delete for `daily_plans`; implemented `ensureValidSupabaseSession()` with automatic `refresh_token` flow; added full bidirectional Push + Pull with Last-Write-Wins conflict resolution; set untouched chapter defaults to `updatedAt: ''`; added `isServiceRoleKey()` client guard. |
| **3. Exam Schedule Logic** | Hardcoded 3:00 PM exam block on exam-window days and hardcoded 9:00 AM countdown; no configurable shift or confirmed/tentative toggle. | Added `targetExamShift` (`shift1` 09:00–12:00, `shift2` 15:00–18:00, `tbd` Not Yet Allotted) and `examDateConfirmed` (`false`/`true`) in Settings & Exam Timeline; shift-aware countdown; dedicated **Final Revision Day** anchored to `targetExamDate - 1`; light shift-specific exam-day schedule (never assumes 3 PM). |
| **4. Data Safety & Android ICU** | `Intl.DateTimeFormat('en-CA')` returned `MM/DD/YYYY` on minimal ICU builds; memory fallback didn't mirror to `localStorage` or hydrate `this.mem`; backup import only replaced all data. | Fixed `getTodayIST()` via deterministic UTC+05:30 math; added `localStorage` snapshot mirror & full `this.mem` hydration on fallback restore; upgraded backup import modal to offer **Safe Merge (Keep Existing)** or **Replace All** with schema validation and ID deduplication; stripped auth tokens from JSON exports. |
| **5. PWA Audit** | `manifest.json` lacked required `icons` for Android install; `sw.js` used `cache.addAll()` on cross-origin CDN URLs (risking install failure); SW registration ignored `localhost`. | Generated PNG icons (`icons/icon-192.png`, `icons/icon-512.png`, `icons/icon-maskable-512.png`); updated `manifest.json` with `id`, `scope`, and `icons`; upgraded `sw.js` to `v2.0.0` (safe shell pre-cache, `Promise.allSettled` CDN caching, Network-First HTML, Stale-While-Revalidate assets, Network-Only Supabase API, `SKIP_WAITING` update flow); enabled HTTPS + `localhost` registration. |

---

## 2. Executed Automated Test Results (Reproducible)

**Command Executed:**
```bash
node tests/run_audit_tests.mjs
```
**Environment:** Node.js v18.20.4 (extracting the live `<script>` directly from `index.html`, executing against a mock Supabase Auth + PostgREST server with two independent browser sessions — Device A & Device B).

| # | Suite | Test Case | Result |
| ---: | :--- | :--- | :--- |
| 1 | 1. Study Planner | Skips already mastered chapters (≥80% & Completed) in Phase 1 & prioritizes Difficult unit | **PASS** |
| 2 | 1. Study Planner | Pulls overdue scheduled revisions into daily revision slots | **PASS** |
| 3 | 1. Study Planner | Scales daily workload to `dailyTargetHours` (5h) & preserves daily question practice | **PASS** |
| 4 | 1. Study Planner | Marks manual edits (`manuallyEdited: true`) so user customizations are tracked & preserved | **PASS** |
| 5 | 2. Supabase Sync | Rejects `service_role` JWT in browser and allows `anon` key | **PASS** |
| 6 | 2. Supabase Sync | Serializes `camelCase` ↔ `snake_case` cleanly for all tables & conflict/delete keys | **PASS** |
| 7 | 2. Supabase Sync | Two-Device Offline Queue (deduped) → Expired JWT Auto-Refresh → Push → Device B Initial Cloud-to-Local Download → Device B Edit & `daily_plans` Delete → Device A Bidirectional Pull & LWW Conflict Resolution | **PASS** |
| 8 | 3. Exam Schedule | Supports configurable exam shift (`shift1`, `shift2`, `tbd`) & separate Final Revision Day without assuming 3 PM | **PASS** |
| 9 | 4. Data Safety | Persists across simulated browser refresh/restart, strips tokens on export, rejects invalid JSON, and performs Safe Merge without duplicates | **PASS** |
| 10 | 5. PWA & SQL Schema | Validates `manifest.json` + PNG icons on disk, `sw.js` v2.0.0 caching/update strategy, localhost+HTTPS registration, and `supabase_schema.sql` v2 fixes | **PASS** |

**Total:** **10 passed, 0 failed, 10 total.**
**Static UI/Regression Audit (`check_web_app.py --previous`):** **0 errors** (only expected optional `https://` Supabase `fetch` notices for Canvas preview).

---

## 3. Setup Instructions (Free-First Android PWA + Optional Supabase Cloud)

### A. Android PWA Deployment (Free)
1. Upload the extracted `jee_master_2027_package/` folder (`index.html`, `manifest.json`, `sw.js`, `icons/`) to GitHub Pages, Cloudflare Pages, Netlify, or Vercel (HTTPS required for Android install).
2. Open the deployed URL in Chrome on Android and tap **Install App / Add to Home screen**.
3. The app works 100% locally and offline using IndexedDB without any account.

### B. Optional Supabase Cloud Synchronization
1. Create a free project at https://supabase.com/.
2. Open **SQL Editor** and run `supabase_schema.sql` (v2.0). If upgrading from v1.0, drop the old `user_profiles` table first or migrate `user_id` to primary key.
3. Keep **Email/Password** enabled in **Authentication → Providers**.
4. Copy **Project URL** and **anon public key** from **Settings → API** (never paste `service_role`).
5. Sign in via the **Sync & Backup** tab inside JEE MASTER on any two devices to sync bidirectionally.

---

## 4. Known Limitations
- **Canvas Preview vs. Hosted PWA:** The single-file Canvas preview cannot load external `manifest.json`, `icons/`, or `sw.js`; deploy the ZIP contents to an HTTPS host for native Android PWA installation and offline CDN caching.
- **Simulated vs. Live Supabase Testing:** Two-device sync, token refresh, snake_case validation, and deletes were tested against an in-memory mock Supabase Auth/PostgREST server inside `tests/run_audit_tests.mjs`; live Supabase RLS enforcement should be smoke-tested once you run `supabase_schema.sql` on your own Supabase project.
- **Delete Propagation Across Offline Devices:** Record deletions are executed immediately on Supabase when online (or queued when offline), but if Device B already had a local copy of a record deleted on Device A, Device B retains its local copy unless tombstones are added or a fresh pull/replace is run.
- **Session 2 Dates Remain Tentative:** NTA's Revised Calendar lists 2–7 April 2027 as tentative; switch **Date Status** to **Confirmed (Admit Card)** and select your allotted **Shift 1 / Shift 2** in **Exam Timeline** once NTA releases your admit card.


## Final Question Practice Upgrade Report
- **Scope:** Upgraded only the **Question Practice** module (`renderPractice`) and offline Question Bank engine (`QuestionBankManager`). All other 9 modules, dashboard layout, dark theme, IndexedDB stores, and Supabase sync tables remain unchanged.
- **Total Offline Questions:** **54** (zero duplicate IDs):
  - **NCERT → JEE Main Progressive Bank (30):** Physics (10), Chemistry (10), Mathematics (10); Class 11 & 12 covered equally; all 5 levels (`NCERT Basic`: 6, `NCERT Exercise & Examples`: 6, `NCERT Exemplar`: 6, `Moderate`: 6, `JEE Main Level`: 6); includes `MCQ`, `MSQ` (multiple correct), and `Numerical`; clearly labeled `NCERT Based` (18) or `JEE Main Practice` (12).
  - **Actual JEE Main PYQ Bank (24):** Verified actual papers spanning **2021–2025** (`2025`: 5, `2024`: 11, `2023`: 3, `2022`: 3, `2021`: 2) across Physics (15), Chemistry (5), Mathematics (4) with exact exam date, shift, verified paper source URL, answer key, and step-by-step solutions. Zero fabricated PYQs.
- **Practice Modes & Solving Experience:** 7 Practice Modes (`Chapter`, `Subject`, `Mixed`, `NCERT`, `PYQ`, `Timed`, `Custom`) with configurable question count and difficulty; hidden answers until Check Answer; MCQ/MSQ/Numerical checking; Retry, Next/Prev, Mark for Review, Report a Question Error, and automatic per-question time tracking.
- **Smart Revision & Analytics:** Tracks total attempted, correct/incorrect, overall/subject/chapter accuracy, average time per question, weak chapters (<60%), low-accuracy topics, repeated mistakes (wrong ≥2×), and flagged review items with 1-click re-practice launch.
- **Import / Export:** Offline bulk JSON Question Pack importer with strict schema validation (rejects any `Actual JEE Main PYQ` missing `year` or `source`) + duplicate ID skipping + full JSON Pack exporter + `sample_question_pack_template.json` (schema v1.1).
- **Automated Verification (`node tests/run_audit_tests.mjs`):** **13 passed, 0 failed** (10 existing Phase 2 audit tests + 3 comprehensive Question Practice tests).

## Question Bank Quality Audit (54/54 Questions)
- **Mathematical & Conceptual Recalculation:** Independently verified all 54 questions (38 quantitative recalculations in Python + 16 conceptual/qualitative checks). Zero mathematical errors found.
- **Finding 1 — `PYQ-2022-MAT-01` Ambiguous Numeric-Index Representation:** Confirmed `options: ['1','2','3','5']` with `answer: '3'` (0-based index pointing to Option `(D)` = `'5'`, matching `(3^10 - 2^10) % 6 = 5`). Added explicit `answerOption` (`'D'`) and `answerText` (`'5'`) normalization across all MCQs/MSQs, clarified the explanation to state Option `(D)`, and added strict index-to-text consistency checks in `QuestionBankManager.validateQuestion()`.
- **Finding 2 — 2025 Shift Misattribution Fixed:** Direct source verification on CollegeDekho's 23 Jan 2025 archive confirmed `PYQ-2025-PHY-01` & `02` are **Shift 1** while `PYQ-2025-PHY-03`, `04`, & `05` are **Shift 2**. Updated their `shift` and `source` fields accurately and labeled them transparently as `Memory-Based Paper Key`.
- **Finding 3 — NCERT→JEE MCQ Option-A Bias Fixed:** All 10 NCERT→JEE MCQs previously placed the correct answer at Option A (`index 0`). Redistributed options cleanly across A (2), B (3), C (3), and D (2) while keeping all 13 PYQ MCQs in their original verified NTA option order.
- **Automated Regression Suite (`node tests/run_audit_tests.mjs`):** **14 passed, 0 failed** (including Suite 7 covering all 54 questions and every audit fix).

---

## Complete PCM Question Bank Build (54/54 Chapters, 8 Combinable Filters & Bulk JSON Packs)

### What Was Upgraded
- **100% Syllabus Coverage (54/54 NTA 2027 Paper 1 Units):** Expanded the built-in offline seed in `index.html` from 54 to **68 verified questions** (covering all 14 previously uncovered units across Physics, Chemistry, and Mathematics) so every single chapter has questions out-of-the-box (`0` missing chapters).
- **Bulk JSON Question Packs (`question_packs/`):** Added 4 modular offline-importable packs + JSON Schema v1.2 (`question_pack_schema.json`) + `IMPORT_INSTRUCTIONS.md`:
  - `pack_physics_ncert_all20.json` — 40 NCERT-based questions (2 per unit across `PHY-01`..`PHY-20`)
  - `pack_chemistry_ncert_all20.json` — 40 NCERT-based questions (2 per unit across `CHM-01`..`CHM-20`)
  - `pack_mathematics_ncert_all14.json` — 28 NCERT-based questions (2 per unit across `MAT-01`..`MAT-14`)
  - `pack_pyq_verified_2021_2025.json` — 24 verified Actual JEE Main PYQs (19 `Verified Official Paper` + 5 `Memory-Based Verified`; automatically deduplicated if already built-in)
  - **Combined Offline Bank (Built-In + All 4 Packs):** **176 unique verified questions** (152 NCERT-based + 24 verified PYQs), minimum 3 questions per chapter across all 54 units.
- **Standardized Difficulty & Transparent Origin/Provenance:** Every question carries standardized `Easy` / `Medium` / `Hard` difficulty (separate from `sourceLevel`), explicit `origin` (`NCERT Example`, `NCERT Exercise`, `NCERT Exemplar`, `NCERT-Based Original Practice`, `JEE Main Practice`, `Actual JEE Main PYQ`), and `verificationStatus` (`Original Verified`, `Verified Official Paper`, or `Memory-Based Verified`).
- **All 8 Combinable Filters (A–H) + Shift + Clear All Filters:** Subject, Class (11/12), Chapter, Question Source, Difficulty (`Easy`/`Medium`/`Hard`), Year (`2017`–`2026`), Question Type (`MCQ`/`MSQ`/`Numerical`), and Practice Status (`Unattempted`/`Correct`/`Incorrect`/`Marked for Review`) with live matching/total counters and session persistence.
- **Coverage Dashboard & Expanded Analytics:** Added a live **Coverage** sub-tab (`54/54` chapter progress, never marking 0-question chapters complete), **Difficulty-wise** (`Easy`/`Medium`/`Hard`) and **NCERT vs PYQ** performance analytics, multi-file JSON pack import, and IndexedDB mirroring alongside `localStorage`.
- **Full Audit Report:** See `QUESTION_BANK_COVERAGE_REPORT.md` for complete subject-wise, chapter-wise (all 54 units), difficulty, type, origin, and PYQ provenance counts.

### Automated Verification Results
- Executed `node tests/run_audit_tests.mjs`: **17 passed, 0 failed, 17 total** across all 8 test suites (including Suite 8 covering 54/54 syllabus coverage, all 8 combinable filters A–H, bulk import of all 4 JSON packs to 176 unique questions, duplicate skipping, Difficulty & NCERT-vs-PYQ analytics, and offline reload persistence).
