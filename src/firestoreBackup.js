/**
 * Firebase Firestore 1-Read Bucketing Backup & Sync Engine
 * ---------------------------------------------------------------------------
 * Strictly designed for minimum Firestore quota usage:
 *   - 0 onSnapshot listeners, 0 getDocs/list queries (enforced in firestore.rules)
 *   - 1 getDoc(/meta/manifest) per refresh check to detect changed buckets
 *   - 1 getDoc() per bucket (master, targets, logs, line-month, or all-8-lines bundle)
 *   - Compact single-letter keys inside MasterBucket (~28-40 KB for 428+ MP)
 *   - Content-hash deduplication skips no-op writes
 */
import { serverTimestamp } from 'firebase/firestore';
import {
  app as _firebaseApp,
  db as _firebaseDb,
  firebaseConfig,
  firebaseDatabaseId,
  getFirestoreDocResourceName,
  getFirestoreDocRestUrl,
  getFirestoreCommitRestUrl
} from './lib/firebase.ts';

export const OperationType = Object.freeze({
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write'
});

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

const CACHE_NS = String(firebaseConfig.projectId || 'fb').replace(/[^a-zA-Z0-9_-]/g, '_');
const MANIFEST_CACHE_KEY = `__fb_bkt_manifest_${CACHE_NS}_v2`;
const MANIFEST_LOCK_KEY = `__fb_bkt_manifest_lock_${CACHE_NS}_v2`;
const QUOTA_COOLDOWN_KEY = `__fb_bkt_quota_until_${CACHE_NS}_v2`;
const BUCKET_CACHE_PREFIX = `__fb_bkt_data_${CACHE_NS}_v2_`;
const BUCKET_HASH_PREFIX = `__fb_bkt_hash_${CACHE_NS}_v2_`;
const MANIFEST_TTL_MS = 5 * 60 * 1000;            // 5m client cache (F5 reload = 0 Firestore reads)
const FORCE_MANIFEST_COOLDOWN_MS = 20 * 1000;     // Anti-spam: mashing Refresh = max 1 check / 20s
const QUOTA_COOLDOWN_MS = 15 * 60 * 1000;         // 15m circuit breaker on HTTP 429
const PROXY_RETRY_BACKOFF_MS = 10 * 60 * 1000;    // 10m backoff if hosted on static HTML without /api
const DEFAULT_UPDATED_BY = 'Monitoring Web App';
const SCHEMA_VERSION = 1;

let _manifestInFlight = null;
const _bucketInFlight = new Map();
const _memoryBuckets = new Map();
const _writeTimers = new Map();

let _serverProxyUnavailableUntil = 0;
let _lastForceManifestAt = 0;
let _quotaCooldownUntilMem = 0;
const _tabId = `t_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;

let _bcChannel = null;
if (typeof window !== 'undefined' && typeof window.BroadcastChannel === 'function') {
  try {
    _bcChannel = new window.BroadcastChannel('__fb_bucket_cache_ch_v1');
    _bcChannel.onmessage = (ev) => {
      const msg = ev && ev.data;
      if (!msg || typeof msg !== 'object' || msg.tabId === _tabId) return;
      if (msg.type === 'cache_put' && msg.key) {
        _memoryBuckets.delete(String(msg.key));
      } else if (msg.type === 'manifest_put') {
        _lastForceManifestAt = Math.max(_lastForceManifestAt, Number(msg.ts || Date.now()));
      } else if (msg.type === 'quota_429' && msg.until) {
        _quotaCooldownUntilMem = Math.max(_quotaCooldownUntilMem, Number(msg.until) || 0);
      }
    };
  } catch (_e) {
    _bcChannel = null;
  }
}

function broadcastCacheEvent(payload) {
  if (!_bcChannel) return;
  try {
    _bcChannel.postMessage({ ...payload, tabId: _tabId });
  } catch (_e) { /* ignore */ }
}

export function isQuotaCooldownActive() {
  const now = Date.now();
  if (_quotaCooldownUntilMem > now) return true;
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      const raw = Number(window.localStorage.getItem(QUOTA_COOLDOWN_KEY) || 0);
      if (raw > now) {
        _quotaCooldownUntilMem = raw;
        return true;
      }
    }
  } catch (_e) { /* ignore */ }
  return false;
}

function triggerQuotaCooldown(durationMs) {
  const until = Date.now() + (Number(durationMs) || QUOTA_COOLDOWN_MS);
  _quotaCooldownUntilMem = Math.max(_quotaCooldownUntilMem, until);
  try {
    if (typeof window !== 'undefined' && window.localStorage) {
      window.localStorage.setItem(QUOTA_COOLDOWN_KEY, String(_quotaCooldownUntilMem));
    }
  } catch (_e) { /* ignore */ }
  broadcastCacheEvent({ type: 'quota_429', until: _quotaCooldownUntilMem });
}

function createQuotaCooldownError(path) {
  const err = new Error(`Firestore REST HTTP 429: Quota exceeded (client cooldown aktif untuk ${path || 'bucket'}).`);
  err.status = 429;
  err.code = 'resource-exhausted';
  return err;
}

function isHttpPageOrigin() {
  if (typeof window === 'undefined' || !window.location) return false;
  const proto = String(window.location.protocol || '').toLowerCase();
  return proto === 'http:' || proto === 'https:';
}

function getSafeProxyPrefix() {
  if (!isHttpPageOrigin()) return null;
  const p = String(window.location.pathname || '');
  const m = p.match(/^(.*?)\/(?:adm|abs|ach)\//);
  return m ? m[1] : '';
}

function fetchWithAbort(url, init, timeoutMs) {
  const ms = Number(timeoutMs) || 8000;
  if (typeof AbortController === 'undefined') {
    return fetch(url, init);
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), ms);
  return fetch(url, { ...(init || {}), signal: ac.signal }).finally(() => clearTimeout(timer));
}

function getDb() {
  return _firebaseDb;
}

function getFirebaseAppInstance() {
  return _firebaseApp;
}

function isOfflineOrNetworkError(err) {
  const code = String(err?.code || '').toLowerCase();
  const name = String(err?.name || '').toLowerCase();
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    name === 'aborterror' ||
    code === 'unavailable' ||
    code === 'deadline-exceeded' ||
    msg.includes('aborted') ||
    msg.includes('client is offline') ||
    msg.includes('unavailable') ||
    msg.includes('failed to fetch') ||
    msg.includes('networkerror') ||
    msg.includes('could not reach cloud firestore')
  );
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

function decodeFirestoreRestValue(val) {
  if (!val || typeof val !== 'object') return null;
  if ('nullValue' in val) return null;
  if ('booleanValue' in val) return Boolean(val.booleanValue);
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return Number(val.doubleValue);
  if ('stringValue' in val) return String(val.stringValue);
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) {
    return Array.isArray(val.arrayValue?.values)
      ? val.arrayValue.values.map(decodeFirestoreRestValue)
      : [];
  }
  if ('mapValue' in val) {
    const out = {};
    const fields = val.mapValue?.fields || {};
    Object.keys(fields).forEach((k) => {
      out[unescapeFirestoreFieldKey(k)] = decodeFirestoreRestValue(fields[k]);
    });
    return out;
  }
  return null;
}

function encodeFirestoreRestValue(val) {
  if (val === null || val === undefined) return { nullValue: null };
  if (typeof val === 'boolean') return { booleanValue: val };
  if (typeof val === 'number') {
    if (!Number.isFinite(val)) return { integerValue: '0' };
    return Number.isInteger(val) ? { integerValue: String(val) } : { doubleValue: val };
  }
  if (typeof val === 'string') return { stringValue: val };
  if (Array.isArray(val)) {
    return { arrayValue: { values: val.map(encodeFirestoreRestValue) } };
  }
  if (typeof val === 'object') {
    const fields = {};
    Object.keys(val).forEach((k) => {
      if (val[k] !== undefined) {
        fields[escapeFirestoreFieldKey(k)] = encodeFirestoreRestValue(val[k]);
      }
    });
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeRestFields(obj) {
  const fields = {};
  Object.keys(obj || {}).forEach((k) => {
    const v = obj[k];
    if (v !== undefined) {
      fields[escapeFirestoreFieldKey(k)] = encodeFirestoreRestValue(v);
    }
  });
  return fields;
}

function parseRestDocResponse(json) {
  const decoded = {};
  const fields = json && json.fields ? json.fields : {};
  Object.keys(fields).forEach((k) => {
    decoded[unescapeFirestoreFieldKey(k)] = decodeFirestoreRestValue(fields[k]);
  });
  return { exists: true, data: decoded };
}

async function restGetDocument(collectionName, docId) {
  if (isQuotaCooldownActive()) {
    throw createQuotaCooldownError(`${collectionName}/${docId}`);
  }
  const url = getFirestoreDocRestUrl(collectionName, docId);
  const res = await fetchWithAbort(url, { method: 'GET', cache: 'no-store' }, 25000);
  if (res.status === 404) {
    return { exists: false, data: null };
  }
  if (!res.ok) {
    if (res.status === 429) triggerQuotaCooldown();
    let bodyText = '';
    try { bodyText = await res.text(); } catch (_e) { /* ignore */ }
    const err = new Error(`Firestore REST HTTP ${res.status}: ${bodyText.slice(0, 220)}`);
    err.status = res.status;
    err.code = res.status === 403 ? 'permission-denied' : (res.status === 429 ? 'resource-exhausted' : 'unavailable');
    throw err;
  }
  return parseRestDocResponse(await res.json());
}

async function proxyGetDocument(collectionName, docId, reqOpts) {
  const prefix = getSafeProxyPrefix();
  if (prefix === null) {
    const err = new Error('Mode HTML lokal (file://) tidak memiliki server proxy lokal.');
    err.proxyUnavailable = true;
    throw err;
  }
  const opts = reqOpts || {};
  const qs = [`col=${encodeURIComponent(collectionName)}`, `id=${encodeURIComponent(docId)}`];
  if (opts.expectedVersion && Number(opts.expectedVersion) > 0) {
    qs.push(`v=${encodeURIComponent(String(Number(opts.expectedVersion)))}`);
  }
  if (opts.force) {
    qs.push('force=1');
  }
  const url = `${prefix}/api/firestore-doc?${qs.join('&')}`;
  // Use cache: 'no-cache' so browser transparently negotiates ETag / 304 Not Modified with server!
  const res = await fetchWithAbort(url, { method: 'GET', cache: 'no-cache' }, 25000);
  const cacheHdr = res.headers ? res.headers.get('X-Firestore-Cache') : null;
  const ct = String((res.headers && res.headers.get('content-type')) || '').toLowerCase();

  // Distinguish Express proxy response from a static host returning 404/405 HTML
  if ((res.status === 404 || res.status === 405) && !cacheHdr && !ct.includes('application/json')) {
    const err = new Error(`Server proxy /api/firestore-doc tidak tersedia (HTTP ${res.status}).`);
    err.status = res.status;
    err.proxyUnavailable = true;
    throw err;
  }
  if (res.status === 404) {
    return { exists: false, data: null };
  }
  if (!res.ok) {
    if (res.status === 429) triggerQuotaCooldown();
    let bodyText = '';
    try { bodyText = await res.text(); } catch (_e) { /* ignore */ }
    const err = new Error(`Firestore proxy HTTP ${res.status}: ${bodyText.slice(0, 220)}`);
    err.status = res.status;
    err.code = res.status === 403 ? 'permission-denied' : (res.status === 429 ? 'resource-exhausted' : 'unavailable');
    if (res.status >= 500 && !cacheHdr) {
      err.proxyUnavailable = true;
    }
    throw err;
  }
  return parseRestDocResponse(await res.json());
}

function notifyServerCacheInvalidate(collectionName, docId) {
  _lastForceManifestAt = 0;
  if (!isHttpPageOrigin() || Date.now() < _serverProxyUnavailableUntil) return;
  const prefix = getSafeProxyPrefix();
  if (prefix === null) return;
  try {
    fetch(`${prefix}/api/firestore-cache-invalidate`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ col: collectionName, id: docId }),
      keepalive: true
    }).catch(() => {});
  } catch (_e) { /* ignore */ }
}

async function getDocDataSmart(collectionName, docId, reqOpts) {
  // Primary on HTTP/HTTPS portal: shared server RAM/disk cache + singleflight shield (/api/firestore-doc)
  // -> 100 users refreshing simultaneously cost 0 extra Firestore reads!
  // Automatic transparent fallback to direct HTTPS REST v1 on static HTML hosts & file://!
  const canUseProxy = isHttpPageOrigin() && collectionName !== 'test' && Date.now() >= _serverProxyUnavailableUntil;
  if (canUseProxy) {
    try {
      return await proxyGetDocument(collectionName, docId, reqOpts);
    } catch (proxyErr) {
      // Never fall through to direct Firestore on 429 (quota) or 403 (rules) — saves wasted quota!
      if (proxyErr && (proxyErr.status === 429 || proxyErr.status === 403 || isQuotaError(proxyErr))) {
        throw proxyErr;
      }
      if (proxyErr && (proxyErr.proxyUnavailable || isOfflineOrNetworkError(proxyErr))) {
        _serverProxyUnavailableUntil = Date.now() + PROXY_RETRY_BACKOFF_MS;
      }
      return restGetDocument(collectionName, docId);
    }
  }
  return restGetDocument(collectionName, docId);
}

function escapeFieldPathSegment(seg) {
  return /^[a-zA-Z_][a-zA-Z0-9_]*$/.test(seg) ? seg : `\`${String(seg).replace(/`/g, '\\`')}\``;
}

