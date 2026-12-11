# JEE MASTER 2027 — Question Bank Coverage & Audit Report

**Status:** **PARTIALLY COMPLETE** (Expanded verified PCM baseline: **787 unique questions**, **54/54 syllabus units covered**, **0 validation errors**, **0 duplicate IDs**, **20/20 automated tests passing**)

---

## 1. Executive Summary

| Metric | Value |
| :--- | :--- |
| **Total Unique Verified Questions** | **787** (68 built-in in `index.html` + 719 across 15 modular JSON packs) |
| **Validation Errors / Duplicate IDs** | **0 / 0** |
| **Official Syllabus Units Covered** | **54 / 54 (100%)** (`PHY-01..20`, `CHM-01..20`, `MAT-01..14`) |
| **By Subject** | Physics: **285** · Chemistry: **291** · Mathematics: **211** |
| **By Class Level** | Class 11: **361** · Class 12: **426** |
| **By Difficulty** | Easy: **333** · Medium: **351** · Hard: **103** |
| **By Question Type** | MCQ: **381** · Numerical: **395** · MSQ: **11** |
| **Language** | English (`"language": "en"`) |
| **Automated Verification** | **20 / 20 PASS** (`node tests/run_audit_tests.mjs`) |

---

## 2. Breakdown by Origin / Source & Verification Status

| Origin Label | Count | Verification Status |
| :--- | :---: | :--- |
| `Actual JEE Main PYQ` | **375** | **370** `Verified Official Paper` + **5** `Memory-Based Verified` |
| `JEE Main Practice` | **142** | `Original Verified` |
| `NCERT-Based Original Practice` | **88** | `Original Verified` |
| `NCERT Exercise` | **75** | `Original Verified` |
| `NCERT Exemplar` | **54** | `Original Verified` |
| `NCERT Example` | **53** | `Original Verified` |
| **Total** | **787** | **100% Verified (0 unverified/fabricated)** |

### PYQ Year & Shift Distribution (375 Total PYQs)

| Year | Count | Notes |
| :---: | :---: | :--- |
| **2021** | 2 | Built-in verified baseline |
| **2022** | 3 | Built-in verified baseline |
| **2023** | 3 | Built-in verified baseline |
| **2024** | 131 | Shift-tagged Physics, Chemistry & Mathematics |
| **2025** | 127 | Shift-tagged Physics, Chemistry & Mathematics |
| **2026** | 109 | **56** Shift 1 + **53** Shift 2 across Physics, Chemistry & Mathematics |

---

## 3. Chapter-by-Chapter Coverage (All 54 Official Units)

### Physics (`PHY-01` .. `PHY-20`) — 285 Questions
`PHY-01`: 64 · `PHY-02`: 63 · `PHY-03`: 63 · `PHY-04`: 3 · `PHY-05`: 5 · `PHY-06`: 4 · `PHY-07`: 3 · `PHY-08`: 3 · `PHY-09`: 3 · `PHY-10`: 3 · `PHY-11`: 3 · `PHY-12`: 7 · `PHY-13`: 4 · `PHY-14`: 3 · `PHY-15`: 3 · `PHY-16`: 3 · `PHY-17`: 18 · `PHY-18`: 24 · `PHY-19`: 3 · `PHY-20`: 3

### Chemistry (`CHM-01` .. `CHM-20`) — 291 Questions
`CHM-01`: 6 · `CHM-02`: 6 · `CHM-03`: 6 · `CHM-04`: 6 · `CHM-05`: 23 · `CHM-06`: 6 · `CHM-07`: 49 · `CHM-08`: 39 · `CHM-09`: 5 · `CHM-10`: 5 · `CHM-11`: 5 · `CHM-12`: 92 · `CHM-13`: 6 · `CHM-14`: 6 · `CHM-15`: 5 · `CHM-16`: 5 · `CHM-17`: 5 · `CHM-18`: 5 · `CHM-19`: 5 · `CHM-20`: 6

### Mathematics (`MAT-01` .. `MAT-14`) — 211 Questions
`MAT-01`: 6 · `MAT-02`: 7 · `MAT-03`: 46 · `MAT-04`: 7 · `MAT-05`: 7 · `MAT-06`: 32 · `MAT-07`: 7 · `MAT-08`: 7 · `MAT-09`: 7 · `MAT-10`: 31 · `MAT-11`: 8 · `MAT-12`: 7 · `MAT-13`: 32 · `MAT-14`: 7

---

## 4. Rejected / Excluded Items & Technical/Legal Limits

1. **Figure-Dependent PYQs Excluded (61 items):** Questions containing `"Question figure"` or `"Stem not solvable without the figure"` across Electrochemistry (17), Chemical Kinetics (27), Coordination Compounds (9), Probability (4), and Matrices & Determinants (4) were excluded because diagram assets are not bundled as standalone offline images.
2. **MathML-Flattened Expressions Excluded (66 items):** Questions where HTML-to-text scraping flattened 2D matrices (`[201110101]`), determinants, or fraction options (`43` for `4/3`) were excluded rather than guessing values.
3. **Disputed / Unkeyed PYQs Excluded (2 items):** Cards marked `"no key is claimed"` or `"disputed"` were excluded.
4. **Duplicate PYQs Skipped (1 item):** Normalized Unicode subscript matching caught and skipped `PYQ-2024-CHE-COOR-01` because it already existed in `pack_pyq_verified_2021_2025.json`.
5. **Remaining Gap:** Reaching 55–80 questions per unit across all 54 units (2,970–4,320 NCERT-level questions) plus all 2021–2026 official NTA shift papers requires additional multi-batch verified authoring and official NTA/NCERT PDF ingestion beyond a single execution's technical and copyright limits.
