import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PKG_DIR = path.resolve(__dirname, '..');
const INDEX_PATH = path.join(PKG_DIR, 'index.html');
const MANIFEST_PATH = path.join(PKG_DIR, 'manifest.json');
const SW_PATH = path.join(PKG_DIR, 'sw.js');
const SQL_PATH = path.join(PKG_DIR, 'supabase_schema.sql');

// Extract main application <script> block from index.html
const htmlContent = fs.readFileSync(INDEX_PATH, 'utf8');
const scriptMatch = htmlContent.match(/<script>\s*\(\(\) => \{[\s\S]*?\}\)\(\);\s*<\/script>/);
assert.ok(scriptMatch, 'Main app <script> block must exist in index.html');
const appScriptCode = scriptMatch[0].replace(/^<script>/, '').replace(/<\/script>$/, '');

// ---------------------------------------------------------------------------
// Mock Supabase Server (supports Auth login, JWT refresh, PostgREST upsert/get/delete)
// ---------------------------------------------------------------------------
function makeJwt(payloadObj) {
  const h = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
  const p = Buffer.from(JSON.stringify(payloadObj)).toString('base64url');
  return `${h}.${p}.sig`;
}

function createMockSupabaseServer() {
  const db = {
    user_profiles: new Map(),
    chapter_progress: new Map(),
    daily_plans: new Map(),
    study_sessions: new Map(),
    question_attempts: new Map(),
    mistakes: new Map(),
    revision_tasks: new Map(),
    mock_tests: new Map(),
    sync_metadata: new Map()
  };
  let validToken = makeJwt({ sub: 'user-uuid-1', role: 'authenticated', exp: Math.floor(Date.now() / 1000) + 3600 });
  let refreshCount = 0;

  function keyFor(table, row) {
    if (table === 'user_profiles' || table === 'sync_metadata') return `${row.user_id}`;
    if (table === 'chapter_progress') return `${row.user_id}:${row.id}`;
    if (table === 'daily_plans') return `${row.user_id}:${row.date}`;
    return `${row.id}`;
  }

  async function mockFetch(url, opts = {}) {
    const u = new URL(url);
    const method = (opts.method || 'GET').toUpperCase();

    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'password') {
      const body = JSON.parse(opts.body || '{}');
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: validToken,
          refresh_token: 'refresh-tok-1',
          expires_in: 3600,
          user: { id: 'user-uuid-1', email: body.email }
        })
      };
    }

    if (u.pathname === '/auth/v1/token' && u.searchParams.get('grant_type') === 'refresh_token') {
      refreshCount++;
      validToken = makeJwt({ sub: 'user-uuid-1', role: 'authenticated', ref: refreshCount });
      return {
        ok: true,
        status: 200,
        json: async () => ({
          access_token: validToken,
          refresh_token: `refresh-tok-${refreshCount + 1}`,
          expires_in: 3600
        })
      };
    }

    if (u.pathname.startsWith('/rest/v1/')) {
      const table = u.pathname.replace('/rest/v1/', '');
      const store = db[table];
      if (!store) return { ok: false, status: 404, json: async () => ({ message: 'table not found' }) };
      const authHeader = (opts.headers && opts.headers.Authorization) || '';
      if (authHeader !== `Bearer ${validToken}`) {
        return { ok: false, status: 401, json: async () => ({ message: 'JWT expired' }) };
      }

      if (method === 'POST') {
        const body = JSON.parse(opts.body || '{}');
        // Enforce snake_case check: reject camelCase keys on known columns
        for (const badKey of ['lecturePct', 'notesDone', 'isDifficult', 'physicsScore', 'dueDate', 'reattemptDate', 'targetExamDate']) {
          if (badKey in body) {
            return { ok: false, status: 400, json: async () => ({ message: `column ${badKey} does not exist` }) };
          }
        }
        store.set(keyFor(table, body), body);
        return { ok: true, status: 201, json: async () => [body] };
      }

      if (method === 'GET') {
        const uidFilter = (u.searchParams.get('user_id') || '').replace(/^eq\./, '');
        const rows = Array.from(store.values()).filter(r => !uidFilter || r.user_id === uidFilter);
        return { ok: true, status: 200, json: async () => rows };
      }

      if (method === 'DELETE') {
        const uidFilter = (u.searchParams.get('user_id') || '').replace(/^eq\./, '');
        const idFilter = (u.searchParams.get('id') || '').replace(/^eq\./, '');
        const dateFilter = (u.searchParams.get('date') || '').replace(/^eq\./, '');
        for (const [k, row] of Array.from(store.entries())) {
          const matchUser = !uidFilter || row.user_id === uidFilter;
          const matchId = !idFilter || row.id === idFilter;
          const matchDate = !dateFilter || row.date === dateFilter;
          if (matchUser && matchId && matchDate) store.delete(k);
        }
        return { ok: true, status: 204, json: async () => ({}) };
      }
    }
    return { ok: false, status: 404, json: async () => ({}) };
  }

  return { db, mockFetch, getRefreshCount: () => refreshCount };
}

// ---------------------------------------------------------------------------
// Simulated Browser Session Factory (allows spawning Device A & Device B)
// ---------------------------------------------------------------------------
function createBrowserSession({ mockFetch, initialLS = {}, online = true }) {
  const lsMap = new Map(Object.entries(initialLS));
  const localStorage = {
    getItem: (k) => (lsMap.has(k) ? lsMap.get(k) : null),
    setItem: (k, v) => lsMap.set(k, String(v)),
    removeItem: (k) => lsMap.delete(k),
    clear: () => lsMap.clear()
  };

  const makeEl = () => ({
    innerHTML: '',
    textContent: '',
    value: '',
    checked: false,
    dataset: {},
    className: '',
    classList: { add() {}, remove() {}, toggle() {} },
    addEventListener() {},
    querySelector: () => makeEl(),
    querySelectorAll: () => [],
    appendChild() {},
    remove() {}
  });

  const navObj = { onLine: online, userAgent: 'NodeTestBrowser/2.0' };
  const winObj = {
    localStorage,
    navigator: navObj,
    fetch: mockFetch,
    indexedDB: null, // Forces fallback + localStorage persistence mirror for deterministic Node tests
    crypto: globalThis.crypto,
    atob: (b) => Buffer.from(b, 'base64').toString('binary'),
    btoa: (s) => Buffer.from(s, 'binary').toString('base64'),
    setTimeout,
    clearTimeout,
    setInterval: () => 1,
    clearInterval: () => {},
    addEventListener() {},
    scrollTo() {},
    print() {},
    Chart: null,
    lucide: null
  };
  winObj.window = winObj;

  const sandbox = {
    ...winObj,
    document: {
      getElementById: () => makeEl(),
      querySelector: () => makeEl(),
      querySelectorAll: () => [],
      createElement: () => makeEl(),
      body: makeEl()
    },
    Intl,
    Date,
    Math,
    JSON,
    Map,
    Set,
    Array,
    Object,
    Promise,
    Error,
    Number,
    String,
    Boolean,
    URL,
    encodeURIComponent,
    console
  };

  vm.runInNewContext(appScriptCode, sandbox);
  return {
    api: sandbox.window.__JEEMaster,
    setOnline: (v) => { navObj.onLine = v; },
    dumpLS: () => Object.fromEntries(lsMap.entries())
  };
}