async function restCommitSet(collectionName, docId, dataWithoutUpdatedAt) {
  const commitUrl = getFirestoreCommitRestUrl();
  const docName = getFirestoreDocResourceName(collectionName, docId);
  const res = await fetchWithAbort(commitUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      writes: [{
        update: { name: docName, fields: encodeRestFields(dataWithoutUpdatedAt) },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
      }]
    })
  }, 12000);
  if (!res.ok) {
    if (res.status === 429) triggerQuotaCooldown();
    let bodyText = '';
    try { bodyText = await res.text(); } catch (_e) { /* ignore */ }
    const err = new Error(`Firestore REST write HTTP ${res.status}: ${bodyText.slice(0, 260)}`);
    err.status = res.status;
    err.code = res.status === 403 ? 'permission-denied' : (res.status === 429 ? 'resource-exhausted' : (res.status === 404 ? 'not-found' : 'unavailable'));
    throw err;
  }
  const json = await res.json();
  notifyServerCacheInvalidate(collectionName, docId);
  return json;
}

async function restCommitManifestPatch(patchFieldsObj, updateMaskPaths) {
  const commitUrl = getFirestoreCommitRestUrl();
  const docName = getFirestoreDocResourceName('meta', 'manifest');
  const res = await fetchWithAbort(commitUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      writes: [{
        update: { name: docName, fields: encodeRestFields(patchFieldsObj) },
        updateMask: { fieldPaths: updateMaskPaths },
        updateTransforms: [{ fieldPath: 'updatedAt', setToServerValue: 'REQUEST_TIME' }]
      }]
    })
  }, 10000);
  if (!res.ok) {
    if (res.status === 429) triggerQuotaCooldown();
    let bodyText = '';
    try { bodyText = await res.text(); } catch (_e) { /* ignore */ }
    const err = new Error(`Firestore manifest patch HTTP ${res.status}: ${bodyText.slice(0, 260)}`);
    err.status = res.status;
    err.code = res.status === 404 ? 'not-found' : (res.status === 403 ? 'permission-denied' : (res.status === 429 ? 'resource-exhausted' : 'unavailable'));
    throw err;
  }
  const json = await res.json();
  notifyServerCacheInvalidate('meta', 'manifest');
  return json;
}

export function handleFirestoreError(error, operationType, path) {
  const errInfo = {
    error: error instanceof Error ? error.message : String(error),
    operationType,
    path: String(path || ''),
    authInfo: {
      userId: null,
      email: null,
      emailVerified: false,
      isAnonymous: true,
      tenantId: null,
      providerInfo: []
    }
  };
  const errMsg = JSON.stringify(errInfo);
  if (typeof console !== 'undefined' && console.error) {
    console.error('Firestore Error:', errMsg);
  }
  const wrapped = new Error(errMsg);
  wrapped.cause = error;
  wrapped.firestoreInfo = errInfo;
  const lowErr = errInfo.error.toLowerCase();
  if (lowErr.includes('client is offline') || lowErr.includes('unavailable') || lowErr.includes('failed to fetch')) {
    wrapped.userMessage = `Tidak dapat terhubung ke Firebase (${path}). Periksa koneksi internet, adblocker, atau Enhanced Tracking Protection browser.`;
  } else if (lowErr.includes('permission')) {
    wrapped.userMessage = `Akses Firebase ditolak (${path}). Periksa aturan firestore.rules.`;
  } else if (lowErr.includes('quota') || lowErr.includes('resource-exhausted')) {
    wrapped.userMessage = 'Kuota harian gratis Firebase telah habis. Kuota akan reset besok.';
  } else {
    wrapped.userMessage = `Gagal mengakses Firebase (${path}): ${errInfo.error}`;
  }
  return wrapped;
}

function pad2(n) {
  return String(Number(n) || 0).padStart(2, '0');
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

function toLineId(line) {
  const canon = canonicalLine(line);
  return LINE_ID_MAP[canon] || '';
}

function toLineMonthId(line, year, month) {
  const lineId = toLineId(line);
  const y = Number(year);
  const m = Number(month);
  if (!lineId || !Number.isInteger(y) || y < 2020 || y > 2099 || !Number.isInteger(m) || m < 1 || m > 12) {
    return '';
  }
  return `${lineId}_${y}_${pad2(m)}`;
}

function toYmId(year, month) {
  const y = Number(year);
  const m = Number(month);
  if (!Number.isInteger(y) || y < 2020 || y > 2099 || !Number.isInteger(m) || m < 1 || m > 12) {
    return '';
  }
  return `${y}_${pad2(m)}`;
}

function safeStr(val, maxLen, fallback = '') {
  const s = String(val ?? '').trim();
  if (!s) return fallback;
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function quickHash(obj) {
  let str = '';
  try {
    str = JSON.stringify(obj);
  } catch (_e) {
    return String(Date.now());
  }
  let h = 2166136261;
  for (let i = 0; i < str.length; i++) {
    h ^= str.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return `${str.length}:${(h >>> 0).toString(36)}`;
}

function readLocalJson(key) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    const raw = window.localStorage.getItem(key);
    if (!raw) return null;
    return JSON.parse(raw);
  } catch (_e) {
    return null;
  }
}

function writeLocalJson(key, val) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(key, JSON.stringify(val));
  } catch (_e) {
    // Gracefully ignore storage quota issues
  }
}

function readCachedBucket(cacheKey) {
  const mem = _memoryBuckets.get(cacheKey);
  if (mem) return mem;
  const stored = readLocalJson(`${BUCKET_CACHE_PREFIX}${cacheKey}`);
  if (stored && typeof stored === 'object') {
    // Reassemble bundle on-the-fly from per-line caches to avoid duplicating 178KB+ in localStorage!
    if (stored.bundleMeta === true && stored.ymId) {
      const ymId = String(stored.ymId);
      const lines = Array.isArray(stored.lines) && stored.lines.length > 0 ? stored.lines : CANONICAL_LINES;
      const attendance = {};
      const achievements = {};
      let hydratedCount = 0;
      lines.forEach((ln) => {
        const lineId = toLineId(ln);
        if (!lineId) return;
        const att = readCachedBucket(`att_${lineId}_${ymId}`);
        if (att && att.data && typeof att.data === 'object') {
          attendance[ln] = att.data;
          hydratedCount++;
        }
        const ach = readCachedBucket(`ach_${lineId}_${ymId}`);
        if (ach && ach.data && typeof ach.data === 'object') {
          achievements[ln] = ach.data;
          hydratedCount++;
        }
      });
      if (hydratedCount > 0 || (Array.isArray(stored.lines) && stored.lines.length === 0)) {
        const env = {
          version: Number(stored.version || 0),
          savedAt: Number(stored.savedAt || Date.now()),
          data: { attendance, achievements }
        };
        _memoryBuckets.set(cacheKey, env);
        return env;
      }
      return null;
    }
    _memoryBuckets.set(cacheKey, stored);
    return stored;
  }
  return null;
}

function writeCachedBucket(cacheKey, payload, version) {
  const ver = Number(version || 0);
  const now = Date.now();
  const env = { version: ver, savedAt: now, data: payload };
  _memoryBuckets.set(cacheKey, env);
  if (cacheKey.startsWith('bundle_') && payload && typeof payload === 'object' && payload.attendance && payload.achievements) {
    // Store compact ~200B metadata in localStorage instead of duplicating 178KB+ per-line payloads
    const lineSet = new Set([
      ...Object.keys(payload.attendance || {}),
      ...Object.keys(payload.achievements || {})
    ]);
    writeLocalJson(`${BUCKET_CACHE_PREFIX}${cacheKey}`, {
      version: ver,
      savedAt: now,
      bundleMeta: true,
      ymId: cacheKey.slice(7),
      lines: Array.from(lineSet)
    });
  } else {
    writeLocalJson(`${BUCKET_CACHE_PREFIX}${cacheKey}`, env);
  }
  broadcastCacheEvent({ type: 'cache_put', key: cacheKey, version: ver });
}

function getLastWrittenHash(hashKey) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return '';
    return window.localStorage.getItem(`${BUCKET_HASH_PREFIX}${hashKey}`) || '';
  } catch (_e) {
    return '';
  }
}

function setLastWrittenHash(hashKey, hashVal) {
  try {
    if (typeof window === 'undefined' || !window.localStorage) return;
    window.localStorage.setItem(`${BUCKET_HASH_PREFIX}${hashKey}`, String(hashVal || ''));
  } catch (_e) {
    // ignore
  }
}

function isQuotaError(err) {
  const code = String(err?.code || '').toLowerCase();
  const msg = String(err?.message || err || '').toLowerCase();
  return (
    err?.status === 429 ||
    code === 'resource-exhausted' ||
    msg.includes('quota exceeded') ||
    msg.includes('resource-exhausted') ||
    msg.includes('resource_exhausted') ||
    msg.includes('free daily')
  );
}

/* ============================================================================
 * 1. MANUAL CONNECTION TEST (no auto-read wasted on every new tab/session)
 * ============================================================================ */
export async function testConnection() {
  const path = 'test/connection';
  try {
    await getDocDataSmart('test', 'connection');
    return { ok: true, projectId: firebaseConfig.projectId, databaseId: firebaseDatabaseId };
  } catch (error) {
    const msg = error instanceof Error ? error.message : String(error);
    if (msg.includes('the client is offline') || msg.includes('Failed to fetch')) {
      console.error('Please check your Firebase configuration.');
      return { ok: false, offline: true, error: msg };
    }
    if (msg.toLowerCase().includes('permission')) {
      throw handleFirestoreError(error, OperationType.GET, path);
    }
    return { ok: false, error: msg };
  }
}

/* ============================================================================
 * 2. COMPACT / EXPAND HELPERS (keeps documents tiny & fast)
 * ============================================================================ */
function compactManpowerList(list) {
  const records = {};
  let count = 0;
  (Array.isArray(list) ? list : []).forEach((mp) => {
    const nik = safeStr(mp?.nik, 40);
    if (!nik) return;
    const sec = safeStr(mp?.section, 80, '-');
    const shift = safeStr(mp?.shift, 32, 'Shift A');
    const proses = safeStr(mp?.proses || mp?.kategori, 24, 'DIRECT').toUpperCase();
    // Omit default values to minimize Firestore 4 KiB read units & 1 KiB write units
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
    count++;
    if (count >= 2999) return;
  });
  return { records, count: Object.keys(records).length };
}

function expandManpowerMap(recordsMap) {
  const out = [];
  if (!recordsMap || typeof recordsMap !== 'object') return out;
  Object.keys(recordsMap).forEach((nik) => {
    const r = recordsMap[nik];
    if (!r || typeof r !== 'object') return;
    const proses = safeStr(r.p, 24, 'DIRECT').toUpperCase();
    out.push({
      nik,
      mpId: r.m || undefined,
      name: String(r.na || nik),
      line: canonicalLine(r.l) || String(r.l || ''),
      section: String(r.s || '-'),
      shift: String(r.sh || 'Shift A'),
      proses,
      kategori: proses,
      joinDate: r.j || '',
      oldNik: r.on || '',
      nikChangeDate: r.nc || '',
      explicitLine: Boolean(r.el || r.l)
    });
  });
  out.sort((a, b) => {
    if (a.line !== b.line) return a.line.localeCompare(b.line);
    if (a.shift !== b.shift) return a.shift.localeCompare(b.shift);
    return a.name.localeCompare(b.name);
  });
  return out;
}

function parseGsheetAttendancePayload(res, expectedYear, expectedMonth) {
  if (res && res.attendance && typeof res.attendance === 'object') {
    return res.attendance;
  }
  const out = {};
  const src = res && res.data && typeof res.data === 'object' && !Array.isArray(res.data) ? res.data : null;
  if (!src) return out;
  const targetY = expectedYear ? Number(expectedYear) : null;
  const targetM = expectedMonth ? Number(expectedMonth) : null;
  Object.keys(src).forEach((k) => {
    const fullMatch = k.match(/^(\d{4})_(\d{1,2})_MP_(.+)_(\d+)$/);
    const shortMatch = fullMatch ? null : k.match(/_MP_(.+)_(\d+)$/);
    if (fullMatch) {
      const ky = Number(fullMatch[1]);
      const km = Number(fullMatch[2]);
      if (targetY && targetM && (ky !== targetY || km !== targetM)) return;
      const nik = String(fullMatch[3]).trim();
      const d = String(parseInt(fullMatch[4], 10));
      if (!nik || d === 'NaN') return;
      if (!out[nik]) out[nik] = {};
      out[nik][d] = src[k];
    } else if (shortMatch) {
      const nik = String(shortMatch[1]).trim();
      const d = String(parseInt(shortMatch[2], 10));
      if (!nik || d === 'NaN') return;
      if (!out[nik]) out[nik] = {};
      out[nik][d] = src[k];
    }
  });
  return out;
}

