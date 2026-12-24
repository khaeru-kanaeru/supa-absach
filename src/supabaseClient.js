import { createClient } from '@supabase/supabase-js';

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

const LINE_ALIAS_MAP = {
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

const TENURE_KEYS = ['lt1m', '1_3m', '4_6m', '6_12m', 'gt1y'];
const DEFAULT_TENURE_PCT = {
  lt1m: 70,
  '1_3m': 80,
  '4_6m': 90,
  '6_12m': 95,
  gt1y: 100
};

function canonicalLineName(raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/^LINE\s+/, '');
  if (!s) return '';
  return LINE_ALIAS_MAP[s] || s;
}

function normalizeSupabaseBaseUrl(rawUrl) {
  return String(rawUrl || '')
    .trim()
    .replace(/\/rest\/v1\/?$/i, '')
    .replace(/\/+$/, '');
}

function getRuntimeConfig() {
  const globalObj = typeof window !== 'undefined' ? window : globalThis;
  const cfg = (globalObj && globalObj.MONITORING_CONFIG) || {};
  const url = normalizeSupabaseBaseUrl(
    cfg.supabaseUrl || globalObj.SUPABASE_URL || 'https://llegeantcdgqlibdqdgo.supabase.co'
  );
  const anonKey = String(
    cfg.supabaseAnonKey || globalObj.SUPABASE_ANON_KEY || 'sb_publishable_MXd-AzEjNHEd0FUyxTIJ0Q_8Gm2zRbX'
  ).trim();
  const tables = cfg.tables || {
    manpower: 'manpower',
    nikHistory: 'mp_nik_history',
    attendance: 'attendance_records',
    achievements: 'achievement_records',
    lineTargets: 'line_targets',
    transferLogs: 'mp_transfer_logs'
  };
  const masterScriptUrl = String(
    cfg.masterScriptUrl ||
    globalObj.GSHEET_MASTER_MP_URL ||
    'https://script.google.com/macros/s/AKfycbxdIgLtZN8YZyozcQrZ481IbnfiwvW1XRXKzirxBdTYbbQpCnrukdRADEU8y0K3B3or9A/exec'
  ).trim();
  const absensiScriptUrl = String(
    cfg.absensiScriptUrl ||
    globalObj.GSHEET_ABSENSI_URL ||
    masterScriptUrl
  ).trim();
  const achievementScriptUrl = String(
    cfg.achievementScriptUrl ||
    globalObj.GSHEET_ACHIEVEMENT_URL ||
    'https://script.google.com/macros/s/AKfycbxK0c7XqtHmevfEWCbshBWm_I_SE5wEBPCR0-Z2tpVAaRcuAWPGIpPbBbvQS9YNruWRig/exec'
  ).trim();
  return { url, anonKey, tables, masterScriptUrl, absensiScriptUrl, achievementScriptUrl };
}

function getProxyBasePrefix() {
  if (typeof window === 'undefined' || !window.location || !window.location.pathname) return '';
  const p = window.location.pathname;
  const match = p.match(/^(.*?)\/(?:adm|abs|ach)\//);
  return match ? match[1] : '';
}

function validateGoogleScriptBackupUrl(rawUrl) {
  try {
    const parsed = new URL(String(rawUrl || '').trim());
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'script.google.com' && host !== 'script.googleusercontent.com') return null;
    return parsed.toString();
  } catch (_e) {
    return null;
  }
}

function fetchWithTimeout(input, init, timeoutMs = 20000) {
  if (typeof fetch !== 'function') {
    return Promise.reject(new Error('fetch API tidak tersedia.'));
  }
  const ms = Math.max(1000, Number(timeoutMs) || 20000);
  const opts = init ? { ...init } : {};
  const extSignal = opts.signal;

  if (typeof AbortController === 'undefined') {
    return fetch(input, opts);
  }

  const controller = new AbortController();
  let timedOut = false;
  let onExtAbort = null;

  if (extSignal) {
    if (extSignal.aborted) {
      controller.abort();
    } else {
      onExtAbort = () => controller.abort();
      extSignal.addEventListener('abort', onExtAbort, { once: true });
    }
  }

  const timer = setTimeout(() => {
    timedOut = true;
    try { controller.abort(); } catch (_e) { /* ignore */ }
  }, ms);

  opts.signal = controller.signal;

  return fetch(input, opts).catch((err) => {
    if (timedOut) {
      const timeoutErr = new Error(`Koneksi timeout setelah ${Math.round(ms / 1000)} detik.`);
      timeoutErr.isTimeout = true;
      throw timeoutErr;
    }
    throw err;
  }).finally(() => {
    clearTimeout(timer);
    if (extSignal && onExtAbort) {
      try { extSignal.removeEventListener('abort', onExtAbort); } catch (_e) { /* ignore */ }
    }
  });
}

const MANPOWER_SELECT_COLS = 'nik,mp_id,name,line,section,shift,proses,join_date,old_nik,nik_change_date,explicit_line';
const LINE_TARGET_SELECT_COLS = 'line,section,target_output,target_wos,pct_lt1m,pct_1_3m,pct_4_6m,pct_6_12m,pct_gt1y,version,updated_at,updated_by';
const QUOTA_COOLDOWN_KEY = '__sb_quota_cooldown_v1';
const QUOTA_COOLDOWN_MS = 10 * 60 * 1000;
const CACHE_TTL_STATIC_MS = 10 * 60 * 1000;
const CACHE_TTL_ACTIVE_MONTH_MS = 5 * 60 * 1000;
const CACHE_TTL_HISTORY_MONTH_MS = 60 * 60 * 1000;
const SB_CACHE_KEYS = {
  manpower: '__sb_cache_manpower_v1',
  targets: '__sb_cache_targets_v1',
  exclusions: '__sb_cache_exclusions_v1',
  orphanAlerts: '__sb_cache_orphan_alerts_v1',
  latestYm: '__sb_cache_latest_ym_v1',
  ymFresh: '__sb_cache_ym_fresh_v1'
};

let _preferServerReadProxyUntil = Date.now() + 10 * 60 * 1000;
let _serverReadProxyUnavailableUntil = 0;
let _memoryQuotaCooldownUntil = 0;
const _memoryReadCache = new Map();

const PRIMARY_DATA_SOURCE = 'firebase';

function getFbBucketSync() {
  if (typeof window !== 'undefined' && window.FirebaseBucketSync) {
    return window.FirebaseBucketSync;
  }
  return null;
}

function isFirebasePrimary() {
  return PRIMARY_DATA_SOURCE === 'firebase' && Boolean(getFbBucketSync());
}

function isQuotaError(errOrRes) {
  if (!errOrRes) return false;
  if (errOrRes.isQuotaError || errOrRes.quotaRestricted) return true;
  const status = Number(errOrRes.status || errOrRes.statusCode || 0);
  if (status === 402) return true;
  const msg = String(
    (typeof errOrRes === 'string' ? errOrRes : (errOrRes.message || errOrRes.error || errOrRes.details || ''))
  ).toLowerCase();
  return (
    msg.includes('402') ||
    msg.includes('payment required') ||
    msg.includes('exceed_egress_quota') ||
    msg.includes('exceed_realtime_message_count_quota') ||
    msg.includes('spend cap') ||
    msg.includes('quota')
  );
}

function isNonRetryableHttpError(errOrRes) {
  if (!errOrRes) return false;
  if (isQuotaError(errOrRes)) return true;
  const status = Number(errOrRes.status || errOrRes.statusCode || 0);
  if (status >= 400 && status < 500) return true;
  const code = String(errOrRes.code || '').trim();
  if (code === '42501' || code.startsWith('PGRST')) return true;
  return false;
}

function getQuotaCooldownUntil() {
  let stored = 0;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      stored = Number(window.localStorage.getItem(QUOTA_COOLDOWN_KEY) || 0) || 0;
    }
  } catch (_e) { /* ignore */ }
  return Math.max(_memoryQuotaCooldownUntil, stored);
}

function isQuotaCooldownActive() {
  if (isFirebasePrimary()) {
    const fb = typeof window !== 'undefined' ? window.FirebaseBucketSync : null;
    return Boolean(fb && typeof fb.isQuotaCooldownActive === 'function' && fb.isQuotaCooldownActive());
  }
  return Date.now() < getQuotaCooldownUntil();
}

function markQuotaCooldown(durationMs = QUOTA_COOLDOWN_MS) {
  const until = Date.now() + Math.max(60000, Number(durationMs) || QUOTA_COOLDOWN_MS);
  if (until > _memoryQuotaCooldownUntil) {
    _memoryQuotaCooldownUntil = until;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(QUOTA_COOLDOWN_KEY, String(until));
    }
  } catch (_e) { /* ignore */ }
}

function clearQuotaCooldown() {
  _memoryQuotaCooldownUntil = 0;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(QUOTA_COOLDOWN_KEY);
    }
  } catch (_e) { /* ignore */ }
}

function safeReadCacheEnvelope(key) {
  const mem = _memoryReadCache.get(key);
  if (mem && typeof mem === 'object' && 'data' in mem) {
    return mem;
  }
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = window.localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      if (parsed && typeof parsed === 'object' && 'data' in parsed) {
        _memoryReadCache.set(key, parsed);
        return parsed;
      }
    }
  } catch (_e) { /* ignore */ }
  return null;
}

function readFreshCache(key) {
  const env = safeReadCacheEnvelope(key);
  if (!env) return null;
  if (Number(env.expiresAt || 0) > Date.now()) {
    return env.data;
  }
  return null;
}

function readStaleCache(key) {
  const env = safeReadCacheEnvelope(key);
  return env && 'data' in env ? env.data : null;
}

function writeCache(key, data, ttlMs = CACHE_TTL_STATIC_MS) {
  const now = Date.now();
  const env = { ts: now, expiresAt: now + Math.max(5000, Number(ttlMs) || CACHE_TTL_STATIC_MS), data };
  _memoryReadCache.set(key, env);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const serialized = JSON.stringify(env);
      try {
        window.localStorage.setItem(key, serialized);
      } catch (_quotaErr) {
        // Evict older __sb_cache_* keys if localStorage is full
        Object.values(SB_CACHE_KEYS).forEach((ck) => {
          if (ck !== key) {
            try { window.localStorage.removeItem(ck); } catch (_e2) { /* ignore */ }
          }
        });
        try { window.localStorage.setItem(key, serialized); } catch (_e3) { /* ignore */ }
      }
    }
  } catch (_e) { /* ignore */ }
}

function removeCacheKey(key) {
  _memoryReadCache.delete(key);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.removeItem(key);
    }
  } catch (_e) { /* ignore */ }
}

function getMonthFreshnessTtlMs(year, month) {
  const now = new Date();
  const curYm = now.getFullYear() * 12 + (now.getMonth() + 1);
  const reqYm = Number(year || 0) * 12 + Number(month || 0);
  if (reqYm > 0 && reqYm < curYm) {
    return CACHE_TTL_HISTORY_MONTH_MS;
  }
  return CACHE_TTL_ACTIVE_MONTH_MS;
}

function isMonthStoreFresh(kind, canonLine, year, month) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return false;
    const raw = window.localStorage.getItem(SB_CACHE_KEYS.ymFresh);
    if (!raw) return false;
    const map = JSON.parse(raw);
    const k = `${kind}|${canonLine}|${Number(year)}|${Number(month)}`;
    return Number(map && map[k] || 0) > Date.now();
  } catch (_e) {
    return false;
  }
}

function markMonthStoreFresh(kind, canonLine, year, month) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(SB_CACHE_KEYS.ymFresh);
    const map = raw ? JSON.parse(raw) : {};
    const now = Date.now();
    // Prune expired keys
    Object.keys(map).forEach((mk) => {
      if (Number(map[mk] || 0) <= now) delete map[mk];
    });
    const k = `${kind}|${canonLine}|${Number(year)}|${Number(month)}`;
    map[k] = now + getMonthFreshnessTtlMs(year, month);
    window.localStorage.setItem(SB_CACHE_KEYS.ymFresh, JSON.stringify(map));
  } catch (_e) { /* ignore */ }
}

function clearMonthStoreFresh(kind, canonLine, year, month) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    const raw = window.localStorage.getItem(SB_CACHE_KEYS.ymFresh);
    if (!raw) return;
    const map = JSON.parse(raw);
    const k = `${kind}|${canonLine}|${Number(year)}|${Number(month)}`;
    if (k in map) {
      delete map[k];
      window.localStorage.setItem(SB_CACHE_KEYS.ymFresh, JSON.stringify(map));
    }
  } catch (_e) { /* ignore */ }
}

function readLocalMonthPayload(prefix, canonLine, year, month) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const key = `${prefix}_${String(canonLine || '').replace(/\s+/g, '_')}_${Number(year)}_${pad2(Number(month))}`;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === 'object' && parsed.__meta && 'data' in parsed) {
      return parsed.data;
    }
    return parsed && typeof parsed === 'object' ? parsed : null;
  } catch (_e) {
    return null;
  }
}