// ---------------------------------------------------------------------------
// Test Runner
// ---------------------------------------------------------------------------
const results = [];
async function test(suite, name, fn) {
  try {
    await fn();
    results.push({ suite, name, status: 'PASS' });
    console.log(`  [PASS] ${suite} :: ${name}`);
  } catch (err) {
    results.push({ suite, name, status: 'FAIL', error: err.message });
    console.error(`  [FAIL] ${suite} :: ${name}\n         ${err.message}`);
  }
}

console.log('=== JEE MASTER 2027 — Phase 2 Automated Verification Suite ===');

const server = createMockSupabaseServer();
const anonKey = makeJwt({ role: 'anon', iss: 'supabase' });
const serviceKey = makeJwt({ role: 'service_role', iss: 'supabase' });

// SUITE 1: Study Planner Audit
await test('1. Study Planner', 'Skips already mastered chapters (>=80% & Completed) in Phase 1', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { dm, generateDailyPlanForDate } = dev.api;
  await dm.init();
  const phy1 = dm.state.chapters.find(c => c.id === 'PHY-01');
  Object.assign(phy1, { status: 'Completed', lecturePct: 100, notesDone: true, ncertPct: 100, exemplarPct: 80, pyqPct: 100, practicePct: 100, isDifficult: false });
  await dm.saveChapter(phy1);
  const phy5 = dm.state.chapters.find(c => c.id === 'PHY-05'); // Rotational Motion
  phy5.isDifficult = true;
  await dm.saveChapter(phy5);

  const plan = generateDailyPlanForDate('2026-12-11', '2027-04-02', dm.state);
  const phyLearn = plan.find(t => t.subject === 'Physics' && t.taskType === 'Learning');
  assert.ok(phyLearn, 'Physics learning block should exist');
  assert.notEqual(phyLearn.chapterId, 'PHY-01', 'Mastered PHY-01 should not be scheduled for learning');
  assert.equal(phyLearn.chapterId, 'PHY-05', 'Difficult PHY-05 should be prioritized');
});

await test('1. Study Planner', 'Pulls overdue scheduled revisions into daily revision slots', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { dm, generateDailyPlanForDate } = dev.api;
  await dm.init();
  await dm.saveRevision({ chapterId: 'CHM-12', subject: 'Chemistry', stageIndex: 0, intervalDays: 1, dueDate: '2026-12-10', status: 'Scheduled' });
  const plan = generateDailyPlanForDate('2026-12-11', '2027-04-02', dm.state);
  const revBlocks = plan.filter(t => t.taskType === 'Revision');
  assert.ok(revBlocks.some(b => b.chapterId === 'CHM-12'), 'Overdue CHM-12 revision must appear in daily revision blocks');
});

await test('1. Study Planner', 'Scales daily workload to target hours & preserves daily question practice', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { dm, generateDailyPlanForDate } = dev.api;
  await dm.init();
  await dm.saveSettings({ dailyTargetHours: 5 });
  const plan5h = generateDailyPlanForDate('2026-12-12', '2027-04-02', dm.state);
  const mins5h = plan5h.reduce((a, b) => a + b.plannedMin, 0);
  assert.ok(mins5h <= 320, `5h target should keep workload <= 320m, got ${mins5h}m`);
  assert.ok(plan5h.some(t => ['Practice', 'PYQs', 'NCERT'].includes(t.taskType)), 'Must preserve daily question practice');
});

await test('1. Study Planner', 'Marks manual edits so user customizations are tracked & preserved', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { dm } = dev.api;
  await dm.init();
  const tasks = dm.getDailyPlan('2026-12-15');
  tasks.push({ id: 'custom-1', subject: 'Physics', chapterId: 'PHY-11', chapterName: 'Electrostatics', activity: 'Custom Drill', startTime: '21:15', endTime: '22:00', plannedMin: 45, actualMin: 0, taskType: 'Practice', priority: 'High', completed: false });
  await dm.saveDailyPlan('2026-12-15', tasks, true);
  assert.equal(dm.state.dailyPlanMeta['2026-12-15'].manuallyEdited, true);
  assert.ok(dm.getDailyPlan('2026-12-15').some(t => t.id === 'custom-1'));
});

// SUITE 2: Supabase Cloud Sync Audit (Two-Device Bidirectional Sync)
await test('2. Supabase Sync', 'Rejects service_role key in browser and allows anon key', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { DataManager, dm } = dev.api;
  await dm.init();
  assert.equal(DataManager.isServiceRoleKey(serviceKey), true);
  assert.equal(DataManager.isServiceRoleKey(anonKey), false);
  await assert.rejects(() => dm.supabaseSignIn('https://demo.supabase.co', serviceKey, 'a@b.com', 'pass123'), /service_role/i);
});

await test('2. Supabase Sync', 'Serializes camelCase <-> snake_case cleanly for all tables', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { DataManager } = dev.api;
  const chCloud = DataManager.toCloud('chapter_progress', { id: 'PHY-02', subject: 'Physics', unitNo: 2, name: 'Kinematics', status: 'Learning', isDifficult: true, lecturePct: 60, notesDone: true, ncertPct: 40, exemplarPct: 20, pyqPct: 30, practicePct: 25, revisionCount: 1, testAccuracy: 75 }, 'u1');
  assert.equal(chCloud.lecture_pct, 60);
  assert.equal(chCloud.is_difficult, true);
  assert.equal('lecturePct' in chCloud, false);
  const chLocal = DataManager.fromCloud('chapter_progress', chCloud);
  assert.equal(chLocal.lecturePct, 60);
  assert.equal(chLocal.isDifficult, true);
  assert.equal(DataManager.getDeleteKeyColumn('daily_plans'), 'date');
  assert.equal(DataManager.getConflictColumns('user_profiles'), 'user_id');
  assert.equal(DataManager.getConflictColumns('daily_plans'), 'user_id,date');
});