function cleanAttendanceMap(rawAtt) {
  const data = {};
  let entryCount = 0;
  if (!rawAtt || typeof rawAtt !== 'object') return { data, entryCount: 0 };
  Object.keys(rawAtt).forEach((nik) => {
    const cleanNik = safeStr(nik, 40);
    if (!cleanNik) return;
    const days = rawAtt[nik];
    if (!days || typeof days !== 'object') return;
    const cleanDays = {};
    Object.keys(days).forEach((d) => {
      const dayNum = Number(d);
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return;
      const st = safeStr(days[d], 16);
      if (!st) return;
      cleanDays[String(dayNum)] = st;
      entryCount++;
    });
    if (Object.keys(cleanDays).length > 0) {
      data[cleanNik] = cleanDays;
    }
  });
  return { data, entryCount };
}

function cleanNumericGrid(rawGrid) {
  const out = {};
  let count = 0;
  if (!rawGrid || typeof rawGrid !== 'object') return { out, count: 0 };
  Object.keys(rawGrid).forEach((nik) => {
    const cleanNik = safeStr(nik, 40);
    if (!cleanNik) return;
    const days = rawGrid[nik];
    if (!days || typeof days !== 'object') return;
    const cleanDays = {};
    Object.keys(days).forEach((d) => {
      const dayNum = Number(d);
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return;
      const rawVal = days[d];
      if (rawVal === null || rawVal === undefined || rawVal === '') return;
      const n = Number(rawVal);
      if (!Number.isFinite(n)) return;
      cleanDays[String(dayNum)] = n;
      count++;
    });
    if (Object.keys(cleanDays).length > 0) {
      out[cleanNik] = cleanDays;
    }
  });
  return { out, count };
}

function cleanStatusGrid(rawGrid) {
  const out = {};
  let count = 0;
  if (!rawGrid || typeof rawGrid !== 'object') return { out, count: 0 };
  Object.keys(rawGrid).forEach((nik) => {
    const cleanNik = safeStr(nik, 40);
    if (!cleanNik) return;
    const days = rawGrid[nik];
    if (!days || typeof days !== 'object') return;
    const cleanDays = {};
    Object.keys(days).forEach((d) => {
      const dayNum = Number(d);
      if (!Number.isInteger(dayNum) || dayNum < 1 || dayNum > 31) return;
      const st = safeStr(days[d], 20).toUpperCase();
      if (!st) return;
      cleanDays[String(dayNum)] = st;
      count++;
    });
    if (Object.keys(cleanDays).length > 0) {
      out[cleanNik] = cleanDays;
    }
  });
  return { out, count };
}

function cleanAchievementPayload(rawAch) {
  const src = rawAch && typeof rawAch === 'object' ? rawAch : {};
  const o = cleanNumericGrid(src.OUTPUT || {});
  const w = cleanNumericGrid(src.WOS || {});
  const dt = cleanNumericGrid(src.DOWNTIME || {});
  const st = cleanStatusGrid(src.STATUS || {});
  const cleaned = {
    OUTPUT: o.out,
    WOS: w.out,
    DOWNTIME: dt.out,
    STATUS: st.out
  };
  let entryCount = o.count + w.count + dt.count + st.count;
  if (src.WC_PP_META && typeof src.WC_PP_META === 'object') {
    const wcMeta = {};
    ['A', 'B', 'SUMMARY'].forEach((k) => {
      if (src.WC_PP_META[k] && typeof src.WC_PP_META[k] === 'object') {
        wcMeta[k] = src.WC_PP_META[k];
      }
    });
    if (Object.keys(wcMeta).length > 0) {
      cleaned.WC_PP_META = wcMeta;
      entryCount += 1;
    }
  }
  return { cleaned, entryCount };
}

/* ============================================================================
 * 3. STRICT 1-READ BUCKET FETCHERS (manifest-gated)
 * ============================================================================ */
export async function fetchManifest(options) {
  const force = Boolean(options && options.force);
  const now = Date.now();
  const cached = readLocalJson(MANIFEST_CACHE_KEY);
  const cacheAgeMs = cached && cached.data ? (now - Number(cached.savedAt || 0)) : Infinity;

  if (!force && cached && cached.data && cacheAgeMs < MANIFEST_TTL_MS) {
    return cached.data;
  }
  // Anti-spam cooldown: even if user mashes Refresh/Sync repeatedly, max 1 check per 20s
  if (force && cached && cached.data && cacheAgeMs < FORCE_MANIFEST_COOLDOWN_MS && (now - _lastForceManifestAt) < FORCE_MANIFEST_COOLDOWN_MS) {
    return cached.data;
  }
  // During HTTP 429 quota cooldown, serve local cached manifest instantly with 0 network traffic
  if (isQuotaCooldownActive() && cached && cached.data) {
    return cached.data;
  }
  // Always coalesce concurrent manifest calls in this tab (even when force: true)
  if (_manifestInFlight) return _manifestInFlight;

  const path = 'meta/manifest';
  const job = (async () => {
    try {
      // Cross-tab deduplication: if another tab/iframe started fetching manifest <3.5s ago, reuse its result
      const lock = readLocalJson(MANIFEST_LOCK_KEY);
      if (lock && lock.tabId !== _tabId && (Date.now() - Number(lock.ts || 0)) < 3500) {
        await new Promise((r) => setTimeout(r, 350));
        const freshAfterWait = readLocalJson(MANIFEST_CACHE_KEY);
        if (freshAfterWait && freshAfterWait.data && Number(freshAfterWait.savedAt || 0) >= Number(lock.ts || 0) - 500) {
          _lastForceManifestAt = Date.now();
          return freshAfterWait.data;
        }
      }
      writeLocalJson(MANIFEST_LOCK_KEY, { tabId: _tabId, ts: Date.now() });

      const snap = await getDocDataSmart('meta', 'manifest', { force });
      if (!snap.exists) return null;
      const data = snap.data;
      const ts = Date.now();
      writeLocalJson(MANIFEST_CACHE_KEY, { savedAt: ts, data });
      _lastForceManifestAt = ts;
      broadcastCacheEvent({ type: 'manifest_put', ts });
      return data;
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && cached.data) return cached.data;
      if (isQuotaError(error)) return null;
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_manifestInFlight === job) _manifestInFlight = null;
  });

  _manifestInFlight = job;
  return job;
}

export async function fetchMasterBucket(options) {
  const opts = options || {};
  const force = Boolean(opts.force);
  const manifestVersion = Number(opts.expectedVersion || 0);
  const cacheKey = 'master_current';
  const cached = readCachedBucket(cacheKey);
  if (!force && cached && Array.isArray(cached.data)) {
    if (!manifestVersion || Number(cached.version || 0) >= manifestVersion) {
      return { ok: true, data: cached.data, version: cached.version, fromCache: true };
    }
  }
  if (isQuotaCooldownActive() && cached && Array.isArray(cached.data)) {
    return { ok: true, data: cached.data, version: cached.version, fromCache: true, stale: true };
  }

  if (_bucketInFlight.has(cacheKey)) {
    return _bucketInFlight.get(cacheKey);
  }

  const path = 'buckets_master/current';
  const job = (async () => {
    try {
      const snap = await getDocDataSmart('buckets_master', 'current', { force, expectedVersion: manifestVersion });
      if (!snap.exists) return { ok: false, notFound: true, data: [] };
      const docData = snap.data;
      const expanded = expandManpowerMap(docData.records);
      const version = Number(docData.version || 1);
      writeCachedBucket(cacheKey, expanded, version);
      return { ok: true, data: expanded, nikHistory: docData.nikHistory || {}, version, fromCache: false };
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && Array.isArray(cached.data)) {
        return { ok: true, data: cached.data, version: cached.version, fromCache: true, stale: true };
      }
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_bucketInFlight.get(cacheKey) === job) _bucketInFlight.delete(cacheKey);
  });
  _bucketInFlight.set(cacheKey, job);
  return job;
}

export async function fetchTargetsBucket(options) {
  const opts = options || {};
  const force = Boolean(opts.force);
  const manifestVersion = Number(opts.expectedVersion || 0);
  const cacheKey = 'targets_all';
  const cached = readCachedBucket(cacheKey);
  if (!force && cached && cached.data && typeof cached.data === 'object') {
    if (!manifestVersion || Number(cached.version || 0) >= manifestVersion) {
      return { ok: true, lines: cached.data, version: cached.version, fromCache: true };
    }
  }
  if (isQuotaCooldownActive() && cached && cached.data && typeof cached.data === 'object') {
    return { ok: true, lines: cached.data, version: cached.version, fromCache: true, stale: true };
  }

  if (_bucketInFlight.has(cacheKey)) {
    return _bucketInFlight.get(cacheKey);
  }

  const path = 'buckets_targets/all';
  const job = (async () => {
    try {
      const snap = await getDocDataSmart('buckets_targets', 'all', { force, expectedVersion: manifestVersion });
      if (!snap.exists) return { ok: false, notFound: true, lines: {} };
      const docData = snap.data;
      const lines = docData.lines && typeof docData.lines === 'object' ? docData.lines : {};
      const version = Number(docData.version || 1);
      writeCachedBucket(cacheKey, lines, version);
      return { ok: true, lines, version, fromCache: false };
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && cached.data) {
        return { ok: true, lines: cached.data, version: cached.version, fromCache: true, stale: true };
      }
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_bucketInFlight.get(cacheKey) === job) _bucketInFlight.delete(cacheKey);
  });
  _bucketInFlight.set(cacheKey, job);
  return job;
}

export async function fetchLogsBucket(options) {
  const opts = options || {};
  const force = Boolean(opts.force);
  const manifestVersion = Number(opts.expectedVersion || 0);
  const cacheKey = 'logs_current';
  const cached = readCachedBucket(cacheKey);
  if (!force && cached && cached.data && typeof cached.data === 'object') {
    if (!manifestVersion || Number(cached.version || 0) >= manifestVersion) {
      return {
        ok: true,
        exclusions: Object.values(cached.data.exclusions || {}),
        orphanAlerts: Object.values(cached.data.orphanAlerts || {}),
        raw: cached.data,
        version: cached.version,
        fromCache: true
      };
    }
  }
  if (isQuotaCooldownActive() && cached && cached.data && typeof cached.data === 'object') {
    return {
      ok: true,
      exclusions: Object.values(cached.data.exclusions || {}),
      orphanAlerts: Object.values(cached.data.orphanAlerts || {}),
      raw: cached.data,
      version: cached.version,
      fromCache: true,
      stale: true
    };
  }

  if (_bucketInFlight.has(cacheKey)) {
    return _bucketInFlight.get(cacheKey);
  }

  const path = 'buckets_logs/current';
  const job = (async () => {
    try {
      const snap = await getDocDataSmart('buckets_logs', 'current', { force, expectedVersion: manifestVersion });
      if (!snap.exists) return { ok: false, notFound: true, exclusions: [], orphanAlerts: [] };
      const docData = snap.data;
      const raw = {
        exclusions: docData.exclusions && typeof docData.exclusions === 'object' ? docData.exclusions : {},
        orphanAlerts: docData.orphanAlerts && typeof docData.orphanAlerts === 'object' ? docData.orphanAlerts : {}
      };
      const version = Number(docData.version || 1);
      writeCachedBucket(cacheKey, raw, version);
      return {
        ok: true,
        exclusions: Object.values(raw.exclusions),
        orphanAlerts: Object.values(raw.orphanAlerts),
        raw,
        version,
        fromCache: false
      };
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && cached.data) {
        return {
          ok: true,
          exclusions: Object.values(cached.data.exclusions || {}),
          orphanAlerts: Object.values(cached.data.orphanAlerts || {}),
          raw: cached.data,
          version: cached.version,
          fromCache: true,
          stale: true
        };
      }
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_bucketInFlight.get(cacheKey) === job) _bucketInFlight.delete(cacheKey);
  });
  _bucketInFlight.set(cacheKey, job);
  return job;
}