function invalidateSupabaseReadCaches(opts) {
  const o = opts || {};
  const actions = Array.isArray(o.actions) ? o.actions : (o.action ? [o.action] : []);
  actions.forEach((act) => {
    const a = String(act || '').toLowerCase();
    if (a === 'manpower') removeCacheKey(SB_CACHE_KEYS.manpower);
    if (a === 'line_targets') removeCacheKey(SB_CACHE_KEYS.targets);
    if (a === 'exclusions') removeCacheKey(SB_CACHE_KEYS.exclusions);
    if (a === 'orphan_alerts') removeCacheKey(SB_CACHE_KEYS.orphanAlerts);
    if (a === 'latest_ym') removeCacheKey(SB_CACHE_KEYS.latestYm);
    if (a === 'attendance' && o.line && o.year && o.month) {
      clearMonthStoreFresh('att', o.line, o.year, o.month);
    }
    if (a === 'achievements' && o.line && o.year && o.month) {
      clearMonthStoreFresh('ach', o.line, o.year, o.month);
    }
  });

  if (canUseServerReadProxy()) {
    try {
      void fetch(`${getProxyBasePrefix()}/api/supabase-cache-invalidate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(o),
        keepalive: true
      }).catch(() => {});
    } catch (_e) { /* ignore */ }
  }
}

function canUseServerReadProxy() {
  if (typeof fetch !== 'function') return false;
  if (typeof window === 'undefined' || !window.location) return false;
  const proto = String(window.location.protocol || '');
  if (proto !== 'http:' && proto !== 'https:') return false;
  return Date.now() >= _serverReadProxyUnavailableUntil;
}

async function fetchViaServerReadProxy(params, timeoutMs = 20000) {
  if (!canUseServerReadProxy()) {
    const unavailableErr = new Error('Server read proxy tidak tersedia.');
    unavailableErr.proxyUnavailable = true;
    throw unavailableErr;
  }
  const usp = new URLSearchParams();
  Object.keys(params || {}).forEach((k) => {
    if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
      usp.set(k, String(params[k]));
    }
  });
  const proxyUrl = `${getProxyBasePrefix()}/api/supabase-read?${usp.toString()}`;
  const res = await fetchWithTimeout(proxyUrl, { method: 'GET', cache: 'no-store' }, timeoutMs);
  const text = await res.text();
  const trimmed = String(text || '').replace(/^\uFEFF/, '').trimStart();
  if (res.status === 404 || res.status === 405 || trimmed.startsWith('<')) {
    _serverReadProxyUnavailableUntil = Date.now() + 10 * 60 * 1000;
    const err = new Error('Endpoint /api/supabase-read tidak tersedia di host ini.');
    err.proxyUnavailable = true;
    throw err;
  }
  let json = null;
  try {
    json = trimmed ? JSON.parse(trimmed) : null;
  } catch (_e) {
    throw new Error(`Respons proxy Supabase tidak valid (HTTP ${res.status}).`);
  }
  if (!res.ok || !json || json.ok === false) {
    const msg = (json && json.error) || `Proxy Supabase mengembalikan HTTP ${res.status}`;
    const err = new Error(msg);
    err.status = res.status;
    err.isQuotaError = Boolean(res.status === 402 || (json && json.quotaRestricted) || isQuotaError(msg));
    if (err.isQuotaError) markQuotaCooldown();
    throw err;
  }
  if (json.quotaRestricted) {
    markQuotaCooldown();
  }
  return json;
}

function raceWithTimeout(promise, ms, label) {
  let timer = null;
  return new Promise((resolve, reject) => {
    timer = setTimeout(() => {
      const err = new Error(`Koneksi ${label || 'Supabase'} timeout setelah ${Math.round(ms / 1000)} detik.`);
      err.isTimeout = true;
      reject(err);
    }, ms);
    Promise.resolve(promise).then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

async function executeReadWithFallback(proxyParams, directFn, label, options) {
  const force = Boolean(options && options.force);
  if (force) {
    clearQuotaCooldown();
  } else if (isQuotaCooldownActive()) {
    const cooldownErr = new Error('Kuota Supabase sedang terbatas (HTTP 402). Menggunakan data cache lokal.');
    cooldownErr.status = 402;
    cooldownErr.isQuotaError = true;
    throw cooldownErr;
  }

  const proxyAllowed = canUseServerReadProxy();
  if (proxyAllowed) {
    try {
      const reqParams = force ? { ...(proxyParams || {}), force: '1' } : proxyParams;
      return await fetchViaServerReadProxy(reqParams, 20000);
    } catch (proxyErr) {
      if (isQuotaError(proxyErr)) {
        markQuotaCooldown();
        throw proxyErr;
      }
      if (proxyErr && !proxyErr.proxyUnavailable && Number(proxyErr.status) >= 400 && Number(proxyErr.status) < 500) {
        throw proxyErr;
      }
    }
  }

  try {
    return await raceWithTimeout(directFn(), 20000, label);
  } catch (directErr) {
    if (isQuotaError(directErr)) {
      markQuotaCooldown();
    }
    throw directErr;
  }
}

async function sendGsheetBackupWrite(targetKind, bodyPayload) {
  if (typeof fetch !== 'function' || !bodyPayload || typeof bodyPayload !== 'object') {
    return { ok: false, skipped: true };
  }
  const kind = targetKind === 'ach' ? 'ach' : (targetKind === 'abs' ? 'abs' : 'master');
  const serialized = JSON.stringify({ ...bodyPayload, target: kind });
  const canKeepalive = serialized.length < 60000;
  const proxyUrl = `${getProxyBasePrefix()}/api/gsheet-proxy`;

  try {
    const res = await fetchWithTimeout(proxyUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: serialized,
      keepalive: canKeepalive
    }, 10000);
    const text = await res.text();
    const trimmed = String(text || '').replace(/^\uFEFF/, '').trimStart();
    if (res.ok && trimmed && !trimmed.startsWith('<')) {
      try {
        const json = JSON.parse(trimmed);
        if (json && json.ok !== false && !json.htmlError) {
          return { ok: true, via: 'proxy', data: json };
        }
      } catch (_e) {
        return { ok: true, via: 'proxy' };
      }
    }
    if (res.status !== 404 && res.status !== 405 && !trimmed.startsWith('<')) {
      return { ok: false, via: 'proxy', status: res.status };
    }
  } catch (_proxyErr) {
    // Fall back to direct HTTPS Apps Script POST when running without Node backend
  }

  try {
    const cfg = getRuntimeConfig();
    const rawDirectUrl = kind === 'ach'
      ? cfg.achievementScriptUrl
      : (kind === 'abs' ? cfg.absensiScriptUrl : cfg.masterScriptUrl);
    const directUrl = validateGoogleScriptBackupUrl(rawDirectUrl);
    if (!directUrl) return { ok: false, skipped: true };

    const cleanBody = { ...bodyPayload };
    delete cleanBody.target;
    delete cleanBody.targetUrl;
    const directPayload = JSON.stringify(cleanBody);

    const directRes = await fetchWithTimeout(directUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'text/plain;charset=utf-8' },
      body: directPayload,
      keepalive: directPayload.length < 60000
    }, 10000);
    return { ok: directRes.ok, via: 'direct' };
  } catch (_directErr) {
    return { ok: false, via: 'direct' };
  }
}

function isSupabaseConfigured() {
  const { url, anonKey } = getRuntimeConfig();
  if (!url || url === 'YOUR_SUPABASE_PROJECT_URL') return false;
  if (!anonKey || anonKey === 'YOUR_SUPABASE_ANON_KEY') return false;
  return /^https?:\/\/[a-z0-9.-]+/i.test(url) && anonKey.length > 20;
}

let _supabaseInstance = null;
let _supabaseConfigSignature = '';

function getSupabaseClient() {
  if (!isSupabaseConfigured()) return null;
  const { url, anonKey } = getRuntimeConfig();
  const sig = `${url}|${anonKey}`;
  if (_supabaseInstance && _supabaseConfigSignature === sig) {
    return _supabaseInstance;
  }
  _supabaseInstance = createClient(url, anonKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
      storageKey: 'sb-monitoring-nopersist'
    },
    global: {
      fetch: async (input, init) => {
        const res = await fetchWithTimeout(input, init, 20000);
        if (res && res.status === 402) {
          markQuotaCooldown();
        }
        return res;
      },
      headers: {
        'x-client-info': 'production-monitoring-web'
      }
    },
    realtime: {
      params: {
        eventsPerSecond: 10
      }
    }
  });
  _supabaseConfigSignature = sig;
  return _supabaseInstance;
}

/**
 * Fetches all matching rows across PostgREST 1,000-row page limits using deterministic pagination
 * with automatic per-page retry (skipping non-retryable 4xx/402 errors) and parallel tail-page fetching.
 * `buildQuery(from, to, isFirstPage)` must return a Supabase query builder with `.range(from, to)` applied.
 */
async function fetchAllPagedRows(buildQuery, pageSize = 1000) {
  const runPage = async (from, to, isFirstPage) => {
    let lastError = null;
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const res = await buildQuery(from, to, isFirstPage);
        if (!res || !res.error) return res || { data: [], error: null, count: null };
        lastError = res.error;
        if (isNonRetryableHttpError(lastError)) {
          if (isQuotaError(lastError)) markQuotaCooldown();
          return { data: null, error: lastError, count: null };
        }
      } catch (err) {
        lastError = err;
        if (isNonRetryableHttpError(lastError)) {
          if (isQuotaError(lastError)) markQuotaCooldown();
          return { data: null, error: lastError, count: null };
        }
      }
      if (attempt === 0) {
        await new Promise((r) => setTimeout(r, 350));
      }
    }
    return { data: null, error: lastError, count: null };
  };

  const first = await runPage(0, pageSize - 1, true);
  if (first.error) {
    return { data: null, error: first.error };
  }
  const firstBatch = Array.isArray(first.data) ? first.data : [];
  const allRows = firstBatch.slice();
  if (firstBatch.length < pageSize) {
    return { data: allRows, error: null };
  }

  // If count is known from page 0, fetch remaining pages in small parallel batches of 3
  if (Number.isFinite(first.count) && first.count > pageSize) {
    const cappedTotal = Math.min(first.count, 100000);
    const ranges = [];
    for (let from = pageSize; from < cappedTotal; from += pageSize) {
      ranges.push([from, Math.min(from + pageSize - 1, cappedTotal - 1)]);
    }
    for (let i = 0; i < ranges.length; i += 3) {
      const slice = ranges.slice(i, i + 3);
      const results = await Promise.all(slice.map(([f, t]) => runPage(f, t, false)));
      for (const r of results) {
        if (r.error) return { data: null, error: r.error };
        if (Array.isArray(r.data) && r.data.length > 0) allRows.push(...r.data);
      }
    }
    return { data: allRows, error: null };
  }

  let from = pageSize;
  const maxPages = 100;
  for (let page = 1; page < maxPages; page++) {
    const to = from + pageSize - 1;
    const { data, error } = await runPage(from, to, false);
    if (error) {
      return { data: null, error };
    }
    const batch = Array.isArray(data) ? data : [];
    allRows.push(...batch);
    if (batch.length < pageSize) {
      break;
    }
    from += pageSize;
  }
  return { data: allRows, error: null };
}

function createUnconfiguredError() {
  const err = new Error(
    'Kredensial Supabase belum diisi di config.js (SUPABASE_URL & SUPABASE_ANON_KEY masih placeholder).'
  );
  err.unconfigured = true;
  return err;
}

function formatSupabaseError(error, contextLabel) {
  const msg = (error && (error.message || error.details || error.hint))
    ? `${error.message}${error.details ? ` (${error.details})` : ''}`
    : String(error || 'Unknown Supabase error');
  const wrapped = new Error(`[Supabase ${contextLabel}] ${msg}`);
  wrapped.cause = error;
  if (isQuotaError(error) || isQuotaError(msg)) {
    wrapped.isQuotaError = true;
    wrapped.status = 402;
    markQuotaCooldown();
  }
  return wrapped;
}

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toIsoDate(year, month, day) {
  const y = Number(year);
  const m = Number(month);
  const d = Number(day);
  if (!Number.isInteger(y) || !Number.isInteger(m) || !Number.isInteger(d)) return null;
  if (y < 1900 || y > 2100 || m < 1 || m > 12 || d < 1) return null;
  const maxDay = new Date(y, m, 0).getDate();
  if (d > maxDay) return null;
  return `${y}-${pad2(m)}-${pad2(d)}`;
}

const MONTH_NAME_MAP = {
  jan: 1, januari: 1, january: 1,
  feb: 2, februari: 2, february: 2,
  mar: 3, maret: 3, march: 3,
  apr: 4, april: 4,
  may: 5, mei: 5,
  jun: 6, juni: 6, june: 6,
  jul: 7, juli: 7, july: 7,
  aug: 8, agt: 8, agu: 8, agustus: 8, august: 8,
  sep: 9, sept: 9, september: 9,
  oct: 10, okt: 10, oktober: 10, october: 10,
  nov: 11, november: 11,
  dec: 12, des: 12, desember: 12, december: 12
};

function normalizeDateOrNull(raw) {
  if (!raw) return null;
  const s = String(raw).trim();
  if (!s || s === '-') return null;
  const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (isoMatch) {
    return `${isoMatch[1]}-${pad2(isoMatch[2])}-${pad2(isoMatch[3])}`;
  }
  // Handle DD-MMM-YYYY or DD/MMM/YYYY (e.g., 18-Nov-2026, 5/Aug/2026)
  const namedMatch = s.match(/^(\d{1,2})[-/\s]([A-Za-z]+)[-/\s](\d{4})$/);
  if (namedMatch) {
    const day = Number(namedMatch[1]);
    const mon = MONTH_NAME_MAP[namedMatch[2].toLowerCase()];
    const yr = Number(namedMatch[3]);
    if (yr >= 1900 && mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${yr}-${pad2(mon)}-${pad2(day)}`;
    }
  }
  // Handle DD/MM/YYYY or DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
  if (dmyMatch) {
    const day = Number(dmyMatch[1]);
    const mon = Number(dmyMatch[2]);
    const yr = Number(dmyMatch[3]);
    if (yr >= 1900 && mon >= 1 && mon <= 12 && day >= 1 && day <= 31) {
      return `${yr}-${pad2(mon)}-${pad2(day)}`;
    }
  }
  const d = new Date(s);
  if (isNaN(d.getTime())) return null;
  return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}

/* ============================================================================
 * 1. MASTER MANPOWER (GOOGLE SHEETS SOURCE + SUPABASE MIRROR) & RIWAYAT NIK
 * ============================================================================ */
function mapDbRowToManpower(row) {
  if (!row || typeof row !== 'object') return null;
  const nik = String(row.nik || '').trim();
  if (!nik) return null;
  const proses = String(row.proses || row.kategori || 'DIRECT').trim().toUpperCase() || 'DIRECT';
  return {
    nik,
    mpId: row.mp_id ? String(row.mp_id).trim() : (row.mpId ? String(row.mpId).trim() : undefined),
    name: String(row.name || row.nama || '').trim(),
    line: canonicalLineName(row.line || row.rawLine) || String(row.line || '').trim(),
    section: String(row.section || '-').trim() || '-',
    shift: String(row.shift || 'Shift A').trim() || 'Shift A',
    proses,
    kategori: proses,
    joinDate: row.join_date
      ? String(row.join_date).slice(0, 10)
      : (normalizeDateOrNull(row.joinDate) || String(row.joinDate || '').trim()),
    oldNik: row.old_nik ? String(row.old_nik).trim() : (row.oldNik ? String(row.oldNik).trim() : ''),
    nikChangeDate: row.nik_change_date
      ? String(row.nik_change_date).slice(0, 10)
      : (normalizeDateOrNull(row.nikChangeDate) || ''),
    explicitLine: Boolean(row.explicit_line || row.explicitLine || row.line)
  };
}

function mapManpowerToDbRow(mp) {
  const nik = String(mp?.nik || '').trim();
  if (!nik) return null;
  const name = String(mp?.name || mp?.nama || '').trim() || nik;
  const line = canonicalLineName(mp?.line || mp?.rawLine) || String(mp?.line || '').trim() || 'ACCESSORIES';
  const section = String(mp?.section || '-').trim() || '-';
  const shift = String(mp?.shift || 'Shift A').trim() || 'Shift A';
  const proses = String(mp?.proses || mp?.kategori || 'DIRECT').trim().toUpperCase() || 'DIRECT';
  return {
    nik,
    mp_id: mp?.mpId ? String(mp.mpId).trim() : null,
    name,
    line,
    section,
    shift,
    proses,
    join_date: normalizeDateOrNull(mp?.joinDate),
    old_nik: mp?.oldNik ? String(mp.oldNik).trim() : null,
    nik_change_date: normalizeDateOrNull(mp?.nikChangeDate),
    explicit_line: Boolean(mp?.explicitLine || mp?.line)
  };
}

function extractGsheetManpowerArray(rawPayload) {
  if (Array.isArray(rawPayload)) return rawPayload;
  if (!rawPayload || typeof rawPayload !== 'object') return [];
  if (Array.isArray(rawPayload.manpower)) return rawPayload.manpower;
  if (Array.isArray(rawPayload.data)) return rawPayload.data;
  if (Array.isArray(rawPayload.master)) return rawPayload.master;
  if (Array.isArray(rawPayload.employees)) return rawPayload.employees;
  return [];
}

let _gsheetMasterPullInFlight = null;
let _lastGsheetMasterSyncAt = 0;
let _lastLocalMasterWriteAt = 0;
let _masterFetchInFlight = null;

async function pullMasterManpowerFromGoogleSheets() {
  if (typeof fetch !== 'function') return [];
  if (_gsheetMasterPullInFlight) return _gsheetMasterPullInFlight;

  const tryParseJsonText = (rawText) => {
    const trimmed = String(rawText || '').replace(/^\uFEFF/, '').trimStart();
    if (!trimmed || trimmed.startsWith('<')) return null;
    try {
      return JSON.parse(trimmed);
    } catch (_e) {
      return null;
    }
  };

  _gsheetMasterPullInFlight = (async () => {
    const cb = Date.now();
    try {
      const res = await fetchWithTimeout(`${getProxyBasePrefix()}/api/gsheet-proxy?action=getManpower&_cb=${cb}`, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        cache: 'no-store'
      }, 25000);
      if (res.ok) {
        const json = tryParseJsonText(await res.text());
        if (json && json.ok !== false) {
          const arr = extractGsheetManpowerArray(json);
          if (arr.length > 0) {
            _lastGsheetMasterSyncAt = Date.now();
            return arr.map(mapDbRowToManpower).filter(Boolean);
          }
        }
      }
    } catch (_e) {
      // fallback below
    }

    // Fallback direct HTTPS call (e.g. when running on static hosting / GitHub Pages without Node proxy)
    try {
      const cfg = getRuntimeConfig();
      if (!cfg.masterScriptUrl) return [];
      const parsedUrl = new URL(cfg.masterScriptUrl);
      if (parsedUrl.protocol !== 'https:' || !/^script\.google(usercontent)?\.com$/i.test(parsedUrl.hostname)) {
        return [];
      }
      parsedUrl.searchParams.set('action', 'getManpower');
      parsedUrl.searchParams.set('_cb', String(cb));
      const directRes = await fetchWithTimeout(parsedUrl.toString(), { method: 'GET', cache: 'no-store' }, 25000);
      if (!directRes.ok) return [];
      const directJson = tryParseJsonText(await directRes.text());
      if (!directJson) return [];
      const arr = extractGsheetManpowerArray(directJson);
      if (arr.length > 0) {
        _lastGsheetMasterSyncAt = Date.now();
      }
      return arr.map(mapDbRowToManpower).filter(Boolean);
    } catch (_e) {
      return [];
    }
  })().finally(() => {
    _gsheetMasterPullInFlight = null;
  });

  return _gsheetMasterPullInFlight;
}