await test('2. Supabase Sync', 'Two-Device Offline Queue -> Bidirectional Sync -> Token Refresh -> Conflict Resolution -> Delete', async () => {
  const devA = createBrowserSession({ mockFetch: server.mockFetch, online: false });
  await devA.api.dm.init();

  // Device A edits offline (deduplication test: edit same chapter twice)
  const chA = devA.api.dm.state.chapters.find(c => c.id === 'MAT-07');
  chA.lecturePct = 40;
  await devA.api.dm.saveChapter(chA);
  chA.lecturePct = 80;
  chA.pyqPct = 60;
  chA.status = 'Practicing';
  await devA.api.dm.saveChapter(chA);
  assert.equal(devA.api.dm.state.syncQueue.filter(q => q.id === 'chapter_progress:MAT-07').length, 1, 'Queue must deduplicate repeated edits');

  await devA.api.dm.addQuestionAttempt({ date: '2026-12-11', subject: 'Mathematics', chapterId: 'MAT-07', source: 'JEE Main PYQs', attempted: 20, correct: 16, incorrect: 4, unattempted: 0, accuracy: 80 });
  await devA.api.dm.saveMockTest({ name: 'Mock 1', date: '2026-12-11', totalScore: 180, physicsScore: 65, chemistryScore: 70, mathScore: 45, attempted: 55, correct: 47, incorrect: 8, unattempted: 20, accuracy: 85, timeTakenMin: 175, maxMarks: 300 });
  await devA.api.dm.saveDailyPlan('2026-12-11', devA.api.dm.getDailyPlan('2026-12-11'), true);

  // Device A comes online, signs in, and forces expired token to verify auto-refresh!
  devA.setOnline(true);
  await devA.api.dm.supabaseSignIn('https://demo.supabase.co', anonKey, 'student@jee.in', 'secret');
  devA.api.dm.state.settings.supabaseTokenExpiresAt = Date.now() - 5000; // Force expired token
  const resA = await devA.api.dm.syncPendingToSupabase();
  assert.ok(server.getRefreshCount() >= 1, 'Expired JWT must trigger automatic refresh_token flow');
  assert.ok(resA.synced >= 4 && resA.remaining === 0, `Device A should push all queued records, got ${JSON.stringify(resA)}`);

  // Device B (fresh browser session) signs in and performs initial Cloud-to-Local download
  const devB = createBrowserSession({ mockFetch: server.mockFetch, online: true });
  await devB.api.dm.init();
  await devB.api.dm.supabaseSignIn('https://demo.supabase.co', anonKey, 'student@jee.in', 'secret');
  const resB = await devB.api.dm.syncPendingToSupabase();
  assert.ok(resB.pulled >= 3, `Device B should pull cloud records, got ${JSON.stringify(resB)}`);
  const chB = devB.api.dm.state.chapters.find(c => c.id === 'MAT-07');
  assert.equal(chB.lecturePct, 80, 'Device B must receive MAT-07 lecturePct=80');
  assert.equal(devB.api.dm.state.mockTests.length, 1, 'Device B must receive Mock 1 without duplicates');

  // Device B updates MAT-07 with a newer timestamp & deletes daily_plan 2026-12-11, then syncs
  await new Promise(r => setTimeout(r, 15));
  chB.lecturePct = 100;
  await devB.api.dm.saveChapter(chB);
  await devB.api.dm.deleteDailyPlan('2026-12-11');
  await devB.api.dm.syncPendingToSupabase();
  assert.equal(server.db.daily_plans.size, 0, 'Daily plan delete must remove record on server using date key');

  // Device A syncs again and resolves conflict via Last-Write-Wins
  const resA2 = await devA.api.dm.syncPendingToSupabase();
  assert.equal(devA.api.dm.state.chapters.find(c => c.id === 'MAT-07').lecturePct, 100, 'Device A must pull newer MAT-07 update from Device B');
  assert.ok(resA2.conflictsResolved >= 1, 'Conflict resolution counter should track LWW overwrite');
});

// SUITE 3: Exam Schedule Logic Audit
await test('3. Exam Schedule', 'Supports configurable exam shift (Shift 1 / Shift 2 / TBD) without assuming 3 PM', async () => {
  const dev = createBrowserSession({ mockFetch: server.mockFetch });
  const { dm, generateDailyPlanForDate, getPhaseForDate } = dev.api;
  await dm.init();

  // Shift 1 (9:00 AM - 12:00 PM) on custom allotted date 2027-04-05
  await dm.saveSettings({ targetExamDate: '2027-04-05', targetExamShift: 'shift1', examDateConfirmed: true });
  assert.equal(getPhaseForDate('2027-04-04', '2027-04-05').id, 'final', 'Day before allotted date must be Final Revision Day');
  assert.equal(getPhaseForDate('2027-04-05', '2027-04-05').id, 'exam_day', 'Allotted date must be Exam Day');
  const s1Plan = generateDailyPlanForDate('2027-04-05', '2027-04-05', dm.state);
  assert.ok(s1Plan.some(t => t.startTime === '09:00' && t.taskType === 'Exam'), 'Shift 1 exam must be at 09:00');
  assert.ok(!s1Plan.some(t => t.startTime === '15:00' && t.taskType === 'Exam'), 'Shift 1 must not schedule exam at 15:00');

  // Shift TBD must not assume 3 PM shift
  await dm.saveSettings({ targetExamShift: 'tbd', examDateConfirmed: false });
  const tbdPlan = generateDailyPlanForDate('2027-04-05', '2027-04-05', dm.state);
  assert.ok(!tbdPlan.some(t => t.startTime === '15:00'), 'TBD shift must not assume a fixed 15:00 shift');
});

