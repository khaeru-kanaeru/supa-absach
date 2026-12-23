#!/usr/bin/env node
/**
 * Quota-Minimal Firestore Migration Script
 * ---------------------------------------------------------------------------
 * Migrates all Monitoring Produksi data (Master MP, Targets, Logs, Attendance,
 * Achievements, Month Bundles, and Manifest) into the configured standalone
 * Firebase Firestore project with minimal read/write quota usage.
 *
 * Usage:
 *   npm run migrate:firestore
 *   node scripts/migrate-firestore.mjs --months=2026-11,2026-12
 *   node scripts/migrate-firestore.mjs --source=old-firestore --old-project=... --old-db=... --old-key=...
 */
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

const CANONICAL_LINES = [
  'ACCESSORIES',
  'CAT',
  'CRIMPING',
  'CUTTING',
  'JOINTING',
  'MVVS',
  'SMV',
  'WIRE COLLECT'
];

const LINE_ID_MAP = {
  ACCESSORIES: 'ACCESSORIES',
  CAT: 'CAT',
  CRIMPING: 'CRIMPING',
  CUTTING: 'CUTTING',
  JOINTING: 'JOINTING',
  MVVS: 'MVVS',
  SMV: 'SMV',
  'WIRE COLLECT': 'WIRE_COLLECT'
};

const GSHEET_URLS = {
  master: 'https://script.google.com/macros/s/AKfycbxdIgLtZN8YZyozcQrZ481IbnfiwvW1XRXKzirxBdTYbbQpCnrukdRADEU8y0K3B3or9A/exec',
  abs: 'https://script.google.com/macros/s/AKfycbxdIgLtZN8YZyozcQrZ481IbnfiwvW1XRXKzirxBdTYbbQpCnrukdRADEU8y0K3B3or9A/exec',
  ach: 'https://script.google.com/macros/s/AKfycbxK0c7XqtHmevfEWCbshBWm_I_SE5wEBPCR0-Z2tpVAaRcuAWPGIpPbBbvQS9YNruWRig/exec'
};

function parseDotEnv(filePath) {
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    for (const rawLine of fs.readFileSync(filePath, 'utf8').split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eq = line.indexOf('=');
      if (eq <= 0) continue;
      const k = line.slice(0, eq).trim();
      let v = line.slice(eq + 1).trim();
      if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) {
        v = v.slice(1, -1);
      }
      out[k] = v;
    }
  } catch (_e) { /* ignore */ }
  return out;
}

function getTargetConfig() {
  const envA = parseDotEnv(path.join(ROOT_DIR, '.env'));
  const envB = parseDotEnv(path.join(ROOT_DIR, '.env.local'));
  const pick = (k, fallback = '') => String(process.env[k] ?? envB[k] ?? envA[k] ?? '').trim() || fallback;
  return {
    projectId: pick('VITE_FIREBASE_PROJECT_ID', 'absach'),
    databaseId: pick('VITE_FIREBASE_DATABASE_ID', 'default'),
    apiKey: pick('VITE_FIREBASE_API_KEY', 'AIzaSyDfBLwj7FQrWHqGWhwygnarrM43kGjrFKY')
  };
}

function parseCliArgs(argv) {
  const args = {};
  for (const token of argv.slice(2)) {
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq === -1) args[token.slice(2)] = true;
    else args[token.slice(2, eq)] = token.slice(eq + 1);
  }
  return args;
}

function pad2(n) {
  return String(Number(n) || 0).padStart(2, '0');
}

function safeStr(val, maxLen, fallback = '') {
  const s = String(val ?? '').trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function canonicalLine(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/^LINE\s+/, '');
  if (!s) return '';
  if (s === 'ACC' || s === 'ACCESSORIS' || s === 'AKSESORIS' || s === 'AKSESORI') return 'ACCESSORIES';
  if (s === 'CRIMP' || s === 'CRIMPING LINE') return 'CRIMPING';
  if (s === 'CUT' || s === 'CUTTING LINE') return 'CUTTING';
  if (s === 'JOINT' || s === 'JOINTING LINE') return 'JOINTING';
  if (s === 'WC' || s === 'WIRE COLLECTION' || s === 'WIRE_COLLECT' || s === 'WIRE_COLLECTION' || s === 'WIRECOLLECT' || s === 'WIRECOLLECTION') return 'WIRE COLLECT';
  return s;
}