async function fetchMasterManpower(options) {
  const opts = options || {};
  const forceGsheet = Boolean(opts.forceGsheet || opts.force);
  if (!forceGsheet) {
    const cachedMps = readFreshCache(SB_CACHE_KEYS.manpower);
    if (Array.isArray(cachedMps) && cachedMps.length > 0) {
      return cachedMps;
    }
    if (_masterFetchInFlight) {
      return _masterFetchInFlight;
    }
  }

  const runFetch = async () => {
    // 100% Firebase-primary read on normal load (0-1 reads);
    // on explicit sync (forceGsheet), Google Sheets is the strict source of truth for Master MP
    // (adds new MPs, updates changed fields, and removes MPs no longer in Google Sheets).
    if (isFirebasePrimary()) {
      const fbSync = getFbBucketSync();
      const buildMpSig = (list) => (Array.isArray(list) ? list : [])
        .filter((m) => m && m.nik)
        .map((m) => [
          String(m.nik || '').trim(),
          String(m.name || m.nama || '').trim(),
          String(m.line || '').trim().toUpperCase(),
          String(m.section || '').trim(),
          String(m.shift || '').trim(),
          String(m.proses || m.kategori || '').trim().toUpperCase(),
          String(m.joinDate || '').trim()
        ].join('|'))
        .sort()
        .join('\n');

      if (forceGsheet) {
        const gsheetRaw = await pullMasterManpowerFromGoogleSheets();
        const dedupByNik = new Map();
        (Array.isArray(gsheetRaw) ? gsheetRaw : []).forEach((mp) => {
          if (!mp) return;
          const k = String(mp.nik || '').trim();
          if (k) dedupByNik.set(k, mp);
        });
        const gsheetMps = Array.from(dedupByNik.values());
        if (gsheetMps.length > 0) {
          let prevMps = [];
          let prevNikHistory = {};
          try {
            const mfPrev = typeof fbSync.fetchManifest === 'function'
              ? await fbSync.fetchManifest({ force: false }).catch(() => null)
              : null;
            const prevRes = await fbSync.fetchMasterBucket({
              force: false,
              expectedVersion: mfPrev ? mfPrev.masterVersion : 0
            }).catch(() => null);
            if (prevRes && Array.isArray(prevRes.data)) prevMps = prevRes.data;
            if (prevRes && prevRes.nikHistory && typeof prevRes.nikHistory === 'object') {
              prevNikHistory = prevRes.nikHistory;
            }
          } catch (_e) { /* ignore */ }

          if (prevMps.length > 0 && typeof fbSync.migrateMpLineTransfersInFirestore === 'function') {
            const normNikKey = (v) => String(v || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
            const prevByNik = new Map();
            prevMps.forEach((pm) => {
              if (!pm || !pm.nik) return;
              const pk = String(pm.nik).trim();
              prevByNik.set(pk, pm);
              const nk = normNikKey(pk);
              if (nk && !prevByNik.has(nk)) prevByNik.set(nk, pm);
            });
            const detectedTransfers = [];
            gsheetMps.forEach((gm) => {
              if (!gm || !gm.nik) return;
              const gk = String(gm.nik).trim();
              const prevMatch = prevByNik.get(gk) || prevByNik.get(normNikKey(gk));
              if (!prevMatch) return;
              const fromLine = canonicalLineName(prevMatch.line || '');
              const toLine = canonicalLineName(gm.line || '');
              if (fromLine && toLine && fromLine !== toLine) {
                detectedTransfers.push({
                  nik: gk,
                  oldNik: prevMatch.oldNik || '',
                  name: gm.name || prevMatch.name || gk,
                  fromLine,
                  toLine
                });
              }
            });
            if (detectedTransfers.length > 0) {
              try {
                await fbSync.migrateMpLineTransfersInFirestore(detectedTransfers, {
                  source: 'gsheet_sync',
                  updatedBy: 'Google Sheets Sync'
                });
                invalidateSupabaseReadCaches({ clearQuota: false });
              } catch (_migErr) { /* continue so Master MP still updates */ }
            }
          }

          if (buildMpSig(gsheetMps) !== buildMpSig(prevMps) && typeof fbSync.writeMasterBucket === 'function') {
            try {
              await fbSync.writeMasterBucket(gsheetMps, prevNikHistory, {
                source: 'gsheet_sync',
                updatedBy: 'Google Sheets Sync',
                force: true
              });
            } catch (_writeErr) { /* keep local cache fresh even if writeback fails */ }
          }
          writeCache(SB_CACHE_KEYS.manpower, gsheetMps, CACHE_TTL_STATIC_MS);
          return gsheetMps;
        }
      }

      try {
        const mf = typeof fbSync.fetchManifest === 'function'
          ? await fbSync.fetchManifest({ force: forceGsheet }).catch(() => null)
          : null;
        const fbRes = await fbSync.fetchMasterBucket({
          force: false,
          expectedVersion: mf ? mf.masterVersion : 0
        });
        if (fbRes && fbRes.ok && Array.isArray(fbRes.data) && fbRes.data.length > 0) {
          writeCache(SB_CACHE_KEYS.manpower, fbRes.data, CACHE_TTL_STATIC_MS);
          return fbRes.data;
        }
      } catch (_fbErr) { /* fall through to stale cache / GSheet */ }
      const staleMps = readStaleCache(SB_CACHE_KEYS.manpower);
      if (Array.isArray(staleMps) && staleMps.length > 0) return staleMps;
      const gsheetMps = await pullMasterManpowerFromGoogleSheets();
      if (gsheetMps.length > 0) {
        writeCache(SB_CACHE_KEYS.manpower, gsheetMps, CACHE_TTL_STATIC_MS);
        return gsheetMps;
      }
      return [];
    }

    const supabase = getSupabaseClient();
    let sbMps = [];
    let quotaErr = null;
    if (supabase) {
      try {
        const { tables } = getRuntimeConfig();
        const result = await executeReadWithFallback(
          { action: 'manpower' },
          async () => {
            const { data, error } = await fetchAllPagedRows((from, to, isFirst) =>
              supabase
                .from(tables.manpower)
                .select(MANPOWER_SELECT_COLS, isFirst ? { count: 'exact' } : undefined)
                .order('line', { ascending: true })
                .order('shift', { ascending: true })
                .order('name', { ascending: true })
                .order('nik', { ascending: true })
                .range(from, to)
            );
            if (error) throw formatSupabaseError(error, 'fetchMasterManpower');
            return { rows: data || [] };
          },
          'Master MP',
          { force: forceGsheet }
        );
        if (result && Array.isArray(result.rows)) {
          sbMps = result.rows.map(mapDbRowToManpower).filter(Boolean);
        }
      } catch (err) {
        if (isQuotaError(err)) quotaErr = err;
        sbMps = [];
      }
    }

    if (sbMps.length > 0) {
      writeCache(SB_CACHE_KEYS.manpower, sbMps, CACHE_TTL_STATIC_MS);
      return sbMps;
    }

    // Check stale browser cache before falling back to Google Sheets when not forced
    if (!forceGsheet) {
      const staleMps = readStaleCache(SB_CACHE_KEYS.manpower);
      if (Array.isArray(staleMps) && staleMps.length > 0) {
        return staleMps;
      }
    }

    // 1-read Firestore MasterBucket fallback (when Supabase is 402/restricted or unreachable)
    const fbSync = getFbBucketSync();
    if (fbSync && typeof fbSync.fetchMasterBucket === 'function') {
      try {
        const manifest = typeof fbSync.fetchManifest === 'function'
          ? await fbSync.fetchManifest({ force: false }).catch(() => null)
          : null;
        const fbRes = await fbSync.fetchMasterBucket({
          force: forceGsheet,
          expectedVersion: manifest ? manifest.masterVersion : 0
        });
        if (fbRes && fbRes.ok && Array.isArray(fbRes.data) && fbRes.data.length > 0) {
          writeCache(SB_CACHE_KEYS.manpower, fbRes.data, CACHE_TTL_STATIC_MS);
          return fbRes.data;
        }
      } catch (_fbErr) {
        // continue to Google Sheets fallback
      }
    }

    // Read-only fallback from Google Sheets (never writes back to Supabase during read!)
    const gsheetMps = await pullMasterManpowerFromGoogleSheets();
    if (gsheetMps.length > 0) {
      writeCache(SB_CACHE_KEYS.manpower, gsheetMps, CACHE_TTL_STATIC_MS);
      return gsheetMps;
    }

    if (quotaErr) {
      const staleMps = readStaleCache(SB_CACHE_KEYS.manpower);
      if (Array.isArray(staleMps) && staleMps.length > 0) return staleMps;
    }

    return [];
  };

  if (!forceGsheet) {
    _masterFetchInFlight = runFetch().finally(() => {
      _masterFetchInFlight = null;
    });
    return _masterFetchInFlight;
  }

  return runFetch();
}

async function overwriteMasterManpower(records, nikHistoryMap) {
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    _lastLocalMasterWriteAt = Date.now();
    const list = Array.isArray(records) ? records : [];
    const res = await fbSync.writeMasterBucket(list, nikHistoryMap || {}, {
      source: 'app',
      updatedBy: 'Distribusi MP'
    });
    invalidateSupabaseReadCaches({ actions: ['manpower'], clearQuota: true });
    void sendGsheetBackupWrite('master', {
      action: 'overwriteMaster',
      source: 'distribusi_mp',
      timestamp: new Date().toISOString(),
      data: list,
      nikHistory: nikHistoryMap || {}
    }).catch(() => {});
    return { ok: true, count: res.count || list.length, firebaseSynced: true };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();

  _lastLocalMasterWriteAt = Date.now();

  const dedupMap = new Map();
  (records || []).map(mapManpowerToDbRow).filter(Boolean).forEach((row) => {
    dedupMap.set(row.nik, row);
  });
  const dbRows = Array.from(dedupMap.values());
  if (dbRows.length === 0) {
    return { ok: true, count: 0 };
  }

  // 1. Upsert all active manpower rows to Supabase in chunks of 500
  const chunkSize = 500;
  for (let i = 0; i < dbRows.length; i += chunkSize) {
    const chunk = dbRows.slice(i, i + chunkSize);
    const { error: upsertErr } = await supabase
      .from(tables.manpower)
      .upsert(chunk, { onConflict: 'nik' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, 'overwriteMasterManpower:upsert');
    }
  }

  // Remove rows in Supabase whose NIK is no longer in the authoritative master list
  const activeNikSet = new Set(dbRows.map((r) => r.nik));
  const { data: existingRows, error: listErr } = await fetchAllPagedRows((from, to) =>
    supabase
      .from(tables.manpower)
      .select('nik')
      .order('nik', { ascending: true })
      .range(from, to)
  );

  if (!listErr && Array.isArray(existingRows)) {
    const niksToDelete = existingRows
      .map((r) => String(r.nik || '').trim())
      .filter((n) => n && !activeNikSet.has(n));

    for (let i = 0; i < niksToDelete.length; i += 200) {
      const delChunk = niksToDelete.slice(i, i + 200);
      await supabase.from(tables.manpower).delete().in('nik', delChunk);
    }
  }

  // Sync NIK change history to Supabase if provided
  if (nikHistoryMap && typeof nikHistoryMap === 'object') {
    const historyRows = [];
    const seenPairs = new Set();
    Object.values(nikHistoryMap).forEach((rec) => {
      if (!rec || !Array.isArray(rec.history)) return;
      const mpId = String(rec.mpId || rec.currentNik || '').trim();
      rec.history.forEach((h) => {
        const oldNik = String(h?.oldNik || '').trim();
        const newNik = String(h?.newNik || '').trim();
        if (!oldNik || !newNik || oldNik === newNik) return;
        const pairKey = `${oldNik}__${newNik}`;
        if (seenPairs.has(pairKey)) return;
        seenPairs.add(pairKey);
        historyRows.push({
          mp_id: mpId || newNik,
          old_nik: oldNik,
          new_nik: newNik,
          change_date: normalizeDateOrNull(h.changeDate),
          reason: String(h.reason || 'Perubahan / Perpanjangan Kontrak').trim()
        });
      });
    });

    if (historyRows.length > 0) {
      await supabase
        .from(tables.nikHistory)
        .upsert(historyRows, { onConflict: 'old_nik,new_nik' });
    }
  }

  invalidateSupabaseReadCaches({ actions: ['manpower'], clearQuota: true });

  // Non-blocking compact backup to Firebase Firestore MasterBucket
  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleMasterBackup === 'function') {
    fbSync.scheduleMasterBackup(records, nikHistoryMap || {});
  }

  // 2. Also forward Master MP overwrite to Google Sheets Master MP endpoint
  let gsheetResult = { ok: false };
  try {
    gsheetResult = await sendGsheetBackupWrite('master', {
      action: 'overwriteMaster',
      source: 'distribusi_mp',
      timestamp: new Date().toISOString(),
      data: records,
      nikHistory: nikHistoryMap || {}
    });
  } catch (_e) {
    gsheetResult = { ok: false };
  }
  _lastLocalMasterWriteAt = Date.now();

  return { ok: true, count: dbRows.length, gsheetSynced: Boolean(gsheetResult && gsheetResult.ok) };
}