// SUITE 4: Data Safety & Persistence Audit
await test('4. Data Safety', 'Persists across simulated browser refresh/restart & validates backup export/import', async () => {
  const dev1 = createBrowserSession({ mockFetch: server.mockFetch });
  await dev1.api.dm.init();
  await dev1.api.dm.saveMistake({ date: '2026-12-11', ref: 'PYQ-2025-Q9', subject: 'Physics', chapterId: 'PHY-05', category: 'Formula error', explanation: 'Forgot I=MR^2/2', approach: 'Use disk MOI', reattemptDate: '2026-12-14', result: 'Pending' });

  // Simulate full browser restart using persisted localStorage snapshot
  const persistedLS = dev1.dumpLS();
  const dev2 = createBrowserSession({ mockFetch: server.mockFetch, initialLS: persistedLS });
  await dev2.api.dm.init();
  assert.equal(dev2.api.dm.state.mistakes.length, 1, 'Mistake must survive browser restart');

  // Export backup strips tokens
  dev2.api.dm.state.settings.supabaseAccessToken = 'secret-jwt';
  const exported = await dev2.api.dm.exportJSON();
  assert.equal(exported.settings.supabaseAccessToken, '', 'Exported backup must strip access token');
  assert.equal(dev2.api.dm.validateBackup({ foo: 'bar' }) !== null, true, 'Invalid JSON must be rejected');

  // Safe merge preserves existing records while adding imported records without duplicates
  const extraMistake = { id: 'm-imported-1', date: '2026-12-12', ref: 'PYQ-2024-Q3', subject: 'Chemistry', chapterId: 'CHM-03', category: 'Conceptual error', explanation: 'VSEPR', approach: 'Count lone pairs', reattemptDate: '2026-12-15', result: 'Pending', updatedAt: new Date().toISOString() };
  const backupWithExtra = { ...exported, mistakes: [...exported.mistakes, extraMistake, extraMistake] };
  await dev2.api.dm.importBackup(backupWithExtra, 'merge');
  assert.equal(dev2.api.dm.state.mistakes.length, 2, 'Safe merge must keep existing + add unique imported without duplicates');
});

// SUITE 5: PWA & SQL Schema Audit
await test('5. PWA & SQL Schema', 'Validates manifest.json icons, sw.js v2.0.0 strategy, and supabase_schema.sql fixes', async () => {
  const manifest = JSON.parse(fs.readFileSync(MANIFEST_PATH, 'utf8'));
  assert.equal(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 2, 'manifest.json must declare 192 & 512 icons');
  for (const ic of manifest.icons) {
    assert.ok(fs.existsSync(path.join(PKG_DIR, ic.src)), `Icon file must exist: ${ic.src}`);
  }

  const sw = fs.readFileSync(SW_PATH, 'utf8');
  assert.ok(sw.includes("CACHE_VERSION = 'v2.0.0'"), 'sw.js must have explicit cache version');
  assert.ok(sw.includes('Promise.allSettled'), 'sw.js must cache CDN assets safely with Promise.allSettled');
  assert.ok(sw.includes('SKIP_WAITING'), 'sw.js must support SKIP_WAITING update flow');
  assert.ok(sw.includes('.supabase.co'), 'sw.js must bypass cache for Supabase API');

  assert.ok(htmlContent.includes("location.hostname === 'localhost'"), 'index.html must support localhost & HTTPS SW registration');

  const sql = fs.readFileSync(SQL_PATH, 'utf8');
  assert.ok(sql.includes('user_id uuid primary key references auth.users(id)'), 'user_profiles must use user_id as primary key');
  assert.ok(sql.includes('target_exam_shift text'), 'user_profiles must include target_exam_shift');
  assert.ok(sql.includes('manually_edited boolean'), 'daily_plans must include manually_edited');
  assert.ok(sql.includes('enable row level security'), 'RLS must be enabled');
});

// SUITE 6: Final Question Practice Upgrade Verification
await test('6. Question Bank', 'Verifies 5-level NCERT->JEE taxonomy, zero duplicate IDs, PCM/Class 11-12 coverage, and verified PYQ sources', async () => {
  const s = createBrowserSession({ mockFetch: server.mockFetch });
  await s.api.dm.init();
  const seed = s.api.QUESTION_BANK_SEED;
  const validLabels = Array.from(s.api.VALID_QB_LABELS);
  const validLevels = Array.from(s.api.VALID_QB_LEVELS);

  assert.deepEqual(validLabels, ['NCERT Based', 'JEE Main Practice', 'Actual JEE Main PYQ']);
  assert.deepEqual(validLevels, ['NCERT Basic', 'NCERT Exercise & Examples', 'NCERT Exemplar', 'Moderate', 'JEE Main Level']);
  assert.equal(seed.length, 68, 'Expected 68 pre-seeded offline questions (44 NCERT->JEE + 24 Verified PYQs covering 54/54 chapters)');

  const ids = new Set();
  for (const q of seed) {
    assert.ok(!ids.has(q.id), `Duplicate question ID detected: ${q.id}`);
    ids.add(q.id);
    assert.ok(validLabels.includes(q.label), `Invalid label on ${q.id}: ${q.label}`);
    assert.ok(['Physics', 'Chemistry', 'Mathematics'].includes(q.subject), `Invalid subject on ${q.id}`);
    assert.ok(['MCQ', 'MSQ', 'Numerical'].includes(q.qType), `Invalid qType on ${q.id}`);
    assert.ok(q.explanation && q.explanation.length > 10, `Missing explanation on ${q.id}`);
    if (q.label === 'Actual JEE Main PYQ') {
      assert.ok(Number.isInteger(q.year) && q.year >= 2015 && q.year <= 2027, `PYQ ${q.id} must have valid year`);
      assert.ok(q.examDate && q.shift && q.source && q.sourceUrl, `PYQ ${q.id} must include verified examDate, shift, source & sourceUrl`);
    }
  }

  const ncertItems = seed.filter(q => q.bankType === 'ncert');
  const pyqItems = seed.filter(q => q.bankType === 'pyq');
  assert.equal(ncertItems.length, 44, 'Expected 44 NCERT->JEE progressive questions');
  assert.equal(pyqItems.length, 24, 'Expected 24 verified Actual JEE Main PYQs');
  assert.ok(validLevels.every(lvl => ncertItems.some(q => (q.sourceLevel || q.difficulty) === lvl)), 'All 5 NCERT->JEE levels must be represented');
  assert.ok(['Physics', 'Chemistry', 'Mathematics'].every(sub =>
    ncertItems.some(q => q.subject === sub && q.classLevel === 'Class 11') &&
    ncertItems.some(q => q.subject === sub && q.classLevel === 'Class 12')
  ), 'All 3 subjects must cover both Class 11 and Class 12');
  assert.ok(ncertItems.some(q => q.qType === 'MSQ'), 'NCERT Exemplar/practice must support multiple-correct MSQ');
  const pyqYears = [...new Set(pyqItems.map(q => q.year))].sort();
  assert.deepEqual(pyqYears, [2021, 2022, 2023, 2024, 2025], 'Verified PYQs must span 2021-2025');
});