const FS_RESERVED_KEY_PREFIX = '$fs_esc$';

function escapeFirestoreFieldKey(key) {
  const k = String(key);
  if (k === '') return `${FS_RESERVED_KEY_PREFIX}empty`;
  if ((k.startsWith('__') && k.endsWith('__')) || k.startsWith(FS_RESERVED_KEY_PREFIX)) {
    return `${FS_RESERVED_KEY_PREFIX}${k}`;
  }
  return k;
}

function unescapeFirestoreFieldKey(key) {
  const k = String(key);
  if (k === `${FS_RESERVED_KEY_PREFIX}empty`) return '';
  if (k.startsWith(FS_RESERVED_KEY_PREFIX)) {
    return k.slice(FS_RESERVED_KEY_PREFIX.length);
  }
  return k;
}

function encodeRestValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) return { arrayValue: { values: val.map(encodeRestValue) } };
  if (typeof val === 'object') {
    const fields = {};
    for (const k of Object.keys(val)) {
      if (val[k] !== undefined) fields[escapeFirestoreFieldKey(k)] = encodeRestValue(val[k]);
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeRestFields(obj) {
  const fields = {};
  for (const k of Object.keys(obj || {})) {
    if (obj[k] !== undefined) fields[escapeFirestoreFieldKey(k)] = encodeRestValue(obj[k]);
  }
  return fields;
}

function decodeRestValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values) ? val.arrayValue.values.map(decodeRestValue) : [];
  }
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    for (const k of Object.keys(fields)) out[unescapeFirestoreFieldKey(k)] = decodeRestValue(fields[k]);
    return out;
  }
  return null;
}

async function restGetDoc(cfg, col, docId) {
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?key=${encodeURIComponent(cfg.apiKey)}`;
  const res = await fetch(url);
  const text = await res.text();
  if (res.status === 404) {
    return { exists: false, status: 404, raw: text, data: null };
  }
  if (!res.ok) {
    const err = new Error(`GET ${col}/${docId} failed (HTTP ${res.status}): ${text.slice(0, 260)}`);
    err.status = res.status;
    throw err;
  }
  const json = JSON.parse(text);
  const decoded = {};
  const fields = json.fields || {};
  for (const k of Object.keys(fields)) decoded[k] = decodeRestValue(fields[k]);
  return { exists: true, status: 200, data: decoded };
}

async function restCommitDocs(cfg, docs) {
  if (!Array.isArray(docs) || docs.length === 0) return;
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId)}/documents:commit?key=${encodeURIComponent(cfg.apiKey)}`;
  // Commit in small batches (5 docs per batch) to stay well within request payload limits
  const BATCH_SIZE = 5;
  for (let i = 0; i < docs.length; i += BATCH_SIZE) {
    const chunk = docs.slice(i, i + BATCH_SIZE);
    const writes = chunk.map((item) => ({
      update: {
        name: `projects/${cfg.projectId}/databases/${cfg.databaseId}/documents/${item.col}/${item.id}`,
        fields: encodeRestFields(item.data)
      },
      updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
    }));
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ writes })
    });
    if (!res.ok) {
      const txt = await res.text();
      const err = new Error(`COMMIT batch failed (HTTP ${res.status}): ${txt.slice(0, 320)}`);
      err.status = res.status;
      throw err;
    }
  }
}

function compactManpowerList(list) {
  const records = {};
  for (const mp of (Array.isArray(list) ? list : [])) {
    const nik = safeStr(mp?.nik, 40);
    if (!nik) continue;
    const sec = safeStr(mp?.section, 80, '-');
    const shift = safeStr(mp?.shift, 32, 'Shift A');
    const proses = safeStr(mp?.proses || mp?.kategori, 24, 'DIRECT').toUpperCase();
    const rec = {
      na: safeStr(mp?.name || mp?.nama, 120, nik),
      l: canonicalLine(mp?.line || mp?.rawLine) || 'ACCESSORIES'
    };
    if (sec && sec !== '-') rec.s = sec;
    if (shift && shift !== 'Shift A') rec.sh = shift;
    if (proses && proses !== 'DIRECT') rec.p = proses;
    const mpId = safeStr(mp?.mpId || mp?.mp_id, 40);
    if (mpId && mpId !== nik) rec.m = mpId;
    const joinDate = safeStr(mp?.joinDate || mp?.join_date, 16);
    if (joinDate) rec.j = joinDate.slice(0, 10);
    const oldNik = safeStr(mp?.oldNik || mp?.old_nik, 40);
    if (oldNik) rec.on = oldNik;
    const nc = safeStr(mp?.nikChangeDate || mp?.nik_change_date, 16);
    if (nc) rec.nc = nc.slice(0, 10);
    records[nik] = rec;
    if (Object.keys(records).length >= 2999) break;
  }
  return { records, count: Object.keys(records).length };
}

