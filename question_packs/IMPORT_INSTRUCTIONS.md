# JEE MASTER 2027 — Question Pack Import Instructions (Android-First & Offline)

## 1. Included Modular Question Packs (`question_packs/`)

All packs conform to `question_pack_schema.json` (v1.2, including `"language": "en"`). Together with the **68 built-in questions** in `index.html`, importing the **15 modular packs** below gives **787 unique verified questions** (0 validation errors, 0 duplicate IDs):

### Class-Level NCERT + Practice Packs (6 packs)
- `pack_physics_class11.json` — **202** questions (`PHY-01`..`PHY-10`)
- `pack_physics_class12.json` — **18** questions (`PHY-11`..`PHY-20`)
- `pack_chemistry_class11.json` — **39** questions (`CHM-01`..`CHM-04`, `CHM-13`..`CHM-15`)
- `pack_chemistry_class12.json` — **41** questions (`CHM-05`..`CHM-12`, `CHM-16`..`CHM-20`)
- `pack_mathematics_class11.json` — **33** questions (`MAT-01`, `MAT-02`, `MAT-04`..`MAT-06`, `MAT-10`, `MAT-11`)
- `pack_mathematics_class12.json` — **35** questions (`MAT-03`, `MAT-07`..`MAT-09`, `MAT-12`..`MAT-14`)

### Subject-Year Verified PYQ Packs (9 packs, 2024–2026)
- `pack_pyq_physics_2024.json` — **16** questions
- `pack_pyq_physics_2025.json` — **9** questions
- `pack_pyq_physics_2026.json` — **11** questions
- `pack_pyq_chemistry_2024.json` — **57** questions
- `pack_pyq_chemistry_2025.json` — **74** questions
- `pack_pyq_chemistry_2026.json` — **56** questions
- `pack_pyq_mathematics_2024.json` — **47** questions
- `pack_pyq_mathematics_2025.json` — **39** questions
- `pack_pyq_mathematics_2026.json` — **42** questions

*(Legacy starter/overlap packs `pack_physics_ncert_all20.json`, `pack_chemistry_ncert_all20.json`, `pack_mathematics_ncert_all14.json`, `pack_pyq_verified_2021_2025.json`, and `pack_batch1_physics_units1_3.json` are retained for backward compatibility; importing them safely skips duplicate IDs.)*

---

## 2. How to Import on Android (Chrome / Installed PWA)

1. **Extract the ZIP on Android:**
   - Open your Android **Files** app (Files by Google or Samsung My Files), tap `jee_master_2027_package.zip`, and choose **Extract**.
   - Confirm the extracted `question_packs/` folder is accessible in **Downloads / jee_master_2027_package / question_packs/**.
2. **Open JEE MASTER 2027:**
   - Open `index.html` in **Chrome for Android** (or launch the installed **JEE MASTER 2027 PWA** from your home screen).
   - No login or internet connection is required.
3. **Bulk Import All Packs in One Tap:**
   - Tap **Question Practice** in the bottom navigation bar.
   - Tap **Import JSON Pack** (top action bar).
   - In the Android file picker, navigate to `question_packs/`, **long-press** the first `.json` pack to enable multi-select, select all 15 `pack_*.json` files (excluding `question_pack_schema.json`), and tap **Select / Open**.
   - JEE MASTER validates every question against the schema, skips any duplicate IDs automatically, and persists all imported questions in **IndexedDB + localStorage** for offline use.
4. **Verify Offline Persistence:**
   - Turn on **Airplane Mode** and reload the page/PWA — all **787** questions, filters (Subject, Class, Chapter, Difficulty, Question Type, Origin, PYQ Year, Shift), and your practice history remain available offline.