await test('6. Question Bank', 'Verifies MCQ/MSQ/Numerical checking, Retry, Mark for Review, Report Error, and refresh persistence', async () => {
  const s1 = createBrowserSession({ mockFetch: server.mockFetch });
  await s1.api.dm.init();
  const qb = s1.api.QuestionBankManager;

  const mcq = s1.api.QUESTION_BANK_SEED.find(q => q.id === 'PYQ-2024-PHY-01');
  const msq = s1.api.QUESTION_BANK_SEED.find(q => q.id === 'NCERT-PHY-11-03');
  const num = s1.api.QUESTION_BANK_SEED.find(q => q.id === 'PYQ-2024-MAT-02');

  assert.equal(qb.checkAnswer(mcq, '0').isCorrect, true);
  assert.equal(qb.checkAnswer(mcq, '2').isCorrect, false);
  assert.equal(qb.checkAnswer(msq, '3,0,1').isCorrect, true, 'MSQ check must be order-independent');
  assert.equal(qb.checkAnswer(msq, '0,1').isCorrect, false, 'Partial MSQ must be marked incorrect');
  assert.equal(qb.checkAnswer(num, '17').isCorrect, true);
  assert.equal(qb.checkAnswer(num, 'abc').valid, false);

  // Record attempts, repeated wrong, review mark, retry, and error report
  qb.saveAttempt(mcq.id, '0', true, 45);
  qb.saveAttempt(num.id, '10', false, 60);
  qb.retryQuestion(num.id);
  assert.equal(qb.getProgressMap()[num.id].checked, false, 'Retry must hide answer until re-checked');
  qb.saveAttempt(num.id, '12', false, 50);
  qb.toggleMarkForReview(mcq.id);
  qb.reportQuestionError(msq.id, 'Typo / formatting', 'Check units');

  // Verify persistence across simulated browser reload
  const s2 = createBrowserSession({ mockFetch: server.mockFetch, initialLS: s1.dumpLS() });
  await s2.api.dm.init();
  const p2 = s2.api.QuestionBankManager.getProgressMap();
  assert.equal(p2[mcq.id].isCorrect, true);
  assert.equal(p2[mcq.id].markedForReview, true);
  assert.equal(p2[num.id].wrongCount, 2, 'Repeated wrong count must persist across retry & reload');
  assert.equal(s2.api.QuestionBankManager.getErrorReports().length, 1, 'Error report must persist offline');
});

await test('6. Question Bank', 'Verifies Practice Modes, Smart Revision analytics, and JSON Pack Import/Export validation', async () => {
  const s1 = createBrowserSession({ mockFetch: server.mockFetch });
  await s1.api.dm.init();
  const qb = s1.api.QuestionBankManager;

  // Simulate attempts to drive analytics & smart revision
  qb.saveAttempt('PYQ-2024-PHY-01', '0', true, 30);
  qb.saveAttempt('PYQ-2024-MAT-02', '10', false, 90);
  qb.saveAttempt('PYQ-2024-MAT-02', '11', false, 60);
  qb.toggleMarkForReview('PYQ-2024-CHM-01');

  const an = qb.computeAnalytics(s1.api.dm.state.chapters);
  assert.equal(an.attempted, 2);
  assert.equal(an.correct, 1);
  assert.equal(an.incorrect, 1);
  assert.equal(an.accuracy, 50);
  assert.equal(an.avgTimeSec, 90);
  assert.equal(an.weakChapters.length, 1, 'MAT-03 (0% acc) must be flagged as weak chapter');
  assert.equal(an.repeatedMistakes.length, 1, 'PYQ-2024-MAT-02 (wrong 2x) must appear in repeated mistakes');
  assert.equal(an.markedForReview.length, 1, 'Marked question must appear in Smart Revision');

  // Practice mode queue tests
  assert.equal(qb.buildPracticeQueue('pyq', { year: 2024 }).length, 11);
  assert.ok(qb.buildPracticeQueue('ncert', { source: 'NCERT Exemplar' }).length >= 6, 'NCERT Exemplar filter must return >= 6 questions');
  assert.equal(qb.buildPracticeQueue('mixed', { count: 5 }).length, 5);
  assert.equal(qb.buildPracticeQueue('review').length, 1);
  assert.equal(qb.buildPracticeQueue('repeated').length, 1);

  // Import/Export & strict provenance validation
  const badPyq = qb.importQuestionPack({
    questions: [{ id: 'FAKE-PYQ-1', label: 'Actual JEE Main PYQ', subject: 'Physics', qType: 'Numerical', question: 'Fake?', answer: '1' }]
  });
  assert.equal(badPyq.ok, false, 'PYQ without verified year & source must be rejected');

  const validPack = {
    questions: [
      { id: 'PACK-NCERT-99', label: 'NCERT Based', subject: 'Physics', classLevel: 'Class 11', chapterId: 'PHY-06', difficulty: 'NCERT Basic', qType: 'Numerical', question: 'Escape velocity (km/s)?', answer: '11.2', tolerance: 0.1, explanation: 'sqrt(2gR)' }
    ]
  };
  const r1 = qb.importQuestionPack(validPack);
  assert.equal(r1.ok, true);
  assert.equal(r1.added, 1);
  const r2 = qb.importQuestionPack(validPack);
  assert.equal(r2.added, 0);
  assert.equal(r2.skipped, 1);

  const exported = qb.exportQuestionPack('all');
  assert.equal(exported.totalQuestions, 69, 'Export pack must include seeded + imported questions');
});