export async function fetchAttendanceBucket(line, year, month, options) {
  const bucketId = toLineMonthId(line, year, month);
  if (!bucketId) return { ok: false, attendance: {} };
  const canon = canonicalLine(line);
  const opts = options || {};
  const force = Boolean(opts.force);
  const expectedVersion = Number(opts.expectedVersion || 0);
  const cacheKey = `att_${bucketId}`;
  const cached = readCachedBucket(cacheKey);
  if (!force && cached && cached.data && typeof cached.data === 'object') {
    if (!expectedVersion || Number(cached.version || 0) >= expectedVersion) {
      return {
        ok: true,
        status: 'success',
        line: canon,
        year: Number(year),
        month: Number(month),
        sheet: `ABSENSI_${Number(year)}_${pad2(month)}`,
        attendance: cached.data,
        version: cached.version,
        fromCache: true
      };
    }
  }
  if (isQuotaCooldownActive() && cached && cached.data && typeof cached.data === 'object') {
    return {
      ok: true,
      status: 'success',
      line: canon,
      year: Number(year),
      month: Number(month),
      sheet: `ABSENSI_${Number(year)}_${pad2(month)}`,
      attendance: cached.data,
      version: cached.version,
      fromCache: true,
      stale: true
    };
  }

  if (_bucketInFlight.has(cacheKey)) {
    return _bucketInFlight.get(cacheKey);
  }

  const path = `buckets_attendance/${bucketId}`;
  const job = (async () => {
    try {
      const snap = await getDocDataSmart('buckets_attendance', bucketId, { force, expectedVersion });
      if (!snap.exists) return { ok: false, notFound: true, attendance: {} };
      const docData = snap.data;
      const att = docData.data && typeof docData.data === 'object' ? docData.data : {};
      const version = Number(docData.version || 1);
      writeCachedBucket(cacheKey, att, version);
      return {
        ok: true,
        status: 'success',
        line: canon,
        year: Number(year),
        month: Number(month),
        sheet: `ABSENSI_${Number(year)}_${pad2(month)}`,
        attendance: att,
        version,
        fromCache: false
      };
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && cached.data) {
        return {
          ok: true,
          status: 'success',
          line: canon,
          year: Number(year),
          month: Number(month),
          sheet: `ABSENSI_${Number(year)}_${pad2(month)}`,
          attendance: cached.data,
          version: cached.version,
          fromCache: true,
          stale: true
        };
      }
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_bucketInFlight.get(cacheKey) === job) _bucketInFlight.delete(cacheKey);
  });
  _bucketInFlight.set(cacheKey, job);
  return job;
}

export async function fetchAchievementBucket(line, year, month, options) {
  const bucketId = toLineMonthId(line, year, month);
  if (!bucketId) return { ok: false, achievements: { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} } };
  const canon = canonicalLine(line);
  const opts = options || {};
  const force = Boolean(opts.force);
  const expectedVersion = Number(opts.expectedVersion || 0);
  const cacheKey = `ach_${bucketId}`;
  const cached = readCachedBucket(cacheKey);
  if (!force && cached && cached.data && typeof cached.data === 'object') {
    if (!expectedVersion || Number(cached.version || 0) >= expectedVersion) {
      return {
        ok: true,
        success: true,
        line: canon,
        year: Number(year),
        month: Number(month),
        sheet: `ACHIEVEMENT_${Number(year)}_${pad2(month)}`,
        achievements: cached.data,
        version: cached.version,
        fromCache: true
      };
    }
  }
  if (isQuotaCooldownActive() && cached && cached.data && typeof cached.data === 'object') {
    return {
      ok: true,
      success: true,
      line: canon,
      year: Number(year),
      month: Number(month),
      sheet: `ACHIEVEMENT_${Number(year)}_${pad2(month)}`,
      achievements: cached.data,
      version: cached.version,
      fromCache: true,
      stale: true
    };
  }

  if (_bucketInFlight.has(cacheKey)) {
    return _bucketInFlight.get(cacheKey);
  }

  const path = `buckets_achievements/${bucketId}`;
  const job = (async () => {
    try {
      const snap = await getDocDataSmart('buckets_achievements', bucketId, { force, expectedVersion });
      if (!snap.exists) {
        return { ok: false, notFound: true, achievements: { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} } };
      }
      const docData = snap.data;
      const achievements = {
        OUTPUT: docData.OUTPUT || {},
        WOS: docData.WOS || {},
        DOWNTIME: docData.DOWNTIME || {},
        STATUS: docData.STATUS || {}
      };
      if (docData.WC_PP_META && typeof docData.WC_PP_META === 'object') {
        achievements.WC_PP_META = docData.WC_PP_META;
      }
      const version = Number(docData.version || 1);
      writeCachedBucket(cacheKey, achievements, version);
      return {
        ok: true,
        success: true,
        line: canon,
        year: Number(year),
        month: Number(month),
        sheet: `ACHIEVEMENT_${Number(year)}_${pad2(month)}`,
        achievements,
        version,
        fromCache: false
      };
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && cached.data) {
        return {
          ok: true,
          success: true,
          line: canon,
          year: Number(year),
          month: Number(month),
          sheet: `ACHIEVEMENT_${Number(year)}_${pad2(month)}`,
          achievements: cached.data,
          version: cached.version,
          fromCache: true,
          stale: true
        };
      }
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_bucketInFlight.get(cacheKey) === job) _bucketInFlight.delete(cacheKey);
  });
  _bucketInFlight.set(cacheKey, job);
  return job;
}

export async function fetchMonthBundle(year, month, options) {
  const ymId = toYmId(year, month);
  if (!ymId) return { ok: false, attendance: {}, achievements: {} };
  const opts = options || {};
  const force = Boolean(opts.force);
  const expectedVersion = Number(opts.expectedVersion || 0);
  const cacheKey = `bundle_${ymId}`;
  const cached = readCachedBucket(cacheKey);
  if (!force && cached && cached.data && typeof cached.data === 'object') {
    if (!expectedVersion || Number(cached.version || 0) >= expectedVersion) {
      return { ok: true, year: Number(year), month: Number(month), ...cached.data, version: cached.version, fromCache: true };
    }
  }
  if (isQuotaCooldownActive() && cached && cached.data && typeof cached.data === 'object') {
    return { ok: true, year: Number(year), month: Number(month), ...cached.data, version: cached.version, fromCache: true, stale: true };
  }

  if (_bucketInFlight.has(cacheKey)) {
    return _bucketInFlight.get(cacheKey);
  }

  const path = `buckets_month_bundle/${ymId}`;
  const job = (async () => {
    try {
      const snap = await getDocDataSmart('buckets_month_bundle', ymId, { force, expectedVersion });
      if (!snap.exists) return { ok: false, notFound: true, attendance: {}, achievements: {} };
      const docData = snap.data;
      const bundleData = {
        attendance: docData.attendance && typeof docData.attendance === 'object' ? docData.attendance : {},
        achievements: docData.achievements && typeof docData.achievements === 'object' ? docData.achievements : {}
      };
      const version = Number(docData.version || 1);
      // Warm per-line bucket caches FIRST so compact bundleMeta can reassemble them after F5
      Object.keys(bundleData.attendance).forEach((ln) => {
        const id = toLineMonthId(ln, year, month);
        if (!id) return;
        const prev = readCachedBucket(`att_${id}`);
        if (!prev || Number(prev.version || 0) <= version) {
          writeCachedBucket(`att_${id}`, bundleData.attendance[ln], version);
        }
      });
      Object.keys(bundleData.achievements).forEach((ln) => {
        const id = toLineMonthId(ln, year, month);
        if (!id) return;
        const prev = readCachedBucket(`ach_${id}`);
        if (!prev || Number(prev.version || 0) <= version) {
          writeCachedBucket(`ach_${id}`, bundleData.achievements[ln], version);
        }
      });
      writeCachedBucket(cacheKey, bundleData, version);
      return { ok: true, year: Number(year), month: Number(month), ...bundleData, version, fromCache: false };
    } catch (error) {
      if (isQuotaError(error)) triggerQuotaCooldown();
      if (cached && cached.data) {
        return { ok: true, year: Number(year), month: Number(month), ...cached.data, version: cached.version, fromCache: true, stale: true };
      }
      throw handleFirestoreError(error, OperationType.GET, path);
    }
  })().finally(() => {
    if (_bucketInFlight.get(cacheKey) === job) _bucketInFlight.delete(cacheKey);
  });
  _bucketInFlight.set(cacheKey, job);
  return job;
}

/* ============================================================================
 * 4. BUCKET WRITERS (content-hash dedup + serverTimestamp + manifest update)
 * ============================================================================ */
