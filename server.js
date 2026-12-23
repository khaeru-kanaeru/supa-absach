import express from 'express';
import fs from 'fs';
import path from 'path';
import zlib from 'zlib';
import { fileURLToPath } from 'url';

let _excelJsPromise = null;
function getExcelJS() {
  if (!_excelJsPromise) {
    _excelJsPromise = import('exceljs').then((m) => m.default || m);
  }
  return _excelJsPromise;
}

let _pdfLibsPromise = null;
function getPdfLibs() {
  if (!_pdfLibsPromise) {
    _pdfLibsPromise = Promise.all([import('jspdf'), import('jspdf-autotable')]).then(([jspdfMod, autoTableMod]) => ({
      jsPDF: jspdfMod.jsPDF || jspdfMod.default?.jsPDF || jspdfMod.default,
      autoTable: autoTableMod.default || autoTableMod.autoTable || autoTableMod
    }));
  }
  return _pdfLibsPromise;
}

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';

app.use(express.json({ limit: '12mb' }));

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, status: 'ready' });
});

// Lightweight in-memory SSE hub for realtime Distribusi MP sync across tabs & windows
const syncClients = new Set();
let lastSyncEvent = null;

app.get('/api/sync-events', (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders?.();

  res.write(`event: connected\ndata: ${JSON.stringify({ ok: true, lastSyncEvent })}\n\n`);
  syncClients.add(res);

  const keepAlive = setInterval(() => {
    try {
      res.write(': keepalive\n\n');
    } catch (_e) {
      clearInterval(keepAlive);
      syncClients.delete(res);
    }
  }, 25000);

  req.on('close', () => {
    clearInterval(keepAlive);
    syncClients.delete(res);
  });
});

app.post('/api/sync-broadcast', (req, res) => {
  const payload = {
    id: req.body?.id || `SYNC_${Date.now()}`,
    timestamp: req.body?.timestamp || new Date().toISOString(),
    triggeredBy: req.body?.triggeredBy || 'Distribusi MP',
    totalMp: Number(req.body?.totalMp || 0),
    changes: req.body?.changes || {},
    masterPool: Array.isArray(req.body?.masterPool) ? req.body.masterPool : null
  };
  lastSyncEvent = payload;

  const msg = `event: mp-sync\ndata: ${JSON.stringify(payload)}\n\n`;
  for (const client of syncClients) {
    try {
      client.write(msg);
    } catch (_e) {
      syncClients.delete(client);
    }
  }

  res.json({ ok: true, delivered: syncClients.size, event: { ...payload, masterPool: undefined } });
});

app.get('/api/sync-latest', (_req, res) => {
  res.json({ ok: true, lastSyncEvent });
});

/* ================= GOOGLE SHEETS MASTER MANPOWER & MIGRATION PROXY ================= */
const GSHEET_MASTER_URL = process.env.GSHEET_MASTER_URL || 'https://script.google.com/macros/s/AKfycbxdIgLtZN8YZyozcQrZ481IbnfiwvW1XRXKzirxBdTYbbQpCnrukdRADEU8y0K3B3or9A/exec';
const GSHEET_ABSENSI_URL = process.env.GSHEET_ABSENSI_URL || GSHEET_MASTER_URL;
const GSHEET_ACHIEVEMENT_URL = process.env.GSHEET_ACHIEVEMENT_URL || 'https://script.google.com/macros/s/AKfycbxK0c7XqtHmevfEWCbshBWm_I_SE5wEBPCR0-Z2tpVAaRcuAWPGIpPbBbvQS9YNruWRig/exec';
const ALLOWED_MASTER_QUERY_KEYS = ['action', 'line', 'shift', 'year', 'month', '_cb'];
const ALLOWED_GOOGLE_HOSTS = new Set([
  'script.google.com',
  'script.googleusercontent.com',
  'docs.google.com'
]);

function validateAllowlistedGoogleUrl(rawUrl) {
  let parsed;
  try {
    parsed = new URL(String(rawUrl || '').trim());
  } catch (_e) {
    return null;
  }
  if (parsed.protocol !== 'https:') return null;
  if (parsed.username || parsed.password) return null;
  if (parsed.port && parsed.port !== '443') return null;
  const host = parsed.hostname.toLowerCase();
  if (!ALLOWED_GOOGLE_HOSTS.has(host)) return null;
  return parsed;
}

async function fetchAllowlistedGoogleGet(initialUrl, maxRedirects = 5) {
  let current = validateAllowlistedGoogleUrl(initialUrl);
  if (!current) {
    throw new Error('URL Google Sheets tidak valid atau tidak termasuk domain resmi Google (script.google.com / docs.google.com).');
  }

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(current.toString(), {
      method: 'GET',
      redirect: 'manual',
      headers: { Accept: 'application/json, text/csv, text/plain, */*' },
      signal: AbortSignal.timeout(25000)
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      const nextUrl = new URL(loc, current.toString());
      const validatedNext = validateAllowlistedGoogleUrl(nextUrl.toString());
      if (!validatedNext) {
        throw new Error('Redirect mengarah ke host di luar domain Google yang diizinkan.');
      }
      current = validatedNext;
      continue;
    }

    return res;
  }

  throw new Error('Terlalu banyak redirect saat mengakses Google Sheets.');
}

async function fetchAllowlistedGooglePost(initialUrl, jsonBody, maxRedirects = 5) {
  let current = validateAllowlistedGoogleUrl(initialUrl);
  if (!current || current.hostname.toLowerCase() === 'docs.google.com') {
    throw new Error('Endpoint Google Apps Script backup tidak valid.');
  }

  let method = 'POST';
  let body = jsonBody;

  for (let hop = 0; hop <= maxRedirects; hop++) {
    const res = await fetch(current.toString(), {
      method,
      redirect: 'manual',
      headers: {
        'Content-Type': 'text/plain;charset=utf-8',
        Accept: 'application/json, text/plain, */*'
      },
      body: method === 'POST' ? body : undefined,
      signal: AbortSignal.timeout(25000)
    });

    if (res.status >= 300 && res.status < 400) {
      const loc = res.headers.get('location');
      if (!loc) return res;
      const nextUrl = new URL(loc, current.toString());
      const validatedNext = validateAllowlistedGoogleUrl(nextUrl.toString());
      if (!validatedNext) {
        throw new Error('Redirect backup mengarah ke host di luar domain Google yang diizinkan.');
      }
      current = validatedNext;
      if (res.status !== 307 && res.status !== 308) {
        method = 'GET';
        body = undefined;
      }
      continue;
    }

    return res;
  }

  throw new Error('Terlalu banyak redirect saat mengirim backup ke Google Sheets.');
}

function resolveGsheetBackupTargetUrl(targetHint, actionHint) {
  const target = String(targetHint || '').trim().toLowerCase();
  const action = String(actionHint || '').trim();
  if (target === 'ach' || action === 'saveBatchAchievements' || action === 'saveAchievements') {
    return { kind: 'ach', url: GSHEET_ACHIEVEMENT_URL };
  }
  if (target === 'abs' || action === 'saveBatchAttendance' || action === 'saveAttendance') {
    return { kind: 'abs', url: GSHEET_ABSENSI_URL };
  }
  return { kind: 'master', url: GSHEET_MASTER_URL };
}

app.get('/api/gsheet-proxy', async (req, res) => {
  try {
    const rawTarget = typeof req.query.targetUrl === 'string' ? req.query.targetUrl.trim() : '';
    const queryTarget = typeof req.query.target === 'string' ? req.query.target.trim().toLowerCase() : '';
    let baseUrl = queryTarget === 'ach' ? GSHEET_ACHIEVEMENT_URL : GSHEET_MASTER_URL;

    if (rawTarget) {
      const validated = validateAllowlistedGoogleUrl(rawTarget);
      if (!validated) {
        return res.status(400).json({
          ok: false,
          error: 'URL target harus menggunakan HTTPS dari script.google.com atau docs.google.com.'
        });
      }
      // If user pasted a standard Google Sheets document link, normalize to CSV export
      if (validated.hostname.toLowerCase() === 'docs.google.com') {
        const docMatch = validated.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
        if (!docMatch) {
          return res.status(400).json({
            ok: false,
            error: 'Link Google Sheets tidak valid. Pastikan format https://docs.google.com/spreadsheets/d/...'
          });
        }
        const gid = validated.searchParams.get('gid') || '';
        const csvUrl = new URL(`https://docs.google.com/spreadsheets/d/${docMatch[1]}/export?format=csv`);
        if (gid && /^\d+$/.test(gid)) csvUrl.searchParams.set('gid', gid);
        baseUrl = csvUrl.toString();
      } else {
        baseUrl = validated.toString();
      }
    }

    const targetUrl = new URL(baseUrl);
    if (targetUrl.hostname.toLowerCase() !== 'docs.google.com') {
      for (const key of ALLOWED_MASTER_QUERY_KEYS) {
        const val = req.query[key];
        if (typeof val !== 'string' || val.length === 0 || val.length > 120) continue;
        if (key === 'year' && !/^\d{4}$/.test(val)) continue;
        if (key === 'month' && !/^(?:[1-9]|0[1-9]|1[0-2])$/.test(val)) continue;
        targetUrl.searchParams.set(key, val);
      }
      if (!targetUrl.searchParams.get('action')) {
        targetUrl.searchParams.set('action', queryTarget === 'ach' ? 'getAchievements' : 'getManpower');
      }
    }

    const upstream = await fetchAllowlistedGoogleGet(targetUrl.toString());
    const text = await upstream.text();
    const trimmed = String(text || '').replace(/^\uFEFF/, '').trimStart();

    if (trimmed.startsWith('<')) {
      return res.status(500).json({
        ok: false,
        htmlError: true,
        upstreamStatus: 502,
        error: 'Google Sheets / Apps Script mengembalikan halaman HTML (periksa izin akses Anyone / publikasi Web App).'
      });
    }
    if (!upstream.ok) {
      return res.status(500).json({ ok: false, upstreamStatus: upstream.status, error: `Google Sheets mengembalikan HTTP ${upstream.status}` });
    }

    res.setHeader('Cache-Control', 'no-store');
    if (targetUrl.hostname.toLowerCase() === 'docs.google.com' || (trimmed && !trimmed.startsWith('{') && !trimmed.startsWith('['))) {
      return res.json({ ok: true, format: 'csv', rawText: text });
    }

    const parsed = JSON.parse(text);
    return res.json(parsed);
  } catch (err) {
    return res.status(500).json({
      ok: false,
      timeout: true,
      error: err instanceof Error ? err.message : 'Gagal menghubungi Google Sheets.'
    });
  }
});

app.post('/api/gsheet-proxy', async (req, res) => {
  if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
    return res.status(400).json({ ok: false, error: 'Payload JSON tidak valid.' });
  }
  try {
    const payload = { ...req.body };
    const targetHint = payload.target;
    delete payload.target;
    delete payload.targetUrl;

    const resolved = resolveGsheetBackupTargetUrl(targetHint, payload.action || payload.altAction);
    const upstream = await fetchAllowlistedGooglePost(resolved.url, JSON.stringify(payload));

    const text = await upstream.text();
    const trimmed = String(text || '').replace(/^\uFEFF/, '').trimStart();
    if (trimmed.startsWith('<')) {
      return res.status(500).json({
        ok: false,
        htmlError: true,
        upstreamStatus: 502,
        target: resolved.kind,
        error: `Web App Google Sheets (${resolved.kind}) mengembalikan halaman HTML saat simpan backup.`
      });
    }
    try {
      const parsed = JSON.parse(trimmed);
      return res.json(parsed);
    } catch (_e) {
      return res.json({ ok: true, target: resolved.kind, raw: trimmed.slice(0, 500) });
    }
  } catch (err) {
    return res.status(500).json({
      ok: false,
      timeout: true,
      error: err instanceof Error ? err.message : 'Gagal mengirim backup ke Google Sheets.'
    });
  }
});

/* ================= SUPABASE READ-ONLY RESILIENT PROXY (/api/supabase-read) ================= */
const SB_CANONICAL_LINES = new Set([
  'ACCESSORIES',
  'CAT',
  'CRIMPING',
  'CUTTING',
  'JOINTING',
  'MVVS',
  'SMV',
  'WIRE COLLECT'
]);