// SUITE 7: Quality Audit Regression Tests (All 54 Questions)
await test('7. Quality Audit', 'Regression: PYQ-2022-MAT-01 index-to-text alignment, 2025 Shift 1/2 provenance, and NCERT MCQ option balance', async () => {
  const s = createBrowserSession({ mockFetch: server.mockFetch });
  await s.api.dm.init();
  const qb = s.api.QuestionBankManager;
  const all = qb.getAllQuestions();
  assert.equal(all.length, 68, 'Built-in offline bank must contain exact 68 audited questions (54/54 chapters)');

  // Every single one of the 54 questions must pass strict schema & index-consistency validation
  all.forEach((q, idx) => {
    const err = qb.validateQuestion(q, idx);
    assert.equal(err, null, `Question ${q.id} failed validation: ${err}`);
  });

  // 1. PYQ-2022-MAT-01 remainder=5 maps strictly to Option (D) (0-based index 3)
  const q2022 = all.find(q => q.id === 'PYQ-2022-MAT-01');
  assert.equal(q2022.answer, '3', '0-based index must be 3');
  assert.equal(q2022.answerOption, 'D', 'answerOption must be D');
  assert.equal(q2022.answerText, '5', 'answerText must be 5');
  assert.equal(q2022.options[Number(q2022.answer)], '5', 'options[3] must equal 5');
  assert.equal(qb.checkAnswer(q2022, '3').isCorrect, true, 'Selecting Option D (index 3, value 5) must be marked correct');
  assert.equal(qb.checkAnswer(q2022, '2').isCorrect, false, 'Selecting Option C (index 2, value 3) must be marked incorrect');

  // 2. 2025 PYQ Shift 1 vs Shift 2 provenance regression
  const shifts2025 = Object.fromEntries(all.filter(q => q.year === 2025).map(q => [q.id, q.shift]));
  assert.equal(shifts2025['PYQ-2025-PHY-01'], 'Shift 1');
  assert.equal(shifts2025['PYQ-2025-PHY-02'], 'Shift 1');
  assert.equal(shifts2025['PYQ-2025-PHY-03'], 'Shift 2');
  assert.equal(shifts2025['PYQ-2025-PHY-04'], 'Shift 2');
  assert.equal(shifts2025['PYQ-2025-PHY-05'], 'Shift 2');

  // 3. NCERT->JEE MCQ Option-A bias removed: all 4 option positions A/B/C/D represented
  const ncertMcqs = all.filter(q => q.bankType === 'ncert' && q.qType === 'MCQ');
  const dist = { A: 0, B: 0, C: 0, D: 0 };
  ncertMcqs.forEach(q => { dist[q.answerOption] = (dist[q.answerOption] || 0) + 1; });
  assert.ok(dist.A >= 2 && dist.B >= 2 && dist.C >= 2 && dist.D >= 2, `NCERT MCQ options must be balanced across A/B/C/D, got ${JSON.stringify(dist)}`);

  // Spot-check redistributed NCERT MCQ answerText integrity
  const expectedText = {
    'NCERT-PHY-11-05': '(5/4) MR²',
    'NCERT-PHY-12-02': '22 cm',
    'NCERT-PHY-12-03': '0° and 1',
    'NCERT-CHM-11-02': 'O₂⁺',
    'NCERT-CHM-12-02': '0.1 M Al₂(SO₄)₃',
    'NCERT-CHM-12-04': '(CH₃)₂NH',
    'NCERT-MAT-11-02': '25',
    'NCERT-MAT-12-02': 'x²'
  };
  for (const [qid, txt] of Object.entries(expectedText)) {
    const q = all.find(x => x.id === qid);
    assert.equal(q.answerText, txt, `${qid} answerText must still match "${txt}"`);
  }

  // 4. Validator rejects conflicting answerText / answerOption or out-of-range index
  const badConflict = qb.validateQuestion({
    id: 'BAD-CONFLICT-1', label: 'NCERT Based', subject: 'Mathematics', qType: 'MCQ',
    question: 'Test?', options: ['1', '2', '3', '5'], answer: '2', answerText: '5'
  }, 0);
  assert.ok(badConflict && badConflict.includes('conflicts'), 'Validator must reject conflicting answerText vs options[index]');

  const badRange = qb.validateQuestion({
    id: 'BAD-RANGE-1', label: 'NCERT Based', subject: 'Mathematics', qType: 'MCQ',
    question: 'Test?', options: ['1', '2', '3', '5'], answer: '5'
  }, 0);
  assert.ok(badRange && badRange.includes('out-of-range'), 'Validator must reject out-of-range MCQ index');
});

// SUITE 8: Complete PCM Question Bank Build (54/54 Coverage, 8 Combinable Filters, Bulk Packs, Analytics & Offline Persistence)
await test('8. Complete PCM Bank', 'Verifies 54/54 (100%) syllabus coverage, standardized Easy/Medium/Hard difficulty, origins, and PYQ verification badges', async () => {
  const s = createBrowserSession({ mockFetch: server.mockFetch });
  await s.api.dm.init();
  const qb = s.api.QuestionBankManager;
  const cov = qb.computeCoverageReport(s.api.dm.state.chapters);

  assert.equal(cov.totalChapters, 54, 'Must track all 54 NTA Paper 1 units');
  assert.equal(cov.chaptersWithQuestions, 54, 'All 54/54 units must have at least 1 built-in question');
  assert.equal(cov.chaptersWithoutQuestions, 0, 'Zero chapters should be missing questions');
  assert.equal(cov.overallCoveragePct, 100);
  assert.equal(cov.subjectCoverage.Physics.coveragePct, 100);
  assert.equal(cov.subjectCoverage.Chemistry.coveragePct, 100);
  assert.equal(cov.subjectCoverage.Mathematics.coveragePct, 100);

  const all = qb.getAllQuestions();
  for (const q of all) {
    assert.ok(['Easy', 'Medium', 'Hard'].includes(q.difficulty), `Standardized difficulty required on ${q.id}, got ${q.difficulty}`);
    assert.ok(q.origin && q.origin.length > 0, `Origin required on ${q.id}`);
    assert.ok(q.verificationStatus && q.verificationStatus.length > 0, `verificationStatus required on ${q.id}`);
  }
  assert.equal(cov.pyqOfficialCount, 19, 'Must distinguish 19 Verified Official Paper PYQs');
  assert.equal(cov.pyqMemoryCount, 5, 'Must distinguish 5 Memory-Based Verified PYQs');
});