function parseGsheetAttendance(res, y, m) {
  if (res && res.attendance && typeof res.attendance === 'object') return res.attendance;
  const out = {};
  const src = res && res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : null;
  if (!src) return out;
  for (const k of Object.keys(src)) {
    const full = k.match(/^(\d{4})_(\d{1,2})_MP_(.+)_(\d+)$/);
    const sh = full ? null : k.match(/_MP_(.+)_(\d+)$/);
    if (full) {
      if (Number(full[1]) !== y || Number(full[2]) !== m) continue;
      const nik = full[3].trim();
      const d = String(parseInt(full[4], 10));
      if (!nik || d === 'NaN') continue;
      if (!out[nik]) out[nik] = {};
      out[nik][d] = src[k];
    } else if (sh) {
      const nik = sh[1].trim();
      const d = String(parseInt(sh[2], 10));
      if (!nik || d === 'NaN') continue;
      if (!out[nik]) out[nik] = {};
      out[nik][d] = src[k];
    }
  }
  return out;
}

function cleanAttendanceMap(rawAtt) {
  const data = {};
  let entryCount = 0;
  for (const nik of Object.keys(rawAtt || {})) {
    const cleanNik = safeStr(nik, 40);
    const days = rawAtt[nik];
    if (!cleanNik || !days || typeof days !== 'object') continue;
    const cleanDays = {};
    for (const d of Object.keys(days)) {
      const dn = Number(d);
      if (!Number.isInteger(dn) || dn < 1 || dn > 31) continue;
      const st = safeStr(days[d], 16);
      if (!st) continue;
      cleanDays[String(dn)] = st;
      entryCount++;
    }
    if (Object.keys(cleanDays).length > 0) data[cleanNik] = cleanDays;
  }
  return { data, entryCount };
}

function cleanNumericGrid(rawGrid) {
  const out = {};
  let count = 0;
  for (const nik of Object.keys(rawGrid || {})) {
    const cleanNik = safeStr(nik, 40);
    const days = rawGrid[nik];
    if (!cleanNik || !days || typeof days !== 'object') continue;
    const cleanDays = {};
    for (const d of Object.keys(days)) {
      const dn = Number(d);
      if (!Number.isInteger(dn) || dn < 1 || dn > 31) continue;
      const rv = days[d];
      if (rv === null || rv === undefined || rv === '') continue;
      const n = Number(rv);
      if (!Number.isFinite(n)) continue;
      cleanDays[String(dn)] = n;
      count++;
    }
    if (Object.keys(cleanDays).length > 0) out[cleanNik] = cleanDays;
  }
  return { out, count };
}

function cleanStatusGrid(rawGrid) {
  const out = {};
  let count = 0;
  for (const nik of Object.keys(rawGrid || {})) {
    const cleanNik = safeStr(nik, 40);
    const days = rawGrid[nik];
    if (!cleanNik || !days || typeof days !== 'object') continue;
    const cleanDays = {};
    for (const d of Object.keys(days)) {
      const dn = Number(d);
      if (!Number.isInteger(dn) || dn < 1 || dn > 31) continue;
      const st = safeStr(days[d], 20).toUpperCase();
      if (!st) continue;
      cleanDays[String(dn)] = st;
      count++;
    }
    if (Object.keys(cleanDays).length > 0) out[cleanNik] = cleanDays;
  }
  return { out, count };
}