const SB_LINE_ALIAS_MAP = {
  ACC: 'ACCESSORIES',
  ACCESSORIES: 'ACCESSORIES',
  ACCESSORIS: 'ACCESSORIES',
  AKSESORIS: 'ACCESSORIES',
  AKSESORI: 'ACCESSORIES',
  CAT: 'CAT',
  CRIMP: 'CRIMPING',
  CRIMPING: 'CRIMPING',
  'CRIMPING LINE': 'CRIMPING',
  CUT: 'CUTTING',
  CUTTING: 'CUTTING',
  'CUTTING LINE': 'CUTTING',
  JOINT: 'JOINTING',
  JOINTING: 'JOINTING',
  'JOINTING LINE': 'JOINTING',
  MVVS: 'MVVS',
  SMV: 'SMV',
  WC: 'WIRE COLLECT',
  'WIRE COLLECT': 'WIRE COLLECT',
  'WIRE COLLECTION': 'WIRE COLLECT',
  WIRE_COLLECT: 'WIRE COLLECT',
  WIRE_COLLECTION: 'WIRE COLLECT',
  WIRECOLLECT: 'WIRE COLLECT',
  WIRECOLLECTION: 'WIRE COLLECT'
};

let _cachedServerSupabaseConfig = null;
function getServerSupabaseConfig() {
  if (_cachedServerSupabaseConfig) return _cachedServerSupabaseConfig;
  let url = String(process.env.SUPABASE_URL || '').trim();
  let anonKey = String(process.env.SUPABASE_ANON_KEY || '').trim();
  if (!url || !anonKey) {
    try {
      const cfgPath = path.join(__dirname, 'config.js');
      const raw = fs.readFileSync(cfgPath, 'utf8');
      if (!url) {
        const mUrl = raw.match(/const\s+SUPABASE_URL\s*=\s*["']([^"']+)["']/);
        if (mUrl) url = mUrl[1].trim();
      }
      if (!anonKey) {
        const mKey = raw.match(/const\s+SUPABASE_ANON_KEY\s*=\s*["']([^"']+)["']/);
        if (mKey) anonKey = mKey[1].trim();
      }
    } catch (_e) { /* ignore */ }
  }
  url = url.replace(/\/rest\/v1\/?$/i, '').replace(/\/+$/, '');
  let validBase = '';
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (parsed.protocol === 'https:' && !parsed.username && !parsed.password && host.endsWith('.supabase.co')) {
      validBase = parsed.origin;
    }
  } catch (_e) {
    validBase = '';
  }
  _cachedServerSupabaseConfig = { baseUrl: validBase, anonKey };
  return _cachedServerSupabaseConfig;
}

function normalizeCanonicalLineForProxy(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/^LINE\s+/, '');
  const mapped = SB_LINE_ALIAS_MAP[s] || s;
  return SB_CANONICAL_LINES.has(mapped) ? mapped : '';
}

const SB_MANPOWER_SELECT_COLS = 'nik,mp_id,name,line,section,shift,proses,join_date,old_nik,nik_change_date,explicit_line';
const SB_LINE_TARGET_SELECT_COLS = 'line,section,target_output,target_wos,pct_lt1m,pct_1_3m,pct_4_6m,pct_6_12m,pct_gt1y,version,updated_at,updated_by';
const _sbReadCache = new Map();
const SB_READ_CACHE_MAX = 250;
let _sbServerQuotaRestrictedUntil = 0;

function isQuotaRestrictedBodyOrStatus(status, bodyText) {
  if (status === 402) return true;
  const s = String(bodyText || '').toLowerCase();
  return s.includes('exceed_egress_quota') || s.includes('exceed_realtime_message_count_quota') || s.includes('spend cap') || s.includes('payment required');
}

function getServerReadCacheTtlMs(action, year, month) {
  if (action === 'manpower' || action === 'line_targets' || action === 'exclusions' || action === 'orphan_alerts') {
    return 10 * 60 * 1000; // 10 minutes
  }
  if (action === 'latest_ym') {
    return 5 * 60 * 1000;
  }
  if (action === 'attendance' || action === 'achievements') {
    const now = new Date();
    const curYm = now.getFullYear() * 12 + (now.getMonth() + 1);
    const reqYm = Number(year || 0) * 12 + Number(month || 0);
    if (reqYm > 0 && reqYm < curYm) {
      return 60 * 60 * 1000; // Historical completed months: 60 minutes
    }
    return 5 * 60 * 1000; // Active month: 5 minutes
  }
  return 5 * 60 * 1000;
}

function setServerReadCache(key, data, ttlMs) {
  if (!key || !data) return;
  if (_sbReadCache.size >= SB_READ_CACHE_MAX) {
    const firstKey = _sbReadCache.keys().next().value;
    if (firstKey !== undefined) _sbReadCache.delete(firstKey);
  }
  _sbReadCache.set(key, { data, expiresAt: Date.now() + ttlMs, cachedAt: Date.now() });
}

function invalidateServerReadCache(opts) {
  const o = opts || {};
  const action = String(o.action || '').trim().toLowerCase();
  const line = o.line ? normalizeCanonicalLineForProxy(o.line) : '';
  const year = o.year ? String(Number(o.year)) : '';
  const month = o.month ? String(Number(o.month)) : '';

  if (o.clearQuota) {
    _sbServerQuotaRestrictedUntil = 0;
  }

  for (const key of Array.from(_sbReadCache.keys())) {
    const [kAction, , kLine, kYear, kMonth] = key.split('|');
    if (action && kAction !== action) continue;
    if (line && kLine && kLine !== line) continue;
    if (year && kYear && kYear !== year) continue;
    if (month && kMonth && kMonth !== month) continue;
    _sbReadCache.delete(key);
    if (action === 'attendance' || action === 'achievements') {
      // Also clear latest_ym for this line
      for (const lk of Array.from(_sbReadCache.keys())) {
        if (lk.startsWith('latest_ym|') && (!line || lk.includes(`|${line}|`))) {
          _sbReadCache.delete(lk);
        }
      }
    }
  }
}

async function fetchSupabaseRestPage(baseUrl, anonKey, tableName, queryParams, from, to, requestCount) {
  const endpoint = new URL(`/rest/v1/${tableName}`, baseUrl);
  Object.keys(queryParams || {}).forEach((k) => {
    if (queryParams[k] !== undefined && queryParams[k] !== null && queryParams[k] !== '') {
      endpoint.searchParams.set(k, String(queryParams[k]));
    }
  });

  const headers = {
    apikey: anonKey,
    Authorization: `Bearer ${anonKey}`,
    Accept: 'application/json',
    Range: `${from}-${to}`
  };
  if (requestCount) {
    headers.Prefer = 'count=exact';
  }

  let lastErr = null;
  for (let attempt = 0; attempt < 2; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const res = await fetch(endpoint.toString(), {
        method: 'GET',
        headers,
        redirect: 'error',
        signal: controller.signal
      });
      clearTimeout(timer);
      if (!res.ok) {
        const bodyText = await res.text().catch(() => '');
        const isQuota = isQuotaRestrictedBodyOrStatus(res.status, bodyText);
        if (isQuota) {
          _sbServerQuotaRestrictedUntil = Date.now() + 10 * 60 * 1000;
        }
        const err = new Error(`Supabase REST HTTP ${res.status}: ${bodyText.slice(0, 180)}`);
        err.statusCode = isQuota ? 402 : res.status;
        err.isQuotaError = isQuota;
        // NEVER retry 4xx errors (400, 401, 402, 403, 404)
        if (res.status >= 500 && attempt === 0) {
          lastErr = err;
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        throw err;
      }
      const contentRange = res.headers.get('content-range') || '';
      const totalMatch = contentRange.match(/\/(\d+)$/);
      const totalCount = totalMatch ? Number(totalMatch[1]) : null;
      const rows = await res.json();
      return { rows: Array.isArray(rows) ? rows : [], totalCount };
    } catch (err) {
      clearTimeout(timer);
      lastErr = err;
      if ((err && err.statusCode && err.statusCode >= 400 && err.statusCode < 500) || (err && err.isQuotaError)) {
        throw err;
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
        continue;
      }
    }
  }
  throw lastErr || new Error('Gagal membaca data dari Supabase.');
}

async function fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, tableName, queryParams, pageSize = 1000) {
  const first = await fetchSupabaseRestPage(baseUrl, anonKey, tableName, queryParams, 0, pageSize - 1, true);
  const allRows = first.rows.slice();
  if (first.rows.length < pageSize) {
    return allRows;
  }

  if (Number.isFinite(first.totalCount) && first.totalCount > pageSize) {
    const cappedTotal = Math.min(first.totalCount, 100000);
    const ranges = [];
    for (let from = pageSize; from < cappedTotal; from += pageSize) {
      ranges.push([from, Math.min(from + pageSize - 1, cappedTotal - 1)]);
    }
    const batchConcurrency = 4;
    for (let i = 0; i < ranges.length; i += batchConcurrency) {
      const slice = ranges.slice(i, i + batchConcurrency);
      const pages = await Promise.all(
        slice.map(([f, t]) => fetchSupabaseRestPage(baseUrl, anonKey, tableName, queryParams, f, t, false))
      );
      pages.forEach((p) => {
        if (Array.isArray(p.rows) && p.rows.length > 0) allRows.push(...p.rows);
      });
    }
    return allRows;
  }

  let from = pageSize;
  for (let page = 1; page < 100; page++) {
    const next = await fetchSupabaseRestPage(baseUrl, anonKey, tableName, queryParams, from, from + pageSize - 1, false);
    if (next.rows.length > 0) allRows.push(...next.rows);
    if (next.rows.length < pageSize) break;
    from += pageSize;
  }
  return allRows;
}

const _sbProxyInFlight = new Map();

app.post('/api/supabase-cache-invalidate', (req, res) => {
  const b = req.body || {};
  const actions = Array.isArray(b.actions) ? b.actions : (b.action ? [b.action] : ['']);
  actions.forEach((act) => {
    invalidateServerReadCache({
      action: act,
      line: b.line,
      year: b.year,
      month: b.month,
      clearQuota: Boolean(b.clearQuota)
    });
  });
  res.json({ ok: true, cacheSize: _sbReadCache.size });
});

const _FB_LINE_MONTH_ID_RE = /^(ACCESSORIES|CAT|CRIMPING|CUTTING|JOINTING|MVVS|SMV|WIRE_COLLECT)_20[2-9][0-9]_(0[1-9]|1[0-2])$/;
const _FB_YM_ID_RE = /^20[2-9][0-9]_(0[1-9]|1[0-2])$/;
const _FB_CACHE_DIR = path.join(__dirname, '.cache');
const _FB_CACHE_FILE = path.join(_FB_CACHE_DIR, 'firestore-buckets-v2.json');
const _FB_CACHE_MAX_ENTRIES = 80;
const _FB_MANIFEST_TTL_MS = 90 * 1000;            // 90s shared across ALL users
const _FB_MANIFEST_FORCE_MIN_MS = 20 * 1000;      // Even if 100 users mash Refresh, max 1 RU per 20s
const _FB_ACTIVE_BUCKET_TTL_MS = 6 * 60 * 60 * 1000; // 6h (version-gated by manifest)
const _FB_HISTORY_BUCKET_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7d for archived past months
const _FB_QUOTA_COOLDOWN_MS = 15 * 60 * 1000;     // 15m circuit breaker on HTTP 429

const _FB_DEFAULT_PUBLIC_CONFIG = Object.freeze({
  apiKey: 'AIzaSyDfBLwj7FQrWHqGWhwygnarrM43kGjrFKY',
  authDomain: 'absach.firebaseapp.com',
  projectId: 'absach',
  storageBucket: 'absach.firebasestorage.app',
  messagingSenderId: '558422027815',
  appId: '1:558422027815:web:6e1a56e1990cfd4f44e802',
  databaseId: 'default'
});

let _fbServerCfgCache = null;
const _fbDocCache = new Map();       // key: `${col}/${docId}` -> { text, status, version, cachedAt, lastHitAt, etag, stale }
const _fbDocInFlight = new Map();    // singleflight deduplication across concurrent users
let _fbQuotaCooldownUntil = 0;
let _fbDiskFlushTimer = null;