await test('8. Complete PCM Bank', 'Verifies all 8 combinable filters (A-H) individually & combined, plus shift filter', async () => {
  const s = createBrowserSession({ mockFetch: server.mockFetch });
  await s.api.dm.init();
  const qb = s.api.QuestionBankManager;

  // Record one correct, one incorrect, one marked for review so Status filter (H) is testable
  qb.saveAttempt('PYQ-2024-PHY-01', '0', true, 25);
  qb.saveAttempt('PYQ-2024-MAT-02', '10', false, 45);
  qb.toggleMarkForReview('PYQ-2024-CHM-01');

  const fSub = qb.buildPracticeQueue('custom', { subject: 'Physics', count: 200 });
  assert.ok(fSub.length > 0 && fSub.every(q => q.subject === 'Physics'), 'Filter A (Subject) failed');

  const fCls = qb.buildPracticeQueue('custom', { classLevel: 'Class 12', count: 200 });
  assert.ok(fCls.length > 0 && fCls.every(q => q.classLevel === 'Class 12'), 'Filter B (Class) failed');

  const fCh = qb.buildPracticeQueue('custom', { chapterId: 'PHY-01', count: 200 });
  assert.ok(fCh.length > 0 && fCh.every(q => q.chapterId === 'PHY-01'), 'Filter C (Chapter) failed');

  const fSrcNcert = qb.buildPracticeQueue('custom', { source: 'NCERT', count: 200 });
  assert.equal(fSrcNcert.length, 44, 'Filter D (Source=NCERT) must return all 44 NCERT-based questions');
  const fSrcPyq = qb.buildPracticeQueue('custom', { source: 'Actual JEE Main PYQ', count: 200 });
  assert.equal(fSrcPyq.length, 24, 'Filter D (Source=Actual JEE Main PYQ) must return all 24 PYQs');

  const fDiff = qb.buildPracticeQueue('custom', { difficulty: 'Hard', count: 200 });
  assert.ok(fDiff.length > 0 && fDiff.every(q => q.difficulty === 'Hard'), 'Filter E (Difficulty) failed');

  const fYr = qb.buildPracticeQueue('custom', { source: 'Actual JEE Main PYQ', year: '2024', count: 200 });
  assert.equal(fYr.length, 11, 'Filter F (Year=2024) must return 11 verified PYQs');

  const fType = qb.buildPracticeQueue('custom', { qType: 'Numerical', count: 200 });
  assert.ok(fType.length > 0 && fType.every(q => q.qType === 'Numerical'), 'Filter G (Question Type) failed');

  const fCorrect = qb.buildPracticeQueue('custom', { status: 'Correct', count: 200 });
  assert.equal(fCorrect.length, 1);
  assert.equal(fCorrect[0].id, 'PYQ-2024-PHY-01');
  const fIncorrect = qb.buildPracticeQueue('custom', { status: 'Incorrect', count: 200 });
  assert.equal(fIncorrect.length, 1);
  assert.equal(fIncorrect[0].id, 'PYQ-2024-MAT-02');
  const fMarked = qb.buildPracticeQueue('custom', { status: 'Marked for Review', count: 200 });
  assert.equal(fMarked.length, 1);
  assert.equal(fMarked[0].id, 'PYQ-2024-CHM-01');

  // Combined multi-filter intersection (A + B + D + F + G + H)
  const combined = qb.buildPracticeQueue('custom', {
    subject: 'Physics',
    classLevel: 'Class 12',
    source: 'Actual JEE Main PYQ',
    year: '2024',
    qType: 'MCQ',
    status: 'Correct',
    count: 200
  });
  assert.equal(combined.length, 1);
  assert.equal(combined[0].id, 'PYQ-2024-PHY-01');
});

await test('8. Complete PCM Bank', 'Verifies Bulk JSON Pack import (all 4 packs -> 176 Qs), duplicate prevention, analytics, and offline persistence', async () => {
  const s1 = createBrowserSession({ mockFetch: server.mockFetch });
  await s1.api.dm.init();
  const qb1 = s1.api.QuestionBankManager;
  const packsDir = path.join(PKG_DIR, 'question_packs');

  const pPhy = JSON.parse(fs.readFileSync(path.join(packsDir, 'pack_physics_ncert_all20.json'), 'utf8'));
  const pChm = JSON.parse(fs.readFileSync(path.join(packsDir, 'pack_chemistry_ncert_all20.json'), 'utf8'));
  const pMat = JSON.parse(fs.readFileSync(path.join(packsDir, 'pack_mathematics_ncert_all14.json'), 'utf8'));
  const pPyq = JSON.parse(fs.readFileSync(path.join(packsDir, 'pack_pyq_verified_2021_2025.json'), 'utf8'));

  const r1 = qb1.importQuestionPack(pPhy);
  const r2 = qb1.importQuestionPack(pChm);
  const r3 = qb1.importQuestionPack(pMat);
  const r4 = qb1.importQuestionPack(pPyq);

  assert.equal(r1.ok, true); assert.equal(r1.added, 40); assert.equal(r1.skipped, 0);
  assert.equal(r2.ok, true); assert.equal(r2.added, 40); assert.equal(r2.skipped, 0);
  assert.equal(r3.ok, true); assert.equal(r3.added, 28); assert.equal(r3.skipped, 0);
  assert.equal(r4.ok, true); assert.equal(r4.added, 0); assert.equal(r4.skipped, 24);

  const all = qb1.getAllQuestions();
  assert.equal(all.length, 176, 'Combined offline bank must contain 176 unique verified questions');

  // Re-importing Physics pack must skip all 40 as duplicates
  const rDup = qb1.importQuestionPack(pPhy);
  assert.equal(rDup.added, 0);
  assert.equal(rDup.skipped, 40);

  // Verify Difficulty-wise & NCERT-vs-PYQ analytics
  qb1.saveAttempt('PYQ-2024-PHY-01', '0', true, 30);
  qb1.saveAttempt('NCERT-PHY-11-01', '2', true, 20);
  qb1.saveAttempt('PYQ-2024-MAT-02', '99', false, 60);
  const an = qb1.computeAnalytics(s1.api.dm.state.chapters);
  assert.ok(an.difficultyStats && an.difficultyStats.Easy && an.difficultyStats.Medium && an.difficultyStats.Hard, 'Difficulty-wise analytics missing');
  assert.ok(an.sourceSplit && an.sourceSplit.NCERT && an.sourceSplit.PYQ, 'NCERT vs PYQ analytics missing');
  assert.equal(an.sourceSplit.NCERT.attempted, 1);
  assert.equal(an.sourceSplit.PYQ.attempted, 2);

  // Simulate offline reload persistence
  const s2 = createBrowserSession({ mockFetch: server.mockFetch, initialLS: s1.dumpLS() });
  await s2.api.dm.init();
  assert.equal(s2.api.QuestionBankManager.getAllQuestions().length, 176, 'Imported 176-question bank must persist across offline reload');
  assert.equal(s2.api.QuestionBankManager.computeAnalytics(s2.api.dm.state.chapters).attempted, 3, 'Attempts & analytics must persist across reload');
});

await test('8. Complete PCM Bank', 'Verifies Batch 1 Physics Pack (PHY-01..03, 180 Qs) import, 0 errors, duplicate skipping, and 356 total offline Qs', async () => {
  const s = createBrowserSession({ mockFetch: server.mockFetch });
  await s.api.dm.init();
  const qb = s.api.QuestionBankManager;
  const packsDir = path.join(PKG_DIR, 'question_packs');

  for (const pf of ['pack_physics_ncert_all20.json', 'pack_chemistry_ncert_all20.json', 'pack_mathematics_ncert_all14.json', 'pack_pyq_verified_2021_2025.json']) {
    qb.importQuestionPack(JSON.parse(fs.readFileSync(path.join(packsDir, pf), 'utf8')));
  }
  const b1 = JSON.parse(fs.readFileSync(path.join(packsDir, 'pack_batch1_physics_units1_3.json'), 'utf8'));
  const r1 = qb.importQuestionPack(b1);
  assert.equal(r1.ok, true);
  assert.equal(r1.added, 180);
  assert.equal(r1.skipped, 0);
  const r2 = qb.importQuestionPack(b1);
  assert.equal(r2.added, 0);
  assert.equal(r2.skipped, 180);

  const all = qb.getAllQuestions();
  assert.equal(all.length, 356, 'Built-in + Starter Packs + Batch 1 must total 356 unique questions');
  all.forEach((q, idx) => {
    const err = qb.validateQuestion(q, idx);
    assert.equal(err, null, `Validation failed on ${q.id}: ${err}`);
  });
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'PHY-01', count: 500 }).length, 64);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'PHY-02', count: 500 }).length, 63);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'PHY-03', count: 500 }).length, 63);
});