async function updateSingleManpowerAndSync(mpRecord, fullMasterList, nikHistoryMap) {
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const row = mapManpowerToDbRow(mpRecord);
    if (!row) throw new Error('Data MP tidak valid untuk diperbarui.');
    _lastLocalMasterWriteAt = Date.now();
    const list = Array.isArray(fullMasterList) && fullMasterList.length > 0 ? fullMasterList : [mpRecord];
    await fbSync.writeMasterBucket(list, nikHistoryMap || {}, {
      source: 'app',
      updatedBy: 'Monitoring Line MP Update'
    });
    invalidateSupabaseReadCaches({ actions: ['manpower'], clearQuota: true });
    if (Array.isArray(fullMasterList) && fullMasterList.length > 0) {
      void sendGsheetBackupWrite('master', {
        action: 'overwriteMaster',
        source: 'line_mp_update',
        timestamp: new Date().toISOString(),
        data: fullMasterList,
        nikHistory: nikHistoryMap || {}
      }).catch(() => {});
    }
    return { ok: true, nik: row.nik, proses: row.proses, line: row.line, firebaseSynced: true };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();
  const row = mapManpowerToDbRow(mpRecord);
  if (!row) throw new Error('Data MP tidak valid untuk diperbarui.');

  _lastLocalMasterWriteAt = Date.now();
  const { error } = await supabase
    .from(tables.manpower)
    .upsert([row], { onConflict: 'nik' });
  if (error) {
    throw formatSupabaseError(error, 'updateSingleManpowerAndSync');
  }

  invalidateSupabaseReadCaches({ actions: ['manpower'], clearQuota: true });

  if (Array.isArray(fullMasterList) && fullMasterList.length > 0) {
    const fbSync = getFbBucketSync();
    if (fbSync && typeof fbSync.scheduleMasterBackup === 'function') {
      fbSync.scheduleMasterBackup(fullMasterList, nikHistoryMap || {});
    }
    void sendGsheetBackupWrite('master', {
      action: 'overwriteMaster',
      source: 'line_mp_update',
      timestamp: new Date().toISOString(),
      data: fullMasterList,
      nikHistory: nikHistoryMap || {}
    });
  }

  return { ok: true, nik: row.nik, proses: row.proses, line: row.line };
}

/* ============================================================================
 * 1B. ORPHAN MP ("TIDAK MEMILIKI LINE LAIN") ALERTS IN public.mp_transfer_logs
 * ============================================================================ */
let _orphanAlertsInFlight = null;
async function fetchOrphanMpAlerts(options) {
  const force = Boolean(options && options.force);
  if (!force) {
    const cached = readFreshCache(SB_CACHE_KEYS.orphanAlerts);
    if (Array.isArray(cached)) return cached;
    if (_orphanAlertsInFlight) return _orphanAlertsInFlight;
  }

  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const job = (async () => {
      try {
        const mf = await fbSync.fetchManifest({ force }).catch(() => null);
        const fbLogs = await fbSync.fetchLogsBucket({ force: false, expectedVersion: mf ? mf.logsVersion : 0 });
        const list = (fbLogs && fbLogs.ok && Array.isArray(fbLogs.orphanAlerts)) ? fbLogs.orphanAlerts : [];
        writeCache(SB_CACHE_KEYS.orphanAlerts, list, CACHE_TTL_STATIC_MS);
        return list;
      } catch (_e) {
        return readStaleCache(SB_CACHE_KEYS.orphanAlerts) || [];
      }
    })().finally(() => {
      if (_orphanAlertsInFlight === job) _orphanAlertsInFlight = null;
    });
    if (!force) _orphanAlertsInFlight = job;
    return job;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return readStaleCache(SB_CACHE_KEYS.orphanAlerts) || [];
  const { tables } = getRuntimeConfig();

  const job = (async () => {
    try {
      const res = await executeReadWithFallback(
        { action: 'orphan_alerts' },
        async () => {
          const { data, error } = await fetchAllPagedRows((from, to) =>
            supabase
              .from(tables.transferLogs)
              .select('id, transfer_type, mp_id, nik, name, from_line, to_line, from_section, to_section, approved_via_audit, created_at')
              .eq('transfer_type', 'ORPHAN_NO_LINE')
              .eq('approved_via_audit', false)
              .order('created_at', { ascending: false })
              .order('id', { ascending: true })
              .range(from, to)
          );
          if (error) throw formatSupabaseError(error, 'fetchOrphanMpAlerts');
          return { rows: data || [] };
        },
        'Orphan Alerts',
        { force }
      );
      const mapped = ((res && res.rows) || []).map((row) => ({
        id: row.id,
        nik: String(row.nik || '').trim(),
        mpId: row.mp_id ? String(row.mp_id).trim() : String(row.nik || '').trim(),
        name: String(row.name || row.nik || '').trim(),
        removedFromLine: canonicalLineName(row.from_line) || String(row.from_line || '').trim(),
        section: String(row.from_section || '-').trim(),
        shift: String(row.to_section || 'Shift A').trim(),
        createdAt: row.created_at || new Date().toISOString()
      })).filter((item) => Boolean(item.nik));
      writeCache(SB_CACHE_KEYS.orphanAlerts, mapped, CACHE_TTL_STATIC_MS);
      return mapped;
    } catch (_e) {
      const fbSync = getFbBucketSync();
      if (fbSync && typeof fbSync.fetchLogsBucket === 'function') {
        try {
          const fbLogs = await fbSync.fetchLogsBucket({ force: false });
          if (fbLogs && fbLogs.ok && Array.isArray(fbLogs.orphanAlerts)) {
            writeCache(SB_CACHE_KEYS.orphanAlerts, fbLogs.orphanAlerts, CACHE_TTL_STATIC_MS);
            return fbLogs.orphanAlerts;
          }
        } catch (_fbErr) { /* ignore */ }
      }
      return readStaleCache(SB_CACHE_KEYS.orphanAlerts) || [];
    }
  })().finally(() => {
    if (_orphanAlertsInFlight === job) _orphanAlertsInFlight = null;
  });

  if (!force) _orphanAlertsInFlight = job;
  return job;
}

async function upsertOrphanMpAlert(alertObj) {
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const res = await fbSync.upsertOrphanAlertBucket(alertObj);
    invalidateSupabaseReadCaches({ actions: ['orphan_alerts', 'exclusions'] });
    return res;
  }
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, skipped: true };
  const { tables } = getRuntimeConfig();
  const nik = String(alertObj?.nik || '').trim();
  if (!nik) return { ok: false, skipped: true };

  const row = {
    id: `ORPHAN_${nik}`,
    transfer_type: 'ORPHAN_NO_LINE',
    mp_id: String(alertObj?.mpId || nik).trim(),
    nik,
    name: String(alertObj?.name || nik).trim(),
    from_line: canonicalLineName(alertObj?.removedFromLine) || String(alertObj?.removedFromLine || '').trim(),
    to_line: 'TANPA_LINE',
    from_section: String(alertObj?.section || '-').trim(),
    to_section: String(alertObj?.shift || 'Shift A').trim(),
    moved_attendance_days: 0,
    moved_achievement_days: 0,
    approved_via_audit: false,
    created_at: new Date().toISOString()
  };

  const { error } = await supabase
    .from(tables.transferLogs)
    .upsert([row], { onConflict: 'id' });
  if (error) {
    if (isQuotaError(error)) markQuotaCooldown();
    return { ok: false, error: error.message };
  }
  invalidateSupabaseReadCaches({ actions: ['orphan_alerts', 'exclusions'] });
  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleLogsBackup === 'function') fbSync.scheduleLogsBackup();
  return { ok: true, id: row.id };
}

async function resolveOrphanMpAlert(nik, resolvedToLine) {
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const res = await fbSync.resolveOrphanAlertBucket(nik);
    invalidateSupabaseReadCaches({ actions: ['orphan_alerts', 'exclusions'] });
    return res;
  }
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, skipped: true };
  const { tables } = getRuntimeConfig();
  const cleanNik = String(nik || '').trim();
  if (!cleanNik) return { ok: false, skipped: true };

  const { error } = await supabase
    .from(tables.transferLogs)
    .update({
      transfer_type: 'ORPHAN_RESOLVED',
      to_line: String(resolvedToLine || 'RESOLVED').trim(),
      approved_via_audit: true
    })
    .eq('id', `ORPHAN_${cleanNik}`);

  if (error) {
    if (isQuotaError(error)) markQuotaCooldown();
    return { ok: false, error: error.message };
  }
  invalidateSupabaseReadCaches({ actions: ['orphan_alerts', 'exclusions'] });
  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleLogsBackup === 'function') fbSync.scheduleLogsBackup();
  return { ok: true, nik: cleanNik };
}

/* ============================================================================
 * 1C. PERSISTENT LINE EXCLUSIONS (Keluarkan dari Line) IN public.mp_transfer_logs
 * ============================================================================ */
function normalizeNikKeySimple(nik) {
  const s = String(nik || '').trim();
  if (!s) return '';
  if (/^\d+$/.test(s)) return s.replace(/^0+/, '') || '0';
  return s;
}

let _lineExclusionsInFlight = null;
async function fetchLineExclusions(options) {
  const force = Boolean(options && options.force);
  if (!force) {
    const cached = readFreshCache(SB_CACHE_KEYS.exclusions);
    if (Array.isArray(cached)) return cached;
    if (_lineExclusionsInFlight) return _lineExclusionsInFlight;
  }

  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const job = (async () => {
      try {
        const mf = await fbSync.fetchManifest({ force }).catch(() => null);
        const fbLogs = await fbSync.fetchLogsBucket({ force: false, expectedVersion: mf ? mf.logsVersion : 0 });
        const list = (fbLogs && fbLogs.ok && Array.isArray(fbLogs.exclusions)) ? fbLogs.exclusions : [];
        writeCache(SB_CACHE_KEYS.exclusions, list, CACHE_TTL_STATIC_MS);
        return list;
      } catch (_e) {
        return readStaleCache(SB_CACHE_KEYS.exclusions) || [];
      }
    })().finally(() => {
      if (_lineExclusionsInFlight === job) _lineExclusionsInFlight = null;
    });
    if (!force) _lineExclusionsInFlight = job;
    return job;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return readStaleCache(SB_CACHE_KEYS.exclusions) || [];
  const { tables } = getRuntimeConfig();

  const job = (async () => {
    try {
      const res = await executeReadWithFallback(
        { action: 'exclusions' },
        async () => {
          const { data, error } = await fetchAllPagedRows((from, to) =>
            supabase
              .from(tables.transferLogs)
              .select('id, transfer_type, mp_id, nik, name, from_line, to_line, approved_via_audit, created_at')
              .eq('transfer_type', 'LINE_EXCLUSION')
              .eq('approved_via_audit', false)
              .order('id', { ascending: true })
              .range(from, to)
          );
          if (error) throw formatSupabaseError(error, 'fetchLineExclusions');
          return { rows: data || [] };
        },
        'Line Exclusions',
        { force }
      );
      const mapped = ((res && res.rows) || [])
        .map((row) => ({
          id: row.id,
          line: canonicalLineName(row.from_line) || String(row.from_line || '').trim(),
          mod: String(row.to_line || '').trim().toLowerCase() === 'ach' ? 'ach' : 'abs',
          nik: String(row.nik || '').trim(),
          mpId: row.mp_id ? String(row.mp_id).trim() : String(row.nik || '').trim(),
          name: String(row.name || row.nik || '').trim(),
          createdAt: row.created_at || ''
        }))
        .filter((item) => Boolean(item.line && item.nik));
      writeCache(SB_CACHE_KEYS.exclusions, mapped, CACHE_TTL_STATIC_MS);
      return mapped;
    } catch (_e) {
      const fbSync = getFbBucketSync();
      if (fbSync && typeof fbSync.fetchLogsBucket === 'function') {
        try {
          const fbLogs = await fbSync.fetchLogsBucket({ force: false });
          if (fbLogs && fbLogs.ok && Array.isArray(fbLogs.exclusions)) {
            writeCache(SB_CACHE_KEYS.exclusions, fbLogs.exclusions, CACHE_TTL_STATIC_MS);
            return fbLogs.exclusions;
          }
        } catch (_fbErr) { /* ignore */ }
      }
      return readStaleCache(SB_CACHE_KEYS.exclusions) || [];
    }
  })().finally(() => {
    if (_lineExclusionsInFlight === job) _lineExclusionsInFlight = null;
  });

  if (!force) _lineExclusionsInFlight = job;
  return job;
}

async function upsertLineExclusion(line, scope, mpObjOrNik) {
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const res = await fbSync.upsertExclusionBucket(line, scope, mpObjOrNik);
    invalidateSupabaseReadCaches({ actions: ['exclusions'] });
    return res;
  }
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, skipped: true };
  const { tables } = getRuntimeConfig();

  const canon = canonicalLineName(line) || String(line || '').trim();
  const isObj = mpObjOrNik && typeof mpObjOrNik === 'object';
  const nik = isObj ? String(mpObjOrNik.nik || '').trim() : String(mpObjOrNik || '').trim();
  if (!canon || !nik) return { ok: false, skipped: true };

  const mods = scope === 'both' ? ['abs', 'ach'] : [scope === 'ach' ? 'ach' : 'abs'];
  const mpId = (isObj && mpObjOrNik.mpId) ? String(mpObjOrNik.mpId).trim() : nik;
  const name = (isObj && mpObjOrNik.name) ? String(mpObjOrNik.name).trim() : nik;
  const nowIso = new Date().toISOString();

  const rows = mods.map((mod) => ({
    id: `EXCL_${canon}_${mod}_${nik}`,
    transfer_type: 'LINE_EXCLUSION',
    mp_id: mpId,
    nik,
    name,
    from_line: canon,
    to_line: mod,
    from_section: '-',
    to_section: '-',
    moved_attendance_days: 0,
    moved_achievement_days: 0,
    approved_via_audit: false,
    created_at: nowIso
  }));

  const { error } = await supabase
    .from(tables.transferLogs)
    .upsert(rows, { onConflict: 'id' });

  if (error) {
    if (isQuotaError(error)) markQuotaCooldown();
    return { ok: false, error: error.message };
  }
  invalidateSupabaseReadCaches({ actions: ['exclusions'] });
  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleLogsBackup === 'function') fbSync.scheduleLogsBackup();
  return { ok: true, count: rows.length };
}