export async function updateManifest(patch, options) {
  const path = 'meta/manifest';
  const prev = (readLocalJson(MANIFEST_CACHE_KEY) || {}).data || {};
  const nowIso = new Date().toISOString();
  const lastSource = safeStr(patch?.lastSource || prev.lastSource || 'app', 40, 'app');
  const updatedBy = safeStr(options?.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY);

  const nextLocal = {
    schemaVersion: SCHEMA_VERSION,
    masterVersion: Number(patch?.masterVersion !== undefined ? patch.masterVersion : (prev.masterVersion || 0)),
    targetsVersion: Number(patch?.targetsVersion !== undefined ? patch.targetsVersion : (prev.targetsVersion || 0)),
    logsVersion: Number(patch?.logsVersion !== undefined ? patch.logsVersion : (prev.logsVersion || 0)),
    bucketVersions: { ...(prev.bucketVersions || {}), ...(patch?.bucketVersions || {}) },
    activeYm: { ...(prev.activeYm || {}), ...(patch?.activeYm || {}) },
    lastSource,
    updatedBy,
    updatedAt: nowIso
  };

  const restPatchObj = { lastSource, updatedBy };
  const maskPaths = ['lastSource', 'updatedBy'];
  if (patch?.masterVersion !== undefined) {
    restPatchObj.masterVersion = Number(patch.masterVersion);
    maskPaths.push('masterVersion');
  }
  if (patch?.targetsVersion !== undefined) {
    restPatchObj.targetsVersion = Number(patch.targetsVersion);
    maskPaths.push('targetsVersion');
  }
  if (patch?.logsVersion !== undefined) {
    restPatchObj.logsVersion = Number(patch.logsVersion);
    maskPaths.push('logsVersion');
  }
  if (patch?.bucketVersions && typeof patch.bucketVersions === 'object') {
    const bvKeys = Object.keys(patch.bucketVersions);
    if (bvKeys.length > 0) {
      restPatchObj.bucketVersions = {};
      bvKeys.forEach((k) => {
        restPatchObj.bucketVersions[k] = Number(patch.bucketVersions[k]);
        maskPaths.push(`bucketVersions.${escapeFieldPathSegment(k)}`);
      });
    }
  }
  if (patch?.activeYm && typeof patch.activeYm === 'object') {
    const ymKeys = Object.keys(patch.activeYm);
    if (ymKeys.length > 0) {
      restPatchObj.activeYm = {};
      ymKeys.forEach((k) => {
        restPatchObj.activeYm[k] = String(patch.activeYm[k]);
        maskPaths.push(`activeYm.${escapeFieldPathSegment(k)}`);
      });
    }
  }

  try {
    await restCommitManifestPatch(restPatchObj, maskPaths);
    const ts = Date.now();
    writeLocalJson(MANIFEST_CACHE_KEY, { savedAt: ts, data: nextLocal });
    broadcastCacheEvent({ type: 'manifest_put', ts });
    return { ok: true, manifest: nextLocal };
  } catch (err) {
    const code = String(err?.code || '').toLowerCase();
    const msg = String(err?.message || '').toLowerCase();
    if (code === 'not-found' || msg.includes('no document to update') || msg.includes('404')) {
      try {
        const { updatedAt: _u, ...createBody } = nextLocal;
        await restCommitSet('meta', 'manifest', createBody);
        const ts = Date.now();
        writeLocalJson(MANIFEST_CACHE_KEY, { savedAt: ts, data: nextLocal });
        broadcastCacheEvent({ type: 'manifest_put', ts });
        return { ok: true, manifest: nextLocal };
      } catch (createErr) {
        throw handleFirestoreError(createErr, OperationType.WRITE, path);
      }
    }
    throw handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function writeMasterBucket(recordsList, nikHistoryMap, options) {
  const opts = options || {};
  const { records, count } = compactManpowerList(recordsList);
  const nikHistory = nikHistoryMap && typeof nikHistoryMap === 'object' ? nikHistoryMap : {};
  const hash = quickHash({ records, nikHistory });
  if (!opts.force && hash === getLastWrittenHash('master_current')) {
    return { ok: true, skipped: true, count };
  }

  const version = Number(opts.version || Date.now());
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    version,
    count,
    records,
    nikHistory,
    source: safeStr(opts.source || 'app', 40, 'app'),
    updatedBy: safeStr(opts.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY),
    updatedAt: serverTimestamp()
  };

  const path = 'buckets_master/current';
  try {
    const { updatedAt: _u, ...restBody } = payload;
    await restCommitSet('buckets_master', 'current', restBody);
    setLastWrittenHash('master_current', hash);
    writeCachedBucket('master_current', expandManpowerMap(records), version);
    if (!opts.skipManifest) {
      await updateManifest({ masterVersion: version, lastSource: payload.source }, opts);
    }
    return { ok: true, count, version };
  } catch (error) {
    throw handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function writeTargetsBucket(linesMap, options) {
  const opts = options || {};
  const cleanLines = {};
  CANONICAL_LINES.forEach((ln) => {
    const entry = linesMap && (linesMap[ln] || linesMap[LINE_ID_MAP[ln]]);
    if (entry && typeof entry === 'object') {
      cleanLines[ln] = {
        main: entry.main && typeof entry.main === 'object' ? entry.main : {},
        matrix: entry.matrix && typeof entry.matrix === 'object' ? entry.matrix : {},
        version: Number(entry.version || 1)
      };
    }
  });
  const hash = quickHash(cleanLines);
  if (!opts.force && hash === getLastWrittenHash('targets_all')) {
    return { ok: true, skipped: true };
  }

  const version = Number(opts.version || Date.now());
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    version,
    lines: cleanLines,
    source: safeStr(opts.source || 'app', 40, 'app'),
    updatedBy: safeStr(opts.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY),
    updatedAt: serverTimestamp()
  };

  const path = 'buckets_targets/all';
  try {
    const { updatedAt: _u, ...restBody } = payload;
    await restCommitSet('buckets_targets', 'all', restBody);
    setLastWrittenHash('targets_all', hash);
    writeCachedBucket('targets_all', cleanLines, version);
    if (!opts.skipManifest) {
      await updateManifest({ targetsVersion: version, lastSource: payload.source }, opts);
    }
    return { ok: true, version };
  } catch (error) {
    throw handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function writeLogsBucket(exclusionsMap, orphanAlertsMap, options) {
  const opts = options || {};
  const exclusions = exclusionsMap && typeof exclusionsMap === 'object' ? exclusionsMap : {};
  const orphanAlerts = orphanAlertsMap && typeof orphanAlertsMap === 'object' ? orphanAlertsMap : {};
  const hash = quickHash({ exclusions, orphanAlerts });
  if (!opts.force && hash === getLastWrittenHash('logs_current')) {
    return { ok: true, skipped: true };
  }

  const version = Number(opts.version || Date.now());
  const payload = {
    schemaVersion: SCHEMA_VERSION,
    version,
    exclusions,
    orphanAlerts,
    source: safeStr(opts.source || 'app', 40, 'app'),
    updatedBy: safeStr(opts.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY),
    updatedAt: serverTimestamp()
  };

  const path = 'buckets_logs/current';
  try {
    const { updatedAt: _u, ...restBody } = payload;
    await restCommitSet('buckets_logs', 'current', restBody);
    setLastWrittenHash('logs_current', hash);
    writeCachedBucket('logs_current', { exclusions, orphanAlerts }, version);
    if (!opts.skipManifest) {
      await updateManifest({ logsVersion: version, lastSource: payload.source }, opts);
    }
    return { ok: true, version };
  } catch (error) {
    throw handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function writeAttendanceBucket(line, year, month, attendanceMap, options) {
  const canon = canonicalLine(line);
  const bucketId = toLineMonthId(canon, year, month);
  if (!bucketId) return { ok: false, skipped: true };

  const opts = options || {};
  const { data, entryCount } = cleanAttendanceMap(attendanceMap);
  const hash = quickHash(data);
  if (!opts.force && hash === getLastWrittenHash(`att_${bucketId}`)) {
    return { ok: true, skipped: true, bucketId, entryCount };
  }

  const version = Number(opts.version || Date.now());
  const payload = {
    line: canon,
    year: Number(year),
    month: Number(month),
    version,
    entryCount,
    data,
    source: safeStr(opts.source || 'app', 40, 'app'),
    updatedBy: safeStr(opts.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY),
    updatedAt: serverTimestamp()
  };

  const path = `buckets_attendance/${bucketId}`;
  try {
    const { updatedAt: _u, ...restBody } = payload;
    await restCommitSet('buckets_attendance', bucketId, restBody);
    setLastWrittenHash(`att_${bucketId}`, hash);
    writeCachedBucket(`att_${bucketId}`, data, version);
    if (!opts.skipManifest) {
      await updateManifest({
        bucketVersions: { [`att_${bucketId}`]: version },
        activeYm: { [canon]: `${Number(year)}-${pad2(month)}` },
        lastSource: payload.source
      }, opts);
    }
    return { ok: true, bucketId, entryCount, version };
  } catch (error) {
    throw handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function writeAchievementBucket(line, year, month, achMap, options) {
  const canon = canonicalLine(line);
  const bucketId = toLineMonthId(canon, year, month);
  if (!bucketId) return { ok: false, skipped: true };

  const opts = options || {};
  const { cleaned, entryCount } = cleanAchievementPayload(achMap);
  const hash = quickHash(cleaned);
  if (!opts.force && hash === getLastWrittenHash(`ach_${bucketId}`)) {
    return { ok: true, skipped: true, bucketId, entryCount };
  }

  const version = Number(opts.version || Date.now());
  const payload = {
    line: canon,
    year: Number(year),
    month: Number(month),
    version,
    entryCount,
    OUTPUT: cleaned.OUTPUT,
    WOS: cleaned.WOS,
    DOWNTIME: cleaned.DOWNTIME,
    STATUS: cleaned.STATUS,
    source: safeStr(opts.source || 'app', 40, 'app'),
    updatedBy: safeStr(opts.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY),
    updatedAt: serverTimestamp()
  };
  if (cleaned.WC_PP_META) {
    payload.WC_PP_META = cleaned.WC_PP_META;
  }

  const path = `buckets_achievements/${bucketId}`;
  try {
    const { updatedAt: _u, ...restBody } = payload;
    await restCommitSet('buckets_achievements', bucketId, restBody);
    setLastWrittenHash(`ach_${bucketId}`, hash);
    writeCachedBucket(`ach_${bucketId}`, cleaned, version);
    if (!opts.skipManifest) {
      await updateManifest({
        bucketVersions: { [`ach_${bucketId}`]: version },
        activeYm: { [canon]: `${Number(year)}-${pad2(month)}` },
        lastSource: payload.source
      }, opts);
    }
    return { ok: true, bucketId, entryCount, version };
  } catch (error) {
    throw handleFirestoreError(error, OperationType.WRITE, path);
  }
}

export async function writeMonthBundle(year, month, attendanceByLine, achievementsByLine, options) {
  const ymId = toYmId(year, month);
  if (!ymId) return { ok: false, skipped: true };
  const opts = options || {};

  const attendance = {};
  const achievements = {};
  CANONICAL_LINES.forEach((ln) => {
    if (attendanceByLine && attendanceByLine[ln]) {
      attendance[ln] = cleanAttendanceMap(attendanceByLine[ln]).data;
    }
    if (achievementsByLine && achievementsByLine[ln]) {
      achievements[ln] = cleanAchievementPayload(achievementsByLine[ln]).cleaned;
    }
  });

  const hash = quickHash({ attendance, achievements });
  if (!opts.force && hash === getLastWrittenHash(`bundle_${ymId}`)) {
    return { ok: true, skipped: true, ymId };
  }

  const version = Number(opts.version || Date.now());
  const payload = {
    year: Number(year),
    month: Number(month),
    version,
    attendance,
    achievements,
    source: safeStr(opts.source || 'app', 40, 'app'),
    updatedBy: safeStr(opts.updatedBy || DEFAULT_UPDATED_BY, 80, DEFAULT_UPDATED_BY),
    updatedAt: serverTimestamp()
  };

  const path = `buckets_month_bundle/${ymId}`;
  try {
    const { updatedAt: _u, ...restBody } = payload;
    await restCommitSet('buckets_month_bundle', ymId, restBody);
    setLastWrittenHash(`bundle_${ymId}`, hash);
    writeCachedBucket(`bundle_${ymId}`, { attendance, achievements }, version);
    if (!opts.skipManifest) {
      await updateManifest({
        bucketVersions: { [`bundle_${ymId}`]: version },
        lastSource: payload.source
      }, opts);
    }
    return { ok: true, ymId, version };
  } catch (error) {
    throw handleFirestoreError(error, OperationType.WRITE, path);
  }
}

/* ============================================================================
 * 5. DEBOUNCED NON-BLOCKING BACKGROUND MIRROR WRITES
 * ============================================================================ */
function scheduleDebounced(key, fn, delayMs = 2500) {
  const prev = _writeTimers.get(key);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    _writeTimers.delete(key);
    void Promise.resolve(fn()).catch(() => {});
  }, delayMs);
  _writeTimers.set(key, timer);
}

function readLocalMonthForBackup(prefix, line, year, month) {
  const key = `${prefix}_${canonicalLine(line).replace(/\s+/g, '_')}_${Number(year)}_${pad2(month)}`;
  const parsed = readLocalJson(key);
  if (parsed && typeof parsed === 'object' && parsed.__meta && 'data' in parsed) {
    return parsed.data;
  }
  return parsed && typeof parsed === 'object' ? parsed : null;
}

export function scheduleLineMonthBackup(kind, line, year, month, optionalPayload) {
  const canon = canonicalLine(line);
  const bucketId = toLineMonthId(canon, year, month);
  if (!bucketId) return;
  scheduleDebounced(`${kind}_${bucketId}`, async () => {
    if (kind === 'att') {
      const data = optionalPayload || readLocalMonthForBackup('attendance', canon, year, month);
      if (data) await writeAttendanceBucket(canon, year, month, data, { source: 'app' });
    } else if (kind === 'ach') {
      const data = optionalPayload || readLocalMonthForBackup('achievements', canon, year, month);
      if (data) await writeAchievementBucket(canon, year, month, data, { source: 'app' });
    }
  }, 3000);
}

export function scheduleMasterBackup(recordsList, nikHistoryMap) {
  scheduleDebounced('master_current', async () => {
    if (Array.isArray(recordsList) && recordsList.length > 0) {
      await writeMasterBucket(recordsList, nikHistoryMap || {}, { source: 'app' });
    }
  }, 2500);
}

export function scheduleTargetsBackup(optionalLinesMap) {
  scheduleDebounced('targets_all', async () => {
    const map = optionalLinesMap || readAllLocalTargets();
    if (map && Object.keys(map).length > 0) {
      await writeTargetsBucket(map, { source: 'app' });
    }
  }, 2500);
}

export function scheduleLogsBackup() {
  scheduleDebounced('logs_current', async () => {
    const excl = readAllLocalExclusionsMap();
    const orphans = readAllLocalOrphansMap();
    await writeLogsBucket(excl, orphans, { source: 'app' });
  }, 2500);
}

function readAllLocalTargets() {
  const out = {};
  if (typeof window === 'undefined' || !window.localStorage) return out;
  CANONICAL_LINES.forEach((ln) => {
    const lineId = LINE_ID_MAP[ln];
    const candidates = [
      `target_proses_${ln}`,
      `target_proses_${lineId}`,
      `target_proses_${ln.toLowerCase()}`,
      `target_proses_${lineId.toLowerCase()}`
    ];
    for (const k of candidates) {
      const parsed = readLocalJson(k);
      if (parsed && typeof parsed === 'object' && (parsed.main || parsed.matrix)) {
        out[ln] = {
          main: parsed.main || {},
          matrix: parsed.matrix || {},
          version: Number(parsed.version || 1)
        };
        break;
      }
    }
  });
  return out;
}

function readAllLocalExclusionsMap() {
  const out = {};
  const arr = readLocalJson('persisted_line_exclusions_v1') || readLocalJson('persisted_line_excl') || [];
  if (Array.isArray(arr)) {
    arr.forEach((it) => {
      if (it && it.id) out[String(it.id)] = it;
    });
  } else if (arr && typeof arr === 'object') {
    Object.keys(arr).forEach((k) => {
      out[k] = arr[k];
    });
  }
  return out;
}

function readAllLocalOrphansMap() {
  const out = {};
  const arr = readLocalJson('mp_orphan_alerts_v1') || [];
  if (Array.isArray(arr)) {
    arr.forEach((it) => {
      if (it && it.nik) out[String(it.nik)] = it;
    });
  }
  return out;
}

/* ============================================================================
 * 5B. DIRECT DELTA-MERGE WRITERS (Firebase-primary CRUD — tiny write cost!)
 * ============================================================================ */
export async function applyAttendanceDelta(line, year, month, entries, options) {
  const canon = canonicalLine(line);
  const bucketId = toLineMonthId(canon, year, month);
  if (!bucketId) throw new Error('Line/bulan tidak valid untuk simpan absensi Firebase.');

  const cached = readCachedBucket(`att_${bucketId}`);
  let baseData = cached && cached.data && typeof cached.data === 'object'
    ? JSON.parse(JSON.stringify(cached.data))
    : null;
  if (!baseData) {
    const existing = await fetchAttendanceBucket(canon, year, month, { force: false }).catch(() => null);
    baseData = existing && existing.attendance ? JSON.parse(JSON.stringify(existing.attendance)) : {};
  }

  let changed = 0;
  let deleted = 0;
  (Array.isArray(entries) ? entries : []).forEach((item) => {
    const nik = safeStr(item?.nik, 40);
    const day = Number(item?.day);
    if (!nik || !Number.isInteger(day) || day < 1 || day > 31) return;
    const status = safeStr(item?.status ?? item?.value ?? item?.val, 16);
    if (!status) {
      if (baseData[nik] && String(day) in baseData[nik]) {
        delete baseData[nik][String(day)];
        if (Object.keys(baseData[nik]).length === 0) delete baseData[nik];
        deleted++;
      }
      return;
    }
    if (!baseData[nik]) baseData[nik] = {};
    if (baseData[nik][String(day)] !== status) {
      baseData[nik][String(day)] = status;
      changed++;
    }
  });

  if (changed === 0 && deleted === 0) {
    return { ok: true, status: 'success', upserted: 0, deleted: 0, skipped: true };
  }
  await writeAttendanceBucket(canon, year, month, baseData, {
    source: 'app',
    updatedBy: options?.updatedBy || DEFAULT_UPDATED_BY,
    force: true
  });
  return { ok: true, status: 'success', upserted: changed, deleted };
}

export async function applyAchievementDelta(line, year, month, records, options) {
  const canon = canonicalLine(line);
  const bucketId = toLineMonthId(canon, year, month);
  if (!bucketId) throw new Error('Line/bulan tidak valid untuk simpan achievement Firebase.');

  const cached = readCachedBucket(`ach_${bucketId}`);
  let baseData = cached && cached.data && typeof cached.data === 'object'
    ? JSON.parse(JSON.stringify(cached.data))
    : null;
  if (!baseData) {
    const existing = await fetchAchievementBucket(canon, year, month, { force: false }).catch(() => null);
    baseData = existing && existing.achievements
      ? JSON.parse(JSON.stringify(existing.achievements))
      : { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
  }
  baseData.OUTPUT = baseData.OUTPUT || {};
  baseData.WOS = baseData.WOS || {};
  baseData.DOWNTIME = baseData.DOWNTIME || {};
  baseData.STATUS = baseData.STATUS || {};

  let upserted = 0;
  let deleted = 0;

  const setOrDel = (grid, nik, dStr, val) => {
    if (val === undefined || val === null || val === '') {
      if (grid[nik] && dStr in grid[nik]) {
        delete grid[nik][dStr];
        if (Object.keys(grid[nik]).length === 0) delete grid[nik];
      }
      return;
    }
    if (!grid[nik]) grid[nik] = {};
    grid[nik][dStr] = val;
  };

  (Array.isArray(records) ? records : []).forEach((item) => {
    const nik = safeStr(item?.nik, 40);
    const day = Number(item?.day);
    if (!nik || !Number.isInteger(day) || day < 1 || day > 31) return;
    const dStr = String(day);

    // Handle WIRE COLLECT PP metadata encoded in mode="WCPP:{...}"
    const rawMode = typeof item?.mode === 'string' ? item.mode.trim() : '';
    if (canon === 'WIRE COLLECT' && rawMode.startsWith('WCPP:')) {
      try {
        const parsedMeta = JSON.parse(rawMode.slice(5));
        if (parsedMeta && typeof parsedMeta === 'object') {
          baseData.WC_PP_META = baseData.WC_PP_META || { A: {}, B: {}, SUMMARY: {} };
          const shKey = nik === 'WC_SHIFT_A' ? 'A' : (nik === 'WC_SHIFT_B' ? 'B' : '');
          if (shKey) {
            baseData.WC_PP_META[shKey] = baseData.WC_PP_META[shKey] || {};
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
            if (Object.keys(obj).length > 0) baseData.WC_PP_META[shKey][dStr] = obj;
          }
          if (parsedMeta.p !== undefined || parsedMeta.ct !== undefined || parsedMeta.m !== undefined) {
            baseData.WC_PP_META.SUMMARY = baseData.WC_PP_META.SUMMARY || {};
            const sumObj = baseData.WC_PP_META.SUMMARY[dStr] || {};
            if (parsedMeta.p !== undefined) sumObj.planPpc = Number(parsedMeta.p);
            if (parsedMeta.ct !== undefined) sumObj.ccTarget = Number(parsedMeta.ct);
            if (parsedMeta.m !== undefined && !sumObj.mode) sumObj.mode = String(parsedMeta.m).toUpperCase();
            baseData.WC_PP_META.SUMMARY[dStr] = sumObj;
          }
          upserted++;
        }
      } catch (_e) { /* ignore malformed meta */ }
    }

    const status = safeStr(item?.status, 20).toUpperCase();
    const hasOut = item?.output !== undefined && item?.output !== null && item?.output !== '';
    const hasWos = item?.wos !== undefined && item?.wos !== null && item?.wos !== '';
    const hasDt = item?.downtime !== undefined && item?.downtime !== null && item?.downtime !== '';
    const hasWcMode = rawMode.startsWith('WCPP:');

    if (!status && !hasOut && !hasWos && !hasDt && !hasWcMode) {
      setOrDel(baseData.OUTPUT, nik, dStr, null);
      setOrDel(baseData.WOS, nik, dStr, null);
      setOrDel(baseData.DOWNTIME, nik, dStr, null);
      setOrDel(baseData.STATUS, nik, dStr, null);
      deleted++;
      return;
    }

    if (status === 'LIBUR') {
      setOrDel(baseData.STATUS, nik, dStr, 'LIBUR');
      setOrDel(baseData.OUTPUT, nik, dStr, null);
      setOrDel(baseData.WOS, nik, dStr, null);
      setOrDel(baseData.DOWNTIME, nik, dStr, null);
      upserted++;
      return;
    }

    setOrDel(baseData.STATUS, nik, dStr, status || null);
    setOrDel(baseData.OUTPUT, nik, dStr, hasOut ? Number(item.output) || 0 : null);
    setOrDel(baseData.WOS, nik, dStr, hasWos ? Number(item.wos) || 0 : null);
    setOrDel(baseData.DOWNTIME, nik, dStr, hasDt ? Number(item.downtime) || 0 : null);
    upserted++;
  });

  if (upserted === 0 && deleted === 0) {
    return { ok: true, success: true, upserted: 0, deleted: 0, skipped: true };
  }
  await writeAchievementBucket(canon, year, month, baseData, {
    source: 'app',
    updatedBy: options?.updatedBy || DEFAULT_UPDATED_BY,
    force: true
  });
  return { ok: true, success: true, upserted, deleted };
}

export async function saveSingleLineTarget(line, main, matrix, options) {
  const canon = canonicalLine(line);
  if (!LINE_ID_MAP[canon]) throw new Error(`Line tidak valid untuk target Firebase: ${line}`);
  const existing = await fetchTargetsBucket({ force: false }).catch(() => ({ lines: {} }));
  const nextLines = { ...(existing.lines || {}) };
  const prevVer = Number((nextLines[canon] && nextLines[canon].version) || 0);
  const nextVer = prevVer + 1;
  nextLines[canon] = {
    main: main && typeof main === 'object' ? main : {},
    matrix: matrix && typeof matrix === 'object' ? matrix : {},
    version: nextVer
  };
  await writeTargetsBucket(nextLines, {
    source: 'app',
    updatedBy: options?.updatedBy || DEFAULT_UPDATED_BY,
    force: true
  });
  return { ok: true, line: canon, main: nextLines[canon].main, matrix: nextLines[canon].matrix, version: nextVer };
}

export async function upsertExclusionBucket(line, scope, mpObjOrNik) {
  const canon = canonicalLine(line);
  const isObj = mpObjOrNik && typeof mpObjOrNik === 'object';
  const nik = safeStr(isObj ? mpObjOrNik.nik : mpObjOrNik, 40);
  if (!canon || !nik) return { ok: false, skipped: true };
  const existing = await fetchLogsBucket({ force: false }).catch(() => ({ raw: { exclusions: {}, orphanAlerts: {} } }));
  const nextExcl = { ...((existing.raw && existing.raw.exclusions) || {}) };
  const nextOrphans = { ...((existing.raw && existing.raw.orphanAlerts) || {}) };
  const mods = scope === 'both' ? ['abs', 'ach'] : [scope === 'ach' ? 'ach' : 'abs'];
  const nowIso = new Date().toISOString();
  mods.forEach((mod) => {
    const id = `EXCL_${canon}_${mod}_${nik}`;
    nextExcl[id] = {
      id,
      line: canon,
      mod,
      nik,
      mpId: safeStr((isObj && mpObjOrNik.mpId) || nik, 40),
      name: safeStr((isObj && mpObjOrNik.name) || nik, 120),
      createdAt: nowIso
    };
  });
  await writeLogsBucket(nextExcl, nextOrphans, { source: 'app', force: true });
  return { ok: true, count: mods.length };
}

export async function removeExclusionBucket(line, scope, mpObjOrNik) {
  const canon = canonicalLine(line);
  const isObj = mpObjOrNik && typeof mpObjOrNik === 'object';
  const nik = safeStr(isObj ? mpObjOrNik.nik : mpObjOrNik, 40);
  if (!canon || !nik) return { ok: false, skipped: true };
  const existing = await fetchLogsBucket({ force: false }).catch(() => ({ raw: { exclusions: {}, orphanAlerts: {} } }));
  const nextExcl = { ...((existing.raw && existing.raw.exclusions) || {}) };
  const nextOrphans = { ...((existing.raw && existing.raw.orphanAlerts) || {}) };
  const mods = scope === 'both' ? ['abs', 'ach'] : [scope === 'ach' ? 'ach' : 'abs'];
  const candidates = new Set([nik, nik.replace(/^0+/, '') || '0']);
  if (isObj && Array.isArray(mpObjOrNik.allNiks)) {
    mpObjOrNik.allNiks.forEach((n) => {
      const s = safeStr(n, 40);
      if (s) {
        candidates.add(s);
        candidates.add(s.replace(/^0+/, '') || '0');
      }
    });
  }
  let removed = 0;
  Object.keys(nextExcl).forEach((k) => {
    const it = nextExcl[k];
    if (it && canonicalLine(it.line) === canon && mods.includes(it.mod) && candidates.has(String(it.nik || '').trim())) {
      delete nextExcl[k];
      removed++;
    }
  });
  if (removed > 0) {
    await writeLogsBucket(nextExcl, nextOrphans, { source: 'app', force: true });
  }
  return { ok: true, removed };
}

export async function upsertOrphanAlertBucket(alertObj) {
  const nik = safeStr(alertObj?.nik, 40);
  if (!nik) return { ok: false, skipped: true };
  const existing = await fetchLogsBucket({ force: false }).catch(() => ({ raw: { exclusions: {}, orphanAlerts: {} } }));
  const nextExcl = { ...((existing.raw && existing.raw.exclusions) || {}) };
  const nextOrphans = { ...((existing.raw && existing.raw.orphanAlerts) || {}) };
  nextOrphans[nik] = {
    id: `ORPHAN_${nik}`,
    nik,
    mpId: safeStr(alertObj?.mpId || nik, 40),
    name: safeStr(alertObj?.name || nik, 120),
    removedFromLine: canonicalLine(alertObj?.removedFromLine) || '',
    section: safeStr(alertObj?.section || '-', 80),
    shift: safeStr(alertObj?.shift || 'Shift A', 32),
    createdAt: new Date().toISOString()
  };
  await writeLogsBucket(nextExcl, nextOrphans, { source: 'app', force: true });
  return { ok: true, id: `ORPHAN_${nik}` };
}

export async function resolveOrphanAlertBucket(nik) {
  const cleanNik = safeStr(nik, 40);
  if (!cleanNik) return { ok: false, skipped: true };
  const existing = await fetchLogsBucket({ force: false }).catch(() => ({ raw: { exclusions: {}, orphanAlerts: {} } }));
  const nextExcl = { ...((existing.raw && existing.raw.exclusions) || {}) };
  const nextOrphans = { ...((existing.raw && existing.raw.orphanAlerts) || {}) };
  if (cleanNik in nextOrphans) {
    delete nextOrphans[cleanNik];
    await writeLogsBucket(nextExcl, nextOrphans, { source: 'app', force: true });
  }
  return { ok: true, nik: cleanNik };
}

/* ============================================================================
 * 6. ONE-READ SMART REFRESH & FULL BACKUP FROM BEST LIVE SOURCE
 * ============================================================================ */
export async function refreshFromManifest(options) {
  const opts = options || {};
  const manifest = await fetchManifest({ force: Boolean(opts.force) });
  if (!manifest) return { ok: false, notFound: true, readsUsed: 1 };
  let readsUsed = 1;
  const refreshed = [];

  if (opts.includeMaster !== false) {
    const cachedMaster = readCachedBucket('master_current');
    if (!cachedMaster || Number(manifest.masterVersion || 0) > Number(cachedMaster.version || 0)) {
      await fetchMasterBucket({ force: false, expectedVersion: manifest.masterVersion });
      readsUsed++;
      refreshed.push('master');
    }
  }

  if (opts.includeTargets !== false) {
    const cachedTargets = readCachedBucket('targets_all');
    if (!cachedTargets || Number(manifest.targetsVersion || 0) > Number(cachedTargets.version || 0)) {
      await fetchTargetsBucket({ force: false, expectedVersion: manifest.targetsVersion });
      readsUsed++;
      refreshed.push('targets');
    }
  }

  if (opts.includeLogs !== false) {
    const cachedLogs = readCachedBucket('logs_current');
    if (!cachedLogs || Number(manifest.logsVersion || 0) > Number(cachedLogs.version || 0)) {
      await fetchLogsBucket({ force: false, expectedVersion: manifest.logsVersion });
      readsUsed++;
      refreshed.push('logs');
    }
  }

  const ym = opts.year && opts.month ? { year: Number(opts.year), month: Number(opts.month) } : null;
  if (ym) {
    const ymId = toYmId(ym.year, ym.month);
    const bv = manifest.bucketVersions || {};
    const bundleVer = Number(bv[`bundle_${ymId}`] || 0);
    const cachedBundle = readCachedBucket(`bundle_${ymId}`);
    if (bundleVer > 0 && (!cachedBundle || bundleVer > Number(cachedBundle.version || 0))) {
      await fetchMonthBundle(ym.year, ym.month, { force: false, expectedVersion: bundleVer });
      readsUsed++;
      refreshed.push(`bundle_${ymId}`);
    }
    // Check if any single line bucket was edited AFTER the last month bundle
    const effectiveBundleVer = bundleVer || Number((cachedBundle && cachedBundle.version) || 0);
    for (const ln of CANONICAL_LINES) {
      const bktId = toLineMonthId(ln, ym.year, ym.month);
      if (!bktId) continue;
      const attVer = Number(bv[`att_${bktId}`] || 0);
      const localAtt = readCachedBucket(`att_${bktId}`);
      if (attVer > effectiveBundleVer && (!localAtt || attVer > Number(localAtt.version || 0))) {
        await fetchAttendanceBucket(ln, ym.year, ym.month, { force: false, expectedVersion: attVer });
        readsUsed++;
        refreshed.push(`att_${bktId}`);
      }
      const achVer = Number(bv[`ach_${bktId}`] || 0);
      const localAch = readCachedBucket(`ach_${bktId}`);
      if (achVer > effectiveBundleVer && (!localAch || achVer > Number(localAch.version || 0))) {
        await fetchAchievementBucket(ln, ym.year, ym.month, { force: false, expectedVersion: achVer });
        readsUsed++;
        refreshed.push(`ach_${bktId}`);
      }
    }
  }

  return { ok: true, readsUsed, refreshed, manifest };
}

function getProxyBasePrefix() {
  if (typeof window === 'undefined' || !window.location || !window.location.pathname) return '';
  const m = window.location.pathname.match(/^(.*?)\/(?:adm|abs|ach)\//);
  return m ? m[1] : '';
}

async function fetchGsheetJson(target, params) {
  const usp = new URLSearchParams({ ...(params || {}), _cb: String(Date.now()) });
  const cfg = (typeof window !== 'undefined' && window.MONITORING_CONFIG) || {};
  const rawUrl = target === 'ach'
    ? (cfg.achievementScriptUrl || (typeof window !== 'undefined' ? window.GSHEET_ACHIEVEMENT_URL : ''))
    : (cfg.absensiScriptUrl || cfg.masterScriptUrl || (typeof window !== 'undefined' ? window.GSHEET_MASTER_MP_URL : ''));

  const proxyPrefix = getSafeProxyPrefix();
  if (proxyPrefix !== null) {
    try {
      const proxyRes = await fetchWithAbort(`${proxyPrefix}/api/gsheet-proxy?target=${encodeURIComponent(target)}&${usp.toString()}`, {
        method: 'GET',
        cache: 'no-store'
      }, 15000);
      if (proxyRes.ok) {
        const txt = await proxyRes.text();
        if (txt && !txt.trimStart().startsWith('<')) {
          return JSON.parse(txt.replace(/^\uFEFF/, ''));
        }
      }
    } catch (_e) { /* fall through to direct HTTPS */ }
  }

  if (!rawUrl) return null;
  const u = new URL(rawUrl);
  usp.forEach((v, k) => u.searchParams.set(k, v));
  const res = await fetch(u.toString(), { method: 'GET', cache: 'no-store' });
  if (!res.ok) return null;
  const txt = await res.text();
  if (!txt || txt.trimStart().startsWith('<')) return null;
  return JSON.parse(txt.replace(/^\uFEFF/, ''));
}

export async function backupFullDatasetFromBestSource(options) {
  const opts = options || {};
  const onProgress = typeof opts.onProgress === 'function' ? opts.onProgress : () => {};
  const now = new Date();
  const prevMonthDate = new Date(now.getFullYear(), now.getMonth() - 1, 1);
  const months = Array.isArray(opts.months) && opts.months.length > 0
    ? opts.months
    : [
        { year: prevMonthDate.getFullYear(), month: prevMonthDate.getMonth() + 1 },
        { year: now.getFullYear(), month: now.getMonth() + 1 }
      ];

  const version = Date.now();
  const forceWrite = Boolean(opts.force);
  const bucketVersions = {};
  const activeYm = {};
  let masterCount = 0;
  let changedDocs = 0;
  let masterChanged = false;
  let targetsChanged = false;
  let logsChanged = false;

  // 1. Master MP
  onProgress({ phase: 'master', label: 'Menarik Master Manpower...' });
  const masterJson = await fetchGsheetJson('master', { action: 'getManpower' });
  const masterArr = Array.isArray(masterJson)
    ? masterJson
    : ((masterJson && (masterJson.data || masterJson.manpower || masterJson.master)) || []);
  if (masterArr.length > 0) {
    const resM = await writeMasterBucket(masterArr, {}, {
      source: 'gsheets',
      version,
      force: forceWrite,
      skipManifest: true,
      updatedBy: 'Portal Backup Firebase'
    });
    masterCount = resM.count || masterArr.length;
    if (!resM.skipped) { masterChanged = true; changedDocs++; }
  }

  // 2. Targets & Logs from local cache (skip unchanged writes to save write units!)
  const localTargets = readAllLocalTargets();
  if (Object.keys(localTargets).length > 0) {
    const resT = await writeTargetsBucket(localTargets, {
      source: 'app',
      version,
      force: forceWrite,
      skipManifest: true,
      updatedBy: 'Portal Backup Firebase'
    });
    if (!resT.skipped) { targetsChanged = true; changedDocs++; }
  }
  const localExcl = readAllLocalExclusionsMap();
  const localOrphans = readAllLocalOrphansMap();
  if (Object.keys(localExcl).length > 0 || Object.keys(localOrphans).length > 0) {
    const resL = await writeLogsBucket(localExcl, localOrphans, {
      source: 'app',
      version,
      force: forceWrite,
      skipManifest: true,
      updatedBy: 'Portal Backup Firebase'
    });
    if (!resL.skipped) { logsChanged = true; changedDocs++; }
  }

  // 3. Monthly Attendance & Achievements across all 8 lines
  const totalSteps = months.length * CANONICAL_LINES.length;
  let step = 0;
  for (const ym of months) {
    const y = Number(ym.year);
    const m = Number(ym.month);
    const ymId = toYmId(y, m);
    const bundleAtt = {};
    const bundleAch = {};
    let monthChanged = false;

    for (const ln of CANONICAL_LINES) {
      step++;
      onProgress({
        phase: 'line',
        step,
        totalSteps,
        line: ln,
        year: y,
        month: m,
        label: `Backup ${ln} (${y}-${pad2(m)})...`
      });

      const [attJson, achJson] = await Promise.all([
        fetchGsheetJson('abs', { action: 'getAttendance', line: ln, year: String(y), month: String(m) }).catch(() => null),
        fetchGsheetJson('ach', { action: 'getAchievements', line: ln, year: String(y), month: String(m) }).catch(() => null)
      ]);

      const commonApi = typeof window !== 'undefined' ? window.MonitoringCommon : null;
      const gsheetAtt = parseGsheetAttendancePayload(attJson, y, m);
      const localAtt = (commonApi && typeof commonApi.loadMonthStore === 'function')
        ? (commonApi.loadMonthStore('attendance', ln, y, m, () => ({})) || {})
        : {};
      const attData = { ...gsheetAtt };
      Object.keys(localAtt).forEach((nik) => {
        const lRow = localAtt[nik];
        if (!lRow || typeof lRow !== 'object') return;
        attData[nik] = { ...(attData[nik] || {}), ...lRow };
      });

      const gsheetAch = (achJson && achJson.achievements) || { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
      const localAch = (commonApi && typeof commonApi.loadMonthStore === 'function')
        ? (commonApi.loadMonthStore('achievements', ln, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} })) || {})
        : {};
      const mergeAchGrid = (baseGrid, overGrid) => {
        const out = {};
        [baseGrid, overGrid].forEach((grid) => {
          if (!grid || typeof grid !== 'object') return;
          Object.keys(grid).forEach((nik) => {
            const row = grid[nik];
            if (!row || typeof row !== 'object') return;
            if (!out[nik]) out[nik] = {};
            Object.keys(row).forEach((dk) => {
              const v = row[dk];
              if (v !== undefined && v !== null && v !== '') out[nik][dk] = v;
            });
          });
        });
        return out;
      };
      const achData = {
        OUTPUT: mergeAchGrid(gsheetAch.OUTPUT, localAch.OUTPUT),
        WOS: mergeAchGrid(gsheetAch.WOS, localAch.WOS),
        DOWNTIME: mergeAchGrid(gsheetAch.DOWNTIME, localAch.DOWNTIME),
        STATUS: mergeAchGrid(gsheetAch.STATUS, localAch.STATUS)
      };

      if (ln === 'WIRE COLLECT') {
        const localWcMeta = (commonApi && typeof commonApi.loadMonthStore === 'function')
          ? (commonApi.loadMonthStore('wc_pp_meta', ln, y, m, () => ({ A: {}, B: {}, SUMMARY: {} })) || {})
          : {};
        const mergedWcMeta = {
          A: { ...((gsheetAch.WC_PP_META && gsheetAch.WC_PP_META.A) || {}), ...((localAch.WC_PP_META && localAch.WC_PP_META.A) || {}), ...(localWcMeta.A || {}) },
          B: { ...((gsheetAch.WC_PP_META && gsheetAch.WC_PP_META.B) || {}), ...((localAch.WC_PP_META && localAch.WC_PP_META.B) || {}), ...(localWcMeta.B || {}) },
          SUMMARY: { ...((gsheetAch.WC_PP_META && gsheetAch.WC_PP_META.SUMMARY) || {}), ...((localAch.WC_PP_META && localAch.WC_PP_META.SUMMARY) || {}), ...(localWcMeta.SUMMARY || {}) }
        };
        if (Object.keys(mergedWcMeta.A).length > 0 || Object.keys(mergedWcMeta.B).length > 0 || Object.keys(mergedWcMeta.SUMMARY).length > 0) {
          achData.WC_PP_META = mergedWcMeta;
        }
      }

      const lineMonthId = toLineMonthId(ln, y, m);

      // Guard: never overwrite existing non-empty Firestore achievements (e.g. app-only WIRE COLLECT PP data) with empty GSheets data
      const achHasEntries = cleanAchievementPayload(achData).entryCount > 0;
      let finalAchData = achData;
      if (!achHasEntries) {
        const existingAch = await fetchAchievementBucket(ln, y, m, { force: false }).catch(() => null);
        if (existingAch && existingAch.ok && existingAch.achievements && cleanAchievementPayload(existingAch.achievements).entryCount > 0) {
          finalAchData = existingAch.achievements;
        }
      }

      const resAtt = await writeAttendanceBucket(ln, y, m, attData, {
        source: 'gsheets',
        version,
        force: forceWrite,
        skipManifest: true,
        updatedBy: 'Portal Backup Firebase'
      });
      if (!resAtt.skipped) {
        bucketVersions[`att_${lineMonthId}`] = version;
        monthChanged = true;
        changedDocs++;
      }

      const resAch = await writeAchievementBucket(ln, y, m, finalAchData, {
        source: achHasEntries && Object.keys(localAch.OUTPUT || {}).length > 0 ? 'app' : 'gsheets',
        version,
        force: forceWrite,
        skipManifest: true,
        updatedBy: 'Portal Backup Firebase'
      });
      if (!resAch.skipped) {
        bucketVersions[`ach_${lineMonthId}`] = version;
        monthChanged = true;
        changedDocs++;
      }

      bundleAtt[ln] = attData;
      bundleAch[ln] = finalAchData;

      if (Object.keys(attData).length > 0 || Object.keys(finalAchData.OUTPUT || {}).length > 0 || Boolean(finalAchData.WC_PP_META)) {
        activeYm[ln] = `${y}-${pad2(m)}`;
      }
    }

    if (monthChanged || forceWrite) {
      const resB = await writeMonthBundle(y, m, bundleAtt, bundleAch, {
        source: 'gsheets',
        version,
        force: forceWrite,
        skipManifest: true,
        updatedBy: 'Portal Backup Firebase'
      });
      if (!resB.skipped) {
        bucketVersions[`bundle_${ymId}`] = version;
        changedDocs++;
      }
    }
  }

  if (changedDocs > 0 || forceWrite) {
    await updateManifest({
      masterVersion: masterChanged ? version : undefined,
      targetsVersion: targetsChanged ? version : undefined,
      logsVersion: logsChanged ? version : undefined,
      bucketVersions,
      activeYm,
      lastSource: 'gsheets'
    }, { updatedBy: 'Portal Backup Firebase' });
  }

  onProgress({ phase: 'done', masterCount, months, changedDocs });
  return { ok: true, masterCount, months, version, changedDocs, skippedAll: changedDocs === 0 };
}

export async function migrateMpLineTransfersInFirestore(transfers, options) {
  const opts = options || {};
  const list = Array.isArray(transfers) ? transfers : [];
  const normKey = (s) => String(s || '').trim().toUpperCase().replace(/[^A-Z0-9]/g, '').replace(/^0+/, '');
  const cleanTransfers = list.map((t) => {
    const fromLine = canonicalLine(t && t.fromLine);
    const toLine = canonicalLine(t && t.toLine);
    if (!fromLine || !toLine || fromLine === toLine) return null;
    const rawNiks = Array.isArray(t.allNiks) && t.allNiks.length > 0 ? t.allNiks : [t.nik];
    if (t.nik && !rawNiks.includes(t.nik)) rawNiks.push(t.nik);
    if (t.oldNik && !rawNiks.includes(t.oldNik)) rawNiks.push(t.oldNik);
    const nikSet = new Set();
    const normSet = new Set();
    rawNiks.forEach((n) => {
      const s = String(n || '').trim();
      if (!s || s === 'WC_SHIFT_A' || s === 'WC_SHIFT_B') return;
      nikSet.add(s);
      const nk = normKey(s);
      if (nk) normSet.add(nk);
    });
    if (nikSet.size === 0) return null;
    return {
      nik: String(t.nik || '').trim(),
      name: String(t.name || '').trim(),
      fromLine,
      toLine,
      nikSet,
      normSet
    };
  }).filter(Boolean);

  if (cleanTransfers.length === 0) {
    return { ok: true, movedAttendanceDays: 0, movedAchievementDays: 0, touchedMonths: [], touchedBuckets: 0 };
  }

  const manifest = await fetchManifest({ force: false }).catch(() => null);
  const bv = (manifest && manifest.bucketVersions) || {};
  const affectedFromLines = new Set(cleanTransfers.map((t) => t.fromLine));

  // Discover all YYYY_MM months present in Firestore for any source line
  const monthSet = new Set();
  Object.keys(bv).forEach((k) => {
    const bm = k.match(/^bundle_(\d{4})_(\d{2})$/);
    if (bm) {
      monthSet.add(`${bm[1]}_${bm[2]}`);
      return;
    }
    const lm = k.match(/^(?:att|ach)_([A-Z_]+)_(\d{4})_(\d{2})$/);
    if (lm) {
      const ln = canonicalLine(lm[1].replace(/_/g, ' '));
      if (affectedFromLines.has(ln)) {
        monthSet.add(`${lm[2]}_${lm[3]}`);
      }
    }
  });

  const months = Array.from(monthSet).sort();
  if (months.length === 0) {
    return { ok: true, movedAttendanceDays: 0, movedAchievementDays: 0, touchedMonths: [], touchedBuckets: 0 };
  }

  const version = Number(opts.version || Date.now());
  const source = safeStr(opts.source || 'mp_transfer', 40, 'mp_transfer');
  const updatedBy = safeStr(opts.updatedBy || 'Distribusi MP Transfer', 80, 'Distribusi MP Transfer');
  const manifestPatchBuckets = {};
  const activeYmPatch = {};
  let totalAttMoved = 0;
  let totalAchMoved = 0;
  let touchedBuckets = 0;
  const touchedMonths = [];

  const matchesTransferNik = (candidate, tr) => {
    const s = String(candidate || '').trim();
    if (!s || s === 'WC_SHIFT_A' || s === 'WC_SHIFT_B') return false;
    if (tr.nikSet.has(s)) return true;
    const nk = normKey(s);
    return Boolean(nk && tr.normSet.has(nk));
  };

  for (const ymId of months) {
    const [yStr, mStr] = ymId.split('_');
    const year = Number(yStr);
    const month = Number(mStr);
    const bundleVer = Number(bv[`bundle_${ymId}`] || 0);
    const bundleRes = await fetchMonthBundle(year, month, { force: false, expectedVersion: bundleVer }).catch(() => null);
    const attendanceByLine = {};
    const achievementsByLine = {};
    if (bundleRes && bundleRes.ok) {
      Object.keys(bundleRes.attendance || {}).forEach((ln) => {
        attendanceByLine[ln] = JSON.parse(JSON.stringify(bundleRes.attendance[ln] || {}));
      });
      Object.keys(bundleRes.achievements || {}).forEach((ln) => {
        achievementsByLine[ln] = JSON.parse(JSON.stringify(bundleRes.achievements[ln] || {}));
      });
    }

    // Load newer individual line buckets if edited after the last bundle
    const linesToInspect = new Set();
    cleanTransfers.forEach((tr) => {
      linesToInspect.add(tr.fromLine);
      linesToInspect.add(tr.toLine);
    });
    for (const ln of linesToInspect) {
      const lid = toLineMonthId(ln, year, month);
      if (!lid) continue;
      const attVer = Number(bv[`att_${lid}`] || 0);
      if (!attendanceByLine[ln] || attVer > bundleVer) {
        const aRes = await fetchAttendanceBucket(ln, year, month, { force: false, expectedVersion: attVer }).catch(() => null);
        if (aRes && aRes.ok && aRes.attendance && typeof aRes.attendance === 'object') {
          attendanceByLine[ln] = JSON.parse(JSON.stringify(aRes.attendance));
        }
      }
      const achVer = Number(bv[`ach_${lid}`] || 0);
      if (!achievementsByLine[ln] || achVer > bundleVer) {
        const cRes = await fetchAchievementBucket(ln, year, month, { force: false, expectedVersion: achVer }).catch(() => null);
        if (cRes && cRes.ok && cRes.achievements && typeof cRes.achievements === 'object') {
          achievementsByLine[ln] = JSON.parse(JSON.stringify(cRes.achievements));
        }
      }
    }

    const changedAttLines = new Set();
    const changedAchLines = new Set();
    let monthMovedAtt = 0;
    let monthMovedAch = 0;

    for (const tr of cleanTransfers) {
      // 1. Attendance
      const srcAtt = attendanceByLine[tr.fromLine];
      if (srcAtt && typeof srcAtt === 'object') {
        Object.keys(srcAtt).forEach((nikKey) => {
          if (!matchesTransferNik(nikKey, tr)) return;
          const srcDays = srcAtt[nikKey];
          if (!srcDays || typeof srcDays !== 'object') return;
          if (!attendanceByLine[tr.toLine] || typeof attendanceByLine[tr.toLine] !== 'object') {
            attendanceByLine[tr.toLine] = {};
          }
          const dstAtt = attendanceByLine[tr.toLine];
          if (!dstAtt[nikKey] || typeof dstAtt[nikKey] !== 'object') {
            dstAtt[nikKey] = {};
          }
          Object.keys(srcDays).forEach((dayKey) => {
            if (dstAtt[nikKey][dayKey] === undefined || dstAtt[nikKey][dayKey] === '' || dstAtt[nikKey][dayKey] === null) {
              dstAtt[nikKey][dayKey] = srcDays[dayKey];
              monthMovedAtt++;
            }
          });
          delete srcAtt[nikKey];
          changedAttLines.add(tr.fromLine);
          changedAttLines.add(tr.toLine);
        });
      }

      // 2. Achievements (OUTPUT, WOS, DOWNTIME, STATUS)
      const srcAch = achievementsByLine[tr.fromLine];
      if (srcAch && typeof srcAch === 'object' && tr.toLine !== 'WIRE COLLECT') {
        const metrics = ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'];
        if (!achievementsByLine[tr.toLine] || typeof achievementsByLine[tr.toLine] !== 'object') {
          achievementsByLine[tr.toLine] = { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
        }
        const dstAch = achievementsByLine[tr.toLine];
        metrics.forEach((metric) => {
          const srcM = srcAch[metric];
          if (!srcM || typeof srcM !== 'object') return;
          if (!dstAch[metric] || typeof dstAch[metric] !== 'object') dstAch[metric] = {};
          Object.keys(srcM).forEach((nikKey) => {
            if (!matchesTransferNik(nikKey, tr)) return;
            const srcDays = srcM[nikKey];
            if (!srcDays || typeof srcDays !== 'object') return;
            if (!dstAch[metric][nikKey] || typeof dstAch[metric][nikKey] !== 'object') {
              dstAch[metric][nikKey] = {};
            }
            Object.keys(srcDays).forEach((dayKey) => {
              if (dstAch[metric][nikKey][dayKey] === undefined || dstAch[metric][nikKey][dayKey] === '' || dstAch[metric][nikKey][dayKey] === null) {
                dstAch[metric][nikKey][dayKey] = srcDays[dayKey];
                if (metric === 'OUTPUT') monthMovedAch++;
              }
            });
            delete srcM[nikKey];
            changedAchLines.add(tr.fromLine);
            changedAchLines.add(tr.toLine);
          });
        });
      }
    }

    if (changedAttLines.size === 0 && changedAchLines.size === 0) continue;

    touchedMonths.push(ymId);
    totalAttMoved += monthMovedAtt;
    totalAchMoved += monthMovedAch;

    for (const ln of changedAttLines) {
      const lid = toLineMonthId(ln, year, month);
      await writeAttendanceBucket(ln, year, month, attendanceByLine[ln] || {}, {
        version,
        source,
        updatedBy,
        force: true,
        skipManifest: true
      });
      manifestPatchBuckets[`att_${lid}`] = version;
      if (!activeYmPatch[ln] || `${year}-${pad2(month)}` > activeYmPatch[ln]) {
        activeYmPatch[ln] = `${year}-${pad2(month)}`;
      }
      touchedBuckets++;
    }

    for (const ln of changedAchLines) {
      const lid = toLineMonthId(ln, year, month);
      await writeAchievementBucket(ln, year, month, achievementsByLine[ln] || { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }, {
        version,
        source,
        updatedBy,
        force: true,
        skipManifest: true
      });
      manifestPatchBuckets[`ach_${lid}`] = version;
      if (!activeYmPatch[ln] || `${year}-${pad2(month)}` > activeYmPatch[ln]) {
        activeYmPatch[ln] = `${year}-${pad2(month)}`;
      }
      touchedBuckets++;
    }

    await writeMonthBundle(year, month, attendanceByLine, achievementsByLine, {
      version,
      source,
      updatedBy,
      force: true,
      skipManifest: true
    });
    manifestPatchBuckets[`bundle_${ymId}`] = version;
    touchedBuckets++;
  }

  if (Object.keys(manifestPatchBuckets).length > 0) {
    await updateManifest({
      bucketVersions: manifestPatchBuckets,
      activeYm: activeYmPatch,
      lastSource: source
    }, { updatedBy });
  }

  return {
    ok: true,
    movedAttendanceDays: totalAttMoved,
    movedAchievementDays: totalAchMoved,
    touchedMonths,
    touchedBuckets,
    version
  };
}

export const FirebaseBucketSync = {
  CANONICAL_LINES,
  isQuotaCooldownActive,
  testConnection,
  fetchManifest,
  fetchMasterBucket,
  fetchTargetsBucket,
  fetchLogsBucket,
  fetchAttendanceBucket,
  fetchAchievementBucket,
  fetchMonthBundle,
  updateManifest,
  writeMasterBucket,
  writeTargetsBucket,
  writeLogsBucket,
  writeAttendanceBucket,
  writeAchievementBucket,
  writeMonthBundle,
  applyAttendanceDelta,
  applyAchievementDelta,
  saveSingleLineTarget,
  upsertExclusionBucket,
  removeExclusionBucket,
  upsertOrphanAlertBucket,
  resolveOrphanAlertBucket,
  scheduleLineMonthBackup,
  scheduleMasterBackup,
  scheduleTargetsBackup,
  scheduleLogsBackup,
  refreshFromManifest,
  backupFullDatasetFromBestSource,
  migrateMpLineTransfersInFirestore
};

if (typeof window !== 'undefined') {
  window.FirebaseBucketSync = FirebaseBucketSync;
}

export default FirebaseBucketSync;