function readDotEnvVarsSync(filePath) {
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const raw = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of raw.split(/\r?\n/)) {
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

function getFirebaseServerConfig() {
  if (_fbServerCfgCache) return _fbServerCfgCache;
  const dotEnv = readDotEnvVarsSync(path.join(__dirname, '.env'));
  const dotEnvLocal = readDotEnvVarsSync(path.join(__dirname, '.env.local'));
  const pick = (envKey, fallback) =>
    String(process.env[envKey] ?? dotEnvLocal[envKey] ?? dotEnv[envKey] ?? '').trim() || fallback;

  _fbServerCfgCache = {
    apiKey: pick('VITE_FIREBASE_API_KEY', _FB_DEFAULT_PUBLIC_CONFIG.apiKey),
    authDomain: pick('VITE_FIREBASE_AUTH_DOMAIN', _FB_DEFAULT_PUBLIC_CONFIG.authDomain),
    projectId: pick('VITE_FIREBASE_PROJECT_ID', _FB_DEFAULT_PUBLIC_CONFIG.projectId),
    storageBucket: pick('VITE_FIREBASE_STORAGE_BUCKET', _FB_DEFAULT_PUBLIC_CONFIG.storageBucket),
    messagingSenderId: pick('VITE_FIREBASE_MESSAGING_SENDER_ID', _FB_DEFAULT_PUBLIC_CONFIG.messagingSenderId),
    appId: pick('VITE_FIREBASE_APP_ID', _FB_DEFAULT_PUBLIC_CONFIG.appId),
    databaseId: pick('VITE_FIREBASE_DATABASE_ID', _FB_DEFAULT_PUBLIC_CONFIG.databaseId)
  };
  return _fbServerCfgCache;
}

function isAllowedFirestoreBucketDoc(col, docId) {
  if (col === 'meta') return docId === 'manifest';
  if (col === 'buckets_master') return docId === 'current';
  if (col === 'buckets_targets') return docId === 'all';
  if (col === 'buckets_logs') return docId === 'current';
  if (col === 'buckets_attendance' || col === 'buckets_achievements') {
    return _FB_LINE_MONTH_ID_RE.test(docId);
  }
  if (col === 'buckets_month_bundle') return _FB_YM_ID_RE.test(docId);
  return false;
}

function isHistoricalBucketDoc(col, docId) {
  let y = 0;
  let m = 0;
  if (col === 'buckets_month_bundle') {
    const mm = docId.match(/^(\d{4})_(\d{2})$/);
    if (mm) { y = Number(mm[1]); m = Number(mm[2]); }
  } else if (col === 'buckets_attendance' || col === 'buckets_achievements') {
    const mm = docId.match(/_(\d{4})_(\d{2})$/);
    if (mm) { y = Number(mm[1]); m = Number(mm[2]); }
  }
  if (!y || !m) return false;
  const now = new Date();
  const curY = now.getFullYear();
  const curM = now.getMonth() + 1;
  return y < curY || (y === curY && m < curM);
}

function extractRestDocVersion(text) {
  try {
    const j = JSON.parse(text);
    const f = j && j.fields;
    if (!f) return 0;
    if (f.version && (f.version.integerValue || f.version.doubleValue)) {
      return Number(f.version.integerValue || f.version.doubleValue) || 0;
    }
    if (f.masterVersion || f.bucketVersions) {
      return Number(f.masterVersion?.integerValue || 0) + Object.keys(f.bucketVersions?.mapValue?.fields || {}).length;
    }
  } catch (_e) { /* ignore */ }
  return 0;
}

function parseCachedManifestInfo() {
  const entry = _fbDocCache.get('meta/manifest');
  if (!entry || !entry.text) return null;
  try {
    const j = JSON.parse(entry.text);
    const f = j && j.fields;
    if (!f) return null;
    const bv = {};
    const bvFields = f.bucketVersions?.mapValue?.fields || {};
    Object.keys(bvFields).forEach((k) => {
      bv[k] = Number(bvFields[k]?.integerValue || bvFields[k]?.doubleValue || 0);
    });
    return {
      masterVersion: Number(f.masterVersion?.integerValue || 0),
      targetsVersion: Number(f.targetsVersion?.integerValue || 0),
      logsVersion: Number(f.logsVersion?.integerValue || 0),
      bucketVersions: bv
    };
  } catch (_e) {
    return null;
  }
}

function getExpectedVersionFromManifest(mf, col, docId) {
  if (!mf) return 0;
  if (col === 'buckets_master' && docId === 'current') return mf.masterVersion || 0;
  if (col === 'buckets_targets' && docId === 'all') return mf.targetsVersion || 0;
  if (col === 'buckets_logs' && docId === 'current') return mf.logsVersion || 0;
  if (col === 'buckets_attendance') return Number(mf.bucketVersions?.[`att_${docId}`] || 0);
  if (col === 'buckets_achievements') return Number(mf.bucketVersions?.[`ach_${docId}`] || 0);
  if (col === 'buckets_month_bundle') return Number(mf.bucketVersions?.[`bundle_${docId}`] || 0);
  return 0;
}

function reconcileCacheAgainstManifest(mf) {
  if (!mf) return;
  for (const [key, entry] of _fbDocCache.entries()) {
    if (key === 'meta/manifest') continue;
    const slash = key.indexOf('/');
    if (slash === -1) continue;
    const col = key.slice(0, slash);
    const docId = key.slice(slash + 1);
    const expected = getExpectedVersionFromManifest(mf, col, docId);
    if (expected > 0 && Number(entry.version || 0) < expected) {
      entry.stale = true;
    }
  }
}

function scheduleFbDiskFlush() {
  if (_fbDiskFlushTimer) return;
  _fbDiskFlushTimer = setTimeout(() => {
    _fbDiskFlushTimer = null;
    try {
      fs.mkdirSync(_FB_CACHE_DIR, { recursive: true });
      const dump = {};
      for (const [k, v] of _fbDocCache.entries()) {
        if (v && v.status === 200 && typeof v.text === 'string' && v.text.length > 2) {
          dump[k] = {
            text: v.text,
            status: v.status,
            version: v.version || 0,
            cachedAt: v.cachedAt || Date.now(),
            etag: v.etag || ''
          };
        }
      }
      const tmp = `${_FB_CACHE_FILE}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ savedAt: Date.now(), docs: dump }));
      fs.renameSync(tmp, _FB_CACHE_FILE);
    } catch (_e) { /* ignore read-only disk */ }
  }, 2000);
}

function loadFbDiskCacheOnce() {
  try {
    if (!fs.existsSync(_FB_CACHE_FILE)) return;
    const parsed = JSON.parse(fs.readFileSync(_FB_CACHE_FILE, 'utf8'));
    const docs = parsed && parsed.docs && typeof parsed.docs === 'object' ? parsed.docs : {};
    const now = Date.now();
    Object.keys(docs).forEach((k) => {
      const slash = k.indexOf('/');
      if (slash === -1) return;
      const col = k.slice(0, slash);
      const docId = k.slice(slash + 1);
      if (!isAllowedFirestoreBucketDoc(col, docId)) return;
      const item = docs[k];
      if (!item || typeof item.text !== 'string') return;
      _fbDocCache.set(k, {
        text: item.text,
        status: Number(item.status || 200),
        version: Number(item.version || 0),
        cachedAt: Number(item.cachedAt || now),
        lastHitAt: now,
        etag: item.etag || `"fb-${Number(item.version || 0)}-${item.text.length}"`,
        stale: col === 'meta' // Revalidate manifest gently on first traffic after restart
      });
    });
  } catch (_e) { /* ignore corrupt cache */ }
}
loadFbDiskCacheOnce();

function putFbDocCache(key, text, status) {
  const now = Date.now();
  const version = status === 200 ? extractRestDocVersion(text) : 0;
  const etag = `"fb-${version}-${text.length}"`;
  if (_fbDocCache.size >= _FB_CACHE_MAX_ENTRIES && !_fbDocCache.has(key)) {
    let oldestKey = null;
    let oldestTs = Infinity;
    for (const [k, v] of _fbDocCache.entries()) {
      if (k === 'meta/manifest') continue;
      if ((v.lastHitAt || 0) < oldestTs) {
        oldestTs = v.lastHitAt || 0;
        oldestKey = k;
      }
    }
    if (oldestKey) _fbDocCache.delete(oldestKey);
  }
  _fbDocCache.set(key, {
    text,
    status,
    version,
    cachedAt: now,
    lastHitAt: now,
    etag,
    stale: false
  });
  if (key === 'meta/manifest' && status === 200) {
    reconcileCacheAgainstManifest(parseCachedManifestInfo());
  }
  if (status === 200) {
    scheduleFbDiskFlush();
  }
}

function trySynthesizeLineDocFromBundle(col, docId, allowStaleQuota) {
  if (col !== 'buckets_attendance' && col !== 'buckets_achievements') return null;
  const m = docId.match(/^(ACCESSORIES|CAT|CRIMPING|CUTTING|JOINTING|MVVS|SMV|WIRE_COLLECT)_(\d{4}_\d{2})$/);
  if (!m) return null;
  const lineId = m[1];
  const canonLine = lineId === 'WIRE_COLLECT' ? 'WIRE COLLECT' : lineId;
  const ymId = m[2];
  const [yStr, mStr] = ymId.split('_');

  const bundleEntry = _fbDocCache.get(`buckets_month_bundle/${ymId}`);
  if (!bundleEntry || bundleEntry.status !== 200 || !bundleEntry.text) return null;

  // Ensure bundle isn't older than a newer single-line edit (unless serving stale during 429 quota)
  if (!allowStaleQuota) {
    const mf = parseCachedManifestInfo();
    const expectedLineVer = getExpectedVersionFromManifest(mf, col, docId);
    if (expectedLineVer > 0 && Number(bundleEntry.version || 0) < expectedLineVer) {
      return null;
    }
  }

  try {
    const bJson = JSON.parse(bundleEntry.text);
    const bFields = bJson && bJson.fields;
    if (!bFields) return null;
    const bundleVer = String(bundleEntry.version || bFields.version?.integerValue || '1');

    if (col === 'buckets_attendance') {
      const lineAttVal = bFields.attendance?.mapValue?.fields?.[canonLine];
      if (!lineAttVal || !lineAttVal.mapValue) return null;
      const synth = {
        fields: {
          line: { stringValue: canonLine },
          year: { integerValue: String(Number(yStr)) },
          month: { integerValue: String(Number(mStr)) },
          version: { integerValue: bundleVer },
          data: lineAttVal
        }
      };
      const text = JSON.stringify(synth);
      return { text, status: 200, etag: `"fb-b-${bundleVer}-${text.length}"`, version: Number(bundleVer) };
    }

    const lineAchVal = bFields.achievements?.mapValue?.fields?.[canonLine];
    const lineAchFields = lineAchVal && lineAchVal.mapValue && lineAchVal.mapValue.fields;
    if (!lineAchFields) return null;
    const synthFields = {
      line: { stringValue: canonLine },
      year: { integerValue: String(Number(yStr)) },
      month: { integerValue: String(Number(mStr)) },
      version: { integerValue: bundleVer },
      OUTPUT: lineAchFields.OUTPUT || { mapValue: { fields: {} } },
      WOS: lineAchFields.WOS || { mapValue: { fields: {} } },
      DOWNTIME: lineAchFields.DOWNTIME || { mapValue: { fields: {} } },
      STATUS: lineAchFields.STATUS || { mapValue: { fields: {} } }
    };
    if (lineAchFields.WC_PP_META) {
      synthFields.WC_PP_META = lineAchFields.WC_PP_META;
    }
    const text = JSON.stringify({ fields: synthFields });
    return { text, status: 200, etag: `"fb-b-${bundleVer}-${text.length}"`, version: Number(bundleVer) };
  } catch (_e) {
    return null;
  }
}

function sendCachedJsonResponse(req, res, payload, cacheHeader) {
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Vary', 'Accept-Encoding');
  res.setHeader('X-Firestore-Cache', cacheHeader);
  if (payload.etag) {
    res.setHeader('ETag', payload.etag);
    const inm = String(req.headers['if-none-match'] || '').trim();
    if (inm && inm === payload.etag) {
      return res.status(304).end();
    }
  }
  const status = payload.status || 200;
  const text = typeof payload.text === 'string' ? payload.text : '';
  const acceptEnc = String(req.headers['accept-encoding'] || '');
  if (acceptEnc.includes('gzip') && text.length > 1024) {
    try {
      if (!payload.gzipBuf) {
        payload.gzipBuf = zlib.gzipSync(Buffer.from(text, 'utf8'), { level: 6 });
      }
      res.setHeader('Content-Encoding', 'gzip');
      return res.status(status).type('application/json').send(payload.gzipBuf);
    } catch (_e) { /* fall through to uncompressed */ }
  }
  return res.status(status).type('application/json').send(text);
}

app.post('/api/firestore-cache-invalidate', (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const body = req.body || {};
  const col = String(body.col || '').trim();
  const docId = String(body.id || '').trim();
  let cleared = 0;
  if (col && docId && isAllowedFirestoreBucketDoc(col, docId)) {
    if (_fbDocCache.delete(`${col}/${docId}`)) cleared++;
  }
  // Always mark manifest stale so next check picks up new version cleanly (1 RU shared across all users)
  const mfEntry = _fbDocCache.get('meta/manifest');
  if (mfEntry) {
    mfEntry.stale = true;
    mfEntry.cachedAt = 0;
  }
  if (cleared > 0) scheduleFbDiskFlush();
  res.json({ ok: true, cleared });
});

app.get('/api/firestore-doc', async (req, res) => {
  const col = String(req.query.col || '').trim();
  const docId = String(req.query.id || '').trim();
  const force = req.query.force === '1' || req.query.force === 'true';
  const expectedVer = Number(req.query.v || 0) || 0;

  if (!isAllowedFirestoreBucketDoc(col, docId)) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(400).json({ ok: false, error: 'Dokumen Firestore tidak diizinkan.' });
  }
  const cfg = getFirebaseServerConfig();
  if (!cfg || !cfg.projectId || !cfg.apiKey) {
    res.setHeader('Cache-Control', 'no-store');
    return res.status(503).json({ ok: false, error: 'Konfigurasi Firebase belum tersedia.' });
  }

  const cacheKey = `${col}/${docId}`;
  const now = Date.now();
  const cached = _fbDocCache.get(cacheKey);
  const isManifest = col === 'meta' && docId === 'manifest';
  const ttlMs = isManifest
    ? _FB_MANIFEST_TTL_MS
    : (isHistoricalBucketDoc(col, docId) ? _FB_HISTORY_BUCKET_TTL_MS : _FB_ACTIVE_BUCKET_TTL_MS);

  // 1. Serve from shared server RAM/disk cache (0 Firestore RU!)
  if (cached && cached.status === 200) {
    const ageMs = now - Number(cached.cachedAt || 0);
    const versionOk = !expectedVer || Number(cached.version || 0) >= expectedVer;
    const forceBlockedByCooldown = isManifest && force && ageMs < _FB_MANIFEST_FORCE_MIN_MS;
    const bucketVersionImmutableHit = !isManifest && !cached.stale && versionOk && ageMs < ttlMs;
    const manifestFreshHit = isManifest && !cached.stale && ((!force && ageMs < ttlMs) || forceBlockedByCooldown);

    if (manifestFreshHit || bucketVersionImmutableHit) {
      cached.lastHitAt = now;
      return sendCachedJsonResponse(req, res, cached, forceBlockedByCooldown ? 'HIT-COOLDOWN' : 'HIT');
    }
  }

  // 2. Zero-read synthesis for single line-month from cached all-8-lines bundle (0 Firestore RU!)
  if (!force && (col === 'buckets_attendance' || col === 'buckets_achievements')) {
    const synth = trySynthesizeLineDocFromBundle(col, docId, false);
    if (synth && (!expectedVer || synth.version >= expectedVer)) {
      return sendCachedJsonResponse(req, res, synth, 'HIT-BUNDLE');
    }
  }

  // 3. Circuit breaker: if Firestore quota (HTTP 429) is currently cooling down, serve stale cache seamlessly
  if (now < _fbQuotaCooldownUntil) {
    if (cached && cached.status === 200) {
      cached.lastHitAt = now;
      return sendCachedJsonResponse(req, res, cached, 'STALE-QUOTA');
    }
    const synthStale = trySynthesizeLineDocFromBundle(col, docId, true);
    if (synthStale) {
      return sendCachedJsonResponse(req, res, synthStale, 'STALE-BUNDLE-QUOTA');
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Firestore-Cache', 'QUOTA-COOLDOWN');
    return res.status(429).json({
      error: {
        code: 429,
        status: 'RESOURCE_EXHAUSTED',
        message: 'Quota exceeded (server cooldown aktif untuk menghemat kuota harian Firebase).'
      }
    });
  }

  // 4. Singleflight upstream fetch (100 simultaneous users = 1 single Firestore read!)
  let job = _fbDocInFlight.get(cacheKey);
  if (!job) {
    const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(cfg.projectId)}/databases/${encodeURIComponent(cfg.databaseId || 'default')}/documents/${encodeURIComponent(col)}/${encodeURIComponent(docId)}?key=${encodeURIComponent(cfg.apiKey)}`;
    job = (async () => {
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 25000);
      try {
        const upstream = await fetch(url, { method: 'GET', cache: 'no-store', signal: ac.signal });
        const text = await upstream.text();
        if (upstream.status === 429) {
          _fbQuotaCooldownUntil = Date.now() + _FB_QUOTA_COOLDOWN_MS;
        } else if (upstream.status === 200) {
          putFbDocCache(cacheKey, text, 200);
        }
        return { status: upstream.status, text };
      } finally {
        clearTimeout(timer);
      }
    })().finally(() => {
      if (_fbDocInFlight.get(cacheKey) === job) {
        _fbDocInFlight.delete(cacheKey);
      }
    });
    _fbDocInFlight.set(cacheKey, job);
  }

  try {
    const result = await job;
    if (result.status === 200) {
      const fresh = _fbDocCache.get(cacheKey) || { status: 200, text: result.text };
      return sendCachedJsonResponse(req, res, fresh, 'MISS');
    }
    // Upstream failed (e.g. 429 quota or 5xx): fall back to stale cache if available
    if ((result.status === 429 || result.status >= 500) && cached && cached.status === 200) {
      cached.lastHitAt = Date.now();
      return sendCachedJsonResponse(req, res, cached, 'STALE-FALLBACK');
    }
    if ((result.status === 429 || result.status >= 500)) {
      const synthStale = trySynthesizeLineDocFromBundle(col, docId, true);
      if (synthStale) {
        return sendCachedJsonResponse(req, res, synthStale, 'STALE-BUNDLE-FALLBACK');
      }
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Firestore-Cache', 'UPSTREAM-ERR');
    return res.status(result.status).type('application/json').send(result.text);
  } catch (err) {
    if (cached && cached.status === 200) {
      cached.lastHitAt = Date.now();
      return sendCachedJsonResponse(req, res, cached, 'STALE-NETERR');
    }
    res.setHeader('Cache-Control', 'no-store');
    return res.status(502).json({
      ok: false,
      error: err?.name === 'AbortError' ? 'Timeout koneksi server ke Firestore.' : (err?.message || String(err))
    });
  }
});

app.get('/api/supabase-read', async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  const { baseUrl, anonKey } = getServerSupabaseConfig();
  if (!baseUrl || !anonKey) {
    return res.status(503).json({ ok: false, error: 'Konfigurasi Supabase server belum tersedia.' });
  }

  const action = String(req.query.action || '').trim().toLowerCase();
  const force = req.query.force === '1' || req.query.force === 'true';
  const rawLineNorm = req.query.line ? (normalizeCanonicalLineForProxy(req.query.line) || String(req.query.line || '').trim()) : '';
  const dedupeKey = `${action}|${String(req.query.table || '')}|${rawLineNorm}|${String(req.query.year || '')}|${String(req.query.month || '')}`;
  const now = Date.now();
  const cached = _sbReadCache.get(dedupeKey);

  if (!force && cached && now < cached.expiresAt) {
    return res.json({ ...cached.data, cached: true });
  }

  if (!force && now < _sbServerQuotaRestrictedUntil) {
    if (cached && cached.data) {
      return res.json({ ...cached.data, cached: true, stale: true, quotaRestricted: true });
    }
    return res.status(402).json({
      ok: false,
      quotaRestricted: true,
      error: 'Kuota Supabase (egress/realtime) sedang terbatas (HTTP 402). Menampilkan cache lokal.'
    });
  }

  if (force) {
    _sbServerQuotaRestrictedUntil = 0;
  }

  const runRead = async () => {
    if (action === 'attendance') {
      const canon = normalizeCanonicalLineForProxy(req.query.line);
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      if (!canon || !Number.isInteger(year) || year < 2020 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
        const err = new Error('Parameter attendance tidak valid.');
        err.statusCode = 400;
        throw err;
      }
      const rows = await fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, 'attendance_records', {
        select: 'nik,day,status',
        line: `eq.${canon}`,
        year: `eq.${year}`,
        month: `eq.${month}`,
        order: 'nik.asc,day.asc'
      });
      return { ok: true, rows };
    }

    if (action === 'achievements') {
      const canon = normalizeCanonicalLineForProxy(req.query.line);
      const year = Number(req.query.year);
      const month = Number(req.query.month);
      if (!canon || !Number.isInteger(year) || year < 2020 || year > 2100 || !Number.isInteger(month) || month < 1 || month > 12) {
        const err = new Error('Parameter achievements tidak valid.');
        err.statusCode = 400;
        throw err;
      }
      const selectCols = canon === 'WIRE COLLECT'
        ? 'nik,day,output,wos,downtime,status,mode'
        : 'nik,day,output,wos,downtime,status';
      const rows = await fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, 'achievement_records', {
        select: selectCols,
        line: `eq.${canon}`,
        year: `eq.${year}`,
        month: `eq.${month}`,
        order: 'nik.asc,day.asc'
      });
      return { ok: true, rows };
    }

    if (action === 'latest_ym') {
      const table = String(req.query.table || '').trim();
      if (table !== 'attendance_records' && table !== 'achievement_records') {
        const err = new Error('Nama tabel latest_ym tidak valid.');
        err.statusCode = 400;
        throw err;
      }
      const canon = normalizeCanonicalLineForProxy(req.query.line);
      if (!canon) {
        const err = new Error('Nama line latest_ym tidak valid.');
        err.statusCode = 400;
        throw err;
      }
      const page = await fetchSupabaseRestPage(baseUrl, anonKey, table, {
        select: 'year,month',
        line: `eq.${canon}`,
        order: 'year.desc,month.desc',
        limit: '1'
      }, 0, 0, false);
      const row = page.rows[0] || null;
      return {
        ok: true,
        year: row ? Number(row.year) || null : null,
        month: row ? Number(row.month) || null : null
      };
    }

    if (action === 'manpower') {
      const rows = await fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, 'manpower', {
        select: SB_MANPOWER_SELECT_COLS,
        order: 'line.asc,shift.asc,name.asc,nik.asc'
      });
      return { ok: true, rows };
    }

    if (action === 'line_targets') {
      const rawLine = String(req.query.line || '').trim();
      const queryParams = { select: SB_LINE_TARGET_SELECT_COLS };
      if (rawLine) {
        const canon = normalizeCanonicalLineForProxy(rawLine);
        if (!canon) {
          const err = new Error('Nama line target tidak valid.');
          err.statusCode = 400;
          throw err;
        }
        queryParams.line = `eq.${canon}`;
        queryParams.order = 'section.asc';
      } else {
        queryParams.order = 'line.asc,section.asc';
      }
      const rows = await fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, 'line_targets', queryParams);
      return { ok: true, rows };
    }

    if (action === 'exclusions') {
      const rows = await fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, 'mp_transfer_logs', {
        select: 'id,transfer_type,mp_id,nik,name,from_line,to_line,approved_via_audit,created_at',
        transfer_type: 'eq.LINE_EXCLUSION',
        approved_via_audit: 'eq.false',
        order: 'id.asc'
      });
      return { ok: true, rows };
    }

    if (action === 'orphan_alerts') {
      const rows = await fetchSupabaseAllRowsViaProxy(baseUrl, anonKey, 'mp_transfer_logs', {
        select: 'id,transfer_type,mp_id,nik,name,from_line,to_line,from_section,to_section,approved_via_audit,created_at',
        transfer_type: 'eq.ORPHAN_NO_LINE',
        approved_via_audit: 'eq.false',
        order: 'created_at.desc,id.asc'
      });
      return { ok: true, rows };
    }

    const err = new Error('Action supabase-read tidak dikenali.');
    err.statusCode = 400;
    throw err;
  };

  let job = _sbProxyInFlight.get(dedupeKey);
  if (!job) {
    job = runRead().finally(() => {
      if (_sbProxyInFlight.get(dedupeKey) === job) {
        _sbProxyInFlight.delete(dedupeKey);
      }
    });
    _sbProxyInFlight.set(dedupeKey, job);
  }

  try {
    const data = await job;
    setServerReadCache(dedupeKey, data, getServerReadCacheTtlMs(action, req.query.year, req.query.month));
    return res.json(data);
  } catch (err) {
    const isQuota = Boolean(err && err.isQuotaError) || (err && err.statusCode === 402);
    if (isQuota && cached && cached.data && !force) {
      return res.json({ ...cached.data, cached: true, stale: true, quotaRestricted: true });
    }
    const statusCode = isQuota ? 402 : ((err && err.statusCode) || 502);
    return res.status(statusCode).json({
      ok: false,
      quotaRestricted: isQuota,
      error: err instanceof Error ? err.message : 'Gagal membaca data Supabase melalui server.'
    });
  }
});