async function removeLineExclusion(line, scope, mpObjOrNik) {
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const res = await fbSync.removeExclusionBucket(line, scope, mpObjOrNik);
    invalidateSupabaseReadCaches({ actions: ['exclusions'] });
    return res;
  }
  const supabase = getSupabaseClient();
  if (!supabase) return { ok: false, skipped: true };
  const { tables } = getRuntimeConfig();

  const canon = canonicalLineName(line) || String(line || '').trim();
  const isObj = mpObjOrNik && typeof mpObjOrNik === 'object';
  const nik = isObj ? String(mpObjOrNik.nik || '').trim() : String(mpObjOrNik || '').trim();
  if (!canon || !nik) return { ok: false, skipped: true };

  const mods = scope === 'both' ? ['abs', 'ach'] : [scope === 'ach' ? 'ach' : 'abs'];
  const candidateNiks = new Set([nik, normalizeNikKeySimple(nik)]);
  if (isObj && Array.isArray(mpObjOrNik.allNiks)) {
    mpObjOrNik.allNiks.forEach((n) => {
      const s = String(n || '').trim();
      if (s) {
        candidateNiks.add(s);
        candidateNiks.add(normalizeNikKeySimple(s));
      }
    });
  }
  const nikArr = Array.from(candidateNiks).filter(Boolean);

  let lastErr = null;
  for (const mod of mods) {
    const ids = nikArr.map((n) => `EXCL_${canon}_${mod}_${n}`);
    const { error: err1 } = await supabase
      .from(tables.transferLogs)
      .delete()
      .in('id', ids);
    if (err1) lastErr = err1;

    const { error: err2 } = await supabase
      .from(tables.transferLogs)
      .delete()
      .eq('transfer_type', 'LINE_EXCLUSION')
      .eq('from_line', canon)
      .eq('to_line', mod)
      .in('nik', nikArr);
    if (err2) lastErr = err2;
  }

  if (lastErr) {
    if (isQuotaError(lastErr)) markQuotaCooldown();
    return { ok: false, error: lastErr.message };
  }
  invalidateSupabaseReadCaches({ actions: ['exclusions'] });
  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleLogsBackup === 'function') fbSync.scheduleLogsBackup();
  return { ok: true };
}

/* ============================================================================
 * 2. ATTENDANCE RECORDS MAPPERS + QUERIES (100% SUPABASE)
 * ============================================================================ */
function mapAttendanceRowsToUiPayload(canonLine, year, month, rows) {
  const attendance = {};
  (rows || []).forEach((row) => {
    const nik = String(row.nik || '').trim();
    const day = Number(row.day);
    const status = String(row.status ?? '').trim();
    if (!nik || !day || !status) return;
    if (!attendance[nik]) attendance[nik] = {};
    attendance[nik][day] = status;
  });

  return {
    ok: true,
    status: 'success',
    line: canonLine,
    year: year ? Number(year) : null,
    month: month ? Number(month) : null,
    sheet: (year && month) ? `ABSENSI_${year}_${pad2(month)}` : null,
    attendance
  };
}

const _latestYmInFlight = new Map();
const _attendanceMonthInFlight = new Map();
const _achievementsMonthInFlight = new Map();

async function resolveLatestYearMonthForTable(tableName, canonLine, options) {
  const force = Boolean(options && options.force);
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    try {
      const mf = await fbSync.fetchManifest({ force });
      const ymStr = mf && mf.activeYm && mf.activeYm[canonLine];
      const m = typeof ymStr === 'string' && ymStr.match(/^(\d{4})-(\d{2})$/);
      if (m) return { year: Number(m[1]), month: Number(m[2]) };
    } catch (_fbErr) { /* ignore */ }
    const now = new Date();
    return { year: now.getFullYear(), month: now.getMonth() + 1 };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();

  const dedupeKey = `${tableName}|${canonLine}`;
  const cachedMap = readStaleCache(SB_CACHE_KEYS.latestYm) || {};
  if (!force && cachedMap[dedupeKey] && Number(cachedMap[dedupeKey].expiresAt || 0) > Date.now()) {
    return cachedMap[dedupeKey].val;
  }

  if (!force && _latestYmInFlight.has(dedupeKey)) {
    return _latestYmInFlight.get(dedupeKey);
  }

  const job = executeReadWithFallback(
    { action: 'latest_ym', table: tableName, line: canonLine },
    async () => {
      const { data, error } = await supabase
        .from(tableName)
        .select('year, month')
        .eq('line', canonLine)
        .order('year', { ascending: false })
        .order('month', { ascending: false })
        .limit(1);

      if (error) {
        throw formatSupabaseError(error, `resolveLatestYearMonth:${tableName}`);
      }
      if (Array.isArray(data) && data.length > 0 && data[0].year && data[0].month) {
        return { year: Number(data[0].year), month: Number(data[0].month) };
      }
      return { year: null, month: null };
    },
    `latest_ym:${tableName}`,
    { force }
  ).catch(async (err) => {
    const fbSync = getFbBucketSync();
    if (fbSync && typeof fbSync.fetchManifest === 'function') {
      try {
        const mf = await fbSync.fetchManifest({ force: false });
        const ymStr = mf && mf.activeYm && mf.activeYm[canonLine];
        const m = typeof ymStr === 'string' && ymStr.match(/^(\d{4})-(\d{2})$/);
        if (m) return { year: Number(m[1]), month: Number(m[2]) };
      } catch (_fbErr) { /* ignore */ }
    }
    throw err;
  }).then((res) => {
    const val = (res && res.year && res.month)
      ? { year: Number(res.year), month: Number(res.month) }
      : null;
    const nextMap = readStaleCache(SB_CACHE_KEYS.latestYm) || {};
    nextMap[dedupeKey] = { val, expiresAt: Date.now() + CACHE_TTL_ACTIVE_MONTH_MS };
    writeCache(SB_CACHE_KEYS.latestYm, nextMap, CACHE_TTL_STATIC_MS);
    return val;
  }).finally(() => {
    if (_latestYmInFlight.get(dedupeKey) === job) {
      _latestYmInFlight.delete(dedupeKey);
    }
  });

  if (!force) _latestYmInFlight.set(dedupeKey, job);
  return job;
}

async function fetchAttendanceMonth(line, year, month, options) {
  const canon = canonicalLineName(line) || String(line || '').trim();
  const force = Boolean(options && options.force);
  const { tables } = getRuntimeConfig();

  let targetY = year ? Number(year) : null;
  let targetM = month ? Number(month) : null;

  if (!targetY || !targetM) {
    const latest = await resolveLatestYearMonthForTable(tables.attendance, canon, { force });
    if (!latest) {
      const now = new Date();
      return mapAttendanceRowsToUiPayload(canon, now.getFullYear(), now.getMonth() + 1, []);
    }
    targetY = latest.year;
    targetM = latest.month;
  }

  // 100% Firebase-primary read gated by meta/manifest version
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const lid = canon === 'WIRE COLLECT' ? 'WIRE_COLLECT' : canon;
    const bktId = `${lid}_${targetY}_${pad2(targetM)}`;
    const mf = await fbSync.fetchManifest({ force }).catch(() => null);
    const expectedVer = Number((mf && mf.bucketVersions && mf.bucketVersions[`att_${bktId}`]) || 0);
    const fbRes = await fbSync.fetchAttendanceBucket(canon, targetY, targetM, {
      force: false,
      expectedVersion: expectedVer
    });
    if (fbRes && fbRes.ok && fbRes.attendance && typeof fbRes.attendance === 'object') {
      markMonthStoreFresh('att', canon, targetY, targetM);
      return { ...fbRes, fromFirestoreBackup: true };
    }
    const staleAtt = readLocalMonthPayload('attendance', canon, targetY, targetM);
    return {
      ok: true,
      status: 'success',
      line: canon,
      year: targetY,
      month: targetM,
      sheet: `ABSENSI_${targetY}_${pad2(targetM)}`,
      attendance: staleAtt && typeof staleAtt === 'object' ? staleAtt : {},
      fromFirestoreBackup: true
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();

  if (!force && isMonthStoreFresh('att', canon, targetY, targetM)) {
    const cachedAtt = readLocalMonthPayload('attendance', canon, targetY, targetM);
    if (cachedAtt && typeof cachedAtt === 'object') {
      return {
        ok: true,
        status: 'success',
        line: canon,
        year: targetY,
        month: targetM,
        sheet: `ABSENSI_${targetY}_${pad2(targetM)}`,
        attendance: cachedAtt,
        fromCache: true
      };
    }
  }

  const dedupeKey = `${canon}|${targetY}|${targetM}`;
  if (!force && _attendanceMonthInFlight.has(dedupeKey)) {
    return _attendanceMonthInFlight.get(dedupeKey);
  }

  const job = executeReadWithFallback(
    { action: 'attendance', line: canon, year: targetY, month: targetM },
    async () => {
      const { data, error } = await fetchAllPagedRows((from, to, isFirst) =>
        supabase
          .from(tables.attendance)
          .select('nik, day, status', isFirst ? { count: 'exact' } : undefined)
          .eq('line', canon)
          .eq('year', targetY)
          .eq('month', targetM)
          .order('nik', { ascending: true })
          .order('day', { ascending: true })
          .range(from, to)
      );
      if (error) {
        throw formatSupabaseError(error, 'fetchAttendanceMonth');
      }
      return { rows: data || [] };
    },
    `Absensi ${canon} ${targetY}-${pad2(targetM)}`,
    { force }
  ).then((res) => {
    markMonthStoreFresh('att', canon, targetY, targetM);
    return mapAttendanceRowsToUiPayload(canon, targetY, targetM, (res && res.rows) || []);
  }).catch(async (err) => {
    // 1-read Firestore AttendanceBucket fallback when Supabase is 402/restricted or unreachable
    const fbSync = getFbBucketSync();
    if (fbSync && typeof fbSync.fetchAttendanceBucket === 'function') {
      try {
        const fbRes = await fbSync.fetchAttendanceBucket(canon, targetY, targetM, { force: false });
        if (fbRes && fbRes.ok && fbRes.attendance && typeof fbRes.attendance === 'object') {
          markMonthStoreFresh('att', canon, targetY, targetM);
          return { ...fbRes, fromFirestoreBackup: true };
        }
      } catch (_fbErr) { /* continue to stale local cache */ }
    }
    if (isQuotaError(err) && !force) {
      const staleAtt = readLocalMonthPayload('attendance', canon, targetY, targetM);
      if (staleAtt && typeof staleAtt === 'object') {
        return {
          ok: true,
          status: 'success',
          line: canon,
          year: targetY,
          month: targetM,
          sheet: `ABSENSI_${targetY}_${pad2(targetM)}`,
          attendance: staleAtt,
          fromCache: true,
          stale: true,
          quotaRestricted: true
        };
      }
    }
    throw err;
  }).finally(() => {
    if (_attendanceMonthInFlight.get(dedupeKey) === job) {
      _attendanceMonthInFlight.delete(dedupeKey);
    }
  });

  if (!force) _attendanceMonthInFlight.set(dedupeKey, job);
  return job;
}

async function saveBatchAttendance(payload) {
  const canon = canonicalLineName(payload?.line) || String(payload?.line || '').trim();
  const year = Number(payload?.year);
  const month = Number(payload?.month);
  const defaultDay = payload?.day ? Number(payload.day) : null;
  const entries = Array.isArray(payload?.entries)
    ? payload.entries
    : (Array.isArray(payload?.records) ? payload.records : []);

  if (!canon || !year || !month) {
    throw new Error('Parameter line, year, atau month tidak lengkap untuk simpan absensi.');
  }

  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const normalizedEntries = entries.map((item) => ({
      ...item,
      day: Number(item?.day || defaultDay)
    }));
    const res = await fbSync.applyAttendanceDelta(canon, year, month, normalizedEntries);
    invalidateSupabaseReadCaches({ actions: ['attendance', 'latest_ym'], line: canon, year, month, clearQuota: true });
    if (entries.length > 0) {
      const resolvedDay = defaultDay || Number(entries[0]?.day) || null;
      void sendGsheetBackupWrite('abs', {
        action: 'saveBatchAttendance',
        altAction: 'saveAttendance',
        source: 'firebase_dual_write',
        timestamp: new Date().toISOString(),
        line: canon,
        year,
        month,
        day: resolvedDay,
        entries: normalizedEntries.map((item) => {
          const stVal = String(item?.status ?? item?.value ?? item?.val ?? '').trim();
          return {
            nik: String(item?.nik || '').trim(),
            name: item?.name ? String(item.name).trim() : '',
            shift: item?.shift ? String(item.shift).trim() : 'Shift A',
            section: item?.section ? String(item.section).trim() : '-',
            status: stVal,
            value: stVal,
            mode: item?.mode ? String(item.mode).trim() : 'HKW',
            day: item.day
          };
        })
      }).catch(() => {});
    }
    return { ...res, firebaseSynced: true };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();

  const toUpsertMap = new Map();
  const toDeleteByDay = new Map();

  entries.forEach((item) => {
    const nik = String(item?.nik || '').trim();
    const day = Number(item?.day || defaultDay);
    const workDate = toIsoDate(year, month, day);
    if (!nik || !day || !workDate) return;

    // Support both item.status and item.value (sent by attendance.js)
    const status = String(item?.status ?? item?.value ?? item?.val ?? '').trim();
    const rowKey = `${canon}|${nik}|${year}|${month}|${day}`;
    if (!status) {
      toUpsertMap.delete(rowKey);
      if (!toDeleteByDay.has(day)) toDeleteByDay.set(day, new Set());
      toDeleteByDay.get(day).add(nik);
      return;
    }

    toUpsertMap.set(rowKey, {
      line: canon,
      nik,
      year,
      month,
      day,
      work_date: workDate,
      status,
      name: item?.name ? String(item.name).trim() : null,
      section: item?.section ? String(item.section).trim() : '-',
      shift: item?.shift ? String(item.shift).trim() : 'Shift A',
      mode: item?.mode ? String(item.mode).trim() : 'HKW'
    });
  });

  const toUpsert = Array.from(toUpsertMap.values());
  const chunkSize = 400;
  for (let i = 0; i < toUpsert.length; i += chunkSize) {
    const chunk = toUpsert.slice(i, i + chunkSize);
    const { error: upsertErr } = await supabase
      .from(tables.attendance)
      .upsert(chunk, { onConflict: 'line,nik,year,month,day' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, 'saveBatchAttendance:upsert');
    }
  }

  let deletedTotal = 0;
  for (const [day, nikSet] of toDeleteByDay.entries()) {
    const niks = Array.from(nikSet);
    for (let i = 0; i < niks.length; i += 200) {
      const delChunk = niks.slice(i, i + 200);
      const { error: delErr } = await supabase
        .from(tables.attendance)
        .delete()
        .eq('line', canon)
        .eq('year', year)
        .eq('month', month)
        .eq('day', day)
        .in('nik', delChunk);
      if (delErr) {
        throw formatSupabaseError(delErr, 'saveBatchAttendance:delete');
      }
      deletedTotal += delChunk.length;
    }
  }

  // Dual-write backup non-blocking ke Google Sheets Absensi (tidak mengganggu CRUD Supabase)
  if (entries.length > 0) {
    const resolvedDay = defaultDay || Number(entries[0]?.day) || null;
    void sendGsheetBackupWrite('abs', {
      action: 'saveBatchAttendance',
      altAction: 'saveAttendance',
      source: 'supabase_dual_write',
      timestamp: new Date().toISOString(),
      line: canon,
      year,
      month,
      day: resolvedDay,
      entries: entries.map((item) => {
        const dVal = Number(item?.day || resolvedDay);
        const stVal = String(item?.status ?? item?.value ?? item?.val ?? '').trim();
        return {
          nik: String(item?.nik || '').trim(),
          name: item?.name ? String(item.name).trim() : '',
          shift: item?.shift ? String(item.shift).trim() : 'Shift A',
          section: item?.section ? String(item.section).trim() : '-',
          status: stVal,
          value: stVal,
          mode: item?.mode ? String(item.mode).trim() : 'HKW',
          day: dVal
        };
      })
    });
  }

  invalidateSupabaseReadCaches({ actions: ['attendance', 'latest_ym'], line: canon, year, month, clearQuota: true });

  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleLineMonthBackup === 'function') {
    fbSync.scheduleLineMonthBackup('att', canon, year, month);
  }

  return {
    ok: true,
    status: 'success',
    upserted: toUpsert.length,
    deleted: deletedTotal
  };
}