// SUITE 9: Class-Level Packs, 2024-2026 Subject-Year PYQ Packs, Tolerance & Shift Filters
await test('9. One-Shot Architecture', 'Imports all 6 Class-level + 9 Subject-Year PYQ packs -> 787 unique Qs, 2026 PYQs, shift filter & tolerance', async () => {
  const s1 = createBrowserSession({ mockFetch: server.mockFetch });
  await s1.api.dm.init();
  const qb = s1.api.QuestionBankManager;
  const packsDir = path.join(PKG_DIR, 'question_packs');

  const files = [
    'pack_physics_class11.json', 'pack_physics_class12.json',
    'pack_chemistry_class11.json', 'pack_chemistry_class12.json',
    'pack_mathematics_class11.json', 'pack_mathematics_class12.json',
    'pack_pyq_physics_2024.json', 'pack_pyq_physics_2025.json', 'pack_pyq_physics_2026.json',
    'pack_pyq_chemistry_2024.json', 'pack_pyq_chemistry_2025.json', 'pack_pyq_chemistry_2026.json',
    'pack_pyq_mathematics_2024.json', 'pack_pyq_mathematics_2025.json', 'pack_pyq_mathematics_2026.json'
  ];
  for (const f of files) {
    const r = qb.importQuestionPack(JSON.parse(fs.readFileSync(path.join(packsDir, f), 'utf8')));
    assert.equal(r.ok, true, `Pack ${f} failed import`);
  }

  const all = qb.getAllQuestions();
  assert.equal(all.length, 787, 'Built-in + Class packs + 2024-2026 PYQ packs must total 787 unique questions');
  all.forEach((q, idx) => {
    const err = qb.validateQuestion(q, idx);
    assert.equal(err, null, `Validation failed on ${q.id}: ${err}`);
  });

  // Numerical tolerance verification
  const tolQ = all.find(q => q.id === 'B1-PHY01-02');
  assert.equal(qb.checkAnswer(tolQ, '3.84').isCorrect, true);
  assert.equal(qb.checkAnswer(tolQ, '3.85').isCorrect, true, 'Within tolerance 0.02 must pass');
  assert.equal(qb.checkAnswer(tolQ, '3.90').isCorrect, false, 'Outside tolerance 0.02 must fail');

  // 2026 PYQ + Shift combined filter verification
  const pyq2026S1 = qb.buildPracticeQueue('pyq', { year: '2026', shift: 'Shift 1', count: 500 });
  const pyq2026S2 = qb.buildPracticeQueue('pyq', { year: '2026', shift: 'Shift 2', count: 500 });
  assert.equal(pyq2026S1.length, 56, '2026 Shift 1 PYQs must equal 56');
  assert.equal(pyq2026S2.length, 53, '2026 Shift 2 PYQs must equal 53');
  assert.equal(pyq2026S1.length + pyq2026S2.length, 109, 'All 109 verified 2026 PYQs must be accounted for across Shift 1 & 2');

  // Offline reload persistence of all 787 questions
  const s2 = createBrowserSession({ mockFetch: server.mockFetch, initialLS: s1.dumpLS() });
  await s2.api.dm.init();
  assert.equal(s2.api.QuestionBankManager.getAllQuestions().length, 787, 'All 787 questions must persist offline');
});

// SUITE 10: Expanded Chemistry & Mathematics Coverage, Language Metadata & Duplicate Prevention
await test('10. PCM Expansion', 'Verifies Chemistry (291) & Mathematics (211) expansion, language=en, duplicate skip & chapter filters', async () => {
  const s1 = createBrowserSession({ mockFetch: server.mockFetch });
  await s1.api.dm.init();
  const qb = s1.api.QuestionBankManager;
  const packsDir = path.join(PKG_DIR, 'question_packs');

  const files = [
    'pack_physics_class11.json', 'pack_physics_class12.json',
    'pack_chemistry_class11.json', 'pack_chemistry_class12.json',
    'pack_mathematics_class11.json', 'pack_mathematics_class12.json',
    'pack_pyq_physics_2024.json', 'pack_pyq_physics_2025.json', 'pack_pyq_physics_2026.json',
    'pack_pyq_chemistry_2024.json', 'pack_pyq_chemistry_2025.json', 'pack_pyq_chemistry_2026.json',
    'pack_pyq_mathematics_2024.json', 'pack_pyq_mathematics_2025.json', 'pack_pyq_mathematics_2026.json'
  ];
  for (const f of files) {
    qb.importQuestionPack(JSON.parse(fs.readFileSync(path.join(packsDir, f), 'utf8')));
  }

  // Re-importing pack_pyq_chemistry_2026.json must skip all 56 as duplicates
  const dupRes = qb.importQuestionPack(JSON.parse(fs.readFileSync(path.join(packsDir, 'pack_pyq_chemistry_2026.json'), 'utf8')));
  assert.equal(dupRes.added, 0);
  assert.equal(dupRes.skipped, 56);

  const all = qb.getAllQuestions();
  assert.equal(all.filter(q => q.subject === 'Physics').length, 285);
  assert.equal(all.filter(q => q.subject === 'Chemistry').length, 291);
  assert.equal(all.filter(q => q.subject === 'Mathematics').length, 211);

  // Verify newly expanded Chemistry & Mathematics chapter counts
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'CHM-07', count: 500 }).length, 49);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'CHM-08', count: 500 }).length, 39);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'CHM-12', count: 500 }).length, 92);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'MAT-03', count: 500 }).length, 46);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'MAT-10', count: 500 }).length, 31);
  assert.equal(qb.buildPracticeQueue('custom', { chapterId: 'MAT-13', count: 500 }).length, 32);

  // Verify language metadata on newly authored & expanded questions
  const orgQ = all.find(q => q.id === 'ORG-CHM11-01');
  assert.equal(orgQ.language, 'en');
  assert.equal(qb.checkAnswer(orgQ, '72').isCorrect, true);
});

const passed = results.filter(r => r.status === 'PASS').length;
const failed = results.filter(r => r.status === 'FAIL').length;
console.log(`\nSUMMARY: ${passed} passed, ${failed} failed, ${results.length} total`);
if (failed > 0) process.exit(1);