function cleanAchievementPayload(rawAch) {
  const src = rawAch && typeof rawAch === 'object' ? rawAch : {};
  const o = cleanNumericGrid(src.OUTPUT);
  const w = cleanNumericGrid(src.WOS);
  const dt = cleanNumericGrid(src.DOWNTIME);
  const st = cleanStatusGrid(src.STATUS);
  const cleaned = { OUTPUT: o.out, WOS: w.out, DOWNTIME: dt.out, STATUS: st.out };
  let entryCount = o.count + w.count + dt.count + st.count;
  if (src.WC_PP_META && typeof src.WC_PP_META === 'object') {
    const wcMeta = {};
    for (const k of ['A', 'B', 'SUMMARY']) {
      if (src.WC_PP_META[k] && typeof src.WC_PP_META[k] === 'object') wcMeta[k] = src.WC_PP_META[k];
    }
    if (Object.keys(wcMeta).length > 0) {
      cleaned.WC_PP_META = wcMeta;
      entryCount += 1;
    }
  }
  return { cleaned, entryCount };
}

async function fetchGsheetJson(target, params) {
  const u = new URL(GSHEET_URLS[target]);
  for (const [k, v] of Object.entries(params || {})) u.searchParams.set(k, String(v));
  const res = await fetch(u.toString());
  if (!res.ok) return null;
  const txt = await res.text();
  if (!txt || txt.trimStart().startsWith('<')) return null;
  return JSON.parse(txt.replace(/^\uFEFF/, ''));
}

function parseMonthsList(raw) {
  if (raw) {
    return String(raw).split(',').map((s) => s.trim()).filter(Boolean).map((item) => {
      const m = item.match(/^(\d{4})[-_](\d{1,2})$/);
      if (!m) throw new Error(`Format bulan tidak valid: ${item} (gunakan YYYY-MM)`);
      return { year: Number(m[1]), month: Number(m[2]) };
    });
  }
  const now = new Date();
  const prev = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  return [
    { year: prev.getFullYear(), month: prev.getMonth() + 1 },
    { year: now.getFullYear(), month: now.getMonth() + 1 }
  ];
}