/* ============================================================================
 * 3. ACHIEVEMENT RECORDS MAPPERS + QUERIES
 * ============================================================================ */
function mapAchievementRowsToUiPayload(canonLine, year, month, rows) {
  const OUTPUT = {};
  const WOS = {};
  const DOWNTIME = {};
  const STATUS = {};
  const WC_PP_META = { A: {}, B: {}, SUMMARY: {} };
  let hasWcPpMeta = false;

  (rows || []).forEach((row) => {
    const nik = String(row.nik || '').trim();
    const day = Number(row.day);
    if (!nik || !day) return;

    const rawMode = typeof row.mode === 'string' ? row.mode.trim() : '';
    if (canonLine === 'WIRE COLLECT' && rawMode.startsWith('WCPP:')) {
      try {
        const parsedMeta = JSON.parse(rawMode.slice(5));
        if (parsedMeta && typeof parsedMeta === 'object') {
          const shKey = nik === 'WC_SHIFT_A' ? 'A' : (nik === 'WC_SHIFT_B' ? 'B' : '');
          if (shKey) {
            const obj = {};
            if (parsedMeta.t !== undefined) obj.target = Number(parsedMeta.t);
            if (parsedMeta.o !== undefined) obj.output = Number(parsedMeta.o);
            if (parsedMeta.m !== undefined) obj.mode = String(parsedMeta.m).toUpperCase();
            if (parsedMeta.h !== undefined) obj.hkw = Number(parsedMeta.h);
            if (parsedMeta.c !== undefined) obj.cc = Number(parsedMeta.c);
            if (parsedMeta.ml !== undefined) obj.mpLine = Number(parsedMeta.ml);
            if (parsedMeta.ab !== undefined) obj.absent = Number(parsedMeta.ab);
            if (parsedMeta.am !== undefined) obj.actMp = Number(parsedMeta.am);
            if (parsedMeta.mc !== undefined) obj.mpCc = Number(parsedMeta.mc);
            if (parsedMeta.mh !== undefined) obj.totalMh = Number(parsedMeta.mh);
            if (Object.keys(obj).length > 0) {
              WC_PP_META[shKey][day] = obj;
              hasWcPpMeta = true;
            }
          }
          if (parsedMeta.p !== undefined || parsedMeta.ct !== undefined || parsedMeta.m !== undefined) {
            const sumObj = WC_PP_META.SUMMARY[day] || {};
            if (parsedMeta.p !== undefined) sumObj.planPpc = Number(parsedMeta.p);
            if (parsedMeta.ct !== undefined) sumObj.ccTarget = Number(parsedMeta.ct);
            if (parsedMeta.m !== undefined && !sumObj.mode) sumObj.mode = String(parsedMeta.m).toUpperCase();
            WC_PP_META.SUMMARY[day] = sumObj;
            hasWcPpMeta = true;
          }
        }
      } catch (_e) { /* ignore malformed mode JSON */ }
    }

    const status = String(row.status || '').trim().toUpperCase();
    if (status === 'LIBUR') {
      if (!STATUS[nik]) STATUS[nik] = {};
      STATUS[nik][day] = 'LIBUR';
      return;
    }

    if (row.output !== null && row.output !== undefined && row.output !== '') {
      if (!OUTPUT[nik]) OUTPUT[nik] = {};
      OUTPUT[nik][day] = Number(row.output);
    }
    if (row.wos !== null && row.wos !== undefined && row.wos !== '') {
      if (!WOS[nik]) WOS[nik] = {};
      WOS[nik][day] = Number(row.wos);
    }
    if (row.downtime !== null && row.downtime !== undefined && row.downtime !== '') {
      if (!DOWNTIME[nik]) DOWNTIME[nik] = {};
      DOWNTIME[nik][day] = Number(row.downtime);
    }
  });

  const achievements = {
    OUTPUT,
    WOS,
    DOWNTIME,
    STATUS
  };
  if (hasWcPpMeta) {
    achievements.WC_PP_META = WC_PP_META;
  }

  return {
    ok: true,
    success: true,
    line: canonLine,
    year: year ? Number(year) : null,
    month: month ? Number(month) : null,
    sheet: (year && month) ? `ACHIEVEMENT_${year}_${pad2(month)}` : null,
    achievements
  };
}

async function fetchAchievementsMonth(line, year, month, options) {
  const canon = canonicalLineName(line) || String(line || '').trim();
  const force = Boolean(options && options.force);
  const { tables } = getRuntimeConfig();

  let targetY = year ? Number(year) : null;
  let targetM = month ? Number(month) : null;

  if (!targetY || !targetM) {
    const latest = await resolveLatestYearMonthForTable(tables.achievements, canon, { force });
    if (!latest) {
      const now = new Date();
      return mapAchievementRowsToUiPayload(canon, now.getFullYear(), now.getMonth() + 1, []);
    }
    targetY = latest.year;
    targetM = latest.month;
  }

  // 100% Firebase-primary read gated by meta/manifest version
  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const lid = canon === 'WIRE COLLECT' ? 'WIRE_COLLECT' : canon;
    const bktId = `${lid}_${targetY}_${pad2(targetM)}`;
    const mf = await fbSync.fetchManifest({ force }).catch(() => null);
    const expectedVer = Number((mf && mf.bucketVersions && mf.bucketVersions[`ach_${bktId}`]) || 0);
    const fbRes = await fbSync.fetchAchievementBucket(canon, targetY, targetM, {
      force: false,
      expectedVersion: expectedVer
    });
    if (fbRes && fbRes.ok && fbRes.achievements && typeof fbRes.achievements === 'object') {
      markMonthStoreFresh('ach', canon, targetY, targetM);
      return { ...fbRes, fromFirestoreBackup: true };
    }
    const staleAch = readLocalMonthPayload('achievements', canon, targetY, targetM);
    return {
      ok: true,
      success: true,
      line: canon,
      year: targetY,
      month: targetM,
      sheet: `ACHIEVEMENT_${targetY}_${pad2(targetM)}`,
      achievements: staleAch && typeof staleAch === 'object'
        ? staleAch
        : { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} },
      fromFirestoreBackup: true
    };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();

  if (!force && isMonthStoreFresh('ach', canon, targetY, targetM)) {
    const cachedAch = readLocalMonthPayload('achievements', canon, targetY, targetM);
    if (cachedAch && typeof cachedAch === 'object') {
      return {
        ok: true,
        success: true,
        line: canon,
        year: targetY,
        month: targetM,
        sheet: `ACHIEVEMENT_${targetY}_${pad2(targetM)}`,
        achievements: cachedAch,
        fromCache: true
      };
    }
  }

  const dedupeKey = `${canon}|${targetY}|${targetM}`;
  if (!force && _achievementsMonthInFlight.has(dedupeKey)) {
    return _achievementsMonthInFlight.get(dedupeKey);
  }

  const selectCols = canon === 'WIRE COLLECT'
    ? 'nik, day, output, wos, downtime, status, mode'
    : 'nik, day, output, wos, downtime, status';

  const job = executeReadWithFallback(
    { action: 'achievements', line: canon, year: targetY, month: targetM },
    async () => {
      const { data, error } = await fetchAllPagedRows((from, to, isFirst) =>
        supabase
          .from(tables.achievements)
          .select(selectCols, isFirst ? { count: 'exact' } : undefined)
          .eq('line', canon)
          .eq('year', targetY)
          .eq('month', targetM)
          .order('nik', { ascending: true })
          .order('day', { ascending: true })
          .range(from, to)
      );
      if (error) {
        throw formatSupabaseError(error, 'fetchAchievementsMonth');
      }
      return { rows: data || [] };
    },
    `Achievement ${canon} ${targetY}-${pad2(targetM)}`,
    { force }
  ).then((res) => {
    markMonthStoreFresh('ach', canon, targetY, targetM);
    return mapAchievementRowsToUiPayload(canon, targetY, targetM, (res && res.rows) || []);
  }).catch(async (err) => {
    // 1-read Firestore AchievementBucket fallback when Supabase is 402/restricted or unreachable
    const fbSync = getFbBucketSync();
    if (fbSync && typeof fbSync.fetchAchievementBucket === 'function') {
      try {
        const fbRes = await fbSync.fetchAchievementBucket(canon, targetY, targetM, { force: false });
        if (fbRes && fbRes.ok && fbRes.achievements && typeof fbRes.achievements === 'object') {
          markMonthStoreFresh('ach', canon, targetY, targetM);
          return { ...fbRes, fromFirestoreBackup: true };
        }
      } catch (_fbErr) { /* continue to stale local cache */ }
    }
    if (isQuotaError(err) && !force) {
      const staleAch = readLocalMonthPayload('achievements', canon, targetY, targetM);
      if (staleAch && typeof staleAch === 'object') {
        return {
          ok: true,
          success: true,
          line: canon,
          year: targetY,
          month: targetM,
          sheet: `ACHIEVEMENT_${targetY}_${pad2(targetM)}`,
          achievements: staleAch,
          fromCache: true,
          stale: true,
          quotaRestricted: true
        };
      }
    }
    throw err;
  }).finally(() => {
    if (_achievementsMonthInFlight.get(dedupeKey) === job) {
      _achievementsMonthInFlight.delete(dedupeKey);
    }
  });

  if (!force) _achievementsMonthInFlight.set(dedupeKey, job);
  return job;
}

async function saveBatchAchievements(payload) {
  const canon = canonicalLineName(payload?.line) || String(payload?.line || '').trim();
  const year = Number(payload?.year);
  const month = Number(payload?.month);
  const defaultDay = payload?.day ? Number(payload.day) : null;
  const records = Array.isArray(payload?.records)
    ? payload.records
    : (Array.isArray(payload?.entries) ? payload.entries : []);

  if (!canon || !year || !month) {
    throw new Error('Parameter line, year, atau month tidak lengkap untuk simpan achievement.');
  }

  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const normalizedRecords = records.map((item) => ({
      ...item,
      day: Number(item?.day || defaultDay)
    }));
    const res = await fbSync.applyAchievementDelta(canon, year, month, normalizedRecords);
    invalidateSupabaseReadCaches({ actions: ['achievements', 'latest_ym'], line: canon, year, month, clearQuota: true });
    if (records.length > 0) {
      const resolvedDay = defaultDay || Number(records[0]?.day) || null;
      void sendGsheetBackupWrite('ach', {
        action: 'saveBatchAchievements',
        altAction: 'saveAchievements',
        source: 'firebase_dual_write',
        timestamp: new Date().toISOString(),
        line: canon,
        year,
        month,
        day: resolvedDay,
        records: normalizedRecords.map((item) => ({
          nik: String(item?.nik || '').trim(),
          name: item?.name ? String(item.name).trim() : '',
          shift: item?.shift ? String(item.shift).trim() : 'Shift A',
          section: item?.section ? String(item.section).trim() : '-',
          output: item?.output !== undefined && item?.output !== null && item?.output !== '' ? Number(item.output) || 0 : 0,
          wos: item?.wos !== undefined && item?.wos !== null && item?.wos !== '' ? Number(item.wos) || 0 : 0,
          downtime: item?.downtime !== undefined && item?.downtime !== null && item?.downtime !== '' ? Number(item.downtime) || 0 : 0,
          status: String(item?.status || '').trim().toUpperCase(),
          day: item.day
        }))
      }).catch(() => {});
    }
    return { ...res, firebaseSynced: true };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();

  const toUpsertMap = new Map();
  const toDeleteByDay = new Map();

  records.forEach((item) => {
    const nik = String(item?.nik || '').trim();
    const day = Number(item?.day || defaultDay);
    const workDate = toIsoDate(year, month, day);
    if (!nik || !day || !workDate) return;

    const status = String(item?.status || '').trim().toUpperCase();
    const hasOut = item?.output !== undefined && item?.output !== null && item?.output !== '';
    const hasWos = item?.wos !== undefined && item?.wos !== null && item?.wos !== '';
    const hasDt = item?.downtime !== undefined && item?.downtime !== null && item?.downtime !== '';
    const hasWcMode = typeof item?.mode === 'string' && item.mode.trim().startsWith('WCPP:');
    const rowKey = `${canon}|${nik}|${year}|${month}|${day}`;

    if (!status && !hasOut && !hasWos && !hasDt && !hasWcMode) {
      toUpsertMap.delete(rowKey);
      if (!toDeleteByDay.has(day)) toDeleteByDay.set(day, new Set());
      toDeleteByDay.get(day).add(nik);
      return;
    }

    toUpsertMap.set(rowKey, {
      line: canon,
      nik,
      year,
      month,
      day,
      work_date: workDate,
      output: hasOut ? Number(item.output) || 0 : (hasWcMode ? null : 0),
      wos: hasWos ? Number(item.wos) || 0 : 0,
      downtime: hasDt ? Number(item.downtime) || 0 : 0,
      status,
      name: item?.name ? String(item.name).trim() : null,
      section: item?.section ? String(item.section).trim() : '-',
      shift: item?.shift ? String(item.shift).trim() : 'Shift A',
      mode: item?.mode ? String(item.mode).trim() : 'HKW'
    });
  });

  const toUpsert = Array.from(toUpsertMap.values());
  const chunkSize = 400;
  for (let i = 0; i < toUpsert.length; i += chunkSize) {
    const chunk = toUpsert.slice(i, i + chunkSize);
    const { error: upsertErr } = await supabase
      .from(tables.achievements)
      .upsert(chunk, { onConflict: 'line,nik,year,month,day' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, 'saveBatchAchievements:upsert');
    }
  }

  let deletedTotal = 0;
  for (const [day, nikSet] of toDeleteByDay.entries()) {
    const niks = Array.from(nikSet);
    for (let i = 0; i < niks.length; i += 200) {
      const delChunk = niks.slice(i, i + 200);
      const { error: delErr } = await supabase
        .from(tables.achievements)
        .delete()
        .eq('line', canon)
        .eq('year', year)
        .eq('month', month)
        .eq('day', day)
        .in('nik', delChunk);
      if (delErr) {
        throw formatSupabaseError(delErr, 'saveBatchAchievements:delete');
      }
      deletedTotal += delChunk.length;
    }
  }

  // Dual-write backup non-blocking ke Google Sheets Achievements (tidak mengganggu CRUD Supabase)
  if (records.length > 0) {
    const resolvedDay = defaultDay || Number(records[0]?.day) || null;
    void sendGsheetBackupWrite('ach', {
      action: 'saveBatchAchievements',
      altAction: 'saveAchievements',
      source: 'supabase_dual_write',
      timestamp: new Date().toISOString(),
      line: canon,
      year,
      month,
      day: resolvedDay,
      records: records.map((item) => {
        const dVal = Number(item?.day || resolvedDay);
        return {
          nik: String(item?.nik || '').trim(),
          name: item?.name ? String(item.name).trim() : '',
          shift: item?.shift ? String(item.shift).trim() : 'Shift A',
          section: item?.section ? String(item.section).trim() : '-',
          output: item?.output !== undefined && item?.output !== null && item?.output !== '' ? Number(item.output) || 0 : 0,
          wos: item?.wos !== undefined && item?.wos !== null && item?.wos !== '' ? Number(item.wos) || 0 : 0,
          downtime: item?.downtime !== undefined && item?.downtime !== null && item?.downtime !== '' ? Number(item.downtime) || 0 : 0,
          status: String(item?.status || '').trim().toUpperCase(),
          day: dVal
        };
      })
    });
  }

  invalidateSupabaseReadCaches({ actions: ['achievements', 'latest_ym'], line: canon, year, month, clearQuota: true });

  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleLineMonthBackup === 'function') {
    fbSync.scheduleLineMonthBackup('ach', canon, year, month);
  }

  return {
    ok: true,
    success: true,
    upserted: toUpsert.length,
    deleted: deletedTotal
  };
}