/* ================= EXCELJS RESUME REPORT EXPORT ================= */
app.post('/api/export-resume-excel', async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ ok: false, error: 'Payload laporan tidak valid.' });
    }

    const meta = payload.meta || {};
    const kpi = payload.kpi || {};
    const statusTotals = payload.statusTotals || {};
    const lineSummary = Array.isArray(payload.lineSummary) ? payload.lineSummary : [];
    const shiftSummary = Array.isArray(payload.shiftSummary) ? payload.shiftSummary : [];
    const absences = Array.isArray(payload.absences) ? payload.absences : [];
    const attendanceDetail = Array.isArray(payload.attendanceDetail) ? payload.attendanceDetail : [];
    const achievementDetail = Array.isArray(payload.achievementDetail) ? payload.achievementDetail : [];
    const dates = Array.isArray(payload.dates) ? payload.dates : [];

    const ExcelJS = await getExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Production Attendance & Achievement Monitoring';
    wb.created = new Date();

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
      right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
    };
    const headerFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    const subHeaderFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    const zebraFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
    const totalFill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEFF6FF' } };

    const statusColors = {
      H: { bg: 'FFDCFCE7', fg: 'FF166534' },
      S: { bg: 'FFFEF3C7', fg: 'FF92400E' },
      I: { bg: 'FFDBEAFE', fg: 'FF1E40AF' },
      A: { bg: 'FFFEE2E2', fg: 'FF991B1B' },
      GH: { bg: 'FFFEE2E2', fg: 'FF991B1B' },
      C: { bg: 'FFF3E8FF', fg: 'FF6B21A8' },
      L: { bg: 'FFF1F5F9', fg: 'FF475569' },
      LIBUR: { bg: 'FFF1F5F9', fg: 'FF475569' },
      OFF: { bg: 'FFF1F5F9', fg: 'FF475569' }
    };

    /* -------- SHEET 1: RINGKASAN LAPORAN (VISUAL EXECUTIVE SUMMARY) -------- */
    const ws1 = wb.addWorksheet('Ringkasan Laporan', {
      views: [{ showGridLines: true, state: 'frozen', ySplit: 4 }]
    });
    ws1.properties.defaultRowHeight = 22;

    ws1.columns = [
      { width: 22 },
      { width: 15 },
      { width: 14 },
      { width: 14 },
      { width: 14 },
      { width: 15 },
      { width: 15 },
      { width: 15 },
      { width: 16 }
    ];

    // Title Banner
    ws1.mergeCells('A1:I1');
    const titleCell = ws1.getCell('A1');
    titleCell.value = `RESUME LAPORAN PRODUKSI — ${(meta.periodModeLabel || 'HARIAN').toUpperCase()}`;
    titleCell.font = { name: 'Calibri', size: 16, bold: true, color: { argb: 'FFFFFFFF' } };
    titleCell.fill = headerFill;
    titleCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws1.getRow(1).height = 34;

    // Subtitle / Metadata Strip
    ws1.mergeCells('A2:I2');
    const subCell = ws1.getCell('A2');
    subCell.value = `Periode: ${meta.periodLabel || '-'}   |   Cakupan: ${meta.lineLabel || 'Semua Line'}   |   Shift: ${meta.shiftLabel || 'Semua Shift'}   |   Dicetak: ${meta.generatedAt || '-'}`;
    subCell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FFE2E8F0' } };
    subCell.fill = subHeaderFill;
    subCell.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws1.getRow(2).height = 24;

    ws1.addRow([]);

    // Executive KPI Strip (Rows 4-6)
    const kpiBlocks = [
      { colStart: 1, colEnd: 1, label: 'TOTAL MP AKTIF', val: Number(kpi.totalMp || 0), fmt: '#,##0', bg: 'FFF8FAFC', fg: 'FF0F172A' },
      { colStart: 2, colEnd: 3, label: 'TINGKAT KEHADIRAN', val: Number(kpi.attendanceRate || 0) / 100, fmt: '0.0%', bg: 'FFDCFCE7', fg: 'FF166534' },
      { colStart: 4, colEnd: 4, label: 'TOTAL HADIR', val: Number(kpi.totalHadir || 0), fmt: '#,##0', bg: 'FFECFDF5', fg: 'FF047857' },
      { colStart: 5, colEnd: 5, label: 'TIDAK HADIR', val: Number(kpi.totalAbsent || 0), fmt: '#,##0', bg: 'FFFEE2E2', fg: 'FF991B1B' },
      { colStart: 6, colEnd: 7, label: 'TOTAL OUTPUT (PCS)', val: Number(kpi.totalOutput || 0), fmt: '#,##0', bg: 'FFDBEAFE', fg: 'FF1E40AF' },
      { colStart: 8, colEnd: 8, label: 'TOTAL WOS', val: Number(kpi.totalWos || 0), fmt: '#,##0', bg: 'FFE0E7FF', fg: 'FF3730A3' },
      { colStart: 9, colEnd: 9, label: 'DOWNTIME (MNT)', val: Number(kpi.totalDowntime || 0), fmt: '#,##0', bg: 'FFFEF3C7', fg: 'FF92400E' }
    ];

    ws1.getRow(4).height = 20;
    ws1.getRow(5).height = 30;
    kpiBlocks.forEach(b => {
      if (b.colEnd > b.colStart) {
        ws1.mergeCells(4, b.colStart, 4, b.colEnd);
        ws1.mergeCells(5, b.colStart, 5, b.colEnd);
      }
      const lbl = ws1.getCell(4, b.colStart);
      lbl.value = b.label;
      lbl.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF475569' } };
      lbl.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: b.bg } };
      lbl.alignment = { vertical: 'middle', horizontal: 'center' };
      lbl.border = { top: thinBorder.top, left: thinBorder.left, right: thinBorder.right };

      const val = ws1.getCell(5, b.colStart);
      val.value = b.val;
      val.numFmt = b.fmt;
      val.font = { name: 'Calibri', size: 15, bold: true, color: { argb: b.fg } };
      val.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: b.bg } };
      val.alignment = { vertical: 'middle', horizontal: 'center' };
      val.border = { bottom: thinBorder.bottom, left: thinBorder.left, right: thinBorder.right };
    });

    // Attendance Category Breakdown (Rows 7-9)
    let curRow = 7;
    ws1.mergeCells(`A${curRow}:I${curRow}`);
    const sec1 = ws1.getCell(`A${curRow}`);
    sec1.value = '1. REKAPITULASI STATUS ABSENSI';
    sec1.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
    sec1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    sec1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws1.getRow(curRow).height = 24;
    curRow++;

    const stHeaders = ['Hadir (H)', 'Sakit (S)', 'Izin (I)', 'Alpha (A)', 'GH', 'Cuti (C)', 'Libur / OFF', 'Belum Absen', 'Total Catatan'];
    const stValues = [
      Number(statusTotals.H || 0),
      Number(statusTotals.S || 0),
      Number(statusTotals.I || 0),
      Number(statusTotals.A || 0),
      Number(statusTotals.GH || 0),
      Number(statusTotals.C || 0),
      Number(statusTotals.LIBUR || 0),
      Number(statusTotals.UNMARKED || 0),
      Number(statusTotals.TOTAL || 0)
    ];
    const stHeadRow = ws1.getRow(curRow);
    stHeadRow.values = stHeaders;
    stHeadRow.height = 22;
    stHeadRow.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = subHeaderFill;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });
    curRow++;

    const stValRow = ws1.getRow(curRow);
    stValRow.values = stValues;
    stValRow.height = 24;
    stValRow.eachCell((cell, colNumber) => {
      cell.font = { name: 'Calibri', size: 11, bold: true, color: { argb: colNumber === 1 ? 'FF166534' : (colNumber >= 2 && colNumber <= 5 ? 'FF991B1B' : 'FF0F172A') } };
      cell.numFmt = '#,##0';
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });
    curRow += 2;

    // Section 2: Rekap Per Line / Section
    ws1.mergeCells(`A${curRow}:I${curRow}`);
    const sec2 = ws1.getCell(`A${curRow}`);
    sec2.value = meta.isSingleLine ? '2. REKAPITULASI PER SECTION / SHIFT' : '2. REKAPITULASI PER LINE PRODUKSI';
    sec2.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
    sec2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    sec2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws1.getRow(curRow).height = 24;
    curRow++;

    const lHeadRow = ws1.getRow(curRow);
    lHeadRow.values = [meta.isSingleLine ? 'Section / Unit' : 'Line Produksi', 'Jumlah MP', 'Hadir', 'Tidak Hadir', 'Kehadiran %', 'Output (Pcs)', 'WOS', 'Downtime (Mnt)', 'Catatan'];
    lHeadRow.height = 24;
    lHeadRow.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = headerFill;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });
    curRow++;

    lineSummary.forEach((item, idx) => {
      const r = ws1.getRow(curRow);
      r.values = [
        item.name || '-',
        Number(item.mpCount || 0),
        Number(item.hadir || 0),
        Number(item.absent || 0),
        Number(item.attRate || 0) / 100,
        Number(item.output || 0),
        item.outputOnly ? '-' : Number(item.wos || 0),
        item.outputOnly ? '-' : Number(item.downtime || 0),
        item.note || (item.outputOnly ? 'Per Shift (Output Only)' : '-')
      ];
      r.height = 21;
      r.eachCell((cell, colIdx) => {
        cell.border = thinBorder;
        if (idx % 2 === 1) cell.fill = zebraFill;
        if (colIdx === 1) {
          cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else if (colIdx === 5) {
          const pct = Number(item.attRate || 0);
          cell.numFmt = '0.0%';
          cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: pct >= 95 ? 'FF166534' : (pct >= 85 ? 'FF92400E' : 'FF991B1B') } };
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (colIdx === 9) {
          cell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF64748B' } };
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        } else {
          if (typeof cell.value === 'number') cell.numFmt = '#,##0';
          cell.font = { name: 'Calibri', size: 10.5, color: { argb: 'FF1E293B' } };
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        }
      });
      curRow++;
    });

    // Total Row for Section 2
    const totRow = ws1.getRow(curRow);
    totRow.values = [
      'TOTAL KESELURUHAN',
      Number(kpi.totalMp || 0),
      Number(kpi.totalHadir || 0),
      Number(kpi.totalAbsent || 0),
      Number(kpi.attendanceRate || 0) / 100,
      Number(kpi.totalOutput || 0),
      Number(kpi.totalWos || 0),
      Number(kpi.totalDowntime || 0),
      `${absences.length} kasus ketidakhadiran`
    ];
    totRow.height = 24;
    totRow.eachCell((cell, colIdx) => {
      cell.fill = totalFill;
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      if (colIdx === 1 || colIdx === 9) cell.alignment = { vertical: 'middle', horizontal: 'left' };
      else if (colIdx === 5) { cell.numFmt = '0.0%'; cell.alignment = { vertical: 'middle', horizontal: 'right' }; }
      else { cell.numFmt = '#,##0'; cell.alignment = { vertical: 'middle', horizontal: 'right' }; }
    });
    curRow += 2;

    // Section 3: Rekap Per Shift
    if (shiftSummary.length > 0) {
      ws1.mergeCells(`A${curRow}:I${curRow}`);
      const sec3 = ws1.getCell(`A${curRow}`);
      sec3.value = '3. RINGKASAN PER SHIFT';
      sec3.font = { name: 'Calibri', size: 11, bold: true, color: { argb: 'FF0F172A' } };
      sec3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      sec3.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
      ws1.getRow(curRow).height = 24;
      curRow++;

      const shHead = ws1.getRow(curRow);
      shHead.values = ['Shift', 'Jumlah MP', 'Hadir', 'Tidak Hadir', 'Kehadiran %', 'Output (Pcs)', 'WOS', 'Downtime (Mnt)', 'Status'];
      shHead.height = 22;
      shHead.eachCell((cell) => {
        cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
        cell.fill = subHeaderFill;
        cell.alignment = { vertical: 'middle', horizontal: 'center' };
        cell.border = thinBorder;
      });
      curRow++;

      shiftSummary.forEach((sh, idx) => {
        const r = ws1.getRow(curRow);
        r.values = [
          sh.shift,
          Number(sh.mpCount || 0),
          Number(sh.hadir || 0),
          Number(sh.absent || 0),
          Number(sh.attRate || 0) / 100,
          Number(sh.output || 0),
          Number(sh.wos || 0),
          Number(sh.downtime || 0),
          Number(sh.attRate || 0) >= 95 ? 'Optimal' : (Number(sh.attRate || 0) >= 85 ? 'Perlu Pantau' : 'Perhatian')
        ];
        r.height = 21;
        r.eachCell((cell, colIdx) => {
          cell.border = thinBorder;
          if (idx % 2 === 1) cell.fill = zebraFill;
          cell.font = { name: 'Calibri', size: 10, bold: colIdx === 1, color: { argb: 'FF0F172A' } };
          if (colIdx === 1 || colIdx === 9) cell.alignment = { vertical: 'middle', horizontal: 'left' };
          else if (colIdx === 5) { cell.numFmt = '0.0%'; cell.alignment = { vertical: 'middle', horizontal: 'right' }; }
          else { cell.numFmt = '#,##0'; cell.alignment = { vertical: 'middle', horizontal: 'right' }; }
        });
        curRow++;
      });
    }

    /* -------- SHEET 2: DAFTAR KETIDAKHADIRAN MP -------- */
    const ws2 = wb.addWorksheet('Daftar Ketidakhadiran', {
      views: [{ showGridLines: true, state: 'frozen', ySplit: 3 }]
    });
    ws2.columns = [
      { width: 6 },
      { width: 14 },
      { width: 16 },
      { width: 26 },
      { width: 16 },
      { width: 20 },
      { width: 12 },
      { width: 14 },
      { width: 24 }
    ];
    ws2.mergeCells('A1:I1');
    ws2.getCell('A1').value = `DAFTAR KETIDAKHADIRAN MANPOWER — ${meta.periodLabel || '-'} (${meta.lineLabel || 'Semua Line'})`;
    ws2.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws2.getCell('A1').fill = headerFill;
    ws2.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws2.getRow(1).height = 28;
    ws2.addRow([]);

    const absHeader = ws2.getRow(3);
    absHeader.values = ['No', 'Tanggal', 'NIK', 'Nama Manpower', 'Line', 'Section', 'Shift', 'Kode Status', 'Keterangan'];
    absHeader.height = 24;
    absHeader.eachCell(cell => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = subHeaderFill;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });

    if (absences.length === 0) {
      ws2.mergeCells('A4:I4');
      ws2.getCell('A4').value = 'Nihil — Tidak ada ketidakhadiran MP tercatat pada periode ini.';
      ws2.getCell('A4').font = { name: 'Calibri', size: 10.5, italic: true, color: { argb: 'FF166534' } };
      ws2.getCell('A4').alignment = { vertical: 'middle', horizontal: 'center' };
      ws2.getRow(4).height = 26;
    } else {
      absences.forEach((a, idx) => {
        const r = ws2.addRow([
          idx + 1,
          a.dateLabel || a.date || '-',
          a.nik || '-',
          a.name || '-',
          a.line || '-',
          a.section || '-',
          a.shift || '-',
          a.status || '-',
          a.statusLabel || '-'
        ]);
        r.height = 20;
        r.eachCell((cell, colIdx) => {
          cell.border = thinBorder;
          cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
          if (idx % 2 === 1 && colIdx !== 8) cell.fill = zebraFill;
          if (colIdx === 1 || colIdx === 2 || colIdx === 7 || colIdx === 8) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
          } else {
            cell.alignment = { vertical: 'middle', horizontal: 'left' };
          }
          if (colIdx === 8) {
            const sc = statusColors[String(a.status || '').toUpperCase()];
            if (sc) {
              cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sc.bg } };
              cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: sc.fg } };
            }
          }
        });
      });
      ws2.autoFilter = { from: 'A3', to: `I${3 + absences.length}` };
    }

    /* -------- SHEET 3: DETAIL ABSENSI -------- */
    const ws3 = wb.addWorksheet('Detail Absensi', {
      views: [{ showGridLines: true, state: 'frozen', xSplit: 4, ySplit: 3 }]
    });
    const attCols = [
      { width: 6 },
      { width: 15 },
      { width: 24 },
      { width: 15 },
      { width: 18 },
      { width: 11 },
      ...dates.map(() => ({ width: 8.5 })),
      { width: 9 },
      { width: 9 },
      { width: 12 }
    ];
    ws3.columns = attCols;
    const lastAttCol = attCols.length;
    ws3.mergeCells(1, 1, 1, lastAttCol);
    ws3.getCell(1, 1).value = `DETAIL ABSENSI MANPOWER — ${meta.periodLabel || '-'} (${meta.lineLabel || 'Semua Line'})`;
    ws3.getCell(1, 1).font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws3.getCell(1, 1).fill = headerFill;
    ws3.getCell(1, 1).alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws3.getRow(1).height = 28;
    ws3.addRow([]);

    const attHeadRow = ws3.getRow(3);
    attHeadRow.values = ['No', 'NIK', 'Nama Manpower', 'Line', 'Section', 'Shift', ...dates.map(d => d.shortLabel || d.iso), 'Hadir', 'Absen', 'Hadir %'];
    attHeadRow.height = 24;
    attHeadRow.eachCell(cell => {
      cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = subHeaderFill;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });

    attendanceDetail.forEach((row, idx) => {
      const dayVals = dates.map(d => (row.days && row.days[d.iso]) || '-');
      const r = ws3.addRow([
        idx + 1,
        row.nik || '-',
        row.name || '-',
        row.line || '-',
        row.section || '-',
        row.shift || '-',
        ...dayVals,
        Number(row.hadir || 0),
        Number(row.absent || 0),
        Number(row.attRate || 0) / 100
      ]);
      r.height = 19;
      r.eachCell((cell, colIdx) => {
        cell.border = thinBorder;
        cell.font = { name: 'Calibri', size: 9.5, color: { argb: 'FF1E293B' } };
        if (colIdx >= 7 && colIdx < 7 + dates.length) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          const sc = statusColors[String(cell.value || '').toUpperCase()];
          if (sc) {
            cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sc.bg } };
            cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: sc.fg } };
          }
        } else if (colIdx === lastAttCol) {
          cell.numFmt = '0.0%';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          cell.font = { name: 'Calibri', size: 9.5, bold: true, color: { argb: 'FF0F172A' } };
        } else if (colIdx >= lastAttCol - 2) {
          cell.numFmt = '#,##0';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        } else if (colIdx === 1 || colIdx === 6) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        }
      });
    });

    /* -------- SHEET 4: DETAIL ACHIEVEMENTS -------- */
    const ws4 = wb.addWorksheet('Detail Achievements', {
      views: [{ showGridLines: true, state: 'frozen', ySplit: 3 }]
    });
    ws4.columns = [
      { width: 6 },
      { width: 14 },
      { width: 16 },
      { width: 16 },
      { width: 26 },
      { width: 18 },
      { width: 12 },
      { width: 15 },
      { width: 14 },
      { width: 15 }
    ];
    ws4.mergeCells('A1:J1');
    ws4.getCell('A1').value = `DETAIL ACHIEVEMENTS PRODUKSI — ${meta.periodLabel || '-'} (${meta.lineLabel || 'Semua Line'})`;
    ws4.getCell('A1').font = { name: 'Calibri', size: 13, bold: true, color: { argb: 'FFFFFFFF' } };
    ws4.getCell('A1').fill = headerFill;
    ws4.getCell('A1').alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws4.getRow(1).height = 28;
    ws4.addRow([]);

    const achHead = ws4.getRow(3);
    achHead.values = ['No', 'Tanggal', 'Line', 'NIK / Unit', 'Nama Manpower / Shift', 'Section', 'Shift', 'Output (Pcs)', 'WOS', 'Downtime (Mnt)'];
    achHead.height = 24;
    achHead.eachCell(cell => {
      cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = subHeaderFill;
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
    });

    let sumOut = 0, sumWos = 0, sumDt = 0;
    achievementDetail.forEach((item, idx) => {
      const outN = Number(item.output || 0);
      const wosN = item.outputOnly ? null : Number(item.wos || 0);
      const dtN = item.outputOnly ? null : Number(item.downtime || 0);
      sumOut += outN;
      if (wosN !== null) sumWos += wosN;
      if (dtN !== null) sumDt += dtN;

      const r = ws4.addRow([
        idx + 1,
        item.dateLabel || item.date || '-',
        item.line || '-',
        item.nik || '-',
        item.name || '-',
        item.section || '-',
        item.shift || '-',
        outN,
        wosN === null ? '-' : wosN,
        dtN === null ? '-' : dtN
      ]);
      r.height = 20;
      r.eachCell((cell, colIdx) => {
        cell.border = thinBorder;
        if (idx % 2 === 1) cell.fill = zebraFill;
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
        if (colIdx >= 8) {
          if (typeof cell.value === 'number') cell.numFmt = '#,##0';
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          if (colIdx === 8) cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FF1D4ED8' } };
          if (colIdx === 10 && typeof cell.value === 'number' && cell.value > 0) cell.font = { name: 'Calibri', size: 10, bold: true, color: { argb: 'FFDC2626' } };
        } else if (colIdx === 1 || colIdx === 2 || colIdx === 7) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
        } else {
          cell.alignment = { vertical: 'middle', horizontal: 'left' };
        }
      });
    });

    const achTotRow = ws4.addRow(['', 'TOTAL', '', '', `${achievementDetail.length} catatan`, '', '', sumOut, sumWos, sumDt]);
    achTotRow.height = 24;
    achTotRow.eachCell((cell, colIdx) => {
      cell.fill = totalFill;
      cell.border = thinBorder;
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FF0F172A' } };
      if (colIdx >= 8) { cell.numFmt = '#,##0'; cell.alignment = { vertical: 'middle', horizontal: 'right' }; }
    });
    if (achievementDetail.length > 0) {
      ws4.autoFilter = { from: 'A3', to: `J${3 + achievementDetail.length}` };
    }

    const rawName = String(meta.filename || 'Resume_Laporan_Produksi.xlsx').replace(/[^a-zA-Z0-9._-]/g, '_');
    const safeFilename = rawName.endsWith('.xlsx') ? rawName : `${rawName}.xlsx`;

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename="${safeFilename}"`);
    res.setHeader('Cache-Control', 'no-store');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Excel export error:', err);
    res.status(500).json({ ok: false, error: 'Gagal membuat file Excel laporan.' });
  }
});

/* ================= BATCH INPUT MP: GSHEET TEMPLATE DOWNLOAD & EXCEL IMPORT ================= */
function formatExcelDateToIso(val) {
  if (!val) return '';
  if (val instanceof Date && !isNaN(val.getTime())) {
    const y = val.getUTCFullYear();
    const m = String(val.getUTCMonth() + 1).padStart(2, '0');
    const d = String(val.getUTCDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }
  if (typeof val === 'number' && Number.isFinite(val) && val > 20000 && val < 90000) {
    const epoch = new Date(Date.UTC(1899, 11, 30));
    const dt = new Date(epoch.getTime() + Math.round(val) * 86400000);
    if (!isNaN(dt.getTime())) {
      const y = dt.getUTCFullYear();
      const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
      const d = String(dt.getUTCDate()).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }
  return String(val).trim();
}

function extractExcelCellText(cell) {
  if (!cell) return '';
  let v = cell.value;
  if (v === null || v === undefined) return '';
  if (typeof v === 'object' && !(v instanceof Date)) {
    if (v.result !== undefined) v = v.result;
    else if (Array.isArray(v.richText)) v = v.richText.map(rt => rt.text || '').join('');
    else if (v.text !== undefined) v = v.text;
    else if (v.hyperlink !== undefined) v = v.text || v.hyperlink;
  }
  if (v instanceof Date) return formatExcelDateToIso(v);
  if (typeof v === 'number') {
    if (cell.numFmt && /[dmy]/i.test(cell.numFmt) && !/[@#0]/.test(cell.numFmt)) {
      return formatExcelDateToIso(v);
    }
    return String(v);
  }
  return String(v).trim();
}

app.get('/api/download-mp-template', async (_req, res) => {
  try {
    const ExcelJS = await getExcelJS();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Production Monitoring System';
    wb.created = new Date();

    const ws = wb.addWorksheet('Master MP', {
      views: [{ showGridLines: true, state: 'frozen', ySplit: 1 }]
    });

    const headers = ['No', 'Line', 'NIK', 'Join Date', 'Masa Kerja', 'Nama', 'Shift', 'Section', 'Kategori', 'Status'];
    ws.columns = [
      { key: 'no', width: 7 },
      { key: 'line', width: 16 },
      { key: 'nik', width: 18, style: { numFmt: '@' } },
      { key: 'joinDate', width: 15, style: { numFmt: '@' } },
      { key: 'masaKerja', width: 18 },
      { key: 'nama', width: 28 },
      { key: 'shift', width: 14 },
      { key: 'section', width: 22 },
      { key: 'kategori', width: 13 },
      { key: 'status', width: 16 }
    ];

    const headRow = ws.getRow(1);
    headRow.values = headers;
    headRow.height = 26;
    headRow.eachCell((cell) => {
      cell.font = { name: 'Calibri', size: 10.5, bold: true, color: { argb: 'FFFFFFFF' } };
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = {
        top: { style: 'thin', color: { argb: 'FF334155' } },
        left: { style: 'thin', color: { argb: 'FF334155' } },
        bottom: { style: 'thin', color: { argb: 'FF334155' } },
        right: { style: 'thin', color: { argb: 'FF334155' } }
      };
    });

    const samples = [
      ['1', 'CUTTING', '000611260032', '18-Nov-2026', '0 Tahun 0 Bulan', 'Andi Erlangga', 'Non-shift', 'Cutting', 'DIRECT', '< 1 BULAN'],
      ['2', 'CRIMPING', '000608250114', '05-Aug-2025', '1 Tahun 3 Bulan', 'Siti Nurhaliza', 'Shift A', 'Crimp Semi-Auto', 'DIRECT', '> 1 TAHUN'],
      ['3', 'ACCESSORIES', '000602260089', '16/02/2026', '0 Tahun 9 Bulan', 'Budi Hartono', 'Shift B', 'Acc Clip', 'INDIRECT', '6 - 12 BULAN']
    ];

    samples.forEach((rowVals) => {
      const r = ws.addRow(rowVals);
      r.height = 21;
      r.eachCell((cell, colIdx) => {
        cell.font = { name: 'Calibri', size: 10, color: { argb: 'FF1E293B' } };
        if (colIdx === 3 || colIdx === 4) {
          cell.numFmt = '@';
        }
        cell.alignment = {
          vertical: 'middle',
          horizontal: colIdx === 1 || colIdx === 7 || colIdx === 9 ? 'center' : 'left'
        };
        cell.border = {
          top: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          left: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          bottom: { style: 'thin', color: { argb: 'FFE2E8F0' } },
          right: { style: 'thin', color: { argb: 'FFE2E8F0' } }
        };
      });
    });

    for (let rowIdx = 2; rowIdx <= 300; rowIdx++) {
      ws.getCell(rowIdx, 3).numFmt = '@';
      ws.getCell(rowIdx, 2).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"ACCESSORIES,CAT,CRIMPING,CUTTING,JOINTING,MVVS,SMV,WIRE COLLECT"']
      };
      ws.getCell(rowIdx, 7).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"Shift A,Shift B,Non-shift"']
      };
      ws.getCell(rowIdx, 9).dataValidation = {
        type: 'list',
        allowBlank: true,
        formulae: ['"DIRECT,INDIRECT"']
      };
    }

    const guide = wb.addWorksheet('Panduan Pengisian');
    guide.columns = [{ width: 24 }, { width: 72 }];
    guide.addRow(['Kolom Template GSheet', 'Keterangan & Format Pengisian']).eachCell((c) => {
      c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
      c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
    });
    const guideRows = [
      ['No', 'Nomor urut (opsional, otomatis diisi jika kosong)'],
      ['Line', 'ACCESSORIES, CAT, CRIMPING, CUTTING, JOINTING, MVVS, SMV, WIRE COLLECT'],
      ['NIK', 'Wajib diisi. Format teks agar angka 0 di depan tidak hilang (contoh: 000611260032)'],
      ['Join Date', 'Format tanggal fleksibel: 18-Nov-2026, 5/Aug/2026, 16/02/2026, atau 2026-02-16'],
      ['Masa Kerja', 'Opsional — otomatis dihitung ulang dari Join Date oleh aplikasi'],
      ['Nama', 'Wajib diisi — Nama lengkap Manpower'],
      ['Shift', 'Shift A, Shift B, atau Non-shift'],
      ['Section', 'Nama section/proses kerja (contoh: Cutting Komax, Acc Clip, Crimp Manual)'],
      ['Kategori', 'DIRECT atau INDIRECT (default: DIRECT)'],
      ['Status', 'Opsional — otomatis dihitung (< 1 BULAN, 1 - 3 BULAN, 4 - 6 BULAN, 6 - 12 BULAN, > 1 TAHUN)']
    ];
    guideRows.forEach(gr => guide.addRow(gr));

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="Template_Batch_Input_MP_GSheets.xlsx"');
    res.setHeader('Cache-Control', 'no-store');
    await wb.xlsx.write(res);
    res.end();
  } catch (err) {
    console.error('Download MP template error:', err);
    res.status(500).json({ ok: false, error: 'Gagal membuat template Excel MP.' });
  }
});

app.post('/api/parse-mp-excel', async (req, res) => {
  try {
    const fileBase64 = String(req.body?.fileBase64 || '').trim();
    if (!fileBase64) {
      return res.status(400).json({ ok: false, error: 'File Excel kosong atau tidak terbaca.' });
    }
    const cleanB64 = fileBase64.replace(/^data:[^;]+;base64,/, '');
    const buffer = Buffer.from(cleanB64, 'base64');
    if (!buffer || buffer.length === 0) {
      return res.status(400).json({ ok: false, error: 'Buffer file Excel tidak valid.' });
    }

    const ExcelJS = await getExcelJS();
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(buffer);

    const ws = wb.worksheets.find((s) => /master|mp|manpower|karyawan/i.test(s.name)) || wb.worksheets[0];
    if (!ws) {
      return res.status(400).json({ ok: false, error: 'Worksheet tidak ditemukan dalam file Excel.' });
    }

    const rawMatrix = [];
    ws.eachRow({ includeEmpty: false }, (row) => {
      const vals = [];
      const maxCol = Math.max(row.cellCount || 0, 10);
      for (let c = 1; c <= maxCol; c++) {
        vals.push(extractExcelCellText(row.getCell(c)));
      }
      if (vals.some(v => v !== '')) {
        rawMatrix.push(vals);
      }
    });

    return res.json({
      ok: true,
      sheetName: ws.name,
      rows: rawMatrix
    });
  } catch (err) {
    console.error('Parse MP Excel error:', err);
    return res.status(400).json({ ok: false, error: 'Gagal membaca file Excel (.xlsx). Pastikan format file valid atau copy-paste langsung dari Google Sheets.' });
  }
});

/* ================= JSPDF RESUME REPORT EXPORT ================= */
app.post('/api/export-resume-pdf', async (req, res) => {
  try {
    const payload = req.body;
    if (!payload || typeof payload !== 'object') {
      return res.status(400).json({ ok: false, error: 'Payload laporan tidak valid.' });
    }

    const meta = payload.meta || {};
    const kpi = payload.kpi || {};
    const st = payload.statusTotals || {};
    const cmp = payload.comparison || null;
    const lineSummary = Array.isArray(payload.lineSummary) ? payload.lineSummary : [];
    const shiftSummary = Array.isArray(payload.shiftSummary) ? payload.shiftSummary : [];
    const absences = Array.isArray(payload.absences) ? payload.absences : [];
    const dates = Array.isArray(payload.dates) ? payload.dates : [];

    const { jsPDF, autoTable } = await getPdfLibs();
    const doc = new jsPDF({ orientation: 'landscape', unit: 'mm', format: 'a4' });
    const pageW = doc.internal.pageSize.getWidth();
    const pageH = doc.internal.pageSize.getHeight();
    const marginX = 12;
    const contentW = pageW - marginX * 2;
    const fmtNum = (n) => Number(n || 0).toLocaleString('id-ID');

    // 1. Header Banner
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(marginX, 10, contentW, 20, 2.5, 2.5, 'F');
    doc.setTextColor(255, 255, 255);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(13.5);
    doc.text(`RESUME LAPORAN PRODUKSI — ${String(meta.periodModeLabel || 'HARIAN').toUpperCase()}`, marginX + 5, 18.5);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(9);
    doc.setTextColor(203, 213, 225);
    const cmpSuffix = cmp && cmp.periodLabel ? `   |   Pembanding: ${cmp.periodLabel}` : '';
    doc.text(
      `Periode: ${meta.periodLabel || '-'}   |   Cakupan: ${meta.lineLabel || 'Semua Line'}   |   Shift: ${meta.shiftLabel || 'Semua Shift'}${cmpSuffix}`,
      marginX + 5,
      25.5
    );
    doc.text(`Dicetak: ${meta.generatedAt || '-'} (${dates.length} hari)`, pageW - marginX - 5, 18.5, { align: 'right' });

    // 2. KPI Summary Cards (6 columns)
    const d = (cmp && cmp.deltas) ? cmp.deltas : {};
    const kpiCards = [
      { label: 'TOTAL MP AKTIF', val: fmtNum(kpi.totalMp), sub: d.totalMp ? `${d.totalMp.label} vs ${fmtNum(cmp.kpi?.totalMp)}` : (meta.lineLabel || '-'), accent: [15, 23, 42] },
      { label: 'KEHADIRAN', val: `${Number(kpi.attendanceRate || 0).toFixed(1)}%`, sub: d.attendanceRate ? `${d.attendanceRate.label} vs ${Number(cmp.kpi?.attendanceRate || 0).toFixed(1)}%` : `${fmtNum(kpi.totalHadir)} Hadir`, accent: [21, 128, 61] },
      { label: 'TIDAK HADIR', val: fmtNum(kpi.totalAbsent), sub: d.totalAbsent ? `${d.totalAbsent.label} vs ${fmtNum(cmp.kpi?.totalAbsent)}` : `S:${st.S || 0} I:${st.I || 0} A:${st.A || 0} GH:${st.GH || 0} C:${st.C || 0}`, accent: [185, 28, 28] },
      { label: 'TOTAL OUTPUT', val: fmtNum(kpi.totalOutput), sub: d.totalOutput ? `${d.totalOutput.label} vs ${fmtNum(cmp.kpi?.totalOutput)}` : 'Pcs / Unit', accent: [29, 78, 216] },
      { label: 'TOTAL WOS', val: fmtNum(kpi.totalWos), sub: d.totalWos ? `${d.totalWos.label} vs ${fmtNum(cmp.kpi?.totalWos)}` : 'Akumulasi WOS', accent: [67, 56, 202] },
      { label: 'DOWNTIME', val: fmtNum(kpi.totalDowntime), sub: d.totalDowntime ? `${d.totalDowntime.label} vs ${fmtNum(cmp.kpi?.totalDowntime)} mnt` : 'Menit gangguan', accent: [180, 83, 9] }
    ];

    const gap = 3;
    const cardW = (contentW - gap * (kpiCards.length - 1)) / kpiCards.length;
    const kpiY = 34;
    kpiCards.forEach((c, i) => {
      const x = marginX + i * (cardW + gap);
      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(x, kpiY, cardW, 18, 2, 2, 'FD');

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(7);
      doc.setTextColor(100, 116, 139);
      doc.text(c.label, x + 3, kpiY + 5);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(12.5);
      doc.setTextColor(c.accent[0], c.accent[1], c.accent[2]);
      doc.text(String(c.val), x + 3, kpiY + 11.5);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.8);
      doc.setTextColor(100, 116, 139);
      doc.text(String(c.sub).slice(0, 28), x + 3, kpiY + 15.8);
    });

    // 3. Attendance Status Tally Bar
    const tallyY = 55;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(marginX, tallyY, contentW, 8.5, 1.5, 1.5, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8);
    doc.setTextColor(30, 41, 59);
    const tallyText = `Rekap Status Absensi:   Hadir (H): ${st.H || 0}   ·   Sakit (S): ${st.S || 0}   ·   Izin (I): ${st.I || 0}   ·   Alpha (A): ${st.A || 0}   ·   GH: ${st.GH || 0}   ·   Cuti (C): ${st.C || 0}   ·   Libur/OFF: ${st.LIBUR || 0}   ·   Belum Absen: ${st.UNMARKED || 0}`;
    doc.text(tallyText, marginX + 4, tallyY + 5.5);

    // 4. Table 1: Rekap Per Line / Section
    let curY = 68;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(
      meta.isSingleLine ? '1. Rekapitulasi Per Section / Unit' : '1. Rekapitulasi Absensi & Achievements Per Line',
      marginX,
      curY
    );

    autoTable(doc, {
      startY: curY + 2,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 8, cellPadding: 2.2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', halign: 'center' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { fontStyle: 'bold', halign: 'left' },
        1: { halign: 'right' },
        2: { halign: 'right' },
        3: { halign: 'right' },
        4: { halign: 'right', fontStyle: 'bold' },
        5: { halign: 'right', fontStyle: 'bold', textColor: [29, 78, 216] },
        6: { halign: 'right' },
        7: { halign: 'right' }
      },
      head: [[
        meta.isSingleLine ? 'Section / Unit' : 'Line Produksi',
        'MP',
        'Hadir',
        'Tidak Hadir',
        'Kehadiran %',
        'Output (Pcs)',
        'WOS',
        'Downtime (Mnt)'
      ]],
      body: lineSummary.map((r) => [
        r.outputOnly ? `${r.name} (Output Only)` : (r.name || '-'),
        fmtNum(r.mpCount),
        fmtNum(r.hadir),
        fmtNum(r.absent),
        `${Number(r.attRate || 0).toFixed(1)}%`,
        fmtNum(r.output),
        r.outputOnly ? '-' : fmtNum(r.wos),
        r.outputOnly ? '-' : fmtNum(r.downtime)
      ]),
      foot: [[
        'TOTAL KESELURUHAN',
        fmtNum(kpi.totalMp),
        fmtNum(kpi.totalHadir),
        fmtNum(kpi.totalAbsent),
        `${Number(kpi.attendanceRate || 0).toFixed(1)}%`,
        fmtNum(kpi.totalOutput),
        fmtNum(kpi.totalWos),
        fmtNum(kpi.totalDowntime)
      ]],
      footStyles: { fillColor: [239, 246, 255], textColor: [15, 23, 42], fontStyle: 'bold', halign: 'right' }
    });

    curY = (doc.lastAutoTable?.finalY || curY + 24) + 7;

    // 5. Table 2: Ringkasan Per Shift (if available)
    if (shiftSummary.length > 0) {
      if (curY > pageH - 42) {
        doc.addPage();
        curY = 16;
      }
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.text('2. Ringkasan Per Shift', marginX, curY);

      autoTable(doc, {
        startY: curY + 2,
        margin: { left: marginX, right: marginX },
        theme: 'grid',
        styles: { font: 'helvetica', fontSize: 8, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
        headStyles: { fillColor: [51, 65, 85], textColor: 255, fontStyle: 'bold', halign: 'center' },
        alternateRowStyles: { fillColor: [248, 250, 252] },
        columnStyles: {
          0: { fontStyle: 'bold', halign: 'left' },
          1: { halign: 'right' },
          2: { halign: 'right' },
          3: { halign: 'right' },
          4: { halign: 'right', fontStyle: 'bold' },
          5: { halign: 'right', fontStyle: 'bold', textColor: [29, 78, 216] },
          6: { halign: 'right' },
          7: { halign: 'right' }
        },
        head: [['Shift', 'MP', 'Hadir', 'Tidak Hadir', 'Kehadiran %', 'Output (Pcs)', 'WOS', 'Downtime (Mnt)']],
        body: shiftSummary.map((s) => [
          s.shift,
          fmtNum(s.mpCount),
          fmtNum(s.hadir),
          fmtNum(s.absent),
          `${Number(s.attRate || 0).toFixed(1)}%`,
          fmtNum(s.output),
          fmtNum(s.wos),
          fmtNum(s.downtime)
        ])
      });

      curY = (doc.lastAutoTable?.finalY || curY + 20) + 7;
    }

    // 6. Table 3: Daftar Ketidakhadiran MP
    if (curY > pageH - 42) {
      doc.addPage();
      curY = 16;
    }
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(`3. Daftar Ketidakhadiran Manpower (${absences.length} catatan)`, marginX, curY);

    autoTable(doc, {
      startY: curY + 2,
      margin: { left: marginX, right: marginX },
      theme: 'grid',
      styles: { font: 'helvetica', fontSize: 7.8, cellPadding: 2, textColor: [30, 41, 59], lineColor: [226, 232, 240] },
      headStyles: { fillColor: [30, 41, 59], textColor: 255, fontStyle: 'bold', halign: 'center' },
      alternateRowStyles: { fillColor: [248, 250, 252] },
      columnStyles: {
        0: { halign: 'center', cellWidth: 10 },
        1: { halign: 'center', cellWidth: 26 },
        2: { halign: 'left', cellWidth: 28 },
        3: { fontStyle: 'bold', halign: 'left' },
        4: { halign: 'left', cellWidth: 32 },
        5: { halign: 'left', cellWidth: 34 },
        6: { halign: 'center', cellWidth: 22 },
        7: { halign: 'center', fontStyle: 'bold', textColor: [153, 27, 27], cellWidth: 28 }
      },
      head: [['No', 'Tanggal', 'NIK', 'Nama Manpower', 'Line', 'Section', 'Shift', 'Status']],
      body: absences.length === 0
        ? [['-', '-', '-', 'Nihil — Tidak ada ketidakhadiran MP tercatat pada periode ini.', '-', '-', '-', '-']]
        : absences.slice(0, 150).map((a, idx) => [
            String(idx + 1),
            a.dateLabel || a.date || '-',
            a.nik || '-',
            a.name || '-',
            a.line || '-',
            a.section || '-',
            a.shift || '-',
            `${a.status || '-'} (${a.statusLabel || '-'})`
          ])
    });

    // Page footers
    const pageCount = doc.internal.getNumberOfPages();
    for (let p = 1; p <= pageCount; p++) {
      doc.setPage(p);
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.5);
      doc.setTextColor(100, 116, 139);
      doc.text('Production Attendance & Achievement Monitoring · Resume Eksekutif', marginX, pageH - 6);
      doc.text(`Halaman ${p} / ${pageCount}`, pageW - marginX, pageH - 6, { align: 'right' });
    }

    const rawPdfName = String(meta.filename || 'Resume_Laporan_Produksi.pdf')
      .replace(/\.xlsx$/i, '.pdf')
      .replace(/[^a-zA-Z0-9._-]/g, '_');
    const safePdfName = rawPdfName.endsWith('.pdf') ? rawPdfName : `${rawPdfName}.pdf`;

    const pdfBuffer = Buffer.from(doc.output('arraybuffer'));
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="${safePdfName}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.send(pdfBuffer);
  } catch (err) {
    console.error('PDF export error:', err);
    res.status(500).json({ ok: false, error: 'Gagal membuat file PDF laporan.' });
  }
});

const noCacheStaticOpts = {
  etag: false,
  lastModified: false,
  maxAge: 0,
  setHeaders: (res) => {
    res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
    res.setHeader('Pragma', 'no-cache');
    res.setHeader('Expires', '0');
  }
};

const CLIENT_BUNDLES = [
  {
    route: '/assets/js/firebase-sync.bundle.js',
    entry: path.join(__dirname, 'src', 'firebase-sync.js'),
    deps: [
      path.join(__dirname, 'src', 'firebase-sync.js'),
      path.join(__dirname, 'src', 'supabaseClient.js'),
      path.join(__dirname, 'src', 'firestoreBackup.js'),
      path.join(__dirname, 'src', 'lib', 'firebase.ts'),
      path.join(__dirname, '.env'),
      path.join(__dirname, '.env.local')
    ],
    injectFirebaseEnv: true,
    outfile: path.join(__dirname, 'assets', 'js', 'firebase-sync.bundle.js')
  },
  {
    route: '/assets/js/resume-charts.bundle.js',
    entry: path.join(__dirname, 'src', 'resume-charts.jsx'),
    deps: [path.join(__dirname, 'src', 'resume-charts.jsx')],
    outfile: path.join(__dirname, 'assets', 'js', 'resume-charts.bundle.js')
  }
];

const _bundleBuildInflight = new Map();

function isBundleMissingOrStale(spec) {
  try {
    const outStat = fs.statSync(spec.outfile);
    if (!outStat.isFile() || outStat.size < 100) return true;
    for (const dep of spec.deps) {
      try {
        const depStat = fs.statSync(dep);
        if (depStat.mtimeMs > outStat.mtimeMs) return true;
      } catch (_e) { /* ignore missing optional dep */ }
    }
    return false;
  } catch (_e) {
    return true;
  }
}

async function ensureBundleBuilt(spec) {
  if (!isBundleMissingOrStale(spec)) return spec.outfile;
  if (_bundleBuildInflight.has(spec.outfile)) {
    return _bundleBuildInflight.get(spec.outfile);
  }
  const job = (async () => {
    const esbuild = await import('esbuild');
    fs.mkdirSync(path.dirname(spec.outfile), { recursive: true });
    const buildOpts = {
      entryPoints: [spec.entry],
      bundle: true,
      minify: true,
      format: 'iife',
      outfile: spec.outfile
    };
    if (spec.injectFirebaseEnv) {
      const fbCfg = getFirebaseServerConfig();
      buildOpts.define = {
        'import.meta.env.VITE_FIREBASE_API_KEY': JSON.stringify(fbCfg.apiKey),
        'import.meta.env.VITE_FIREBASE_AUTH_DOMAIN': JSON.stringify(fbCfg.authDomain),
        'import.meta.env.VITE_FIREBASE_PROJECT_ID': JSON.stringify(fbCfg.projectId),
        'import.meta.env.VITE_FIREBASE_STORAGE_BUCKET': JSON.stringify(fbCfg.storageBucket),
        'import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID': JSON.stringify(fbCfg.messagingSenderId),
        'import.meta.env.VITE_FIREBASE_APP_ID': JSON.stringify(fbCfg.appId),
        'import.meta.env.VITE_FIREBASE_DATABASE_ID': JSON.stringify(fbCfg.databaseId)
      };
    }
    await esbuild.build(buildOpts);
    return spec.outfile;
  })().finally(() => {
    _bundleBuildInflight.delete(spec.outfile);
  });
  _bundleBuildInflight.set(spec.outfile, job);
  return job;
}

CLIENT_BUNDLES.forEach((spec) => {
  app.get(spec.route, async (_req, res) => {
    try {
      await ensureBundleBuilt(spec);
      res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
      res.sendFile(spec.outfile);
    } catch (err) {
      console.error(`Failed to build ${spec.route}:`, err);
      res.status(500).type('application/javascript').send(`console.error(${JSON.stringify('Gagal membangun bundle: ' + (err?.message || String(err)))});`);
    }
  });
});

app.get('/adm/leader.html', (_req, res) => {
  res.redirect(302, '/index.html');
});

app.use('/assets', express.static(path.join(__dirname, 'assets'), noCacheStaticOpts));
app.use('/abs', express.static(path.join(__dirname, 'abs'), noCacheStaticOpts));
app.use('/ach', express.static(path.join(__dirname, 'ach'), noCacheStaticOpts));
app.use('/adm', express.static(path.join(__dirname, 'adm'), noCacheStaticOpts));

app.get('/config.js', (_req, res) => {
  res.setHeader('Content-Type', 'application/javascript; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.sendFile(path.join(__dirname, 'config.js'));
});

app.get('/schema.sql', (_req, res) => {
  res.setHeader('Content-Type', 'text/plain; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, 'schema.sql'));
});

app.get(['/', '/index.html'], (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  res.sendFile(path.join(__dirname, 'index.html'));
});

app.get('/line.html', (_req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
  res.setHeader('Pragma', 'no-cache');
  res.setHeader('Expires', '0');
  res.sendFile(path.join(__dirname, 'line.html'));
});

app.use((req, res) => {
  res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate');
  if (req.path.startsWith('/api/')) {
    return res.status(404).json({ ok: false, error: `Endpoint tidak ditemukan: ${req.path}` });
  }
  if (/\.(?:js|mjs|cjs|css|map|json|png|jpg|jpeg|gif|svg|ico|woff2?|ttf)$/i.test(req.path)) {
    return res.status(404).type('text/plain').send(`Asset tidak ditemukan: ${req.path}`);
  }
  res.status(404).sendFile(path.join(__dirname, 'index.html'));
});

const server = app.listen(PORT, () => {
  console.log(`Server listening on http://${HOST}:${PORT}`);
  // Warm missing/stale client bundles in the background right after port bind
  Promise.all(CLIENT_BUNDLES.map((spec) => ensureBundleBuilt(spec))).catch((err) => {
    console.error('Background client bundle build warning:', err);
  });
});

server.on('error', (err) => {
  console.error('Server listen error:', err);
  process.exit(1);
});

let shuttingDown = false;
function gracefulShutdown(signal) {
  if (shuttingDown) return;
  shuttingDown = true;
  for (const client of syncClients) {
    try { client.end(); } catch (_e) { /* ignore */ }
  }
  syncClients.clear();
  try { server.closeAllConnections?.(); } catch (_e) { /* ignore */ }
  server.close(() => process.exit(0));
  setTimeout(() => process.exit(0), 500).unref();
}

process.on('SIGTERM', () => gracefulShutdown('SIGTERM'));
process.on('SIGINT', () => gracefulShutdown('SIGINT'));
process.on('unhandledRejection', (err) => {
  console.error('Unhandled promise rejection:', err);
});