async function main() {
  const args = parseCliArgs(process.argv);
  const target = getTargetConfig();
  const sourceMode = String(args.source || 'gsheets').toLowerCase();
  const months = parseMonthsList(args.months);

  console.log(`[Migrate] Target Firebase: project=${target.projectId}, database=${target.databaseId}`);

  // 1. Pre-flight check: verify target database exists and rules allow bucket access
  try {
    const probe = await restGetDoc(target, 'meta', 'manifest');
    if (probe.status === 404 && probe.raw.includes('does not exist')) {
      console.error(`\n[ERROR] Database Firestore "${target.databaseId}" belum dibuat di proyek "${target.projectId}".`);
      console.error(`Buat database terlebih dahulu di: https://console.firebase.google.com/project/${target.projectId}/firestore`);
      process.exit(1);
    }
  } catch (probeErr) {
    if (probeErr && probeErr.status === 403) {
      console.error(`\n[ERROR] Database "${target.databaseId}" di proyek "${target.projectId}" sudah ditemukan, tetapi akses masih ditolak (HTTP 403 PERMISSION_DENIED).`);
      console.error(`Deploy/publish firestore.rules terlebih dahulu di: https://console.firebase.google.com/project/${target.projectId}/firestore/databases/${target.databaseId}/rules`);
      console.error('Atau lewat CLI: npx firebase deploy --only firestore\n');
      process.exit(1);
    }
    throw probeErr;
  }

  const version = Date.now();
  const docsToWrite = [];
  const bucketVersions = {};
  const activeYm = {};
  let masterVersion = 0;
  let targetsVersion = 0;
  let logsVersion = 0;

  if (sourceMode === 'old-firestore') {
    const oldCfg = {
      projectId: String(args['old-project'] || process.env.OLD_FIREBASE_PROJECT_ID || '').trim(),
      databaseId: String(args['old-db'] || process.env.OLD_FIREBASE_DATABASE_ID || '').trim(),
      apiKey: String(args['old-key'] || process.env.OLD_FIREBASE_API_KEY || '').trim()
    };
    if (!oldCfg.projectId || !oldCfg.databaseId || !oldCfg.apiKey) {
      throw new Error('Mode --source=old-firestore memerlukan --old-project, --old-db, dan --old-key.');
    }

    // Minimal-quota read: only 1 manifest + 3 static buckets + 1 bundle per month (~6 reads total!)
    const mf = await restGetDoc(oldCfg, 'meta', 'manifest');
    const masterDoc = await restGetDoc(oldCfg, 'buckets_master', 'current');
    const targetsDoc = await restGetDoc(oldCfg, 'buckets_targets', 'all');
    const logsDoc = await restGetDoc(oldCfg, 'buckets_logs', 'current');

    if (masterDoc.exists && masterDoc.data) {
      const { updatedAt: _u, ...rest } = masterDoc.data;
      docsToWrite.push({ col: 'buckets_master', id: 'current', data: { ...rest, version } });
      masterVersion = version;
    }
    if (targetsDoc.exists && targetsDoc.data) {
      const { updatedAt: _u, ...rest } = targetsDoc.data;
      docsToWrite.push({ col: 'buckets_targets', id: 'all', data: { ...rest, version } });
      targetsVersion = version;
    }
    if (logsDoc.exists && logsDoc.data) {
      const { updatedAt: _u, ...rest } = logsDoc.data;
      docsToWrite.push({ col: 'buckets_logs', id: 'current', data: { ...rest, version } });
      logsVersion = version;
    }

    const bundleKeys = Object.keys((mf.data && mf.data.bucketVersions) || {})
      .filter((k) => k.startsWith('bundle_'))
      .map((k) => k.slice(7));

    for (const ymId of bundleKeys) {
      const bDoc = await restGetDoc(oldCfg, 'buckets_month_bundle', ymId);
      if (!bDoc.exists || !bDoc.data) continue;
      const { updatedAt: _u, ...bRest } = bDoc.data;
      docsToWrite.push({ col: 'buckets_month_bundle', id: ymId, data: { ...bRest, version } });
      bucketVersions[`bundle_${ymId}`] = version;

      const y = Number(bDoc.data.year);
      const m = Number(bDoc.data.month);
      for (const ln of CANONICAL_LINES) {
        const lineId = LINE_ID_MAP[ln];
        const bktId = `${lineId}_${y}_${pad2(m)}`;
        const att = bDoc.data.attendance && bDoc.data.attendance[ln];
        if (att) {
          const { data, entryCount } = cleanAttendanceMap(att);
          docsToWrite.push({
            col: 'buckets_attendance',
            id: bktId,
            data: { line: ln, year: y, month: m, version, entryCount, data, source: 'migration', updatedBy: 'Migration Script' }
          });
          bucketVersions[`att_${bktId}`] = version;
          if (entryCount > 0) activeYm[ln] = `${y}-${pad2(m)}`;
        }
        const ach = bDoc.data.achievements && bDoc.data.achievements[ln];
        if (ach) {
          const { cleaned, entryCount } = cleanAchievementPayload(ach);
          const achBody = {
            line: ln, year: y, month: m, version, entryCount,
            OUTPUT: cleaned.OUTPUT, WOS: cleaned.WOS, DOWNTIME: cleaned.DOWNTIME, STATUS: cleaned.STATUS,
            source: 'migration', updatedBy: 'Migration Script'
          };
          if (cleaned.WC_PP_META) achBody.WC_PP_META = cleaned.WC_PP_META;
          docsToWrite.push({ col: 'buckets_achievements', id: bktId, data: achBody });
          bucketVersions[`ach_${bktId}`] = version;
          if (entryCount > 0) activeYm[ln] = `${y}-${pad2(m)}`;
        }
      }
    }
  } else {
    // GSheets live source (0 reads against old Firestore!)
    console.log('[Migrate] Menarik Master Manpower dari Google Sheets...');
    const masterJson = await fetchGsheetJson('master', { action: 'getManpower' });
    const masterArr = Array.isArray(masterJson)
      ? masterJson
      : ((masterJson && (masterJson.data || masterJson.manpower || masterJson.master)) || []);
    const { records, count } = compactManpowerList(masterArr);
    docsToWrite.push({
      col: 'buckets_master',
      id: 'current',
      data: {
        schemaVersion: 1,
        version,
        count,
        records,
        nikHistory: {},
        source: 'gsheets',
        updatedBy: 'Migration Script'
      }
    });
    masterVersion = version;
    console.log(`[Migrate] Master MP siap: ${count} karyawan.`);

    // Ensure singleton buckets_targets/all & buckets_logs/current exist (avoids 404 misses on cold load)
    docsToWrite.push({
      col: 'buckets_targets',
      id: 'all',
      data: {
        schemaVersion: 1,
        version,
        lines: {},
        source: 'gsheets',
        updatedBy: 'Migration Script'
      }
    });
    targetsVersion = version;

    docsToWrite.push({
      col: 'buckets_logs',
      id: 'current',
      data: {
        schemaVersion: 1,
        version,
        exclusions: {},
        orphanAlerts: {},
        source: 'gsheets',
        updatedBy: 'Migration Script'
      }
    });
    logsVersion = version;

    for (const ym of months) {
      const y = ym.year;
      const m = ym.month;
      const ymId = `${y}_${pad2(m)}`;
      const bundleAtt = {};
      const bundleAch = {};
      console.log(`[Migrate] Menarik data bulan ${y}-${pad2(m)} untuk 8 line...`);

      const lineResults = await Promise.all(CANONICAL_LINES.map(async (ln) => {
        const [attJson, achJson] = await Promise.all([
          fetchGsheetJson('abs', { action: 'getAttendance', line: ln, year: y, month: m }).catch(() => null),
          fetchGsheetJson('ach', { action: 'getAchievements', line: ln, year: y, month: m }).catch(() => null)
        ]);
        const attParsed = cleanAttendanceMap(parseGsheetAttendance(attJson, y, m));
        const achParsed = cleanAchievementPayload((achJson && achJson.achievements) || {});
        return { ln, attParsed, achParsed };
      }));

      for (const { ln, attParsed, achParsed } of lineResults) {
        const lineId = LINE_ID_MAP[ln];
        const bktId = `${lineId}_${y}_${pad2(m)}`;

        docsToWrite.push({
          col: 'buckets_attendance',
          id: bktId,
          data: {
            line: ln, year: y, month: m, version, entryCount: attParsed.entryCount,
            data: attParsed.data, source: 'gsheets', updatedBy: 'Migration Script'
          }
        });
        bucketVersions[`att_${bktId}`] = version;

        const achBody = {
          line: ln, year: y, month: m, version, entryCount: achParsed.entryCount,
          OUTPUT: achParsed.cleaned.OUTPUT,
          WOS: achParsed.cleaned.WOS,
          DOWNTIME: achParsed.cleaned.DOWNTIME,
          STATUS: achParsed.cleaned.STATUS,
          source: 'gsheets',
          updatedBy: 'Migration Script'
        };
        if (achParsed.cleaned.WC_PP_META) achBody.WC_PP_META = achParsed.cleaned.WC_PP_META;
        docsToWrite.push({ col: 'buckets_achievements', id: bktId, data: achBody });
        bucketVersions[`ach_${bktId}`] = version;

        bundleAtt[ln] = attParsed.data;
        bundleAch[ln] = achParsed.cleaned;
        if (attParsed.entryCount > 0 || achParsed.entryCount > 0) {
          activeYm[ln] = `${y}-${pad2(m)}`;
        }
        console.log(`  - ${ln} (${y}-${pad2(m)}): ${attParsed.entryCount} absensi, ${achParsed.entryCount} achievement`);
      }

      docsToWrite.push({
        col: 'buckets_month_bundle',
        id: ymId,
        data: {
          year: y, month: m, version,
          attendance: bundleAtt,
          achievements: bundleAch,
          source: 'gsheets',
          updatedBy: 'Migration Script'
        }
      });
      bucketVersions[`bundle_${ymId}`] = version;
    }
  }

  // Final single manifest write summarizing all buckets
  docsToWrite.push({
    col: 'meta',
    id: 'manifest',
    data: {
      schemaVersion: 1,
      masterVersion,
      targetsVersion,
      logsVersion,
      bucketVersions,
      activeYm,
      lastSource: sourceMode === 'old-firestore' ? 'migration' : 'gsheets',
      updatedBy: 'Migration Script'
    }
  });

  console.log(`[Migrate] Menulis ${docsToWrite.length} dokumen bucket ke ${target.projectId}/${target.databaseId}...`);
  await restCommitDocs(target, docsToWrite);
  console.log(`[Migrate] SUKSES! ${docsToWrite.length} dokumen berhasil dimigrasikan.`);
}

main().catch((err) => {
  console.error('[Migrate] Gagal:', err?.message || err);
  process.exit(1);
});