/* ============================================================================
 * 4. LINE TARGETS & TENURE MATRIX (RELATIONAL ROWS <-> UI OBJECT MAPPER)
 * ============================================================================ */
function sanitizeMainMap(rawMain) {
  const out = {};
  if (!rawMain || typeof rawMain !== 'object' || Array.isArray(rawMain)) return out;
  const keys = Object.keys(rawMain).slice(0, 300);
  for (const k of keys) {
    const sec = String(k || '').trim().slice(0, 64);
    if (!sec || sec === '-') continue;
    const item = rawMain[k];
    if (!item || typeof item !== 'object') continue;
    const output = Number(item.output);
    const wos = Number(item.wos);
    out[sec] = {
      output: Number.isFinite(output) && output >= 0 ? output : 0,
      wos: Number.isFinite(wos) && wos >= 0 ? wos : 0
    };
  }
  return out;
}

function sanitizeMatrixMap(rawMatrix) {
  const out = {};
  if (!rawMatrix || typeof rawMatrix !== 'object' || Array.isArray(rawMatrix)) return out;
  const keys = Object.keys(rawMatrix).slice(0, 300);
  for (const k of keys) {
    const sec = String(k || '').trim().slice(0, 64);
    if (!sec || sec === '-') continue;
    const item = rawMatrix[k];
    if (!item || typeof item !== 'object') continue;
    const row = {};
    for (const bk of TENURE_KEYS) {
      if (item[bk] !== undefined && item[bk] !== '') {
        const val = Number(item[bk]);
        if (Number.isFinite(val)) {
          row[bk] = Math.max(0, Math.min(200, val));
        }
      }
    }
    if (Object.keys(row).length > 0) {
      out[sec] = row;
    }
  }
  return out;
}

function mapLineTargetRowsToConfig(canonLine, rows) {
  if (!Array.isArray(rows) || rows.length === 0) {
    return {
      exists: false,
      line: canonLine,
      main: {},
      matrix: {},
      version: 0,
      updatedAtIso: null,
      updatedBy: null
    };
  }

  const main = {};
  const matrix = {};
  let maxVersion = 1;
  let latestUpdatedAt = null;
  let latestUpdatedBy = null;

  rows.forEach((row) => {
    const sec = String(row.section || '').trim();
    if (!sec || sec === '-') return;
    main[sec] = {
      output: Number.isFinite(Number(row.target_output)) ? Number(row.target_output) : 0,
      wos: Number.isFinite(Number(row.target_wos)) ? Number(row.target_wos) : 0
    };
    matrix[sec] = {
      lt1m: Number.isFinite(Number(row.pct_lt1m)) ? Number(row.pct_lt1m) : DEFAULT_TENURE_PCT.lt1m,
      '1_3m': Number.isFinite(Number(row.pct_1_3m)) ? Number(row.pct_1_3m) : DEFAULT_TENURE_PCT['1_3m'],
      '4_6m': Number.isFinite(Number(row.pct_4_6m)) ? Number(row.pct_4_6m) : DEFAULT_TENURE_PCT['4_6m'],
      '6_12m': Number.isFinite(Number(row.pct_6_12m)) ? Number(row.pct_6_12m) : DEFAULT_TENURE_PCT['6_12m'],
      gt1y: Number.isFinite(Number(row.pct_gt1y)) ? Number(row.pct_gt1y) : DEFAULT_TENURE_PCT.gt1y
    };
    const v = Number(row.version) || 1;
    if (v > maxVersion) maxVersion = v;
    if (row.updated_at && (!latestUpdatedAt || row.updated_at > latestUpdatedAt)) {
      latestUpdatedAt = row.updated_at;
      latestUpdatedBy = row.updated_by || latestUpdatedBy;
    }
  });

  return {
    exists: Object.keys(main).length > 0 || Object.keys(matrix).length > 0,
    line: canonLine,
    main,
    matrix,
    version: maxVersion,
    updatedAtIso: latestUpdatedAt,
    updatedBy: latestUpdatedBy
  };
}

const _lineTargetInFlight = new Map();
let _allLineTargetsInFlight = null;

async function fetchLineTarget(line, options) {
  const canon = canonicalLineName(line);
  if (!CANONICAL_LINES.includes(canon)) return null;
  const force = Boolean(options && options.force);

  if (!force) {
    const cachedAll = readFreshCache(SB_CACHE_KEYS.targets);
    if (cachedAll && cachedAll[canon]) {
      return cachedAll[canon];
    }
    if (_lineTargetInFlight.has(canon)) {
      return _lineTargetInFlight.get(canon);
    }
  }

  if (isFirebasePrimary()) {
    const all = await fetchAllLineTargets({ force });
    return (all && all[canon]) || null;
  }

  const supabase = getSupabaseClient();
  if (!supabase) {
    const staleAll = readStaleCache(SB_CACHE_KEYS.targets);
    return (staleAll && staleAll[canon]) || null;
  }
  const { tables } = getRuntimeConfig();

  const job = (async () => {
    try {
      const res = await executeReadWithFallback(
        { action: 'line_targets', line: canon },
        async () => {
          const { data, error } = await supabase
            .from(tables.lineTargets)
            .select(LINE_TARGET_SELECT_COLS)
            .eq('line', canon)
            .order('section', { ascending: true });
          if (error) {
            throw formatSupabaseError(error, `fetchLineTarget:${canon}`);
          }
          return { rows: data || [] };
        },
        `Target ${canon}`,
        { force }
      );
      const parsed = mapLineTargetRowsToConfig(canon, (res && res.rows) || []);
      const existing = readStaleCache(SB_CACHE_KEYS.targets) || {};
      existing[canon] = parsed;
      writeCache(SB_CACHE_KEYS.targets, existing, CACHE_TTL_STATIC_MS);
      return parsed;
    } catch (err) {
      const fbSync = getFbBucketSync();
      if (fbSync && typeof fbSync.fetchTargetsBucket === 'function') {
        try {
          const fbRes = await fbSync.fetchTargetsBucket({ force: false });
          if (fbRes && fbRes.ok && fbRes.lines && fbRes.lines[canon]) {
            const lineEntry = fbRes.lines[canon];
            const parsed = {
              exists: true,
              line: canon,
              main: lineEntry.main || {},
              matrix: lineEntry.matrix || {},
              version: Number(lineEntry.version || 1),
              updatedAtIso: null,
              updatedBy: 'Firebase Backup'
            };
            const existing = readStaleCache(SB_CACHE_KEYS.targets) || {};
            existing[canon] = parsed;
            writeCache(SB_CACHE_KEYS.targets, existing, CACHE_TTL_STATIC_MS);
            return parsed;
          }
        } catch (_fbErr) { /* ignore */ }
      }
      const staleAll = readStaleCache(SB_CACHE_KEYS.targets);
      if (staleAll && staleAll[canon]) return staleAll[canon];
      if (isQuotaError(err)) return null;
      throw err;
    }
  })().finally(() => {
    if (_lineTargetInFlight.get(canon) === job) _lineTargetInFlight.delete(canon);
  });

  if (!force) _lineTargetInFlight.set(canon, job);
  return job;
}

async function fetchAllLineTargets(options) {
  const force = Boolean(options && options.force);
  if (!force) {
    const cachedAll = readFreshCache(SB_CACHE_KEYS.targets);
    if (cachedAll && typeof cachedAll === 'object' && Object.keys(cachedAll).length > 0) {
      return cachedAll;
    }
    if (_allLineTargetsInFlight) return _allLineTargetsInFlight;
  }

  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const job = (async () => {
      try {
        const mf = await fbSync.fetchManifest({ force }).catch(() => null);
        const fbRes = await fbSync.fetchTargetsBucket({
          force: false,
          expectedVersion: mf ? mf.targetsVersion : 0
        });
        const out = {};
        if (fbRes && fbRes.ok && fbRes.lines && typeof fbRes.lines === 'object') {
          CANONICAL_LINES.forEach((line) => {
            const entry = fbRes.lines[line];
            if (entry && typeof entry === 'object') {
              out[line] = {
                exists: true,
                line,
                main: entry.main || {},
                matrix: entry.matrix || {},
                version: Number(entry.version || 1),
                updatedAtIso: null,
                updatedBy: 'Firebase Firestore'
              };
            }
          });
        }
        writeCache(SB_CACHE_KEYS.targets, out, CACHE_TTL_STATIC_MS);
        return out;
      } catch (_e) {
        return readStaleCache(SB_CACHE_KEYS.targets) || {};
      }
    })().finally(() => {
      if (_allLineTargetsInFlight === job) _allLineTargetsInFlight = null;
    });
    if (!force) _allLineTargetsInFlight = job;
    return job;
  }

  const supabase = getSupabaseClient();
  if (!supabase) return readStaleCache(SB_CACHE_KEYS.targets) || {};
  const { tables } = getRuntimeConfig();

  const job = (async () => {
    try {
      const res = await executeReadWithFallback(
        { action: 'line_targets' },
        async () => {
          const { data, error } = await fetchAllPagedRows((from, to) =>
            supabase
              .from(tables.lineTargets)
              .select(LINE_TARGET_SELECT_COLS)
              .order('line', { ascending: true })
              .order('section', { ascending: true })
              .range(from, to)
          );
          if (error) {
            throw formatSupabaseError(error, 'fetchAllLineTargets');
          }
          return { rows: data || [] };
        },
        'All Line Targets',
        { force }
      );

      const rowsByLine = new Map();
      ((res && res.rows) || []).forEach((row) => {
        const canon = canonicalLineName(row.line);
        if (!canon) return;
        if (!rowsByLine.has(canon)) rowsByLine.set(canon, []);
        rowsByLine.get(canon).push(row);
      });

      const out = {};
      CANONICAL_LINES.forEach((line) => {
        const parsed = mapLineTargetRowsToConfig(line, rowsByLine.get(line) || []);
        if (parsed.exists) {
          out[line] = parsed;
        }
      });
      writeCache(SB_CACHE_KEYS.targets, out, CACHE_TTL_STATIC_MS);
      return out;
    } catch (err) {
      const fbSync = getFbBucketSync();
      if (fbSync && typeof fbSync.fetchTargetsBucket === 'function') {
        try {
          const fbRes = await fbSync.fetchTargetsBucket({ force: false });
          if (fbRes && fbRes.ok && fbRes.lines && typeof fbRes.lines === 'object' && Object.keys(fbRes.lines).length > 0) {
            const out = {};
            CANONICAL_LINES.forEach((line) => {
              const entry = fbRes.lines[line];
              if (entry && typeof entry === 'object') {
                out[line] = {
                  exists: true,
                  line,
                  main: entry.main || {},
                  matrix: entry.matrix || {},
                  version: Number(entry.version || 1),
                  updatedAtIso: null,
                  updatedBy: 'Firebase Backup'
                };
              }
            });
            writeCache(SB_CACHE_KEYS.targets, out, CACHE_TTL_STATIC_MS);
            return out;
          }
        } catch (_fbErr) { /* ignore */ }
      }
      const staleAll = readStaleCache(SB_CACHE_KEYS.targets);
      if (staleAll && typeof staleAll === 'object') return staleAll;
      if (isQuotaError(err)) return {};
      throw err;
    }
  })().finally(() => {
    if (_allLineTargetsInFlight === job) _allLineTargetsInFlight = null;
  });

  if (!force) _allLineTargetsInFlight = job;
  return job;
}

async function saveLineTarget(line, cfg, meta) {
  const canon = canonicalLineName(line);
  if (!CANONICAL_LINES.includes(canon)) {
    throw new Error(`Line tidak valid untuk target server: ${line}`);
  }
  const cleanMain = sanitizeMainMap(cfg && cfg.main);
  const cleanMatrix = sanitizeMatrixMap(cfg && cfg.matrix);
  const updatedByRaw = (meta && meta.updatedBy) ? String(meta.updatedBy) : 'Monitoring Line';
  const updatedBy = updatedByRaw.trim().slice(0, 80) || 'Monitoring Line';

  if (isFirebasePrimary()) {
    const fbSync = getFbBucketSync();
    const res = await fbSync.saveSingleLineTarget(canon, cleanMain, cleanMatrix, { updatedBy });
    invalidateSupabaseReadCaches({ actions: ['line_targets'], line: canon, clearQuota: true });
    return { ...res, updatedBy, firebaseSynced: true };
  }

  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();
  const allSections = Array.from(new Set([...Object.keys(cleanMain), ...Object.keys(cleanMatrix)]));

  const { data: existingRows } = await supabase
    .from(tables.lineTargets)
    .select('section, version')
    .eq('line', canon);

  let maxPrevVersion = 0;
  const existingSections = [];
  (existingRows || []).forEach((r) => {
    if (r.section) existingSections.push(String(r.section));
    const v = Number(r.version) || 0;
    if (v > maxPrevVersion) maxPrevVersion = v;
  });

  const nextVersion = maxPrevVersion + 1;
  const rowsToUpsert = allSections.map((sec) => {
    const m = cleanMain[sec] || { output: 0, wos: 0 };
    const mat = cleanMatrix[sec] || {};
    return {
      line: canon,
      section: sec,
      target_output: Number.isFinite(Number(m.output)) ? Number(m.output) : 0,
      target_wos: Number.isFinite(Number(m.wos)) ? Number(m.wos) : 0,
      pct_lt1m: mat.lt1m !== undefined ? Number(mat.lt1m) : DEFAULT_TENURE_PCT.lt1m,
      pct_1_3m: mat['1_3m'] !== undefined ? Number(mat['1_3m']) : DEFAULT_TENURE_PCT['1_3m'],
      pct_4_6m: mat['4_6m'] !== undefined ? Number(mat['4_6m']) : DEFAULT_TENURE_PCT['4_6m'],
      pct_6_12m: mat['6_12m'] !== undefined ? Number(mat['6_12m']) : DEFAULT_TENURE_PCT['6_12m'],
      pct_gt1y: mat.gt1y !== undefined ? Number(mat.gt1y) : DEFAULT_TENURE_PCT.gt1y,
      version: nextVersion,
      updated_by: updatedBy
    };
  });

  if (rowsToUpsert.length > 0) {
    const { error: upsertErr } = await supabase
      .from(tables.lineTargets)
      .upsert(rowsToUpsert, { onConflict: 'line,section' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, `saveLineTarget:${canon}`);
    }
  }

  const activeSecSet = new Set(allSections);
  const removedSections = existingSections.filter((s) => !activeSecSet.has(s));
  if (removedSections.length > 0) {
    await supabase
      .from(tables.lineTargets)
      .delete()
      .eq('line', canon)
      .in('section', removedSections);
  }

  invalidateSupabaseReadCaches({ actions: ['line_targets'], line: canon, clearQuota: true });

  const fbSync = getFbBucketSync();
  if (fbSync && typeof fbSync.scheduleTargetsBackup === 'function') {
    fbSync.scheduleTargetsBackup();
  }

  return {
    ok: true,
    line: canon,
    main: cleanMain,
    matrix: cleanMatrix,
    version: nextVersion,
    updatedBy
  };
}

/* ============================================================================
 * 5. UNIFIED QUERY & MUTATION ROUTER (DROP-IN FOR LEGACY gsheetGet / gsheetPost)
 * ============================================================================ */
async function executeQuery(_target, params) {
  const p = params || {};
  const action = String(p.action || '').trim();
  const force = Boolean(p.forceGsheet || p.force);

  if (action === 'getManpower') {
    const data = await fetchMasterManpower({ forceGsheet: force });
    return { ok: true, status: 'success', data };
  }

  if (action === 'getAttendance') {
    return fetchAttendanceMonth(p.line, p.year, p.month, { force });
  }

  if (action === 'getAchievements') {
    return fetchAchievementsMonth(p.line, p.year, p.month, { force });
  }

  throw new Error(`Action query Supabase tidak dikenali: ${action || '(kosong)'}`);
}

async function executeMutation(target, payload) {
  const body = payload || {};
  const action = String(body.action || '').trim();

  if (action === 'overwriteMaster') {
    return overwriteMasterManpower(body.data || [], body.nikHistory || {});
  }

  if (action === 'saveBatchAttendance' || body.altAction === 'saveAttendance' || (target === 'abs' && Array.isArray(body.entries))) {
    return saveBatchAttendance(body);
  }

  if (action === 'saveBatchAchievements' || body.altAction === 'saveAchievements' || (target === 'ach' && Array.isArray(body.records))) {
    return saveBatchAchievements(body);
  }

  throw new Error(`Action mutasi Supabase tidak dikenali: ${action || target}`);
}

/* ============================================================================
 * 6. SUPABASE REALTIME SUBSCRIPTIONS (LIGHTWEIGHT TABLES ONLY + SINGLETON GUARD)
 * ============================================================================ */
const _activeLineTargetStops = new Map();
let _activeAllLineTargetsStop = null;
let _activeRealtimeTablesSub = null;

function registerUnloadCleanup(cleanupFn) {
  if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') {
    return () => {};
  }
  const onUnload = () => {
    try { cleanupFn(); } catch (_e) { /* ignore */ }
  };
  window.addEventListener('beforeunload', onUnload);
  window.addEventListener('pagehide', onUnload);
  return () => {
    try {
      window.removeEventListener('beforeunload', onUnload);
      window.removeEventListener('pagehide', onUnload);
    } catch (_e) { /* ignore */ }
  };
}

function subscribeLineTarget(line, onUpdate, onError) {
  const canon = canonicalLineName(line);
  if (!CANONICAL_LINES.includes(canon)) return () => {};
  if (!isFirebasePrimary() && !getSupabaseClient()) return () => {};

  const prevStop = _activeLineTargetStops.get(canon);
  if (typeof prevStop === 'function') {
    try { prevStop(); } catch (_e) { /* ignore */ }
    _activeLineTargetStops.delete(canon);
  }

  let disposed = false;

  // Single cache-respecting initial pull; cross-tab updates flow via BroadcastChannel / localStorage / SSE
  // Supabase Realtime WebSockets are intentionally disabled to preserve Realtime message quota.
  (async () => {
    try {
      const parsed = await fetchLineTarget(canon);
      if (!disposed && parsed && typeof onUpdate === 'function') {
        onUpdate({ ...parsed, fromCache: true, hasPendingWrites: false });
      }
    } catch (err) {
      if (!disposed && typeof onError === 'function') {
        onError(err);
      }
    }
  })();

  const stop = () => {
    disposed = true;
    if (_activeLineTargetStops.get(canon) === stop) {
      _activeLineTargetStops.delete(canon);
    }
  };

  _activeLineTargetStops.set(canon, stop);
  return stop;
}

function subscribeAllLineTargets(_onLineUpdate, _onError) {
  if (typeof _activeAllLineTargetsStop === 'function') {
    try { _activeAllLineTargetsStop(); } catch (_e) { /* ignore */ }
    _activeAllLineTargetsStop = null;
  }
  // Supabase Realtime WebSockets are disabled to save Realtime quota;
  // initial bulk pull happens via fetchAllLineTargets() and local edits sync via BroadcastChannel / SSE.
  const stop = () => {
    if (_activeAllLineTargetsStop === stop) {
      _activeAllLineTargetsStop = null;
    }
  };
  _activeAllLineTargetsStop = stop;
  return stop;
}

/**
 * Disabled Supabase Realtime WebSockets to eliminate Realtime message quota exhaustion
 * (`exceed_realtime_message_count_quota` / `wss://.../realtime/v1/websocket` 402 storms).
 * Cross-tab & cross-iframe updates continue via BroadcastChannel, localStorage events, Express SSE,
 * and low-frequency cached polling.
 */
function subscribeRealtimeTables(_options) {
  if (_activeRealtimeTablesSub && typeof _activeRealtimeTablesSub.stop === 'function') {
    try { _activeRealtimeTablesSub.stop(); } catch (_e) { /* ignore */ }
    _activeRealtimeTablesSub = null;
  }
  const handle = {
    isActive: false,
    stop: () => {
      if (_activeRealtimeTablesSub === handle) {
        _activeRealtimeTablesSub = null;
      }
    }
  };
  _activeRealtimeTablesSub = handle;
  return handle;
}

/* ============================================================================
 * 7. BULK GOOGLE SHEETS -> SUPABASE MIGRATION HELPERS
 * ============================================================================ */
async function fetchSupabaseMigrationStats() {
  if (!isSupabaseConfigured()) throw createUnconfiguredError();
  const supabase = getSupabaseClient();
  const { tables } = getRuntimeConfig();

  const [mpRes, attRes, achRes, histRes] = await Promise.all([
    supabase.from(tables.manpower).select('nik', { count: 'exact', head: true }),
    supabase.from(tables.attendance).select('id', { count: 'exact', head: true }),
    supabase.from(tables.achievements).select('id', { count: 'exact', head: true }),
    supabase.from(tables.nikHistory).select('id', { count: 'exact', head: true })
  ]);

  const firstErr = mpRes.error || attRes.error || achRes.error || histRes.error;
  if (firstErr) {
    throw formatSupabaseError(firstErr, 'fetchSupabaseMigrationStats');
  }

  return {
    ok: true,
    manpower: Number(mpRes.count || 0),
    attendance: Number(attRes.count || 0),
    achievements: Number(achRes.count || 0),
    nikHistory: Number(histRes.count || 0)
  };
}

async function migrateManpowerToSupabase(records, options) {
  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();
  const opts = options || {};
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};

  const dedupMap = new Map();
  (records || []).map(mapManpowerToDbRow).filter(Boolean).forEach((row) => {
    dedupMap.set(row.nik, row);
  });
  const dbRows = Array.from(dedupMap.values());
  if (dbRows.length === 0) {
    return { ok: true, upserted: 0, deleted: 0 };
  }

  const chunkSize = 300;
  let processed = 0;
  for (let i = 0; i < dbRows.length; i += chunkSize) {
    const chunk = dbRows.slice(i, i + chunkSize);
    const { error: upsertErr } = await supabase
      .from(tables.manpower)
      .upsert(chunk, { onConflict: 'nik' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, 'migrateManpowerToSupabase:upsert');
    }
    processed += chunk.length;
    onProgress(processed, dbRows.length);
  }

  const historyRows = [];
  const seenPairs = new Set();
  (records || []).forEach((mp) => {
    const nik = String(mp?.nik || '').trim();
    const oldNik = String(mp?.oldNik || '').trim();
    if (!nik || !oldNik || oldNik === nik) return;
    const key = `${oldNik}__${nik}`;
    if (seenPairs.has(key)) return;
    seenPairs.add(key);
    historyRows.push({
      mp_id: mp?.mpId ? String(mp.mpId).trim() : nik,
      old_nik: oldNik,
      new_nik: nik,
      change_date: normalizeDateOrNull(mp?.nikChangeDate),
      reason: 'Migrasi Google Sheets'
    });
  });

  if (historyRows.length > 0) {
    await supabase
      .from(tables.nikHistory)
      .upsert(historyRows, { onConflict: 'old_nik,new_nik' });
  }

  let deletedCount = 0;
  if (opts.replaceExisting === true) {
    const activeNikSet = new Set(dbRows.map((r) => r.nik));
    const { data: existingRows, error: listErr } = await fetchAllPagedRows((from, to) =>
      supabase
        .from(tables.manpower)
        .select('nik')
        .order('nik', { ascending: true })
        .range(from, to)
    );
    if (!listErr && Array.isArray(existingRows)) {
      const toDel = existingRows
        .map((r) => String(r.nik || '').trim())
        .filter((n) => n && !activeNikSet.has(n));
      for (let i = 0; i < toDel.length; i += 200) {
        const delChunk = toDel.slice(i, i + 200);
        const { error: delErr } = await supabase.from(tables.manpower).delete().in('nik', delChunk);
        if (!delErr) deletedCount += delChunk.length;
      }
    }
  }

  return { ok: true, upserted: dbRows.length, deleted: deletedCount, historySynced: historyRows.length };
}

async function migrateAttendanceRecordsToSupabase(records, onProgress) {
  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();
  const report = typeof onProgress === 'function' ? onProgress : () => {};

  const dedupMap = new Map();
  (records || []).forEach((item) => {
    const canon = canonicalLineName(item?.line) || String(item?.line || '').trim();
    const nik = String(item?.nik || '').trim();
    const year = Number(item?.year);
    const month = Number(item?.month);
    const day = Number(item?.day);
    const status = String(item?.status ?? item?.value ?? '').trim();
    const workDate = toIsoDate(year, month, day);
    if (!canon || !nik || !status || !workDate || year < 2020 || year > 2100) {
      return;
    }
    const key = `${canon}|${nik}|${year}|${month}|${day}`;
    dedupMap.set(key, {
      line: canon,
      nik,
      year,
      month,
      day,
      work_date: workDate,
      status,
      name: item?.name ? String(item.name).trim() : null,
      section: item?.section ? String(item.section).trim() : '-',
      shift: item?.shift ? String(item.shift).trim() : 'Shift A',
      mode: item?.mode ? String(item.mode).trim() : 'HKW'
    });
  });

  const dbRows = Array.from(dedupMap.values());
  if (dbRows.length === 0) return { ok: true, upserted: 0 };

  const chunkSize = 400;
  let processed = 0;
  for (let i = 0; i < dbRows.length; i += chunkSize) {
    const chunk = dbRows.slice(i, i + chunkSize);
    const { error: upsertErr } = await supabase
      .from(tables.attendance)
      .upsert(chunk, { onConflict: 'line,nik,year,month,day' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, 'migrateAttendanceRecordsToSupabase');
    }
    processed += chunk.length;
    report(processed, dbRows.length);
  }

  return { ok: true, upserted: dbRows.length };
}

async function migrateAchievementRecordsToSupabase(records, onProgress) {
  const supabase = getSupabaseClient();
  if (!supabase) throw createUnconfiguredError();
  const { tables } = getRuntimeConfig();
  const report = typeof onProgress === 'function' ? onProgress : () => {};

  const dedupMap = new Map();
  (records || []).forEach((item) => {
    const canon = canonicalLineName(item?.line) || String(item?.line || '').trim();
    const nik = String(item?.nik || '').trim();
    const year = Number(item?.year);
    const month = Number(item?.month);
    const day = Number(item?.day);
    const workDate = toIsoDate(year, month, day);
    if (!canon || !nik || !workDate || year < 2020 || year > 2100) {
      return;
    }
    const status = String(item?.status || '').trim().toUpperCase();
    const hasOut = item?.output !== undefined && item?.output !== null && item?.output !== '';
    const hasWos = item?.wos !== undefined && item?.wos !== null && item?.wos !== '';
    const hasDt = item?.downtime !== undefined && item?.downtime !== null && item?.downtime !== '';
    if (!status && !hasOut && !hasWos && !hasDt) return;

    const key = `${canon}|${nik}|${year}|${month}|${day}`;
    dedupMap.set(key, {
      line: canon,
      nik,
      year,
      month,
      day,
      work_date: workDate,
      output: hasOut ? Number(item.output) || 0 : 0,
      wos: hasWos ? Number(item.wos) || 0 : 0,
      downtime: hasDt ? Number(item.downtime) || 0 : 0,
      status,
      name: item?.name ? String(item.name).trim() : null,
      section: item?.section ? String(item.section).trim() : '-',
      shift: item?.shift ? String(item.shift).trim() : 'Shift A',
      mode: item?.mode ? String(item.mode).trim() : 'HKW'
    });
  });

  const dbRows = Array.from(dedupMap.values());
  if (dbRows.length === 0) return { ok: true, upserted: 0 };

  const chunkSize = 400;
  let processed = 0;
  for (let i = 0; i < dbRows.length; i += chunkSize) {
    const chunk = dbRows.slice(i, i + chunkSize);
    const { error: upsertErr } = await supabase
      .from(tables.achievements)
      .upsert(chunk, { onConflict: 'line,nik,year,month,day' });
    if (upsertErr) {
      throw formatSupabaseError(upsertErr, 'migrateAchievementRecordsToSupabase');
    }
    processed += chunk.length;
    report(processed, dbRows.length);
  }

  return { ok: true, upserted: dbRows.length };
}

async function testConnection() {
  if (isFirebasePrimary()) {
    return getFbBucketSync().testConnection();
  }
  if (!isSupabaseConfigured()) {
    return { ok: false, configured: false, reason: 'Kredensial Supabase masih menggunakan placeholder di config.js.' };
  }
  const supabase = getSupabaseClient();
  const { tables } = getRuntimeConfig();
  try {
    const { error } = await supabase.from(tables.lineTargets).select('line').limit(1);
    if (error) {
      return { ok: false, configured: true, error: error.message };
    }
    return { ok: true, configured: true };
  } catch (err) {
    return { ok: false, configured: true, error: err instanceof Error ? err.message : String(err) };
  }
}

const SupabaseSyncApi = {
  CANONICAL_LINES,
  canonicalLineName,
  isSupabaseConfigured,
  isQuotaError,
  isQuotaCooldownActive,
  clearQuotaCooldown,
  invalidateSupabaseReadCaches,
  getSupabaseClient,
  fetchMasterManpower,
  overwriteMasterManpower,
  updateSingleManpowerAndSync,
  fetchOrphanMpAlerts,
  upsertOrphanMpAlert,
  resolveOrphanMpAlert,
  fetchLineExclusions,
  upsertLineExclusion,
  removeLineExclusion,
  fetchAttendanceMonth,
  saveBatchAttendance,
  fetchAchievementsMonth,
  saveBatchAchievements,
  fetchLineTarget,
  fetchAllLineTargets,
  saveLineTarget,
  subscribeLineTarget,
  subscribeAllLineTargets,
  subscribeRealtimeTables,
  fetchSupabaseMigrationStats,
  migrateManpowerToSupabase,
  migrateAttendanceRecordsToSupabase,
  migrateAchievementRecordsToSupabase,
  executeQuery,
  executeMutation,
  testConnection
};

if (typeof window !== 'undefined') {
  window.SupabaseSync = SupabaseSyncApi;
  // Backward-compatible alias so any module referencing FirebaseTargetSync works seamlessly
  window.FirebaseTargetSync = SupabaseSyncApi;
}

export default SupabaseSyncApi;
