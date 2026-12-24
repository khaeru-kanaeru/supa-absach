(function (global) {
  'use strict';

  /* ================= BASE PATH & ENVIRONMENT DETECTION ================= */
  const APP_BASE_PATH = (function detectBasePath() {
    try {
      const cs = document.currentScript;
      if (cs && cs.src) {
        const p = new URL(cs.src, window.location.href).pathname;
        const m = p.match(/^(.*)\/assets\/js\/common\.js(?:$|\?)/i);
        if (m) return m[1] === '/' ? '' : m[1].replace(/\/+$/, '');
      }
    } catch (_e) { /* ignore */ }
    try {
      const p = window.location.pathname || '/';
      const sub = p.match(/^(.*?)\/(?:abs|ach|adm)\/[^/]*$/i);
      if (sub) return sub[1] === '/' ? '' : sub[1].replace(/\/+$/, '');
      const rootFile = p.match(/^(.*?)\/(?:index\.html|line\.html)?$/i);
      if (rootFile && rootFile[1] && rootFile[1] !== '/') return rootFile[1].replace(/\/+$/, '');
    } catch (_e) { /* ignore */ }
    return '';
  })();

  function appUrl(relPath) {
    const clean = String(relPath || '').replace(/^\/+/, '');
    if (!clean) return APP_BASE_PATH ? `${APP_BASE_PATH}/` : '/';
    return APP_BASE_PATH ? `${APP_BASE_PATH}/${clean}` : `/${clean}`;
  }

  function isStaticHosting() {
    try {
      const proto = String(window.location.protocol || '').toLowerCase();
      const host = String(window.location.hostname || '').toLowerCase();
      if (proto === 'file:' || proto === 'blob:') return true;
      if (/(\.github\.io|\.netlify\.app|\.vercel\.app|\.pages\.dev|\.gitlab\.io|\.bitbucket\.io)$/i.test(host)) {
        return true;
      }
    } catch (_e) { /* ignore */ }
    return false;
  }

  let _apiBackendAvailable = !isStaticHosting();

  function hasApiBackend() {
    return _apiBackendAvailable && !isStaticHosting();
  }

  function isEmbeddedChild() {
    try {
      return new URLSearchParams(window.location.search || '').get('embedded') === '1';
    } catch (_e) {
      return false;
    }
  }

  function isSameOriginParent() {
    try {
      return Boolean(window.parent && window.parent !== window && typeof window.parent.location.href === 'string');
    } catch (_e) {
      return false;
    }
  }

  /* ================= PERSISTENT LOCALSTORAGE CACHE (24H TTL + MEMORY FALLBACK) ================= */
  const _memStorage = new Map();
  let _persistentStorageRef = null;
  let _persistentStorageChecked = false;
  const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours
  const PENDING_SYNC_QUEUE_KEY = 'pending_sync_queue';

  function isMonitoringStorageKey(k) {
    return /^(?:master_mp_pool_global|line_mp_|attendance_|achievements_|target_proses_|gsheet_active_month_|pending_sync_queue|persisted_line_excl|mp_|cc_sel_|resume_|__mon_)/.test(String(k || ''));
  }

  function getSafePersistentStorage() {
    if (_persistentStorageChecked) {
      return _persistentStorageRef;
    }
    _persistentStorageChecked = true;
    try {
      const ls = window.localStorage;
      if (ls && typeof ls.getItem === 'function' && typeof ls.setItem === 'function') {
        const probe = '__mon_ls_probe__';
        ls.setItem(probe, '1');
        ls.removeItem(probe);
        _persistentStorageRef = ls;
      }
    } catch (_e) {
      _persistentStorageRef = null;
    }
    return _persistentStorageRef;
  }

  function pruneExpiredCacheEntries(ls) {
    if (!ls || typeof ls.length !== 'number') return;
    const now = Date.now();
    const toRemove = [];
    try {
      for (let i = 0; i < ls.length; i++) {
        const k = ls.key(i);
        if (!k || k === PENDING_SYNC_QUEUE_KEY || !isMonitoringStorageKey(k)) continue;
        const raw = ls.getItem(k);
        if (!raw || raw[0] !== '{') continue;
        try {
          const parsed = JSON.parse(raw);
          const meta = parsed && (parsed.__meta || parsed.__ttlMeta);
          if (meta && meta.expiresAt && Number(meta.expiresAt) < now) {
            toRemove.push(k);
          }
        } catch (_e) { /* ignore non-envelope */ }
      }
      toRemove.forEach((k) => {
        try { ls.removeItem(k); } catch (_e) { /* ignore */ }
        _memStorage.delete(k);
      });
    } catch (_e) { /* ignore */ }
  }

  function safeGetItem(key) {
    const k = String(key);
    try {
      const ls = getSafePersistentStorage();
      if (ls) {
        const v = ls.getItem(k);
        if (v !== null) {
          _memStorage.set(k, v);
          return v;
        }
      }
    } catch (_e) { /* ignore blocked storage */ }
    return _memStorage.has(k) ? _memStorage.get(k) : null;
  }

  function safeSetItem(key, val) {
    const k = String(key);
    const s = String(val);
    _memStorage.set(k, s);
    try {
      const ls = getSafePersistentStorage();
      if (ls) {
        try {
          ls.setItem(k, s);
        } catch (_quotaErr) {
          // Evict expired cache entries once and retry write safely
          pruneExpiredCacheEntries(ls);
          try { ls.setItem(k, s); } catch (_retryErr) { /* fallback to _memStorage */ }
        }
      }
    } catch (_e) { /* fallback to _memStorage */ }
  }

  function safeRemoveItem(key) {
    const k = String(key);
    _memStorage.delete(k);
    try {
      const ls = getSafePersistentStorage();
      if (ls) ls.removeItem(k);
    } catch (_e) { /* ignore */ }
  }

  function safeListKeys() {
    const keys = new Set(_memStorage.keys());
    try {
      const ls = getSafePersistentStorage();
      if (ls) {
        for (let i = 0; i < ls.length; i++) {
          const k = ls.key(i);
          if (k) keys.add(k);
        }
      }
    } catch (_e) { /* ignore */ }
    return Array.from(keys);
  }

  function safeAddStorageListener(handler) {
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function' || typeof handler !== 'function') return;
    try {
      window.addEventListener('storage', (e) => {
        try {
          if (e && e.storageArea === window.localStorage && e.key) {
            if (typeof e.newValue === 'string') {
              _memStorage.set(e.key, e.newValue);
            } else {
              _memStorage.delete(e.key);
            }
            handler(e);
          }
        } catch (_err) { /* ignore */ }
      });
    } catch (_e) { /* ignore */ }
  }

  function fnv1aHash(str) {
    let h = 2166136261;
    const s = String(str || '');
    for (let i = 0; i < s.length; i++) {
      h ^= s.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    return (h >>> 0).toString(36);
  }


  const MONTH_LABELS = [
    'Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni',
    'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'
  ];

  const MONTH_SHORT = [
    'Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun',
    'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'
  ];

  const TENURE_BUCKETS = [
    { key: 'lt1m', label: '< 1 Bulan', defaultPct: 70 },
    { key: '1_3m', label: '1 - 3 Bulan', defaultPct: 80 },
    { key: '4_6m', label: '4 - 6 Bulan', defaultPct: 90 },
    { key: '6_12m', label: '6 - 12 Bulan', defaultPct: 95 },
    { key: 'gt1y', label: '> 1 Tahun', defaultPct: 100 }
  ];

  const ICONS = {
    search: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="11" cy="11" r="8"/><path d="m21 21-4.3-4.3"/></svg>',
    calendar: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="4" rx="2"/><path d="M16 2v4"/><path d="M8 2v4"/><path d="M3 10h18"/></svg>',
    close: '<svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M18 6 6 18"/><path d="m6 6 12 12"/></svg>',
    chevronLeft: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m15 18-6-6 6-6"/></svg>',
    chevronRight: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m9 18 6-6-6-6"/></svg>',
    today: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="10"/><circle cx="12" cy="12" r="3"/></svg>',
    excel: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M14.5 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7.5L14.5 2z"/><polyline points="14 2 14 8 20 8"/><path d="m8 13 4 4"/><path d="m12 13-4 4"/></svg>',
    users: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>',
    edit: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>',
    plus: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="M12 5v14"/></svg>',
    home: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="m3 9 9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z"/><polyline points="9 22 9 12 15 12 15 22"/></svg>',
    refresh: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8"/><path d="M21 3v5h-5"/></svg>',
    trash: '<svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/></svg>',
    save: '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M19 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11l5 5v11a2 2 0 0 1-2 2z"/><polyline points="17 21 17 13 7 13 7 21"/><polyline points="7 3 7 8 15 8"/></svg>'
  };

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toISODate(date) {
    const d = date instanceof Date ? date : new Date(date);
    if (isNaN(d.getTime())) return '';
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function formatDisplayDate(isoOrDate) {
    if (!isoOrDate) return '-';
    const d = parseFlexibleDate(isoOrDate);
    if (!d) return String(isoOrDate);
    return `${pad2(d.getDate())} ${MONTH_SHORT[d.getMonth()]} ${d.getFullYear()}`;
  }

  const MONTH_NAME_MAP = {
    jan: 0, januari: 0, january: 0,
    feb: 1, februari: 1, february: 1,
    mar: 2, maret: 2, march: 2,
    apr: 3, april: 3,
    may: 4, mei: 4,
    jun: 5, juni: 5, june: 5,
    jul: 6, juli: 6, july: 6,
    aug: 7, agu: 7, agt: 7, agustus: 7, august: 7,
    sep: 8, sept: 8, september: 8,
    oct: 9, okt: 9, oktober: 9, october: 9,
    nov: 10, nop: 10, november: 10,
    dec: 11, des: 11, desember: 11, december: 11
  };

  function parseFlexibleDate(val) {
    if (!val) return null;
    if (val instanceof Date) return isNaN(val.getTime()) ? null : val;
    const s = String(val).trim();
    if (!s) return null;

    // YYYY-MM-DD
    const isoMatch = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
    if (isoMatch) {
      return new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    }
    // DD/Mon/YYYY or DD-Mon-YYYY or DD Mon YYYY (e.g. "1/Jan/2026", "10/Mar/2022")
    const dMonYMatch = s.match(/^(\d{1,2})[\/\-\s]([A-Za-z]+)[\/\-\s](\d{2,4})$/);
    if (dMonYMatch) {
      const mIdx = MONTH_NAME_MAP[dMonYMatch[2].toLowerCase()];
      if (mIdx !== undefined) {
        let yr = Number(dMonYMatch[3]);
        if (yr < 100) yr += yr >= 70 ? 1900 : 2000;
        return new Date(yr, mIdx, Number(dMonYMatch[1]));
      }
    }
    // DD/MM/YYYY or DD-MM-YYYY
    const dmyMatch = s.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})/);
    if (dmyMatch) {
      return new Date(Number(dmyMatch[3]), Number(dmyMatch[2]) - 1, Number(dmyMatch[1]));
    }
    const parsed = new Date(s);
    return isNaN(parsed.getTime()) ? null : parsed;
  }

  function isLineMatch(itemLine, targetLine) {
    const a = (itemLine || '').toUpperCase().replace(/^LINE\s+/, '').trim();
    const b = (targetLine || '').toUpperCase().replace(/^LINE\s+/, '').trim();
    if (!a || !b) return false;
    if ((b === 'JOINT' || b === 'JOINTING') && (a === 'JOINT' || a === 'JOINTING')) return true;
    return a === b || a.includes(b) || b.includes(a);
  }

  function normalizeName(name) {
    return String(name || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function normalizeNikKey(nik) {
    const s = String(nik ?? '').trim();
    if (!s) return '';
    return s.replace(/^0+/, '') || '0';
  }

  function extractJoinDate(raw) {
    if (!raw || typeof raw !== 'object') return '';
    const candidates = [
      raw.joinDate, raw.join_date, raw.JoinDate, raw['Join Date'],
      raw['JOIN DATE'], raw.tglMasuk, raw.tanggalMasuk, raw.tgl_masuk,
      raw['Tanggal Masuk'], raw['Tgl Masuk'], raw.hireDate, raw.startDate
    ];
    for (const c of candidates) {
      if (c) {
        const d = parseFlexibleDate(c);
        if (d) return toISODate(d);
      }
    }
    return '';
  }

  function normalizeMpRecord(raw) {
    const nik = String(raw.nik || raw.NIK || '').trim();
    const name = String(raw.name || raw.nama || raw.NAMA || '').trim();
    const line = String(raw.line || raw.LINE || '').trim();
    const section = String(raw.section || raw.SECTION || raw.bagian || raw.prosesSection || '-').trim() || '-';
    let shift = String(raw.shift || raw.SHIFT || '').trim();
    if (!shift && raw.rawShift) {
      const rs = String(raw.rawShift).trim().toUpperCase();
      shift = (rs === 'A' || rs === 'B') ? `Shift ${rs}` : 'Non-shift';
    }
    if (!shift) shift = 'Shift A';
    const prosesRaw = raw.proses || raw.PROSES || raw.kategori || raw.KATEGORI || 'DIRECT';
    const proses = String(prosesRaw).trim().toUpperCase() || 'DIRECT';
    const joinDate = extractJoinDate(raw);
    const oldNik = String(raw.oldNik || raw.previousNik || raw.nikLama || raw['NIK Lama'] || '').trim();
    const nikChangeDate = extractDateField(raw, ['nikChangeDate', 'tglUbahNik', 'tanggalPerubahanNik', 'contractRenewDate', 'tglPerubahan']);
    return {
      ...raw,
      nik,
      name,
      line,
      section,
      shift,
      proses,
      kategori: proses,
      joinDate,
      oldNik,
      nikChangeDate
    };
  }

  function extractDateField(obj, keys) {
    for (const k of keys) {
      if (obj[k]) {
        const d = parseFlexibleDate(obj[k]);
        if (d) return toISODate(d);
      }
    }
    return '';
  }

  /* ================= TENURE / MASA KERJA ================= */
  function calculateTenure(joinDateStr, refDate) {
    const start = parseFlexibleDate(joinDateStr);
    if (!start) {
      return {
        valid: false,
        years: 0,
        months: 0,
        days: 0,
        totalMonths: 12,
        formatted: 'Belum ada Join Date',
        bucketKey: 'gt1y',
        bucketLabel: '> 1 Tahun (Default)'
      };
    }

    const now = refDate ? parseFlexibleDate(refDate) : new Date();
    const end = now || new Date();
    if (end < start) {
      return {
        valid: true,
        years: 0,
        months: 0,
        days: 0,
        totalMonths: 0,
        formatted: '0 Hari',
        bucketKey: 'lt1m',
        bucketLabel: '< 1 Bulan'
      };
    }

    let years = end.getFullYear() - start.getFullYear();
    let months = end.getMonth() - start.getMonth();
    let days = end.getDate() - start.getDate();

    if (days < 0) {
      const prevMonthDays = new Date(end.getFullYear(), end.getMonth(), 0).getDate();
      days += prevMonthDays;
      months--;
    }
    if (months < 0) {
      months += 12;
      years--;
    }

    const totalMonths = years * 12 + months + (days / 30);
    let bucketKey = 'gt1y';
    if (totalMonths < 1) bucketKey = 'lt1m';
    else if (totalMonths < 4) bucketKey = '1_3m';
    else if (totalMonths < 6) bucketKey = '4_6m';
    else if (totalMonths < 12) bucketKey = '6_12m';
    else bucketKey = 'gt1y';

    const bucketObj = TENURE_BUCKETS.find(b => b.key === bucketKey);
    const parts = [];
    if (years > 0) parts.push(`${years} Thn`);
    if (months > 0) parts.push(`${months} Bln`);
    if (days > 0 || parts.length === 0) parts.push(`${days} Hr`);

    return {
      valid: true,
      years,
      months,
      days,
      totalMonths,
      formatted: parts.join(' '),
      bucketKey,
      bucketLabel: bucketObj ? bucketObj.label : '> 1 Tahun'
    };
  }

  /* ================= NIK CHANGE & IDENTITY ENGINE ================= */
  const IDENTITY_KEY = 'mp_identity_registry_v2';
  let _identityCache = null;
  let _mpNiksCache = new Map();

  function invalidateIdentityCache() {
    _identityCache = null;
    _mpNiksCache.clear();
  }

  safeAddStorageListener((e) => {
    if (!e || !e.key || e.key === IDENTITY_KEY) {
      invalidateIdentityCache();
    }
  });

  function loadIdentityRegistry() {
    if (_identityCache) return _identityCache;
    try {
      const raw = safeGetItem(IDENTITY_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (parsed && parsed.byMpId && parsed.nikToMpId) {
          _identityCache = parsed;
          return parsed;
        }
      }
    } catch (e) { /* ignore */ }
    _identityCache = { byMpId: {}, nikToMpId: {} };
    return _identityCache;
  }

  function saveIdentityRegistry(reg) {
    _identityCache = (reg && reg.byMpId && reg.nikToMpId) ? reg : null;
    _mpNiksCache.clear();
    try {
      safeSetItem(IDENTITY_KEY, JSON.stringify(reg));
    } catch (e) { /* ignore */ }
  }

  function syncIdentities(mpList) {
    const reg = loadIdentityRegistry();
    const incomingNiks = new Set();
    mpList.forEach(m => {
      if (m && m.nik) {
        incomingNiks.add(m.nik);
        const sn = normalizeNikKey(m.nik);
        if (sn) incomingNiks.add(sn);
      }
    });
    const todayStr = toISODate(new Date());

    const findExistingIdByNik = (rawNik) => {
      if (!rawNik) return null;
      if (reg.nikToMpId[rawNik]) return reg.nikToMpId[rawNik];
      const stripped = normalizeNikKey(rawNik);
      if (stripped && reg.nikToMpId[stripped]) return reg.nikToMpId[stripped];
      const keys = Object.keys(reg.nikToMpId);
      for (let i = 0; i < keys.length; i++) {
        if (normalizeNikKey(keys[i]) === stripped) {
          return reg.nikToMpId[keys[i]];
        }
      }
      return null;
    };

    mpList.forEach(mp => {
      if (!mp.nik) return;
      const normName = normalizeName(mp.name);

      // 1. Direct explicit oldNik field from GSheets
      if (mp.oldNik && normalizeNikKey(mp.oldNik) !== normalizeNikKey(mp.nik)) {
        let existingId = findExistingIdByNik(mp.oldNik) || findExistingIdByNik(mp.nik);
        if (!existingId) {
          existingId = `MP_${normName}_${mp.joinDate || 'NA'}`;
        }
        let rec = reg.byMpId[existingId];
        if (!rec) {
          rec = {
            mpId: existingId,
            canonicalName: mp.name,
            normName,
            joinDate: mp.joinDate || '',
            currentNik: mp.nik,
            allNiks: [mp.oldNik, mp.nik],
            history: []
          };
          reg.byMpId[existingId] = rec;
        }
        if (!rec.allNiks.includes(mp.oldNik)) rec.allNiks.push(mp.oldNik);
        if (!rec.allNiks.includes(mp.nik)) rec.allNiks.push(mp.nik);
        const dup = rec.history.some(h => h.oldNik === mp.oldNik && h.newNik === mp.nik);
        if (!dup) {
          rec.history.push({
            oldNik: mp.oldNik,
            newNik: mp.nik,
            changeDate: mp.nikChangeDate || todayStr,
            reason: 'Perubahan / Perpanjangan Kontrak'
          });
        }
        rec.currentNik = mp.nik;
        rec.canonicalName = mp.name || rec.canonicalName;
        if (mp.joinDate) rec.joinDate = mp.joinDate;
        reg.nikToMpId[mp.oldNik] = existingId;
        reg.nikToMpId[mp.nik] = existingId;
        mp.mpId = existingId;
        return;
      }

      // 2. Existing NIK already mapped (exact or leading-zero-normalized fallback)
      const mappedId = findExistingIdByNik(mp.nik);
      if (mappedId) {
        const rec = reg.byMpId[mappedId];
        if (rec) {
          rec.canonicalName = mp.name || rec.canonicalName;
          rec.normName = normName || rec.normName;
          if (mp.joinDate) rec.joinDate = mp.joinDate;
          rec.currentNik = mp.nik;
          if (!rec.allNiks.includes(mp.nik)) rec.allNiks.push(mp.nik);
        }
        reg.nikToMpId[mp.nik] = mappedId;
        mp.mpId = mappedId;
        return;
      }

      // 3. Automatic Detection: GSheets replaced old NIK with a new NIK for same person!
      let matchedRec = null;
      const allRecs = Object.values(reg.byMpId);
      for (const rec of allRecs) {
        if (rec.normName && normName && rec.normName === normName) {
          const sameJoin = !mp.joinDate || !rec.joinDate || mp.joinDate === rec.joinDate;
          const oldNikReplaced = !incomingNiks.has(rec.currentNik) && !incomingNiks.has(normalizeNikKey(rec.currentNik));
          if (sameJoin && oldNikReplaced) {
            matchedRec = rec;
            break;
          }
        }
      }

      if (matchedRec) {
        const prevNik = matchedRec.currentNik;
        if (prevNik && normalizeNikKey(prevNik) !== normalizeNikKey(mp.nik)) {
          const dup = matchedRec.history.some(h => h.oldNik === prevNik && h.newNik === mp.nik);
          if (!dup) {
            matchedRec.history.push({
              oldNik: prevNik,
              newNik: mp.nik,
              changeDate: mp.nikChangeDate || todayStr,
              reason: 'Terdeteksi otomatis dari penggantian NIK (Kontrak)'
            });
          }
        }
        matchedRec.currentNik = mp.nik;
        if (!matchedRec.allNiks.includes(mp.nik)) matchedRec.allNiks.push(mp.nik);
        if (mp.joinDate) matchedRec.joinDate = mp.joinDate;
        reg.nikToMpId[mp.nik] = matchedRec.mpId;
        mp.mpId = matchedRec.mpId;
      } else {
        // Brand new employee identity
        const newId = `MP_${normName || 'X'}_${mp.nik}`;
        reg.byMpId[newId] = {
          mpId: newId,
          canonicalName: mp.name,
          normName,
          joinDate: mp.joinDate || '',
          currentNik: mp.nik,
          allNiks: [mp.nik],
          history: []
        };
        reg.nikToMpId[mp.nik] = newId;
        mp.mpId = newId;
      }
    });

    saveIdentityRegistry(reg);
    return reg;
  }

  function getIdentityInfo(mp) {
    const reg = loadIdentityRegistry();
    let id = (mp && mp.mpId) || (mp && reg.nikToMpId[mp.nik]);
    if (!id && mp && mp.nik) {
      const stripped = normalizeNikKey(mp.nik);
      if (stripped) {
        id = reg.nikToMpId[stripped];
        if (!id) {
          const keys = Object.keys(reg.nikToMpId);
          for (let i = 0; i < keys.length; i++) {
            if (normalizeNikKey(keys[i]) === stripped) {
              id = reg.nikToMpId[keys[i]];
              break;
            }
          }
        }
      }
    }
    if (id && reg.byMpId[id]) return reg.byMpId[id];
    return {
      mpId: id || (mp ? mp.nik : ''),
      canonicalName: mp ? mp.name : '',
      joinDate: mp ? mp.joinDate : '',
      currentNik: mp ? mp.nik : '',
      allNiks: mp && mp.nik ? [mp.nik] : [],
      history: []
    };
  }

  function getAllNiksForMp(mp) {
    if (!mp) return [];
    const cacheKey = `${mp.mpId || ''}|${mp.nik || ''}|${mp.oldNik || ''}`;
    const cached = _mpNiksCache.get(cacheKey);
    if (cached) return cached;

    const info = getIdentityInfo(mp);
    const set = new Set(info.allNiks || []);
    if (mp.nik) set.add(mp.nik);
    if (mp.oldNik) set.add(mp.oldNik);
    const arr = Array.from(set);
    _mpNiksCache.set(cacheKey, arr);
    return arr;
  }

  const _strippedMapIndexCache = new WeakMap();

  function getStrippedRowFromMap(monthMap, nik) {
    if (!monthMap || !nik) return undefined;
    const stripped = normalizeNikKey(nik);
    if (!stripped) return undefined;
    if (monthMap[stripped] !== undefined) return monthMap[stripped];
    const keys = Object.keys(monthMap);
    let cached = _strippedMapIndexCache.get(monthMap);
    if (!cached || cached.count !== keys.length) {
      const idx = new Map();
      for (let i = 0; i < keys.length; i++) {
        const k = keys[i];
        const sk = normalizeNikKey(k);
        if (sk && !idx.has(sk)) idx.set(sk, k);
      }
      cached = { count: keys.length, idx };
      _strippedMapIndexCache.set(monthMap, cached);
    }
    const matchedKey = cached.idx.get(stripped);
    return matchedKey ? monthMap[matchedKey] : undefined;
  }

  function resolveMpDayValue(monthMap, mp, day) {
    if (!monthMap || !mp) return undefined;
    const primaryNik = mp.nik;
    if (primaryNik) {
      const primaryRow = monthMap[primaryNik];
      if (primaryRow && primaryRow[day] !== undefined) {
        return primaryRow[day];
      }
    }
    const niks = getAllNiksForMp(mp);
    for (let i = niks.length - 1; i >= 0; i--) {
      const k = niks[i];
      if (k === primaryNik) continue;
      const row = monthMap[k];
      if (row && row[day] !== undefined) {
        return row[day];
      }
    }
    // Fallback: leading-zero-normalized NIK matching (e.g. 000608260026 <-> 608260026)
    if (primaryNik) {
      const strippedRow = getStrippedRowFromMap(monthMap, primaryNik);
      if (strippedRow && strippedRow[day] !== undefined) {
        return strippedRow[day];
      }
    }
    for (let i = niks.length - 1; i >= 0; i--) {
      const k = niks[i];
      if (k === primaryNik) continue;
      const strippedRow = getStrippedRowFromMap(monthMap, k);
      if (strippedRow && strippedRow[day] !== undefined) {
        return strippedRow[day];
      }
    }
    return undefined;
  }

  function registerManualNikChange(oldNik, newNik, changeDate, mpName) {
    if (!oldNik || !newNik || oldNik === newNik) return;
    const reg = loadIdentityRegistry();
    const id = reg.nikToMpId[oldNik] || reg.nikToMpId[newNik] || `MP_${normalizeName(mpName || newNik)}_${oldNik}`;
    let rec = reg.byMpId[id];
    if (!rec) {
      rec = {
        mpId: id,
        canonicalName: mpName || '',
        normName: normalizeName(mpName || ''),
        joinDate: '',
        currentNik: newNik,
        allNiks: [oldNik, newNik],
        history: []
      };
      reg.byMpId[id] = rec;
    }
    if (!rec.allNiks.includes(oldNik)) rec.allNiks.push(oldNik);
    if (!rec.allNiks.includes(newNik)) rec.allNiks.push(newNik);
    rec.currentNik = newNik;
    const dup = rec.history.some(h => h.oldNik === oldNik && h.newNik === newNik);
    if (!dup) {
      rec.history.push({
        oldNik,
        newNik,
        changeDate: changeDate || toISODate(new Date()),
        reason: 'Perubahan / Perpanjangan Kontrak'
      });
    }
    reg.nikToMpId[oldNik] = id;
    reg.nikToMpId[newNik] = id;
    saveIdentityRegistry(reg);
  }

  /* ================= MULTI-MONTH STORAGE HELPERS (STRICT MONTH ISOLATION) ================= */
  function monthKey(prefix, line, year, month) {
    const canon = (canonicalLineName(line) || line).replace(/\s+/g, '_');
    return `${prefix}_${canon}_${Number(year)}_${pad2(Number(month))}`;
  }

  function loadMonthStore(prefix, line, year, month, fallbackEmpty) {
    const y = Number(year);
    const m = Number(month);
    const rawCanon = canonicalLineName(line) || line;
    const canonVariants = [rawCanon, rawCanon.replace(/\s+/g, '_'), rawCanon.replace(/_/g, ' ')];
    const now = Date.now();

    for (const canon of canonVariants) {
      const key = monthKey(prefix, canon, y, m);
      try {
        const raw = safeGetItem(key);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object' && parsed.__meta && 'data' in parsed) {
            const meta = parsed.__meta;
            const sameMonth = Number(meta.year) === y && Number(meta.month) === m;
            const sameLine = !meta.line || (canonicalLineName(meta.line) || meta.line).replace(/\s+/g, '_') === canon.replace(/\s+/g, '_');
            const expiresAt = Number(meta.expiresAt) || (meta.savedAt ? (Date.parse(meta.savedAt) + CACHE_TTL_MS) : (now + CACHE_TTL_MS));
            const notExpired = Number.isFinite(expiresAt) ? (now <= expiresAt) : true;
            if (sameMonth && sameLine && notExpired && parsed.data !== undefined) {
              return parsed.data;
            }
            safeRemoveItem(key);
          } else {
            return parsed;
          }
        }
      } catch (e) { /* ignore */ }
    }
    return typeof fallbackEmpty === 'function' ? fallbackEmpty() : fallbackEmpty;
  }

  function saveMonthStore(prefix, line, year, month, data) {
    const y = Number(year);
    const m = Number(month);
    const canon = canonicalLineName(line) || line;
    const key = monthKey(prefix, canon, y, m);
    try {
      const now = Date.now();
      const envelope = {
        __meta: {
          prefix,
          line: canon,
          year: y,
          month: m,
          savedAt: new Date(now).toISOString(),
          expiresAt: now + CACHE_TTL_MS
        },
        data
      };
      safeSetItem(key, JSON.stringify(envelope));
    } catch (e) { /* ignore */ }
  }

  function listStoredMonths(prefix, line) {
    const rawCanon = line ? (canonicalLineName(line) || line) : '';
    const variants = rawCanon ? [rawCanon, rawCanon.replace(/\s+/g, '_'), rawCanon.replace(/_/g, ' ')] : [''];
    const monthsMap = new Map();
    const allKeys = safeListKeys();

    variants.forEach(canon => {
      const matchPrefix = canon ? `${prefix}_${canon.replace(/\s+/g, '_')}_` : `${prefix}_`;
      for (let i = 0; i < allKeys.length; i++) {
        const k = allKeys[i];
        if (k && k.startsWith(matchPrefix)) {
          const rest = k.slice(matchPrefix.length);
          const m = rest.match(/^(\d{4})_(\d{2})$/);
          if (m) {
            const y = Number(m[1]);
            const mo = Number(m[2]);
            monthsMap.set(`${y}_${mo}`, { year: y, month: mo });
          }
        }
      }
    });

    const months = Array.from(monthsMap.values());
    months.sort((a, b) => (a.year - b.year) || (a.month - b.month));
    return months;
  }

  /* ================= FLOATING POPOVER MANAGER ================= */
  let popoverEl = null;

  function ensurePopover() {
    if (!popoverEl) {
      popoverEl = document.createElement('div');
      popoverEl.id = 'globalHoverPopover';
      popoverEl.className = 'hover-popover';
      document.body.appendChild(popoverEl);
    }
    return popoverEl;
  }

  function showHoverPopover(anchorEventOrEl, html) {
    const el = ensurePopover();
    el.innerHTML = html;
    el.classList.add('visible');

    let x = 0;
    let y = 0;
    if (anchorEventOrEl && typeof anchorEventOrEl.clientX === 'number') {
      x = anchorEventOrEl.clientX + 16;
      y = anchorEventOrEl.clientY + 14;
    } else if (anchorEventOrEl && anchorEventOrEl.getBoundingClientRect) {
      const rect = anchorEventOrEl.getBoundingClientRect();
      x = rect.right + 10;
      y = rect.top;
    }

    const pw = el.offsetWidth || 290;
    const ph = el.offsetHeight || 160;
    const vw = window.innerWidth;
    const vh = window.innerHeight;

    if (x + pw > vw - 12) x = Math.max(12, x - pw - 28);
    if (y + ph > vh - 12) y = Math.max(12, vh - ph - 12);

    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  function hideHoverPopover() {
    if (popoverEl) {
      popoverEl.classList.remove('visible');
    }
  }

  function buildNamePopoverHtml(mp, activeLine) {
    const tenure = calculateTenure(mp.joinDate);
    const idInfo = getIdentityInfo(mp);
    return `
      <div class="popover-header">
        <div class="popover-title">${escapeHtml(mp.name)}</div>
        <div class="popover-sub mono">NIK ${escapeHtml(mp.nik)}${idInfo.history.length > 0 ? ` · ${idInfo.history.length}x Riwayat NIK` : ''}</div>
      </div>
      <div class="popover-kv"><span class="popover-k">Line</span><span class="popover-v">${escapeHtml(mp.line || activeLine)}</span></div>
      <div class="popover-kv"><span class="popover-k">Section</span><span class="popover-v">${escapeHtml(mp.section || '-')}</span></div>
      <div class="popover-kv"><span class="popover-k">Shift</span><span class="popover-v">${escapeHtml(mp.shift || '-')}</span></div>
      <div class="popover-kv"><span class="popover-k">Join Date</span><span class="popover-v mono">${mp.joinDate ? formatDisplayDate(mp.joinDate) : 'Tidak tersedia'}</span></div>
      <div class="popover-kv"><span class="popover-k">Masa Kerja</span><span class="popover-v">${escapeHtml(tenure.formatted)}</span></div>
      <div class="popover-kv"><span class="popover-k">Kategori Masa Kerja</span><span class="popover-v">${escapeHtml(tenure.bucketLabel)}</span></div>
    `;
  }

  function buildNikPopoverHtml(mp) {
    const info = getIdentityInfo(mp);
    const historyHtml = info.history && info.history.length > 0
      ? info.history.map(h => `
          <div class="popover-history-item">
            <div class="mono" style="font-weight:700;font-size:11.5px;color:#0f172a;">
              ${escapeHtml(h.oldNik)} &rarr; ${escapeHtml(h.newNik)}
            </div>
            <div style="font-size:11px;color:#64748b;margin-top:2px;">
              Tgl Perubahan: <strong class="mono">${formatDisplayDate(h.changeDate)}</strong>
            </div>
            <div style="font-size:10.5px;color:#64748b;margin-top:1px;">${escapeHtml(h.reason || 'Perpanjangan / Perubahan Kontrak')}</div>
          </div>
        `).join('')
      : `<div class="popover-history-item" style="color:#64748b;font-size:11.5px;">Belum ada riwayat perubahan NIK. Identitas MP tetap terhubung otomatis apabila NIK diganti di Google Sheets.</div>`;

    return `
      <div class="popover-header">
        <div class="popover-title">Detail Identitas &amp; Riwayat NIK</div>
        <div class="popover-sub">${escapeHtml(mp.name)}</div>
      </div>
      <div class="popover-kv"><span class="popover-k">NIK Aktif</span><span class="popover-v mono">${escapeHtml(mp.nik)}</span></div>
      <div class="popover-kv"><span class="popover-k">Total NIK Terhubung</span><span class="popover-v mono">${info.allNiks.length}</span></div>
      <div style="margin-top:8px;font-size:11px;font-weight:700;color:#475569;">Riwayat Perubahan Kontrak / NIK</div>
      ${historyHtml}
    `;
  }

  /* ================= TOAST ================= */
  let toastContainer = null;
  const ERROR_TOAST_RE = /\b(gagal|error|timeout|tidak bisa|tidak dapat|ditolak|permission|quota|exception|failed|402|403|500|offline|tidak ditemukan|belum termuat|tidak tersedia|tidak valid)\b/i;
  const WARN_TOAST_RE = /\b(peringatan|perhatian|kosong|belum diisi|tidak didukung|konflik|masih ada|tidak ada)\b/i;

  function showToast(message, options) {
    const rawMsgText = String(message ?? '');
    const opts = (options && typeof options === 'object') ? options : {};
    const detail = opts.error !== undefined ? opts.error : (options instanceof Error ? options : null);
    let displayText = rawMsgText;
    let parsedFsError = false;
    if (detail && detail.userMessage) {
      displayText = String(detail.userMessage);
      parsedFsError = true;
    } else if (rawMsgText.trim().startsWith('{') && rawMsgText.includes('"operationType"')) {
      try {
        const info = JSON.parse(rawMsgText);
        const lowErr = String(info.error || '').toLowerCase();
        if (lowErr.includes('client is offline') || lowErr.includes('unavailable') || lowErr.includes('failed to fetch')) {
          displayText = `Tidak dapat terhubung ke Firebase (${info.path || '-'}). Periksa koneksi / adblocker / Tracking Protection browser.`;
        } else if (lowErr.includes('permission')) {
          displayText = `Akses Firebase ditolak (${info.path || '-'}). Periksa aturan firestore.rules.`;
        } else {
          displayText = `Gagal akses Firebase (${info.path || '-'}): ${info.error || 'unknown error'}`;
        }
        parsedFsError = true;
      } catch (_e) { /* keep rawMsgText */ }
    }
    const level = opts.level || opts.type || ((detail || parsedFsError) ? 'error' : (ERROR_TOAST_RE.test(displayText) ? 'error' : (WARN_TOAST_RE.test(displayText) ? 'warn' : 'info')));

    if (typeof console !== 'undefined') {
      if (level === 'error' && typeof console.error === 'function') {
        if (detail !== null && detail !== undefined) {
          console.error('[App Error Toast]', rawMsgText, detail);
        } else {
          console.error('[App Error Toast]', rawMsgText);
        }
      } else if (level === 'warn' && typeof console.warn === 'function') {
        console.warn('[App Warning Toast]', rawMsgText);
      }
    }

    if (!toastContainer) {
      toastContainer = document.createElement('div');
      toastContainer.className = 'toast-container';
      document.body.appendChild(toastContainer);
    }
    const t = document.createElement('div');
    t.className = 'toast';
    t.textContent = displayText;
    toastContainer.appendChild(t);
    setTimeout(() => {
      t.style.opacity = '0';
      t.style.transition = 'opacity 180ms ease';
      setTimeout(() => t.remove(), 200);
    }, 3400);
  }

  /* ================= EXCEL-LIKE KEYBOARD NAVIGATION ================= */
  function bindExcelNavigation(container) {
    if (!container || container.dataset.excelBound === '1') return;
    container.dataset.excelBound = '1';

    container.addEventListener('keydown', function (e) {
      const target = e.target;
      if (!target || !target.classList.contains('excel-nav')) return;

      const visibleInputs = Array.from(container.querySelectorAll('.excel-nav')).filter(el => {
        if (el.disabled) return false;
        const row = el.closest('tr');
        if (row && row.style.display === 'none') return false;
        return el.offsetParent !== null;
      });

      const idx = visibleInputs.indexOf(target);
      if (idx === -1) return;

      if (e.key === 'Enter') {
        e.preventDefault();
        const nextIdx = e.shiftKey ? idx - 1 : idx + 1;
        if (nextIdx >= 0 && nextIdx < visibleInputs.length) {
          const nextEl = visibleInputs[nextIdx];
          nextEl.focus();
          if (typeof nextEl.select === 'function') nextEl.select();
        }
      } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        const col = target.dataset.col;
        if (!col) return;
        const sameCol = visibleInputs.filter(el => el.dataset.col === col);
        const cIdx = sameCol.indexOf(target);
        const targetIdx = e.key === 'ArrowDown' ? cIdx + 1 : cIdx - 1;
        if (targetIdx >= 0 && targetIdx < sameCol.length) {
          e.preventDefault();
          const nextEl = sameCol[targetIdx];
          nextEl.focus();
          if (typeof nextEl.select === 'function') nextEl.select();
        }
      }
    });
  }

  /* ================= FLOATING TODAY BUTTON MANAGER ================= */
  function updateTodayButtonVisibility(scrollEl, todayBtn, isCurrentMonth, todayDay) {
    if (!scrollEl || !todayBtn) return;
    if (!isCurrentMonth) {
      todayBtn.classList.remove('is-hidden');
      return;
    }
    const th = scrollEl.querySelector(`th[data-day="${todayDay}"]`);
    if (!th) {
      todayBtn.classList.add('is-hidden');
      return;
    }
    const stickyWidth = 500; // NO(44) + NIK(128) + NAME(204) + SECTION(124)
    const containerRect = scrollEl.getBoundingClientRect();
    const cellRect = th.getBoundingClientRect();
    const visibleLeft = containerRect.left + stickyWidth;
    const visibleRight = containerRect.right;

    const isInView = cellRect.left >= visibleLeft - 2 && cellRect.right <= visibleRight + 2;
    todayBtn.classList.toggle('is-hidden', isInView);
  }

  function scrollToTodayCenter(scrollEl, todayDay) {
    if (!scrollEl) return;
    const th = scrollEl.querySelector(`th[data-day="${todayDay}"]`);
    if (!th) return;
    const stickyWidth = 500;
    const usableWidth = Math.max(120, scrollEl.clientWidth - stickyWidth);
    const cellCenterFromTableLeft = th.offsetLeft + (th.offsetWidth / 2);
    const desiredScrollLeft = Math.max(0, cellCenterFromTableLeft - stickyWidth - (usableWidth / 2));
    scrollEl.scrollTo({ left: desiredScrollLeft, behavior: 'smooth' });
  }

  /* ================= EXCEL & CSV EXPORT ================= */
  function downloadBlob(blob, filename) {
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    setTimeout(() => {
      document.body.removeChild(a);
      URL.revokeObjectURL(url);
    }, 100);
  }

  function exportHtmlTableToExcel(title, bodyHtml, filename) {
    const html = `
      <html xmlns:o="urn:schemas-microsoft-com:office:office" xmlns:x="urn:schemas-microsoft-com:office:excel" xmlns="http://www.w3.org/TR/REC-html40">
      <head>
        <meta charset="utf-8"/>
        <style>
          body { font-family: Arial, sans-serif; font-size: 12px; }
          h2, h3 { margin: 4px 0 8px; }
          table { border-collapse: collapse; margin-top: 8px; }
          th, td { border: 1px solid #cbd5e1; padding: 5px 8px; }
          th { background: #f1f5f9; font-weight: bold; }
        </style>
      </head>
      <body>
        <h3>${escapeHtml(title)}</h3>
        ${bodyHtml}
      </body>
      </html>
    `;
    const blob = new Blob([html], { type: 'application/vnd.ms-excel;charset=utf-8;' });
    downloadBlob(blob, filename);
  }

  /* ================= PURE VANILLA SVG CHART ENGINE ================= */
  let chartTooltipEl = null;

  function ensureChartTooltip() {
    if (!chartTooltipEl) {
      chartTooltipEl = document.createElement('div');
      chartTooltipEl.id = 'globalChartTooltip';
      chartTooltipEl.className = 'chart-tooltip';
      document.body.appendChild(chartTooltipEl);
    }
    return chartTooltipEl;
  }

  function showChartTip(e, html) {
    const el = ensureChartTooltip();
    el.innerHTML = html;
    el.style.display = 'block';
    const x = Math.min(window.innerWidth - el.offsetWidth - 12, e.clientX + 12);
    const y = Math.max(12, e.clientY - el.offsetHeight - 10);
    el.style.left = `${x}px`;
    el.style.top = `${y}px`;
  }

  function hideChartTip() {
    if (chartTooltipEl) chartTooltipEl.style.display = 'none';
  }

  function renderLineChart(container, cfg) {
    if (!container) return;
    const labels = cfg.labels || [];
    const series = cfg.series || [];
    const w = Math.max(container.clientWidth || 560, 320);
    const h = Math.max(container.clientHeight || 250, 180);
    const pad = { top: 22, right: 18, bottom: 32, left: 46 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    if (labels.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-desc">Belum ada data untuk grafik.</div></div>';
      return;
    }

    let maxVal = cfg.yMax || 0;
    if (!maxVal) {
      series.forEach(s => s.data.forEach(v => { if (v > maxVal) maxVal = v; }));
      maxVal = maxVal > 0 ? Math.ceil(maxVal * 1.15) : 100;
    }
    const unit = cfg.yUnit || '';

    const xOf = i => pad.left + (labels.length === 1 ? cw / 2 : (i / (labels.length - 1)) * cw);
    const yOf = v => pad.top + ch - (Math.max(0, Math.min(maxVal, v)) / maxVal) * ch;

    let svg = `<svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" style="overflow:visible;">`;

    // Grid lines
    const steps = 4;
    for (let i = 0; i <= steps; i++) {
      const val = Math.round((maxVal / steps) * i);
      const y = yOf(val);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${val.toLocaleString()}${unit}</text>`;
    }

    // Optional target reference line
    if (typeof cfg.targetLine === 'number' && cfg.targetLine > 0 && cfg.targetLine <= maxVal) {
      const ty = yOf(cfg.targetLine);
      svg += `<line x1="${pad.left}" y1="${ty}" x2="${w - pad.right}" y2="${ty}" stroke="#059669" stroke-width="1.2" stroke-dasharray="4 4"/>`;
      svg += `<text x="${w - pad.right}" y="${ty - 5}" text-anchor="end" font-size="10" fill="#059669" font-weight="600">Target ${cfg.targetLine}${unit}</text>`;
    }

    // X-axis labels (auto-skip so never crowded)
    const skip = Math.max(1, Math.ceil(labels.length / 12));
    labels.forEach((lbl, i) => {
      if (i % skip === 0 || i === labels.length - 1) {
        svg += `<text x="${xOf(i)}" y="${h - 8}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${escapeHtml(lbl)}</text>`;
      }
    });

    // Series areas & lines
    series.forEach((s, si) => {
      const pts = s.data.map((v, i) => `${xOf(i)},${yOf(v)}`).join(' ');
      if (s.fill) {
        const areaPts = `${xOf(0)},${pad.top + ch} ${pts} ${xOf(s.data.length - 1)},${pad.top + ch}`;
        svg += `<polygon points="${areaPts}" fill="${s.fill}" opacity="0.16"/>`;
      }
      svg += `<polyline fill="none" stroke="${s.color}" stroke-width="2.4" stroke-linejoin="round" stroke-linecap="round" points="${pts}"/>`;

      s.data.forEach((v, i) => {
        const cx = xOf(i);
        const cy = yOf(v);
        const tip = `<strong>${escapeHtml(labels[i])}</strong><br>${escapeHtml(s.label)}: ${Number(v).toLocaleString()}${unit}`;
        svg += `<circle cx="${cx}" cy="${cy}" r="3.6" fill="#ffffff" stroke="${s.color}" stroke-width="2" class="svg-tip-node" data-tip="${escapeHtml(tip)}" style="cursor:pointer;"/>`;
      });
    });

    svg += `</svg>`;
    container.innerHTML = svg;
    bindSvgTooltips(container);
  }

  function renderGroupedBarChart(container, cfg) {
    if (!container) return;
    const labels = cfg.labels || [];
    const series = cfg.series || [];
    const w = Math.max(container.clientWidth || 560, 320);
    const h = Math.max(container.clientHeight || 250, 180);
    const pad = { top: 26, right: 16, bottom: 34, left: 52 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    if (labels.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-desc">Belum ada data.</div></div>';
      return;
    }

    let maxVal = 0;
    series.forEach(s => s.data.forEach(v => { if (v > maxVal) maxVal = v; }));
    maxVal = maxVal > 0 ? Math.ceil(maxVal * 1.15) : 10;
    const unit = cfg.yUnit || '';

    const yOf = v => pad.top + ch - (Math.max(0, v) / maxVal) * ch;
    const groupW = cw / labels.length;
    const barGap = 2;
    const barW = Math.max(4, Math.min(24, (groupW * 0.76 - (series.length - 1) * barGap) / series.length));

    let svg = `<svg width="100%" height="100%" viewBox="0 0 ${w} ${h}">`;

    // Legend top right
    let lx = pad.left;
    series.forEach(s => {
      svg += `<rect x="${lx}" y="4" width="10" height="10" rx="2" fill="${s.color}"/>`;
      svg += `<text x="${lx + 14}" y="13" font-size="11" fill="#475569" font-weight="600">${escapeHtml(s.label)}</text>`;
      lx += s.label.length * 7 + 34;
    });

    for (let i = 0; i <= 4; i++) {
      const val = Math.round((maxVal / 4) * i);
      const y = yOf(val);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${val.toLocaleString()}${unit}</text>`;
    }

    const skip = Math.max(1, Math.ceil(labels.length / 15));
    labels.forEach((lbl, gi) => {
      const gx = pad.left + gi * groupW + (groupW - (series.length * barW + (series.length - 1) * barGap)) / 2;
      series.forEach((s, si) => {
        const val = s.data[gi] || 0;
        const bh = (val / maxVal) * ch;
        const bx = gx + si * (barW + barGap);
        const by = pad.top + ch - bh;
        const tip = `<strong>${escapeHtml(lbl)}</strong><br>${escapeHtml(s.label)}: ${Number(val).toLocaleString()}${unit}`;
        svg += `<rect x="${bx}" y="${by}" width="${barW}" height="${Math.max(0, bh)}" rx="2.5" fill="${s.color}" class="svg-tip-node" data-tip="${escapeHtml(tip)}" style="cursor:pointer;"/>`;
      });

      if (gi % skip === 0 || gi === labels.length - 1) {
        const tx = pad.left + gi * groupW + groupW / 2;
        svg += `<text x="${tx}" y="${h - 10}" text-anchor="middle" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${escapeHtml(lbl)}</text>`;
      }
    });

    svg += `</svg>`;
    container.innerHTML = svg;
    bindSvgTooltips(container);
  }

  function renderHorizontalBarChart(container, cfg) {
    if (!container) return;
    const items = (cfg.items || []).slice(0, 10);
    if (items.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-desc">Belum ada data.</div></div>';
      return;
    }
    const maxVal = Math.max(...items.map(i => i.value), 1);
    const unit = cfg.unit || '';

    const html = items.map(item => {
      const pct = Math.max(0, Math.min(100, (item.value / maxVal) * 100));
      const color = item.color || cfg.color || '#2563eb';
      return `
        <div style="display:grid;grid-template-columns:150px 1fr 78px;align-items:center;gap:10px;margin-bottom:9px;font-size:12px;">
          <div style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis;font-weight:600;color:#1e293b;" title="${escapeHtml(item.label)}">${escapeHtml(item.label)}</div>
          <div style="height:10px;background:#f1f5f9;border-radius:5px;overflow:hidden;">
            <div style="width:${pct.toFixed(1)}%;height:100%;background:${color};border-radius:5px;transition:width 240ms ease;"></div>
          </div>
          <div class="mono" style="text-align:right;font-weight:700;color:#0f172a;font-size:11.5px;">${Number(item.value).toLocaleString()}${escapeHtml(unit)}</div>
        </div>
      `;
    }).join('');
    container.innerHTML = `<div style="padding:4px 2px;">${html}</div>`;
  }

  function renderDonutChart(container, cfg) {
    if (!container) return;
    const items = (cfg.items || []).filter(i => i.value > 0);
    const total = items.reduce((acc, i) => acc + i.value, 0);
    if (total === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-desc">Belum ada data tercatat.</div></div>';
      return;
    }

    const size = 180;
    const cx = size / 2;
    const cy = size / 2;
    const r = 64;
    const strokeW = 24;
    const circ = 2 * Math.PI * r;
    let offset = 0;

    let circles = '';
    items.forEach(item => {
      const frac = item.value / total;
      const dash = frac * circ;
      const pct = Math.round(frac * 100);
      const tip = `<strong>${escapeHtml(item.label)}</strong>: ${item.value.toLocaleString()} (${pct}%)`;
      circles += `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${item.color}" stroke-width="${strokeW}" stroke-dasharray="${dash} ${circ - dash}" stroke-dashoffset="${-offset}" transform="rotate(-90 ${cx} ${cy})" class="svg-tip-node" data-tip="${escapeHtml(tip)}" style="cursor:pointer;"/>`;
      offset += dash;
    });

    const legend = items.map(item => {
      const pct = Math.round((item.value / total) * 100);
      return `
        <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:12px;padding:3px 0;">
          <div style="display:flex;align-items:center;gap:7px;">
            <span style="width:10px;height:10px;border-radius:3px;background:${item.color};display:inline-block;"></span>
            <span style="color:#334155;font-weight:500;">${escapeHtml(item.label)}</span>
          </div>
          <span class="mono" style="font-weight:700;color:#0f172a;">${item.value.toLocaleString()} (${pct}%)</span>
        </div>
      `;
    }).join('');

    container.innerHTML = `
      <div style="display:flex;align-items:center;justify-content:space-around;gap:16px;height:100%;flex-wrap:wrap;">
        <svg width="${size}" height="${size}" viewBox="0 0 ${size} ${size}">
          ${circles}
          <text x="${cx}" y="${cy - 2}" text-anchor="middle" font-size="18" font-weight="800" fill="#0f172a" font-family="JetBrains Mono, monospace">${total.toLocaleString()}</text>
          <text x="${cx}" y="${cy + 15}" text-anchor="middle" font-size="10.5" fill="#64748b">Total</text>
        </svg>
        <div style="min-width:170px;flex:1;">${legend}</div>
      </div>
    `;
    bindSvgTooltips(container);
  }

  function bindSvgTooltips(container) {
    container.querySelectorAll('.svg-tip-node').forEach(node => {
      node.addEventListener('mousemove', (e) => showChartTip(e, node.getAttribute('data-tip')));
      node.addEventListener('mouseleave', hideChartTip);
    });
  }

  /* ================= UNIFIED CONSTANTS & LINE HELPERS ================= */
  const ALL_LINES = [
    'ACCESSORIES', 'CAT', 'CRIMPING', 'CUTTING',
    'JOINTING', 'MVVS', 'SMV', 'WIRE COLLECT'
  ];

  const LINE_CODE_MAP = {
    ACCESSORIES: 'acc',
    CAT: 'cat',
    CRIMPING: 'crimping',
    CUTTING: 'cutting',
    JOINTING: 'jointing',
    MVVS: 'mvvs',
    SMV: 'smv',
    'WIRE COLLECT': 'wc'
  };

  const SUPABASE_CFG = (global && global.MONITORING_CONFIG) ? global.MONITORING_CONFIG : {};
  const DEFAULT_GSHEET_ABS_URL = SUPABASE_CFG.supabaseUrl || '';
  const DEFAULT_GSHEET_ACH_URL = SUPABASE_CFG.supabaseUrl || '';
  const DEFAULT_GSHEET_MASTER_URL = SUPABASE_CFG.supabaseUrl || '';

  const MASTER_POOL_KEY = 'master_mp_pool_global';
  const TRANSFER_LOG_KEY = 'mp_transfer_log_v1';
  const SYNC_EVENT_KEY = 'mp_sync_broadcast_event';
  const SYNC_CHANNEL_NAME = 'production_mp_sync_channel';

  function canonicalLineName(rawLine) {
    const clean = String(rawLine || '').toUpperCase().replace(/^LINE\s+/, '').trim();
    if (!clean) return '';
    for (const l of ALL_LINES) {
      if (isLineMatch(clean, l)) return l;
    }
    return clean;
  }

  function resolveMpCanonicalLine(mp) {
    if (!mp) return '';
    const rawLine = mp.line || '';
    if (mp.explicitLine) return canonicalLineName(rawLine);
    const sec = String(mp.section || '').toLowerCase();
    if (isLineMatch(rawLine, 'ACCESSORIES')) return 'ACCESSORIES';
    if (isLineMatch(rawLine, 'CRIMPING') && sec.includes('acc')) return 'ACCESSORIES';
    return canonicalLineName(rawLine);
  }

  function getLineCode(lineName) {
    const canon = canonicalLineName(lineName);
    return LINE_CODE_MAP[canon] || 'acc';
  }

  function getSupabaseSync() {
    return (global && global.SupabaseSync) ? global.SupabaseSync : null;
  }

  /* ================= SUPABASE DATA QUERY & MUTATION HELPERS ================= */
  function withTimeout(promise, ms, timeoutMessage) {
    const timeoutMs = Math.max(1500, Number(ms) || 14000);
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        const err = new Error(timeoutMessage || `Permintaan cloud timeout (${Math.round(timeoutMs / 1000)} dtk).`);
        err.isTimeout = true;
        reject(err);
      }, timeoutMs);
      Promise.resolve(promise).then(
        (val) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          resolve(val);
        },
        (err) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      );
    });
  }

  const _gsheetGetInFlight = new Map();

  async function gsheetGet(target, params, _fallbackUrl, options) {
    const sb = getSupabaseSync();
    if (!sb || typeof sb.executeQuery !== 'function') {
      throw new Error('Klien Supabase belum termuat.');
    }
    const p = { ...(params || {}) };
    const force = Boolean(options && options.force);
    if (force) {
      p.force = true;
    }
    const timeoutMs = Number(options && options.timeoutMs) || 30000;
    const action = String(p.action || target || '').trim();
    const shouldDedupe = !force && (action === 'getAttendance' || action === 'getAchievements' || action === 'getManpower');
    const dedupeKey = shouldDedupe
      ? `${action}|${canonicalLineName(p.line || '') || p.line || ''}|${p.year || ''}|${p.month || ''}`
      : '';

    if (dedupeKey && _gsheetGetInFlight.has(dedupeKey)) {
      return _gsheetGetInFlight.get(dedupeKey);
    }

    const job = withTimeout(
      sb.executeQuery(target, p),
      timeoutMs,
      `Koneksi pengambilan data (${action}) timeout.`
    ).finally(() => {
      if (dedupeKey && _gsheetGetInFlight.get(dedupeKey) === job) {
        _gsheetGetInFlight.delete(dedupeKey);
      }
    });

    if (dedupeKey) {
      _gsheetGetInFlight.set(dedupeKey, job);
    }
    return job;
  }

  /* ================= LOCAL OUTBOX / RETRY QUEUE (pending_sync_queue) ================= */
  const MAX_OUTBOX_ITEMS = 200;
  const MAX_OUTBOX_AUTO_ATTEMPTS = 5;
  const OUTBOX_RETRY_DELAYS_MS = [10000, 30000, 60000, 120000, 300000];
  let _isFlushingSyncQueue = false;
  let _outboxRetryTimer = null;
  let _outboxOnlineListenerAttached = false;

  function loadPendingSyncQueue() {
    try {
      const raw = safeGetItem(PENDING_SYNC_QUEUE_KEY);
      if (!raw) return [];
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed.filter(item => item && item.id && item.kind) : [];
    } catch (_e) {
      return [];
    }
  }

  function savePendingSyncQueue(items) {
    try {
      const arr = Array.isArray(items) ? items.slice(-MAX_OUTBOX_ITEMS) : [];
      if (arr.length === 0) {
        safeRemoveItem(PENDING_SYNC_QUEUE_KEY);
      } else {
        safeSetItem(PENDING_SYNC_QUEUE_KEY, JSON.stringify(arr));
      }
      return arr;
    } catch (_e) {
      return [];
    }
  }

  function getPendingSyncCount() {
    return loadPendingSyncQueue().length;
  }

  function buildOutboxDedupeKey(kind, target, payload) {
    const p = payload || {};
    if (kind === 'gsheetPost') {
      const action = String(p.action || target || '').trim();
      if (action === 'saveBatchAttendance' || p.altAction === 'saveAttendance' || target === 'abs') {
        const line = canonicalLineName(p.line || '') || String(p.line || '').trim();
        return `abs:${line}:${Number(p.year || 0)}:${Number(p.month || 0)}:${Number(p.day || 0)}`;
      }
      if (action === 'saveBatchAchievements' || p.altAction === 'saveAchievements' || target === 'ach') {
        const line = canonicalLineName(p.line || '') || String(p.line || '').trim();
        return `ach:${line}:${Number(p.year || 0)}:${Number(p.month || 0)}:${Number(p.day || 0)}`;
      }
      if (action === 'overwriteMaster') {
        return 'master:overwriteMaster';
      }
      return `post:${target}:${action}`;
    }
    if (kind === 'saveLineTarget') {
      return `target:${canonicalLineName(p.line || '') || p.line || ''}`;
    }
    if (kind === 'upsertLineExclusion' || kind === 'removeLineExclusion') {
      const nik = normalizeNikKey(p.mpObj && p.mpObj.nik) || String((p.mpObj && p.mpObj.nik) || '').trim();
      return `excl:${canonicalLineName(p.line || '') || p.line || ''}:${p.scope || 'both'}:${nik}`;
    }
    if (kind === 'updateSingleManpower') {
      const nik = normalizeNikKey(p.mp && p.mp.nik) || String((p.mp && p.mp.nik) || '').trim();
      return `mp_single:${nik}`;
    }
    return '';
  }

  function mergeQueuedPayloads(existingItem, nextPayload) {
    const prevP = (existingItem && existingItem.payload) || {};
    const nextP = nextPayload || {};
    // Merge batch attendance entries by normalized NIK so earlier edits on the same date are preserved
    if (Array.isArray(prevP.entries) && Array.isArray(nextP.entries)) {
      const byNik = new Map();
      prevP.entries.forEach((e) => {
        if (!e) return;
        const k = normalizeNikKey(e.nik) || String(e.nik || '').trim();
        if (k) byNik.set(k, e);
      });
      nextP.entries.forEach((e) => {
        if (!e) return;
        const k = normalizeNikKey(e.nik) || String(e.nik || '').trim();
        if (k) byNik.set(k, e);
      });
      return { ...prevP, ...nextP, entries: Array.from(byNik.values()) };
    }
    // Merge batch achievement records by normalized NIK
    if (Array.isArray(prevP.records) && Array.isArray(nextP.records)) {
      const byNik = new Map();
      prevP.records.forEach((r) => {
        if (!r) return;
        const k = normalizeNikKey(r.nik) || String(r.nik || '').trim();
        if (k) byNik.set(k, r);
      });
      nextP.records.forEach((r) => {
        if (!r) return;
        const k = normalizeNikKey(r.nik) || String(r.nik || '').trim();
        if (k) byNik.set(k, r);
      });
      return { ...prevP, ...nextP, records: Array.from(byNik.values()) };
    }
    return nextP;
  }

  function enqueuePendingSyncItem(kind, target, payload) {
    const queue = loadPendingSyncQueue();
    const dedupeKey = buildOutboxDedupeKey(kind, target, payload);
    const now = Date.now();
    const existingIdx = dedupeKey ? queue.findIndex((it) => it && it.dedupeKey === dedupeKey) : -1;

    if (existingIdx >= 0) {
      const existing = queue[existingIdx];
      const mergedItem = {
        ...existing,
        kind,
        target: target || existing.target || '',
        payload: existing.kind === kind ? mergeQueuedPayloads(existing, payload) : payload,
        updatedAt: now,
        attempts: 0,
        nextRetryAt: 0,
        lastError: ''
      };
      queue[existingIdx] = mergedItem;
      savePendingSyncQueue(queue);
      return mergedItem;
    }

    const item = {
      id: `q_${now}_${Math.random().toString(36).slice(2, 8)}`,
      kind,
      target: target || '',
      dedupeKey,
      payload: payload || {},
      createdAt: now,
      updatedAt: now,
      attempts: 0,
      nextRetryAt: 0,
      lastError: ''
    };
    queue.push(item);
    savePendingSyncQueue(queue);
    return item;
  }

  function removePendingSyncItem(itemId) {
    if (!itemId) return;
    const queue = loadPendingSyncQueue();
    const next = queue.filter((it) => it && it.id !== itemId);
    if (next.length !== queue.length) {
      savePendingSyncQueue(next);
    }
  }

  const QUOTA_ERROR_MSG_RE = /402|payment required|exceed_egress_quota|exceed_realtime_message_count_quota|spend cap|quota/i;

  function markPendingSyncItemFailed(itemId, errMsg) {
    if (!itemId) return;
    const queue = loadPendingSyncQueue();
    const msgStr = String(errMsg || '');
    const isQuotaErr = QUOTA_ERROR_MSG_RE.test(msgStr);
    let updatedItem = null;
    const next = queue.map((it) => {
      if (!it || it.id !== itemId) return it;
      const attempts = Number(it.attempts || 0) + 1;
      const baseDelay = OUTBOX_RETRY_DELAYS_MS[Math.min(attempts - 1, OUTBOX_RETRY_DELAYS_MS.length - 1)];
      const delay = isQuotaErr ? Math.max(baseDelay, 15 * 60 * 1000) : baseDelay;
      updatedItem = {
        ...it,
        attempts,
        nextRetryAt: Date.now() + delay,
        lastError: msgStr.slice(0, 240)
      };
      return updatedItem;
    });
    savePendingSyncQueue(next);
    scheduleOutboxRetryIfNeeded();
    return updatedItem;
  }

  async function dispatchOutboxItem(item) {
    const sb = getSupabaseSync();
    if (!sb) {
      return { ok: false, error: 'Klien Supabase belum termuat.' };
    }
    if (typeof sb.isSupabaseConfigured === 'function' && !sb.isSupabaseConfigured()) {
      return { ok: false, unconfigured: true, error: 'Supabase belum dikonfigurasi di config.js.' };
    }

    const p = item.payload || {};
    if (item.kind === 'gsheetPost') {
      if (typeof sb.executeMutation !== 'function') {
        return { ok: false, error: 'executeMutation Supabase belum tersedia.' };
      }
      const res = await withTimeout(sb.executeMutation(item.target, p), 12000, 'Timeout kirim antrean sinkronisasi.');
      return { ok: true, data: res || {} };
    }
    if (item.kind === 'saveLineTarget') {
      if (typeof sb.saveLineTarget !== 'function') {
        return { ok: false, error: 'saveLineTarget Supabase belum tersedia.' };
      }
      const res = await withTimeout(sb.saveLineTarget(p.line, p.targetConfig, { updatedBy: p.updatedBy || 'Monitoring Line' }), 12000);
      return { ok: true, data: res || {} };
    }
    if (item.kind === 'upsertLineExclusion') {
      if (typeof sb.upsertLineExclusion !== 'function') {
        return { ok: false, error: 'upsertLineExclusion Supabase belum tersedia.' };
      }
      const res = await withTimeout(sb.upsertLineExclusion(p.line, p.scope, p.mpObj), 12000);
      return { ok: true, data: res || {} };
    }
    if (item.kind === 'removeLineExclusion') {
      if (typeof sb.removeLineExclusion !== 'function') {
        return { ok: false, error: 'removeLineExclusion Supabase belum tersedia.' };
      }
      const res = await withTimeout(sb.removeLineExclusion(p.line, p.scope, p.mpObj), 12000);
      return { ok: true, data: res || {} };
    }
    if (item.kind === 'updateSingleManpower') {
      if (typeof sb.updateSingleManpowerAndSync !== 'function') {
        return { ok: false, error: 'updateSingleManpowerAndSync Supabase belum tersedia.' };
      }
      const res = await withTimeout(sb.updateSingleManpowerAndSync(p.mp, p.pool || getMasterPool(), p.nikHistory || {}), 12000);
      return { ok: true, data: res || {} };
    }
    return { ok: true, data: {} };
  }

  function scheduleOutboxRetryIfNeeded() {
    if (_outboxRetryTimer) {
      clearTimeout(_outboxRetryTimer);
      _outboxRetryTimer = null;
    }
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    const queue = loadPendingSyncQueue();
    if (queue.length === 0) return;

    // Only auto-schedule items below MAX_OUTBOX_AUTO_ATTEMPTS to avoid infinite loops
    const eligible = queue.filter((it) => Number(it.attempts || 0) < MAX_OUTBOX_AUTO_ATTEMPTS);
    if (eligible.length === 0) return;

    const now = Date.now();
    const earliestNext = eligible.reduce((minTs, it) => {
      const ts = Number(it.nextRetryAt || now);
      return ts < minTs ? ts : minTs;
    }, now + 15 * 60 * 1000);
    const waitMs = Math.max(5000, Math.min(15 * 60 * 1000, earliestNext - now));

    _outboxRetryTimer = setTimeout(() => {
      _outboxRetryTimer = null;
      flushPendingSyncQueue({ silent: true }).catch(() => {});
    }, waitMs);
  }

  async function flushPendingSyncQueue(options) {
    const opts = options || {};
    if (_isFlushingSyncQueue) return { ok: true, skipped: true, remaining: getPendingSyncCount() };
    if (typeof navigator !== 'undefined' && navigator.onLine === false) {
      return { ok: false, offline: true, remaining: getPendingSyncCount() };
    }
    const sb = getSupabaseSync();
    const fb = typeof window !== 'undefined' ? window.FirebaseBucketSync : null;
    const isQuotaCooling = Boolean(
      (sb && typeof sb.isQuotaCooldownActive === 'function' && sb.isQuotaCooldownActive()) ||
      (fb && typeof fb.isQuotaCooldownActive === 'function' && fb.isQuotaCooldownActive())
    );
    if (!opts.force && isQuotaCooling) {
      return { ok: false, quotaRestricted: true, remaining: getPendingSyncCount() };
    }
    const initialQueue = loadPendingSyncQueue();
    if (initialQueue.length === 0) {
      return { ok: true, flushed: 0, remaining: 0 };
    }

    _isFlushingSyncQueue = true;
    let flushedCount = 0;
    let failedCount = 0;
    const now = Date.now();

    try {
      for (let i = 0; i < initialQueue.length; i++) {
        const item = initialQueue[i];
        if (!item || !item.id) continue;
        // Skip items still inside backoff unless forced (e.g., explicit user retry/online event)
        // Even when forced, keep respecting active 15-minute quota backoff unless forceBypassQuota is set
        if (item.nextRetryAt && now < Number(item.nextRetryAt)) {
          if (!opts.force || QUOTA_ERROR_MSG_RE.test(String(item.lastError || ''))) {
            continue;
          }
        }
        try {
          const res = await dispatchOutboxItem(item);
          if (res && res.ok) {
            removePendingSyncItem(item.id);
            flushedCount += 1;
          } else {
            failedCount += 1;
            if (res && res.unconfigured) break;
            markPendingSyncItemFailed(item.id, (res && res.error) || 'Gagal mengirim antrean.');
            // Stop flushing rest on network error to avoid hammering offline endpoint
            break;
          }
        } catch (err) {
          failedCount += 1;
          markPendingSyncItemFailed(item.id, err instanceof Error ? err.message : String(err));
          break;
        }
      }
    } finally {
      _isFlushingSyncQueue = false;
      const remaining = getPendingSyncCount();
      if (remaining > 0) {
        scheduleOutboxRetryIfNeeded();
      }
      if (flushedCount > 0 && !opts.silent) {
        showToast(`${flushedCount} perubahan tertunda berhasil disinkronkan ke Supabase.`);
      }
    }

    return { ok: failedCount === 0, flushed: flushedCount, failed: failedCount, remaining: getPendingSyncCount() };
  }

  function applyPendingQueueToAttendanceStore(line, year, month, store) {
    const canon = canonicalLineName(line) || line;
    const y = Number(year);
    const m = Number(month);
    const next = (store && typeof store === 'object') ? store : {};
    const queue = loadPendingSyncQueue();
    queue.forEach((item) => {
      if (!item || item.kind !== 'gsheetPost') return;
      const p = item.payload || {};
      const isAtt = p.action === 'saveBatchAttendance' || p.altAction === 'saveAttendance' || item.target === 'abs';
      if (!isAtt) return;
      const itemLine = canonicalLineName(p.line || '') || p.line;
      if (itemLine !== canon || Number(p.year) !== y || Number(p.month) !== m) return;
      const day = Number(p.day);
      if (!day || !Array.isArray(p.entries)) return;
      p.entries.forEach((entry) => {
        if (!entry || !entry.nik) return;
        const nik = String(entry.nik).trim();
        if (!next[nik]) next[nik] = {};
        if (!entry.status) {
          delete next[nik][day];
        } else {
          next[nik][day] = entry.status;
        }
      });
    });
    return next;
  }

  function applyPendingQueueToAchievementStore(line, year, month, store) {
    const canon = canonicalLineName(line) || line;
    const y = Number(year);
    const m = Number(month);
    const next = (store && typeof store === 'object') ? store : { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
    ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'].forEach((k) => {
      if (!next[k] || typeof next[k] !== 'object') next[k] = {};
    });
    const queue = loadPendingSyncQueue();
    queue.forEach((item) => {
      if (!item || item.kind !== 'gsheetPost') return;
      const p = item.payload || {};
      const isAch = p.action === 'saveBatchAchievements' || p.altAction === 'saveAchievements' || item.target === 'ach';
      if (!isAch) return;
      const itemLine = canonicalLineName(p.line || '') || p.line;
      if (itemLine !== canon || Number(p.year) !== y || Number(p.month) !== m) return;
      const day = Number(p.day);
      if (!day || !Array.isArray(p.records)) return;
      p.records.forEach((rec) => {
        if (!rec || !rec.nik) return;
        const nik = String(rec.nik).trim();
        ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'].forEach((k) => {
          if (!next[k][nik]) next[k][nik] = {};
        });
        if (rec.status) {
          next.STATUS[nik][day] = rec.status;
          delete next.OUTPUT[nik][day];
          delete next.WOS[nik][day];
          delete next.DOWNTIME[nik][day];
        } else {
          delete next.STATUS[nik][day];
          if (rec.output === '' || rec.output === null || rec.output === undefined) delete next.OUTPUT[nik][day];
          else next.OUTPUT[nik][day] = Number(rec.output);
          if (rec.wos === '' || rec.wos === null || rec.wos === undefined) delete next.WOS[nik][day];
          else next.WOS[nik][day] = Number(rec.wos);
          if (rec.downtime === '' || rec.downtime === null || rec.downtime === undefined) delete next.DOWNTIME[nik][day];
          else next.DOWNTIME[nik][day] = Number(rec.downtime);
        }
      });
    });
    return next;
  }

  function ensureOutboxOnlineListener() {
    if (_outboxOnlineListenerAttached) return;
    if (typeof window === 'undefined' || typeof window.addEventListener !== 'function') return;
    _outboxOnlineListenerAttached = true;
    window.addEventListener('online', () => {
      flushPendingSyncQueue({ force: true, silent: false }).catch(() => {});
    });
  }
  ensureOutboxOnlineListener();

  let _supabaseWriteQueue = Promise.resolve();

  async function gsheetPost(target, payload, _fallbackUrl) {
    const queuedItem = enqueuePendingSyncItem('gsheetPost', target, payload || {});
    return new Promise((resolve) => {
      _supabaseWriteQueue = _supabaseWriteQueue.then(async () => {
        try {
          const sb = getSupabaseSync();
          if (!sb || typeof sb.executeMutation !== 'function') {
            markPendingSyncItemFailed(queuedItem.id, 'Klien Supabase belum termuat.');
            resolve({ ok: false, queued: true, queueId: queuedItem.id, error: 'Klien Supabase belum termuat.' });
            return;
          }
          const res = await sb.executeMutation(target, queuedItem.payload || payload || {});
          removePendingSyncItem(queuedItem.id);
          resolve({ ok: true, data: res || {} });
        } catch (err) {
          const msg = err instanceof Error ? err.message : String(err);
          const unconfigured = Boolean(err && err.unconfigured);
          if (unconfigured) {
            removePendingSyncItem(queuedItem.id);
          } else {
            markPendingSyncItemFailed(queuedItem.id, msg);
          }
          resolve({
            ok: false,
            queued: !unconfigured,
            queueId: unconfigured ? '' : queuedItem.id,
            unconfigured,
            error: msg
          });
        }
      }).catch((err) => {
        const msg = err instanceof Error ? err.message : String(err);
        markPendingSyncItemFailed(queuedItem.id, msg);
        resolve({
          ok: false,
          queued: true,
          queueId: queuedItem.id,
          error: msg
        });
      });
    });
  }

  const GSHEET_ACTIVE_MONTH_KEY = 'gsheet_active_month_v1';

  function isDemoNik(nik) {
    return /^EMP24\d{4}$/i.test(String(nik || '').trim());
  }

  function hasRealManpower(list) {
    return Array.isArray(list) && list.some(m => m && m.nik && !isDemoNik(m.nik));
  }

  function getActiveGsheetMonth(line) {
    try {
      const raw = safeGetItem(GSHEET_ACTIVE_MONTH_KEY);
      if (!raw) return null;
      const map = JSON.parse(raw);
      if (!map || typeof map !== 'object') return null;
      const canon = line ? (canonicalLineName(line) || line) : '__GLOBAL__';
      const hit = map[canon] || map.__GLOBAL__;
      const now = Date.now();
      if (hit && Number(hit.year) >= 2020 && Number(hit.month) >= 1 && Number(hit.month) <= 12) {
        const expiresAt = Number(hit.expiresAt) || (hit.updatedAt ? (Date.parse(hit.updatedAt) + CACHE_TTL_MS) : (now + CACHE_TTL_MS));
        if (Number.isFinite(expiresAt) && now > expiresAt) {
          return null;
        }
        return { year: Number(hit.year), month: Number(hit.month), updatedAt: hit.updatedAt || '' };
      }
    } catch (_e) { /* ignore */ }
    return null;
  }

  function setActiveGsheetMonth(line, year, month) {
    const y = Number(year);
    const m = Number(month);
    if (!y || y < 2020 || !m || m < 1 || m > 12) return;
    try {
      const raw = safeGetItem(GSHEET_ACTIVE_MONTH_KEY);
      const map = raw ? JSON.parse(raw) : {};
      const now = Date.now();
      const entry = { year: y, month: m, updatedAt: new Date(now).toISOString(), expiresAt: now + CACHE_TTL_MS };
      if (line) {
        map[canonicalLineName(line) || line] = entry;
      }
      map.__GLOBAL__ = entry;
      safeSetItem(GSHEET_ACTIVE_MONTH_KEY, JSON.stringify(map));
    } catch (_e) { /* ignore */ }
  }

  function extractYearMonthFromSheetName(sheetName) {
    const m = String(sheetName || '').match(/(\d{4})_(\d{1,2})$/);
    if (!m) return { year: null, month: null };
    const yr = Number(m[1]);
    const mo = Number(m[2]);
    if (yr >= 2020 && mo >= 1 && mo <= 12) return { year: yr, month: mo };
    return { year: null, month: null };
  }

  async function fetchMasterManpowerFromGsheets(options) {
    const sb = getSupabaseSync();
    if (!sb || typeof sb.fetchMasterManpower !== 'function') {
      throw new Error('Klien Supabase belum termuat.');
    }
    const opts = options || {};
    const force = Boolean(opts.forceGsheet || opts.force);
    const fetchOpts = { forceGsheet: force, force };
    const [rawList] = await withTimeout(
      Promise.all([
        sb.fetchMasterManpower(fetchOpts),
        syncLineExclusionsFromCloud({ force }).catch(() => null)
      ]),
      25000,
      'Pengambilan Master MP timeout.'
    );
    const cleaned = (Array.isArray(rawList) ? rawList : []).map(normalizeMpRecord).filter(m => m.nik);
    if (cleaned.length > 0) {
      return saveMasterPool(cleaned);
    }
    const existingPool = getMasterPool();
    if (existingPool.length > 0) {
      return existingPool;
    }
    throw new Error('Data Master MP di tabel Supabase (public.manpower) masih kosong.');
  }

  function parseAttendanceResponse(res, expectedYear, expectedMonth) {
    let rawParsed = null;
    let keyYear = null;
    let keyMonth = null;
    const sheetYm = extractYearMonthFromSheetName(res && res.sheet);
    const targetY = expectedYear ? Number(expectedYear) : null;
    const targetM = expectedMonth ? Number(expectedMonth) : null;

    if (res && res.attendance && typeof res.attendance === 'object') {
      rawParsed = res.attendance;
    } else if (res && res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      rawParsed = {};
      Object.keys(res.data).forEach(k => {
        const fullMatch = k.match(/^(\d{4})_(\d{1,2})_MP_(.+)_(\d+)$/);
        const shortMatch = fullMatch ? null : k.match(/_MP_(.+)_(\d+)$/);
        if (fullMatch) {
          const ky = Number(fullMatch[1]);
          const km = Number(fullMatch[2]);
          if (targetY && targetM && (ky !== targetY || km !== targetM)) return;
          if (!keyYear) { keyYear = ky; keyMonth = km; }
          const nik = String(fullMatch[3]).trim();
          const d = parseInt(fullMatch[4], 10);
          if (!rawParsed[nik]) rawParsed[nik] = {};
          rawParsed[nik][d] = res.data[k];
        } else if (shortMatch) {
          const nik = String(shortMatch[1]).trim();
          const d = parseInt(shortMatch[2], 10);
          if (!rawParsed[nik]) rawParsed[nik] = {};
          rawParsed[nik][d] = res.data[k];
        }
      });
    }

    const parsed = {};
    const activeNiks = [];
    let totalEntries = 0;

    if (rawParsed) {
      Object.keys(rawParsed).forEach(rawNik => {
        const nik = String(rawNik).trim();
        const days = rawParsed[rawNik];
        if (!nik || !days || typeof days !== 'object') return;
        const cleanDays = {};
        let nikCount = 0;
        Object.keys(days).forEach(d => {
          const val = days[d];
          if (val !== '' && val !== null && val !== undefined) {
            cleanDays[d] = val;
            nikCount++;
            totalEntries++;
          }
        });
        if (nikCount > 0) {
          parsed[nik] = cleanDays;
          activeNiks.push(nik);
        }
      });
    }

    return {
      parsed,
      activeNiks,
      totalEntries,
      year: (res && res.year ? Number(res.year) : null) || sheetYm.year || keyYear || null,
      month: (res && res.month ? Number(res.month) : null) || sheetYm.month || keyMonth || null,
      sheet: (res && res.sheet) || null
    };
  }

  function parseAchievementResponse(res, _expectedYear, _expectedMonth) {
    let rawParsed = null;
    const sheetYm = extractYearMonthFromSheetName(res && res.sheet);

    if (res && res.achievements && typeof res.achievements === 'object') {
      rawParsed = {
        OUTPUT: res.achievements.OUTPUT || res.achievements.output || {},
        WOS: res.achievements.WOS || res.achievements.wos || {},
        DOWNTIME: res.achievements.DOWNTIME || res.achievements.downtime || res.achievements.dt || {},
        STATUS: res.achievements.STATUS || res.achievements.status || {}
      };
    } else if (res && res.data && typeof res.data === 'object' && !Array.isArray(res.data)) {
      rawParsed = { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
      Object.keys(res.data).forEach(k => {
        const match = k.match(/_MP_(.+)_(\d+)$/);
        if (match) {
          const nik = String(match[1]).trim();
          const d = parseInt(match[2], 10);
          if (!rawParsed.OUTPUT[nik]) rawParsed.OUTPUT[nik] = {};
          if (!rawParsed.WOS[nik]) rawParsed.WOS[nik] = {};
          if (!rawParsed.DOWNTIME[nik]) rawParsed.DOWNTIME[nik] = {};
          if (res.data[k].output !== undefined) rawParsed.OUTPUT[nik][d] = res.data[k].output;
          if (res.data[k].wos !== undefined) rawParsed.WOS[nik][d] = res.data[k].wos;
          if (res.data[k].downtime !== undefined) rawParsed.DOWNTIME[nik][d] = res.data[k].downtime;
        }
      });
    }

    const parsed = { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
    const activeNikSet = new Set();
    let totalEntries = 0;

    if (rawParsed) {
      ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'].forEach(metric => {
        const mObj = rawParsed[metric] || {};
        Object.keys(mObj).forEach(rawNik => {
          const nik = String(rawNik).trim();
          const days = mObj[rawNik];
          if (!nik || !days || typeof days !== 'object') return;
          const cleanDays = {};
          let nikCount = 0;
          Object.keys(days).forEach(d => {
            const val = days[d];
            if (val !== '' && val !== null && val !== undefined) {
              cleanDays[d] = val;
              nikCount++;
              totalEntries++;
            }
          });
          if (nikCount > 0) {
            parsed[metric][nik] = cleanDays;
            activeNikSet.add(nik);
          }
        });
      });
    }

    const rawWcMeta = res && res.achievements && res.achievements.WC_PP_META;
    if (rawWcMeta && typeof rawWcMeta === 'object') {
      const cleanMeta = { A: {}, B: {}, SUMMARY: {} };
      let metaCount = 0;
      ['A', 'B', 'SUMMARY'].forEach(bucket => {
        const src = rawWcMeta[bucket];
        if (!src || typeof src !== 'object') return;
        Object.keys(src).forEach(dayKey => {
          const obj = src[dayKey];
          if (obj && typeof obj === 'object' && Object.keys(obj).length > 0) {
            cleanMeta[bucket][dayKey] = { ...obj };
            metaCount++;
          }
        });
      });
      if (metaCount > 0) {
        parsed.WC_PP_META = cleanMeta;
        if (totalEntries === 0) totalEntries = metaCount;
      }
    }

    return {
      parsed,
      activeNiks: Array.from(activeNikSet),
      totalEntries,
      year: (res && res.year ? Number(res.year) : null) || sheetYm.year || null,
      month: (res && res.month ? Number(res.month) : null) || sheetYm.month || null,
      sheet: (res && res.sheet) || null
    };
  }

  function hasNonEmptyMonthData(type, line, year, month) {
    const canon = canonicalLineName(line) || line;
    if (type === 'attendance') {
      const a = loadMonthStore('attendance', canon, year, month, () => ({}));
      return Object.values(a || {}).some(days =>
        days && typeof days === 'object' && Object.values(days).some(v => v !== '' && v !== null && v !== undefined)
      );
    }
    const c = loadMonthStore('achievements', canon, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    return ['OUTPUT', 'WOS', 'DOWNTIME'].some(metric =>
      Object.values((c && c[metric]) || {}).some(days =>
        days && typeof days === 'object' && Object.values(days).some(v => v !== '' && v !== null && v !== undefined)
      )
    );
  }

  function replaceAttendanceStoreFromGsheets(line, year, month, parsed) {
    const canon = canonicalLineName(line) || line;
    const next = {};
    Object.keys(parsed || {}).forEach(rawNik => {
      const nik = String(rawNik).trim();
      if (!nik || !parsed[rawNik]) return;
      next[nik] = { ...parsed[rawNik] };
    });
    applyPendingQueueToAttendanceStore(canon, year, month, next);
    saveMonthStore('attendance', canon, year, month, next);
    return next;
  }

  function replaceAchievementStoreFromGsheets(line, year, month, parsed) {
    const canon = canonicalLineName(line) || line;
    const prev = loadMonthStore('achievements', canon, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    const next = { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: { ...((prev && prev.STATUS) || {}) } };
    ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'].forEach(metric => {
      if (!parsed || !parsed[metric]) return;
      Object.keys(parsed[metric]).forEach(rawNik => {
        const nik = String(rawNik).trim();
        if (!nik || !parsed[metric][rawNik]) return;
        next[metric][nik] = { ...(next[metric][nik] || {}), ...parsed[metric][rawNik] };
      });
    });
    if (parsed && parsed.WC_PP_META && typeof parsed.WC_PP_META === 'object') {
      next.WC_PP_META = parsed.WC_PP_META;
      saveMonthStore('wc_pp_meta', canon, year, month, parsed.WC_PP_META);
    }
    applyPendingQueueToAchievementStore(canon, year, month, next);
    saveMonthStore('achievements', canon, year, month, next);
    return next;
  }

  function mergeAttendanceStoreIntoLocal(line, year, month, parsed) {
    if (!parsed || Object.keys(parsed).length === 0) return;
    const canon = canonicalLineName(line) || line;
    const existing = loadMonthStore('attendance', canon, year, month, () => ({}));
    Object.keys(parsed).forEach(rawNik => {
      const nik = String(rawNik).trim();
      if (!nik || !parsed[rawNik]) return;
      if (!existing[nik]) existing[nik] = {};
      Object.assign(existing[nik], parsed[rawNik]);
    });
    saveMonthStore('attendance', canon, year, month, existing);
  }

  function mergeAchievementStoreIntoLocal(line, year, month, parsed) {
    if (!parsed) return;
    const canon = canonicalLineName(line) || line;
    const cur = loadMonthStore('achievements', canon, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'].forEach(metric => {
      if (!parsed[metric]) return;
      if (!cur[metric]) cur[metric] = {};
      Object.keys(parsed[metric]).forEach(rawNik => {
        const nik = String(rawNik).trim();
        if (!nik || !parsed[metric][rawNik]) return;
        if (!cur[metric][nik]) cur[metric][nik] = {};
        Object.assign(cur[metric][nik], parsed[metric][rawNik]);
      });
    });
    if (parsed.WC_PP_META && typeof parsed.WC_PP_META === 'object') {
      const curMeta = loadMonthStore('wc_pp_meta', canon, year, month, () => ({ A: {}, B: {}, SUMMARY: {} }));
      ['A', 'B', 'SUMMARY'].forEach(k => {
        if (!parsed.WC_PP_META[k]) return;
        if (!curMeta[k]) curMeta[k] = {};
        Object.assign(curMeta[k], parsed.WC_PP_META[k]);
      });
      cur.WC_PP_META = curMeta;
      saveMonthStore('wc_pp_meta', canon, year, month, curMeta);
    }
    saveMonthStore('achievements', canon, year, month, cur);
  }

  function getMasterPool() {
    try {
      const raw = safeGetItem(MASTER_POOL_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        let arr = null;
        if (Array.isArray(parsed)) {
          arr = parsed;
        } else if (parsed && typeof parsed === 'object' && Array.isArray(parsed.data)) {
          const meta = parsed.__ttlMeta || parsed.__meta;
          const now = Date.now();
          const expiresAt = meta && Number(meta.expiresAt) ? Number(meta.expiresAt) : (now + CACHE_TTL_MS);
          if (now <= expiresAt) {
            arr = parsed.data;
          } else {
            safeRemoveItem(MASTER_POOL_KEY);
            return [];
          }
        }
        if (Array.isArray(arr)) {
          const norm = arr.map(normalizeMpRecord);
          // If real GSheets MPs exist, exclude lingering demo MPs
          if (hasRealManpower(norm)) {
            return norm.filter(m => !isDemoNik(m.nik));
          }
          return norm;
        }
      }
    } catch (e) { /* ignore */ }
    return [];
  }

  function saveMasterPool(list) {
    let normalized = (list || []).map(normalizeMpRecord);
    if (hasRealManpower(normalized)) {
      normalized = normalized.filter(m => !isDemoNik(m.nik));
    }
    syncIdentities(normalized);
    try {
      const now = Date.now();
      const envelope = {
        __ttlMeta: {
          savedAt: new Date(now).toISOString(),
          expiresAt: now + CACHE_TTL_MS
        },
        data: normalized
      };
      safeSetItem(MASTER_POOL_KEY, JSON.stringify(envelope));
    } catch (e) { /* ignore */ }
    return normalized;
  }

  function loadLineRoster(activeLine) {
    const canon = canonicalLineName(activeLine) || activeLine;
    const absKey = `line_mp_abs_${canon}`;
    const unifiedKey = `line_mp_unified_${canon}`;
    const candidates = [absKey, unifiedKey, `line_mp_${canon}`];
    const master = getMasterPool();
    const masterHasReal = hasRealManpower(master);
    const excludedAbs = getExcludedMpKeys(canon, 'abs');

    for (const k of candidates) {
      try {
        const raw = safeGetItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) {
            let norm = parsed.map(normalizeMpRecord);
            if (masterHasReal) {
              norm = norm.filter(m => !isDemoNik(m.nik));
            }
            if (excludedAbs.size > 0) {
              norm = norm.filter(m => !isMpExcludedFromModule(excludedAbs, m));
            }
            syncIdentities(norm);
            if (k !== absKey) {
              safeSetItem(absKey, JSON.stringify(norm));
            }
            return norm;
          }
        }
      } catch (e) { /* ignore */ }
    }

    // Fallback: derive from Master Pool if available
    if (master.length > 0) {
      const matched = master
        .filter(m => resolveMpCanonicalLine(m) === canon && !isMpExcludedFromModule(excludedAbs, m))
        .sort((a, b) => a.shift.localeCompare(b.shift) || a.name.localeCompare(b.name));
      if (matched.length > 0) {
        saveLineRoster(canon, matched);
        return matched;
      }
    }
    return [];
  }

  function saveLineRoster(activeLine, list) {
    const canon = canonicalLineName(activeLine) || activeLine;
    const norm = (list || []).map(normalizeMpRecord);
    syncIdentities(norm);
    const json = JSON.stringify(norm);
    try {
      safeSetItem(`line_mp_unified_${canon}`, json);
      safeSetItem(`line_mp_abs_${canon}`, json);
    } catch (e) { /* ignore */ }
    return norm;
  }

  /* ================= INDEPENDENT PER-MODULE MP EXCLUSIONS (LOCAL + SUPABASE CLOUD) ================= */
  const PERSISTED_EXCL_LS_KEY = 'persisted_line_exclusions_v1';
  const PERSISTED_EXCL_TS_LS_KEY = 'persisted_line_excl_ts_v1';
  let _lastLocalExclMutationAt = 0;

  function markLocalExclMutation() {
    const now = Date.now();
    _lastLocalExclMutationAt = now;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PERSISTED_EXCL_TS_LS_KEY, String(now));
      }
    } catch (_e) { /* ignore */ }
  }

  function isWithinLocalExclSettleWindow() {
    let lastTs = _lastLocalExclMutationAt || 0;
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const stored = Number(window.localStorage.getItem(PERSISTED_EXCL_TS_LS_KEY) || 0);
        if (stored > lastTs) lastTs = stored;
      }
    } catch (_e) { /* ignore */ }
    return (Date.now() - lastTs) < 6000;
  }

  function excludedModuleKey(line, mod) {
    const canon = canonicalLineName(line) || line;
    return `mp_excluded_${mod === 'ach' ? 'ach' : 'abs'}_${canon}`;
  }

  function readPersistedExclusionsMap() {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        const raw = window.localStorage.getItem(PERSISTED_EXCL_LS_KEY);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && typeof parsed === 'object') return parsed;
        }
      }
    } catch (_e) { /* ignore */ }
    return {};
  }

  function writePersistedExclusionsMap(mapObj) {
    try {
      if (typeof window !== 'undefined' && window.localStorage) {
        window.localStorage.setItem(PERSISTED_EXCL_LS_KEY, JSON.stringify(mapObj || {}));
      }
    } catch (_e) { /* ignore */ }
  }

  function getExcludedMpKeys(line, mod) {
    const canon = canonicalLineName(line) || line;
    const m = mod === 'ach' ? 'ach' : 'abs';
    const result = new Set();

    try {
      const raw = safeGetItem(excludedModuleKey(canon, m));
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          arr.forEach(x => {
            const s = String(x || '').trim();
            if (s) result.add(s);
          });
        }
      }
    } catch (_e) { /* ignore */ }

    try {
      const lsMap = readPersistedExclusionsMap();
      const lsArr = lsMap && lsMap[canon] && Array.isArray(lsMap[canon][m]) ? lsMap[canon][m] : [];
      lsArr.forEach(x => {
        const s = String(x || '').trim();
        if (s) result.add(s);
      });
    } catch (_e) { /* ignore */ }

    // Any MP with an active orphan alert removed from this line MUST stay excluded from both Absensi & Achievements
    try {
      const orphans = loadOrphanMpAlerts();
      orphans.forEach(al => {
        if (!al || !al.nik) return;
        const alLine = canonicalLineName(al.removedFromLine) || al.removedFromLine;
        if (alLine === canon) {
          result.add(al.nik);
          const norm = normalizeNikKey(al.nik);
          if (norm) result.add(norm);
          if (al.mpId) result.add(String(al.mpId).trim());
        }
      });
    } catch (_e) { /* ignore */ }

    return result;
  }

  function saveExcludedMpKeys(line, mod, set) {
    const canon = canonicalLineName(line) || line;
    const m = mod === 'ach' ? 'ach' : 'abs';
    const arr = Array.from(set || []).map(x => String(x || '').trim()).filter(Boolean);
    try {
      safeSetItem(excludedModuleKey(canon, m), JSON.stringify(arr));
    } catch (_e) { /* ignore */ }
    try {
      const lsMap = readPersistedExclusionsMap();
      if (!lsMap[canon] || typeof lsMap[canon] !== 'object') lsMap[canon] = { abs: [], ach: [] };
      lsMap[canon][m] = arr;
      writePersistedExclusionsMap(lsMap);
    } catch (_e) { /* ignore */ }
  }

  function isMpExcludedFromModule(excludedSet, mp) {
    if (!excludedSet || excludedSet.size === 0 || !mp) return false;
    const info = getIdentityInfo(mp);
    if (info.mpId && excludedSet.has(info.mpId)) return true;
    const candidates = [mp.nik, ...(info.allNiks || [])].filter(Boolean);
    for (let i = 0; i < candidates.length; i++) {
      const k = String(candidates[i]).trim();
      if (excludedSet.has(k) || excludedSet.has(normalizeNikKey(k))) return true;
    }
    return false;
  }

  function excludeMpFromModule(line, scope, nikOrMp, options) {
    const canon = canonicalLineName(line) || line;
    const mods = scope === 'both' ? ['abs', 'ach'] : [scope === 'ach' ? 'ach' : 'abs'];
    const mpObj = (nikOrMp && typeof nikOrMp === 'object') ? nikOrMp : { nik: String(nikOrMp || '').trim() };
    const info = getIdentityInfo(mpObj);
    const keysToAdd = new Set([mpObj.nik, normalizeNikKey(mpObj.nik), info.mpId, ...(info.allNiks || [])].filter(Boolean));
    (info.allNiks || []).forEach(n => {
      const sn = normalizeNikKey(n);
      if (sn) keysToAdd.add(sn);
    });

    markLocalExclMutation();
    mods.forEach(mod => {
      const set = getExcludedMpKeys(canon, mod);
      keysToAdd.forEach(k => set.add(k));
      saveExcludedMpKeys(canon, mod, set);
    });

    if (!(options && options.localOnly)) {
      const sb = getSupabaseSync();
      if (sb && typeof sb.upsertLineExclusion === 'function' && mpObj.nik) {
        const cleanMp = { ...mpObj, mpId: info.mpId || mpObj.mpId || mpObj.nik };
        const qItem = enqueuePendingSyncItem('upsertLineExclusion', 'excl', { line: canon, scope, mpObj: cleanMp });
        return sb.upsertLineExclusion(canon, scope, cleanMp)
          .then((res) => {
            removePendingSyncItem(qItem.id);
            return res;
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            markPendingSyncItemFailed(qItem.id, msg);
            return { ok: false, queued: true, error: msg };
          });
      }
    }
    return Promise.resolve({ ok: true });
  }

  function unexcludeMpFromModule(line, scope, nikOrMp, options) {
    const canon = canonicalLineName(line) || line;
    const mods = scope === 'both' ? ['abs', 'ach'] : [scope === 'ach' ? 'ach' : 'abs'];
    const mpObj = (nikOrMp && typeof nikOrMp === 'object') ? nikOrMp : { nik: String(nikOrMp || '').trim() };
    const info = getIdentityInfo(mpObj);
    const keysToRemove = new Set([mpObj.nik, normalizeNikKey(mpObj.nik), info.mpId, ...(info.allNiks || [])].filter(Boolean));
    (info.allNiks || []).forEach(n => {
      const sn = normalizeNikKey(n);
      if (sn) keysToRemove.add(sn);
    });

    markLocalExclMutation();
    mods.forEach(mod => {
      const set = new Set();
      try {
        const raw = safeGetItem(excludedModuleKey(canon, mod));
        if (raw) (JSON.parse(raw) || []).forEach(k => { if (k) set.add(String(k).trim()); });
      } catch (_e) { /* ignore */ }
      try {
        const lsMap = readPersistedExclusionsMap();
        const lsArr = lsMap && lsMap[canon] && Array.isArray(lsMap[canon][mod]) ? lsMap[canon][mod] : [];
        lsArr.forEach(k => { if (k) set.add(String(k).trim()); });
      } catch (_e) { /* ignore */ }
      let changed = false;
      keysToRemove.forEach(k => { if (set.delete(k)) changed = true; });
      if (changed || set.size === 0) saveExcludedMpKeys(canon, mod, set);
    });

    if (!(options && options.localOnly)) {
      const sb = getSupabaseSync();
      if (sb && typeof sb.removeLineExclusion === 'function' && mpObj.nik) {
        const cleanMp = { ...mpObj, allNiks: info.allNiks || [] };
        const qItem = enqueuePendingSyncItem('removeLineExclusion', 'excl', { line: canon, scope, mpObj: cleanMp });
        return sb.removeLineExclusion(canon, scope, cleanMp)
          .then((res) => {
            removePendingSyncItem(qItem.id);
            return res;
          })
          .catch((err) => {
            const msg = err instanceof Error ? err.message : String(err);
            markPendingSyncItemFailed(qItem.id, msg);
            return { ok: false, queued: true, error: msg };
          });
      }
    }
    return Promise.resolve({ ok: true });
  }

  async function syncLineExclusionsFromCloud(options) {
    const sb = getSupabaseSync();
    if (!sb) return { ok: false, changed: false };
    const force = Boolean(options && options.force);

    // Avoid overwriting an in-flight local exclusion/unexclusion write during its 6-second settle window (shared across frames)
    const recentlyMutated = isWithinLocalExclSettleWindow();

    const [cloudExcl, cloudOrphans] = await Promise.all([
      typeof sb.fetchLineExclusions === 'function' ? sb.fetchLineExclusions({ force }).catch(() => null) : Promise.resolve(null),
      typeof sb.fetchOrphanMpAlerts === 'function' ? sb.fetchOrphanMpAlerts({ force }).catch(() => null) : Promise.resolve(null)
    ]);

    if (Array.isArray(cloudOrphans) && !recentlyMutated) {
      saveOrphanMpAlerts(cloudOrphans);
    }

    if (!Array.isArray(cloudExcl) || recentlyMutated) {
      return { ok: true, changed: false };
    }

    const prevMapJson = JSON.stringify(readPersistedExclusionsMap());
    const nextByLine = {};
    ALL_LINES.forEach(l => {
      nextByLine[l] = { abs: new Set(), ach: new Set() };
    });

    cloudExcl.forEach(item => {
      const canon = canonicalLineName(item.line) || item.line;
      const mod = item.mod === 'ach' ? 'ach' : 'abs';
      if (!canon || !item.nik) return;
      if (!nextByLine[canon]) nextByLine[canon] = { abs: new Set(), ach: new Set() };
      nextByLine[canon][mod].add(item.nik);
      const norm = normalizeNikKey(item.nik);
      if (norm) nextByLine[canon][mod].add(norm);
      if (item.mpId) nextByLine[canon][mod].add(item.mpId);
    });

    // Also include active cloud orphan alerts so removed MPs stay excluded in their removedFromLine
    (Array.isArray(cloudOrphans) ? cloudOrphans : loadOrphanMpAlerts()).forEach(al => {
      const canon = canonicalLineName(al.removedFromLine) || al.removedFromLine;
      if (!canon || !al.nik) return;
      if (!nextByLine[canon]) nextByLine[canon] = { abs: new Set(), ach: new Set() };
      ['abs', 'ach'].forEach(mod => {
        nextByLine[canon][mod].add(al.nik);
        const norm = normalizeNikKey(al.nik);
        if (norm) nextByLine[canon][mod].add(norm);
        if (al.mpId) nextByLine[canon][mod].add(al.mpId);
      });
    });

    const plainMap = {};
    Object.keys(nextByLine).forEach(line => {
      const absArr = Array.from(nextByLine[line].abs).sort();
      const achArr = Array.from(nextByLine[line].ach).sort();
      plainMap[line] = { abs: absArr, ach: achArr };
      try {
        safeSetItem(excludedModuleKey(line, 'abs'), JSON.stringify(absArr));
        safeSetItem(excludedModuleKey(line, 'ach'), JSON.stringify(achArr));
      } catch (_e) { /* ignore */ }
    });
    writePersistedExclusionsMap(plainMap);

    const nextMapJson = JSON.stringify(plainMap);
    const changed = nextMapJson !== prevMapJson;

    // Immediately filter any cached line rosters so excluded MPs vanish without waiting for master change
    if (changed) {
      ALL_LINES.forEach(line => {
        const exAbs = getExcludedMpKeys(line, 'abs');
        const exAch = getExcludedMpKeys(line, 'ach');
        if (exAbs.size > 0 && safeGetItem(`line_mp_abs_${line}`)) {
          const curAbs = loadLineRoster(line);
          saveLineRoster(line, curAbs.filter(m => !isMpExcludedFromModule(exAbs, m)));
        }
        if (exAch.size > 0 && safeGetItem(`line_mp_ach_${line}`)) {
          const curAch = loadAchievementLineRoster(line);
          saveAchievementLineRoster(line, curAch.filter(m => !isMpExcludedFromModule(exAch, m)));
        }
      });
    }

    return { ok: true, changed };
  }

  function loadAchievementLineRoster(activeLine) {
    const canon = canonicalLineName(activeLine) || activeLine;
    const achKey = `line_mp_ach_${canon}`;
    const master = getMasterPool();
    const masterHasReal = hasRealManpower(master);
    const excludedAch = getExcludedMpKeys(canon, 'ach');
    try {
      const raw = safeGetItem(achKey);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          let norm = parsed.map(normalizeMpRecord);
          if (masterHasReal) norm = norm.filter(m => !isDemoNik(m.nik));
          if (excludedAch.size > 0) norm = norm.filter(m => !isMpExcludedFromModule(excludedAch, m));
          syncIdentities(norm);
          return norm;
        }
      }
    } catch (_e) { /* ignore */ }
    const full = loadLineRoster(canon);
    const direct = full.filter(m => (m.proses || 'DIRECT').toUpperCase().trim() === 'DIRECT');
    const base = (direct.length > 0 ? direct : full).filter(m => !isMpExcludedFromModule(excludedAch, m));
    return base;
  }

  function saveAchievementLineRoster(activeLine, list) {
    const canon = canonicalLineName(activeLine) || activeLine;
    const norm = (list || []).map(normalizeMpRecord);
    syncIdentities(norm);
    try {
      safeSetItem(`line_mp_ach_${canon}`, JSON.stringify(norm));
    } catch (_e) { /* ignore */ }
    return norm;
  }

  function isMpActiveOnDate(mp, yOrIso, mOpt, dOpt) {
    if (!mp || !mp.joinDate) return true;
    const joinDt = parseFlexibleDate(mp.joinDate);
    if (!joinDt) return true;
    let dayDt = null;
    if (yOrIso instanceof Date) {
      dayDt = new Date(yOrIso.getFullYear(), yOrIso.getMonth(), yOrIso.getDate());
    } else if (typeof yOrIso === 'string') {
      const parsed = parseFlexibleDate(yOrIso);
      if (parsed) dayDt = new Date(parsed.getFullYear(), parsed.getMonth(), parsed.getDate());
    } else if (yOrIso && mOpt && dOpt) {
      dayDt = new Date(Number(yOrIso), Number(mOpt) - 1, Number(dOpt));
    }
    if (!dayDt || Number.isNaN(dayDt.getTime())) return true;
    const joinMid = new Date(joinDt.getFullYear(), joinDt.getMonth(), joinDt.getDate());
    return dayDt.getTime() >= joinMid.getTime();
  }

  function loadWireCollectSectionRoster() {
    const canon = 'WIRE COLLECT';
    const excludedAbs = getExcludedMpKeys(canon, 'abs');
    const absRoster = loadLineRoster(canon);
    const master = getMasterPool();
    const byKey = new Map();

    const addMp = (mp) => {
      if (!mp || !mp.nik) return;
      if (excludedAbs.size > 0 && isMpExcludedFromModule(excludedAbs, mp)) return;
      const info = getIdentityInfo(mp);
      const key = info.mpId || normalizeNikKey(mp.nik) || mp.nik;
      if (!byKey.has(key)) {
        byKey.set(key, normalizeMpRecord(mp));
      }
    };

    if (Array.isArray(absRoster)) {
      absRoster.forEach(addMp);
    }
    if (Array.isArray(master)) {
      master.forEach(mp => {
        if (!mp) return;
        const lineMatch = resolveMpCanonicalLine(mp) === canon;
        const secUpper = String(mp.section || '').toUpperCase();
        if (lineMatch || secUpper.includes('WIRE COLLECT')) {
          addMp(mp);
        }
      });
    }
    return Array.from(byKey.values());
  }

  /**
   * Reconciles a line's roster authoritatively against the latest Master Pool + any live GSheets NIKs
   * that actually have Attendance/Achievement data in this line:
   * - Respects independent per-module exclusions (Absensi vs Achievements)
   * - Removes stale demo MPs when real GSheets Master Pool is present
   * - Includes ALL MPs from Master Pool belonging to this line (directOnly optional for Achievement)
   * - Includes any non-excluded MP whose NIK has real data in extraActiveNiks (with leading-zero normalization)
   */
  function reconcileLineRosterWithMaster(activeLine, masterPool, extraActiveNiks, options) {
    const canon = canonicalLineName(activeLine) || activeLine;
    const opts = options || {};
    const directOnly = Boolean(opts.directOnly);
    const mod = directOnly ? 'ach' : 'abs';
    const excludedSet = getExcludedMpKeys(canon, mod);

    const pool = Array.isArray(masterPool) && masterPool.length > 0 ? masterPool : getMasterPool();
    const realPool = hasRealManpower(pool);

    const activeNikSet = new Set();
    (extraActiveNiks || []).forEach(n => {
      const s = String(n || '').trim();
      if (!s) return;
      activeNikSet.add(s);
      const sn = normalizeNikKey(s);
      if (sn) activeNikSet.add(sn);
    });

    const byKey = new Map();
    const poolByNik = new Map();
    const poolById = new Map();

    pool.forEach(mp => {
      if (!mp || !mp.nik) return;
      if (realPool && isDemoNik(mp.nik)) return;
      const info = getIdentityInfo(mp);
      const id = info.mpId || mp.nik;
      poolById.set(id, mp);
      poolByNik.set(mp.nik, mp);
      const sn = normalizeNikKey(mp.nik);
      if (sn && !poolByNik.has(sn)) poolByNik.set(sn, mp);
      (info.allNiks || []).forEach(n => {
        poolByNik.set(n, mp);
        const asn = normalizeNikKey(n);
        if (asn && !poolByNik.has(asn)) poolByNik.set(asn, mp);
      });
    });

    const addEntry = (mp) => {
      if (!mp || !mp.nik) return;
      if (isMpExcludedFromModule(excludedSet, mp)) return;
      const info = getIdentityInfo(mp);
      const key = info.mpId || mp.nik;
      if (!byKey.has(key)) {
        byKey.set(key, { ...mp, mpId: key });
      }
    };

    // 1. Authoritative Master Pool members belonging to this line
    const lineMembers = pool.filter(mp => {
      if (!mp || !mp.nik) return false;
      if (realPool && isDemoNik(mp.nik)) return false;
      return resolveMpCanonicalLine(mp) === canon;
    });

    const directMembers = directOnly
      ? lineMembers.filter(m => (m.proses || 'DIRECT').toUpperCase().trim() === 'DIRECT')
      : lineMembers;

    const baseMembers = (directOnly && directMembers.length > 0) ? directMembers : lineMembers;
    baseMembers.forEach(addEntry);

    // 2. Include ANY Master MP whose NIK actually has live GSheets data in this line!
    activeNikSet.forEach(nik => {
      const found = poolByNik.get(nik) || poolByNik.get(normalizeNikKey(nik));
      if (found) {
        addEntry(found);
      } else {
        const histMatch = lineMembers.find(m =>
          getAllNiksForMp(m).some(an => an === nik || normalizeNikKey(an) === normalizeNikKey(nik))
        );
        if (histMatch) {
          addEntry(histMatch);
        }
      }
    });

    // 3. Preserve previously-added real MPs (unless excluded from this module)
    if (opts.previousList && Array.isArray(opts.previousList)) {
      opts.previousList.forEach(localMp => {
        if (!localMp || !localMp.nik) return;
        if (realPool && isDemoNik(localMp.nik)) return;
        if (isMpExcludedFromModule(excludedSet, localMp)) return;
        const info = getIdentityInfo(localMp);
        const found = poolByNik.get(localMp.nik) || poolByNik.get(normalizeNikKey(localMp.nik)) || poolById.get(info.mpId);
        if (found) {
          const foundLine = resolveMpCanonicalLine(found);
          const hasData = getAllNiksForMp(found).some(n => activeNikSet.has(n) || activeNikSet.has(normalizeNikKey(n)));
          const isDirect = (found.proses || 'DIRECT').toUpperCase().trim() === 'DIRECT';
          if (foundLine === canon && (!directOnly || isDirect || hasData)) {
            addEntry({ ...found, shift: found.shift || localMp.shift });
          } else if (hasData) {
            addEntry(found);
          }
        }
      });
    }

    const sorted = Array.from(byKey.values()).sort((a, b) =>
      (a.shift || '').localeCompare(b.shift || '') || (a.name || '').localeCompare(b.name || '')
    );

    if (directOnly) {
      if (lineMembers.length > 0 && !safeGetItem(`line_mp_abs_${canon}`)) {
        const excludedAbs = getExcludedMpKeys(canon, 'abs');
        const sortedFull = lineMembers
          .filter(m => !isMpExcludedFromModule(excludedAbs, m))
          .sort((a, b) => (a.shift || '').localeCompare(b.shift || '') || (a.name || '').localeCompare(b.name || ''));
        saveLineRoster(canon, sortedFull);
      }
      return saveAchievementLineRoster(canon, sorted);
    }

    return saveLineRoster(canon, sorted);
  }

  function reconcileAllLineRostersFromMaster(masterPool) {
    const pool = Array.isArray(masterPool) && masterPool.length > 0 ? masterPool : getMasterPool();
    const counts = {};
    ALL_LINES.forEach(line => {
      const full = reconcileLineRosterWithMaster(line, pool, [], { directOnly: false });
      reconcileLineRosterWithMaster(line, pool, [], { directOnly: true });
      counts[line] = full.length;
    });
    return counts;
  }

  /**
   * Full resync across Google Sheets Master DB AND all 8 production lines'
   * Attendance & Achievement sheets (fetched in safe 2-line batches to avoid GAS throttling).
   */
  async function syncAllLinesFromGsheets(onProgress, options) {
    const progress = typeof onProgress === 'function' ? onProgress : () => {};
    const opts = options || {};
    const force = Boolean(opts.force);
    const totalSteps = ALL_LINES.length + 1;

    // 1-Read Firebase Manifest + Month Bundle fast path (1 doc read instead of 16+ requests!)
    const fb = typeof window !== 'undefined' ? window.FirebaseBucketSync : null;
    if (fb && typeof fb.refreshFromManifest === 'function') {
      try {
        const now = new Date();
        const targetY = Number(opts.year) || now.getFullYear();
        const targetM = Number(opts.month) || (now.getMonth() + 1);
        progress({ step: 0, total: totalSteps, phase: 'master', message: 'Memeriksa pembaruan Firebase (1-read manifest)...' });
        const mfRes = await fb.refreshFromManifest({ force, year: targetY, month: targetM });
        if (mfRes && mfRes.ok) {
          let master = [];
          if (force) {
            progress({ step: 0, total: totalSteps, phase: 'master', message: 'Menarik Master MP terbaru dari Google Sheets...' });
            const gsMaster = await fetchMasterManpowerFromGsheets({ forceGsheet: true, force: true }).catch(() => []);
            if (Array.isArray(gsMaster) && gsMaster.length > 0) {
              master = gsMaster;
            }
          }
          if (master.length === 0) {
            const masterRes = await fb.fetchMasterBucket({ force: false, expectedVersion: mfRes.manifest ? mfRes.manifest.masterVersion : 0 });
            master = (masterRes && Array.isArray(masterRes.data)) ? masterRes.data : [];
          }
          let migratedChanges = null;
          if (master.length > 0) {
            migratedChanges = validateAndMigrateAllLines(master);
            if (migratedChanges && Array.isArray(migratedChanges.movedLine) && migratedChanges.movedLine.length > 0) {
              await syncLineTransfersToCloud(migratedChanges.movedLine, force ? 'gsheet_sync' : 'app_sync').catch(() => null);
            }
          }
          const targetsRes = await fb.fetchTargetsBucket({ force: false, expectedVersion: mfRes.manifest ? mfRes.manifest.targetsVersion : 0 });
          if (targetsRes && targetsRes.ok && targetsRes.lines) {
            ALL_LINES.forEach((ln) => {
              const entry = targetsRes.lines[ln];
              if (entry && typeof entry === 'object') {
                safeSetItem(`target_proses_${ln}`, JSON.stringify({ main: entry.main || {}, matrix: entry.matrix || {} }));
              }
            });
          }
          const lineReports = [];
          let totalAbsEntries = 0;
          let totalAchEntries = 0;
          for (let i = 0; i < ALL_LINES.length; i++) {
            const line = ALL_LINES[i];
            const ymStr = mfRes.manifest && mfRes.manifest.activeYm && mfRes.manifest.activeYm[line];
            const mYm = typeof ymStr === 'string' && ymStr.match(/^(\d{4})-(\d{2})$/);
            const finalY = mYm ? Number(mYm[1]) : targetY;
            const finalM = mYm ? Number(mYm[2]) : targetM;
            const bktId = `${line.replace(/\s+/g, '_')}_${finalY}_${pad2(finalM)}`;
            const bv = (mfRes.manifest && mfRes.manifest.bucketVersions) || {};
            const bundleVer = Number(bv[`bundle_${finalY}_${pad2(finalM)}`] || 0);
            const expectedAttVer = Math.max(Number(bv[`att_${bktId}`] || 0), bundleVer);
            const expectedAchVer = Math.max(Number(bv[`ach_${bktId}`] || 0), bundleVer);
            const [attRes, achRes] = await Promise.all([
              fb.fetchAttendanceBucket(line, finalY, finalM, { force: false, expectedVersion: expectedAttVer }),
              fb.fetchAchievementBucket(line, finalY, finalM, { force: false, expectedVersion: expectedAchVer })
            ]);
            const absParsed = parseAttendanceResponse(attRes, finalY, finalM);
            const achParsed = parseAchievementResponse(achRes, finalY, finalM);
            if (absParsed.totalEntries > 0) replaceAttendanceStoreFromGsheets(line, finalY, finalM, absParsed.parsed);
            if (achParsed.totalEntries > 0) replaceAchievementStoreFromGsheets(line, finalY, finalM, achParsed.parsed);
            if (absParsed.totalEntries > 0 || achParsed.totalEntries > 0) setActiveGsheetMonth(line, finalY, finalM);
            const fullRoster = reconcileLineRosterWithMaster(line, master, absParsed.activeNiks, { directOnly: false });
            const achRoster = reconcileLineRosterWithMaster(line, master, achParsed.activeNiks, { directOnly: true });
            totalAbsEntries += absParsed.totalEntries;
            totalAchEntries += achParsed.totalEntries;
            const report = {
              line,
              mpCount: fullRoster.length,
              achMpCount: achRoster.length,
              activeYear: finalY,
              activeMonth: finalM,
              absEntries: absParsed.totalEntries,
              absNiks: absParsed.activeNiks.length,
              achEntries: achParsed.totalEntries,
              achNiks: achParsed.activeNiks.length
            };
            lineReports.push(report);
            progress({
              step: 2 + i,
              total: totalSteps,
              phase: 'line',
              line,
              masterCount: master.length,
              report,
              message: `Sync ${i + 1}/${ALL_LINES.length}: Line ${line} (${absParsed.totalEntries} abs · ${achParsed.totalEntries} ach)`
            });
          }
          await broadcastSyncSignal({
            triggeredBy: migratedChanges && migratedChanges.movedLine && migratedChanges.movedLine.length > 0
              ? 'Google Sheets / Firebase Transfer Sync'
              : 'Firebase 1-Read Sync',
            totalMp: master.length,
            changes: {
              fullResync: true,
              totalAbsEntries,
              totalAchEntries,
              readsUsed: mfRes.readsUsed,
              ...(migratedChanges ? {
                movedLine: migratedChanges.movedLine,
                movedSection: migratedChanges.movedSection,
                added: migratedChanges.added,
                removed: migratedChanges.removed,
                migratedDays: migratedChanges.migratedDays
              } : {})
            }
          }).catch(() => {});
          return {
            masterCount: master.length,
            totalAbsEntries,
            totalAchEntries,
            lines: lineReports,
            readsUsed: mfRes.readsUsed
          };
        }
      } catch (_fbSyncErr) {
        console.error('[Sync] Firebase sync gagal:', _fbSyncErr);
        throw _fbSyncErr;
      }
    }

    progress({ step: 0, total: totalSteps, phase: 'master', message: 'Menarik Master Database MP...' });
    const master = await fetchMasterManpowerFromGsheets({ force });
    reconcileAllLineRostersFromMaster(master);

    progress({
      step: 1,
      total: totalSteps,
      phase: 'master_done',
      masterCount: master.length,
      message: `Master MP termuat (${master.length} MP). Menarik data Absensi & Achievement 8 Line...`
    });

    const lineReports = [];
    let completedLines = 0;

    async function syncSingleLine(line) {
      let absRes = null;
      try {
        absRes = await gsheetGet('abs', { action: 'getAttendance', line }, DEFAULT_GSHEET_ABS_URL, { force });
      } catch (_e) { absRes = null; }
      const absParsed = parseAttendanceResponse(absRes);

      const discoveredY = absParsed.year || (getActiveGsheetMonth(line)?.year) || new Date().getFullYear();
      const discoveredM = absParsed.month || (getActiveGsheetMonth(line)?.month) || (new Date().getMonth() + 1);

      let achRes = null;
      try {
        achRes = await gsheetGet('ach', { action: 'getAchievements', year: discoveredY, month: discoveredM, line }, DEFAULT_GSHEET_ACH_URL, { force });
      } catch (_e) { achRes = null; }
      let achParsed = parseAchievementResponse(achRes, discoveredY, discoveredM);

      if (achParsed.totalEntries === 0 && (!achRes || !achRes.quotaRestricted)) {
        try {
          const achFbRes = await gsheetGet('ach', { action: 'getAchievements', line }, DEFAULT_GSHEET_ACH_URL, { force });
          const achFbParsed = parseAchievementResponse(achFbRes);
          if (achFbParsed.totalEntries > 0) achParsed = achFbParsed;
        } catch (_e) { /* ignore */ }
      }

      const finalY = absParsed.year || achParsed.year || discoveredY;
      const finalM = absParsed.month || achParsed.month || discoveredM;

      if (absRes && (absParsed.totalEntries > 0 || absRes.status === 'success' || absRes.data || absRes.attendance)) {
        replaceAttendanceStoreFromGsheets(line, finalY, finalM, absParsed.parsed);
      }
      if (achRes && (achParsed.totalEntries > 0 || achRes.success || achRes.achievements)) {
        replaceAchievementStoreFromGsheets(line, finalY, finalM, achParsed.parsed);
      }
      if (absParsed.totalEntries > 0 || achParsed.totalEntries > 0) {
        setActiveGsheetMonth(line, finalY, finalM);
      }

      // Reconcile both Attendance & Achievement rosters including any active NIKs returned by GSheets
      const fullRoster = reconcileLineRosterWithMaster(line, master, absParsed.activeNiks, { directOnly: false });
      const achRoster = reconcileLineRosterWithMaster(line, master, achParsed.activeNiks, { directOnly: true });

      completedLines++;
      const report = {
        line,
        mpCount: fullRoster.length,
        achMpCount: achRoster.length,
        activeYear: finalY,
        activeMonth: finalM,
        absEntries: absParsed.totalEntries,
        absNiks: absParsed.activeNiks.length,
        achEntries: achParsed.totalEntries,
        achNiks: achParsed.activeNiks.length
      };
      progress({
        step: 1 + completedLines,
        total: totalSteps,
        phase: 'line',
        line,
        masterCount: master.length,
        report,
        message: `Sync ${completedLines}/${ALL_LINES.length}: Line ${line} (${absParsed.totalEntries} abs · ${achParsed.totalEntries} ach)`
      });
      return report;
    }

    // Fetch 2 lines concurrently to avoid burst throttling
    for (let i = 0; i < ALL_LINES.length; i += 2) {
      const batch = ALL_LINES.slice(i, i + 2);
      const results = await Promise.all(batch.map(syncSingleLine));
      results.forEach(r => lineReports.push(r));
    }

    const totalAbsEntries = lineReports.reduce((s, r) => s + r.absEntries, 0);
    const totalAchEntries = lineReports.reduce((s, r) => s + r.achEntries, 0);

    await broadcastSyncSignal({
      triggeredBy: 'Full Sync GSheets',
      totalMp: master.length,
      changes: { fullResync: true, totalAbsEntries, totalAchEntries }
    }).catch(() => {});

    return {
      masterCount: master.length,
      totalAbsEntries,
      totalAchEntries,
      lines: lineReports
    };
  }

  /**
   * Force Refresh cepat untuk 1 Line pada bulan yang sedang difilter saja,
   * lalu menimpa cache di session login.
   */
  let _lastExclusionsSyncAt = 0;

  async function forceRefreshLineFromGsheets(lineName, targetYear, targetMonth, options) {
    const canon = canonicalLineName(lineName) || lineName;
    if (!canon) throw new Error('Nama line tidak valid.');

    const opts = options || {};
    const force = opts.force !== false;
    const scope = (opts.module === 'abs' || opts.module === 'ach') ? opts.module : 'both';
    const now = new Date();
    const cachedActive = getActiveGsheetMonth(canon);
    const reqY = Number(targetYear) || (cachedActive && cachedActive.year) || now.getFullYear();
    const reqM = Number(targetMonth) || (cachedActive && cachedActive.month) || (now.getMonth() + 1);
    const readOpts = { timeoutMs: 30000, force };
    const masterOpts = { forceGsheet: Boolean(opts.forceGsheet || force), force };

    const existingMaster = getMasterPool();
    const needMaster = Boolean(opts.includeMaster) || !Array.isArray(existingMaster) || existingMaster.length === 0;

    const tasks = [];
    const masterIdx = needMaster ? tasks.push(
      fetchMasterManpowerFromGsheets(masterOpts).catch(err => {
        if (err && err.htmlError) throw err;
        return existingMaster;
      })
    ) - 1 : -1;

    const needAbs = scope === 'both' || scope === 'abs' || scope === 'ach';
    const needAch = scope === 'both' || scope === 'ach';

    const absIdx = needAbs ? tasks.push(
      gsheetGet('abs', { action: 'getAttendance', year: reqY, month: reqM, line: canon }, DEFAULT_GSHEET_ABS_URL, readOpts)
    ) - 1 : -1;

    const achIdx = needAch ? tasks.push(
      gsheetGet('ach', { action: 'getAchievements', year: reqY, month: reqM, line: canon }, DEFAULT_GSHEET_ACH_URL, readOpts)
    ) - 1 : -1;

    const sb = getSupabaseSync();
    const targetTask = (sb && typeof sb.fetchLineTarget === 'function')
      ? sb.fetchLineTarget(canon, { force }).catch(() => null)
      : Promise.resolve(null);

    const shouldSyncExcl = force || (Date.now() - _lastExclusionsSyncAt) > 60000;
    const exclTask = shouldSyncExcl
      ? syncLineExclusionsFromCloud({ force }).then((r) => { _lastExclusionsSyncAt = Date.now(); return r; }).catch(() => null)
      : Promise.resolve(null);

    const [results, cloudTarget] = await withTimeout(
      Promise.all([
        Promise.all(tasks),
        targetTask,
        exclTask
      ]),
      35000,
      `Force Refresh Line ${canon} timeout.`
    );
    const masterList = masterIdx >= 0 && Array.isArray(results[masterIdx]) ? results[masterIdx] : existingMaster;
    const absRes = absIdx >= 0 ? results[absIdx] : null;
    const achRes = achIdx >= 0 ? results[achIdx] : null;

    if (cloudTarget && cloudTarget.exists) {
      const normalizedTarget = {
        main: cloudTarget.main || {},
        matrix: cloudTarget.matrix || {}
      };
      safeSetItem(`target_proses_${canon}`, JSON.stringify(normalizedTarget));
    }

    const absParsed = absRes ? parseAttendanceResponse(absRes, reqY, reqM) : { parsed: {}, activeNiks: [], totalEntries: 0 };
    const achParsed = achRes ? parseAchievementResponse(achRes, reqY, reqM) : { parsed: { OUTPUT: {}, WOS: {}, DOWNTIME: {} }, activeNiks: [], totalEntries: 0 };

    const finalY = absParsed.year || achParsed.year || reqY;
    const finalM = absParsed.month || achParsed.month || reqM;

    const validAbs = Boolean(absRes && (absRes.status === 'success' || absRes.data || absRes.attendance || absParsed.totalEntries > 0));
    const validAch = Boolean(achRes && (achRes.success || achRes.achievements || achRes.data || achParsed.totalEntries > 0));

    let nextAttStore = loadMonthStore('attendance', canon, finalY, finalM, () => ({}));
    if (needAbs && validAbs) {
      safeRemoveItem(monthKey('attendance', canon, finalY, finalM));
      nextAttStore = replaceAttendanceStoreFromGsheets(canon, finalY, finalM, absParsed.parsed);
    }

    let nextAchStore = loadMonthStore('achievements', canon, finalY, finalM, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    if (needAch && validAch) {
      safeRemoveItem(monthKey('achievements', canon, finalY, finalM));
      nextAchStore = replaceAchievementStoreFromGsheets(canon, finalY, finalM, achParsed.parsed);
    }

    setActiveGsheetMonth(canon, finalY, finalM);

    const safeMaster = Array.isArray(masterList) ? masterList : [];
    const lineRoster = safeMaster.length > 0
      ? reconcileLineRosterWithMaster(canon, safeMaster, absParsed.activeNiks, { directOnly: false })
      : loadLineRoster(canon);
    const achRoster = safeMaster.length > 0
      ? reconcileLineRosterWithMaster(canon, safeMaster, achParsed.activeNiks, { directOnly: true })
      : loadAchievementLineRoster(canon);

    return {
      ok: true,
      line: canon,
      year: finalY,
      month: finalM,
      masterCount: safeMaster.length,
      masterPool: safeMaster,
      absEntries: absParsed.totalEntries,
      achEntries: achParsed.totalEntries,
      lineRoster,
      achRoster,
      attendanceStore: nextAttStore,
      achievementStore: nextAchStore,
      targetConfig: (cloudTarget && cloudTarget.exists) ? { main: cloudTarget.main || {}, matrix: cloudTarget.matrix || {} } : null
    };
  }

  /* ================= TRANSFER LOG & NON-DESTRUCTIVE MIGRATION ================= */
  function loadTransferLog() {
    try {
      const raw = safeGetItem(TRANSFER_LOG_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (e) { /* ignore */ }
    return [];
  }

  function saveTransferLog(logs) {
    try {
      safeSetItem(TRANSFER_LOG_KEY, JSON.stringify((logs || []).slice(-300)));
    } catch (e) { /* ignore */ }
  }

  function recordTransfer(entry) {
    const logs = loadTransferLog();
    logs.push({
      id: `TRF_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      ...entry
    });
    saveTransferLog(logs);
  }

  const MIGRATION_AUDIT_KEY = 'mp_migration_audit_v1';

  function loadMigrationAuditLog() {
    try {
      const raw = safeGetItem(MIGRATION_AUDIT_KEY);
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return arr;
      }
    } catch (_e) { /* ignore */ }
    return [];
  }

  function saveMigrationAuditLog(list) {
    try {
      safeSetItem(MIGRATION_AUDIT_KEY, JSON.stringify((list || []).slice(-400)));
    } catch (_e) { /* ignore */ }
  }

  function countMpRecordsInLine(mp, lineName) {
    const fromLine = canonicalLineName(lineName);
    if (!fromLine) return { attendanceDays: 0, achievementDays: 0 };
    const allNiks = getAllNiksForMp(mp);
    if (allNiks.length === 0) return { attendanceDays: 0, achievementDays: 0 };

    let attendanceDays = 0;
    let achievementDays = 0;

    listStoredMonths('attendance', fromLine).forEach(({ year, month }) => {
      const src = loadMonthStore('attendance', fromLine, year, month, () => ({}));
      allNiks.forEach(nik => {
        if (src[nik] && typeof src[nik] === 'object') {
          attendanceDays += Object.values(src[nik]).filter(v => v !== '' && v !== null && v !== undefined).length;
        }
      });
    });

    listStoredMonths('achievements', fromLine).forEach(({ year, month }) => {
      const src = loadMonthStore('achievements', fromLine, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
      const outMap = src.OUTPUT || {};
      allNiks.forEach(nik => {
        if (outMap[nik] && typeof outMap[nik] === 'object') {
          achievementDays += Object.values(outMap[nik]).filter(v => v !== '' && v !== null && v !== undefined).length;
        }
      });
    });

    return { attendanceDays, achievementDays };
  }

  function queueSyncConflicts(prevList, nextList, sourceLabel) {
    const prevByKey = new Map();
    (prevList || []).forEach(mp => {
      const info = getIdentityInfo(mp);
      const key = info.mpId || mp.nik;
      prevByKey.set(key, {
        mp,
        line: resolveMpCanonicalLine(mp),
        section: mp.section || '-'
      });
    });

    // Also include stored line rosters in case previous master was already updated
    ALL_LINES.forEach(line => {
      readStoredLineRosterRaw(line).forEach(mp => {
        const info = getIdentityInfo(mp);
        const key = info.mpId || mp.nik;
        if (!prevByKey.has(key)) {
          prevByKey.set(key, { mp, line, section: mp.section || '-' });
        }
      });
    });

    const auditList = loadMigrationAuditLog();
    const addedConflicts = [];

    (nextList || []).forEach(mp => {
      const norm = normalizeMpRecord(mp);
      const info = getIdentityInfo(norm);
      const key = info.mpId || norm.nik;
      const prev = prevByKey.get(key);
      if (!prev) return;

      const toLine = resolveMpCanonicalLine(norm);
      const toSection = norm.section || '-';
      const lineChanged = Boolean(prev.line && toLine && prev.line !== toLine);
      const secChanged = prev.section !== toSection;

      if (!lineChanged && !secChanged) return;

      // Avoid duplicating an identical PENDING conflict
      const dupPending = auditList.some(a =>
        a.status === 'PENDING' &&
        (a.mpId === key || a.nik === norm.nik) &&
        a.fromLine === prev.line &&
        a.toLine === toLine &&
        a.fromSection === prev.section &&
        a.toSection === toSection
      );
      if (dupPending) return;

      const impact = countMpRecordsInLine(norm, prev.line);
      const entry = {
        id: `AUD_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        createdAt: new Date().toISOString(),
        mpId: key,
        nik: norm.nik,
        name: norm.name,
        shift: norm.shift,
        conflictType: lineChanged && secChanged ? 'LINE_AND_SECTION' : (lineChanged ? 'LINE_CHANGE' : 'SECTION_CHANGE'),
        fromLine: prev.line,
        toLine: toLine || prev.line,
        fromSection: prev.section,
        toSection,
        source: sourceLabel || 'Distribusi MP',
        estimatedAttDays: impact.attendanceDays,
        estimatedAchDays: impact.achievementDays,
        status: 'PENDING',
        reviewedAt: null,
        migratedAttDays: 0,
        migratedAchDays: 0
      };
      auditList.push(entry);
      addedConflicts.push(entry);
    });

    if (addedConflicts.length > 0) {
      saveMigrationAuditLog(auditList);
    }
    return addedConflicts;
  }

  function approveMigrationAuditItem(auditId) {
    const auditList = loadMigrationAuditLog();
    const item = auditList.find(a => a.id === auditId);
    if (!item || item.status !== 'PENDING') return null;

    const master = getMasterPool();
    let targetMp = master.find(m => m.nik === item.nik || getIdentityInfo(m).mpId === item.mpId);
    if (!targetMp) {
      targetMp = normalizeMpRecord({ nik: item.nik, name: item.name, line: item.toLine, section: item.toSection, shift: item.shift || 'Shift A' });
    }

    let moved = { movedAttendanceDays: 0, movedAchievementDays: 0 };
    if (item.fromLine && item.toLine && item.fromLine !== item.toLine) {
      moved = migrateMpRecordsAcrossLines(targetMp, item.fromLine, item.toLine);
      void syncLineTransfersToCloud([{
        nik: item.nik,
        allNiks: getAllNiksForMp(targetMp),
        name: item.name,
        fromLine: item.fromLine,
        toLine: item.toLine
      }], 'audit_approve').catch(() => null);

      // Update old and new line rosters safely
      const oldRoster = readStoredLineRosterRaw(item.fromLine).filter(m => m.nik !== item.nik && getIdentityInfo(m).mpId !== item.mpId);
      saveLineRoster(item.fromLine, oldRoster);

      const newRoster = readStoredLineRosterRaw(item.toLine).filter(m => m.nik !== item.nik && getIdentityInfo(m).mpId !== item.mpId);
      newRoster.push({ ...targetMp, line: item.toLine, section: item.toSection, explicitLine: true });
      saveLineRoster(item.toLine, newRoster);

      recordTransfer({
        type: 'LINE_TRANSFER',
        mpId: item.mpId,
        nik: item.nik,
        name: item.name,
        fromLine: item.fromLine,
        toLine: item.toLine,
        fromSection: item.fromSection,
        toSection: item.toSection,
        movedAttendanceDays: moved.movedAttendanceDays,
        movedAchievementDays: moved.movedAchievementDays,
        approvedViaAudit: true
      });
    } else if (item.fromSection !== item.toSection) {
      const roster = readStoredLineRosterRaw(item.toLine).map(m =>
        (m.nik === item.nik || getIdentityInfo(m).mpId === item.mpId)
          ? { ...m, section: item.toSection }
          : m
      );
      if (roster.length > 0) saveLineRoster(item.toLine, roster);

      recordTransfer({
        type: 'SECTION_TRANSFER',
        mpId: item.mpId,
        nik: item.nik,
        name: item.name,
        line: item.toLine,
        fromSection: item.fromSection,
        toSection: item.toSection,
        approvedViaAudit: true
      });
    }

    // Ensure master pool reflects approved Line/Section
    const updatedMaster = master.map(m =>
      (m.nik === item.nik || getIdentityInfo(m).mpId === item.mpId)
        ? normalizeMpRecord({ ...m, line: item.toLine, section: item.toSection, explicitLine: true })
        : m
    );
    saveMasterPool(updatedMaster);

    item.status = 'APPROVED';
    item.reviewedAt = new Date().toISOString();
    item.migratedAttDays = moved.movedAttendanceDays;
    item.migratedAchDays = moved.movedAchievementDays;
    saveMigrationAuditLog(auditList);
    return item;
  }

  function rejectMigrationAuditItem(auditId) {
    const auditList = loadMigrationAuditLog();
    const item = auditList.find(a => a.id === auditId);
    if (!item || item.status !== 'PENDING') return null;

    item.status = 'REJECTED';
    item.reviewedAt = new Date().toISOString();
    saveMigrationAuditLog(auditList);
    return item;
  }

  function getMpTransfers(mp) {
    const info = getIdentityInfo(mp);
    const niks = new Set(getAllNiksForMp(mp));
    return loadTransferLog().filter(t =>
      (info.mpId && t.mpId === info.mpId) ||
      (t.nik && niks.has(t.nik))
    );
  }

  /**
   * Moves an MP's attendance & achievement records from oldLine to newLine
   * WITHOUT overwriting any existing data in newLine and WITHOUT touching other MPs.
   */
  function migrateMpRecordsAcrossLines(mp, oldLine, newLine) {
    const fromLine = canonicalLineName(oldLine);
    const toLine = canonicalLineName(newLine);
    if (!fromLine || !toLine || fromLine === toLine) return { movedAttendanceDays: 0, movedAchievementDays: 0 };

    const allNiks = getAllNiksForMp(mp);
    if (allNiks.length === 0) return { movedAttendanceDays: 0, movedAchievementDays: 0 };

    let movedAttendanceDays = 0;
    let movedAchievementDays = 0;

    // 1. Move Attendance month stores
    const attMonths = listStoredMonths('attendance', fromLine);
    attMonths.forEach(({ year, month }) => {
      const src = loadMonthStore('attendance', fromLine, year, month, () => ({}));
      const dst = loadMonthStore('attendance', toLine, year, month, () => ({}));
      let srcChanged = false;
      let dstChanged = false;

      allNiks.forEach(nik => {
        if (src[nik] && typeof src[nik] === 'object') {
          if (!dst[nik]) dst[nik] = {};
          Object.keys(src[nik]).forEach(dayKey => {
            if (dst[nik][dayKey] === undefined || dst[nik][dayKey] === '') {
              dst[nik][dayKey] = src[nik][dayKey];
              dstChanged = true;
              movedAttendanceDays++;
            }
          });
          delete src[nik];
          srcChanged = true;
        }
      });

      if (dstChanged) saveMonthStore('attendance', toLine, year, month, dst);
      if (srcChanged) saveMonthStore('attendance', fromLine, year, month, src);
    });

    // 2. Move Achievements month stores
    const achMonths = listStoredMonths('achievements', fromLine);
    const metrics = ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'];
    achMonths.forEach(({ year, month }) => {
      const src = loadMonthStore('achievements', fromLine, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
      const dst = loadMonthStore('achievements', toLine, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
      let srcChanged = false;
      let dstChanged = false;

      metrics.forEach(metric => {
        if (!src[metric]) src[metric] = {};
        if (!dst[metric]) dst[metric] = {};
        allNiks.forEach(nik => {
          if (src[metric][nik] && typeof src[metric][nik] === 'object') {
            if (!dst[metric][nik]) dst[metric][nik] = {};
            Object.keys(src[metric][nik]).forEach(dayKey => {
              if (dst[metric][nik][dayKey] === undefined || dst[metric][nik][dayKey] === '') {
                dst[metric][nik][dayKey] = src[metric][nik][dayKey];
                dstChanged = true;
                if (metric === 'OUTPUT') movedAchievementDays++;
              }
            });
            delete src[metric][nik];
            srcChanged = true;
          }
        });
      });

      if (dstChanged) saveMonthStore('achievements', toLine, year, month, dst);
      if (srcChanged) saveMonthStore('achievements', fromLine, year, month, src);
    });

    return { movedAttendanceDays, movedAchievementDays };
  }

  async function syncLineTransfersToCloud(transfers, sourceLabel) {
    const fb = typeof global !== 'undefined' ? global.FirebaseBucketSync : null;
    if (!fb || typeof fb.migrateMpLineTransfersInFirestore !== 'function') {
      return { ok: false, skipped: true, movedAttendanceDays: 0, movedAchievementDays: 0 };
    }
    const list = (Array.isArray(transfers) ? transfers : [])
      .filter(t => t && t.fromLine && t.toLine && canonicalLineName(t.fromLine) !== canonicalLineName(t.toLine))
      .map(t => ({
        nik: t.nik,
        oldNik: t.oldNik || '',
        allNiks: Array.isArray(t.allNiks) && t.allNiks.length > 0 ? t.allNiks : [t.nik],
        name: t.name || t.nik,
        fromLine: canonicalLineName(t.fromLine) || t.fromLine,
        toLine: canonicalLineName(t.toLine) || t.toLine
      }));
    if (list.length === 0) {
      return { ok: true, skipped: true, movedAttendanceDays: 0, movedAchievementDays: 0 };
    }
    return fb.migrateMpLineTransfersInFirestore(list, {
      source: sourceLabel || 'mp_transfer',
      updatedBy: 'Distribusi MP Transfer'
    });
  }

  function readStoredLineRosterRaw(line) {
    const canon = canonicalLineName(line) || line;
    const candidates = [`line_mp_unified_${canon}`, `line_mp_${canon}`, `line_mp_abs_${canon}`];
    for (const k of candidates) {
      try {
        const raw = safeGetItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (Array.isArray(parsed)) return parsed.map(normalizeMpRecord);
        }
      } catch (e) { /* ignore */ }
    }
    return [];
  }

  /**
   * Validates ALL 8 lines against the latest Master DB:
   * - Detects MP line transfers, moves roster membership & historical data without overwriting
   * - Detects MP section/shift/name/joinDate updates in place without touching existing data
   * - Detects NIK changes via identity registry without losing records
   */
  function validateAndMigrateAllLines(latestMasterList) {
    const summary = {
      movedLine: [],
      movedSection: [],
      added: [],
      removed: [],
      migratedDays: 0
    };

    // 1. Capture PREVIOUS locations from stored line rosters & previous master pool BEFORE overwriting Master Pool
    const prevLocationByMpId = {};

    const prevMaster = getMasterPool();
    prevMaster.forEach(mp => {
      const info = getIdentityInfo(mp);
      const key = info.mpId || mp.nik;
      const canon = resolveMpCanonicalLine(mp);
      if (canon) prevLocationByMpId[key] = { line: canon, section: mp.section, shift: mp.shift, mp };
    });

    ALL_LINES.forEach(line => {
      const roster = readStoredLineRosterRaw(line);
      roster.forEach(mp => {
        const info = getIdentityInfo(mp);
        const key = info.mpId || mp.nik;
        prevLocationByMpId[key] = { line, section: mp.section, shift: mp.shift, mp };
      });
    });

    // 2. Now persist latest master pool & sync identities
    const master = saveMasterPool(latestMasterList);

    // Group master list by canonical line
    const newRosterByLine = {};
    ALL_LINES.forEach(line => { newRosterByLine[line] = []; });
    const activeMpIdsInMaster = new Set();

    master.forEach(mp => {
      const targetLine = resolveMpCanonicalLine(mp);
      const info = getIdentityInfo(mp);
      const key = info.mpId || mp.nik;
      activeMpIdsInMaster.add(key);

      const prev = prevLocationByMpId[key];
      if (prev) {
        if (targetLine && prev.line !== targetLine) {
          // MP moved to a different Line -> move data cleanly without overwriting!
          const res = migrateMpRecordsAcrossLines(mp, prev.line, targetLine);
          summary.migratedDays += (res.movedAttendanceDays + res.movedAchievementDays);
          const item = {
            mpId: key,
            nik: mp.nik,
            name: mp.name,
            fromLine: prev.line,
            toLine: targetLine,
            fromSection: prev.section,
            toSection: mp.section,
            movedAttendanceDays: res.movedAttendanceDays,
            movedAchievementDays: res.movedAchievementDays
          };
          summary.movedLine.push(item);
          recordTransfer({ type: 'LINE_TRANSFER', ...item });
        } else if (prev.section !== mp.section) {
          const item = {
            mpId: key,
            nik: mp.nik,
            name: mp.name,
            line: targetLine || prev.line,
            fromSection: prev.section,
            toSection: mp.section
          };
          summary.movedSection.push(item);
          recordTransfer({ type: 'SECTION_TRANSFER', ...item });
        }
      } else if (targetLine) {
        summary.added.push({ nik: mp.nik, name: mp.name, line: targetLine, section: mp.section });
      }

      if (prev && targetLine && prev.line !== targetLine) {
        // MP explicitly moved to another line -> clear stale exclusions & resolve any orphan alert
        unexcludeMpFromModule(targetLine, 'both', mp);
        try { resolveOrphanMpAlertLocalOnly(mp.nik); } catch (_e) { /* ignore */ }
      }
      if (prev && targetLine && String(prev.mp?.proses || 'DIRECT').toUpperCase() !== 'DIRECT' && String(mp.proses || 'DIRECT').toUpperCase() === 'DIRECT') {
        unexcludeMpFromModule(targetLine, 'ach', mp);
      }

      if (targetLine && newRosterByLine[targetLine]) {
        newRosterByLine[targetLine].push({ ...mp, line: targetLine, mpId: info.mpId });
      }
    });

    // Track removed MPs (still do NOT wipe their historical records)
    Object.keys(prevLocationByMpId).forEach(key => {
      if (!activeMpIdsInMaster.has(key)) {
        const prev = prevLocationByMpId[key];
        summary.removed.push({ nik: prev.mp.nik, name: prev.mp.name, line: prev.line });
        try { resolveOrphanMpAlertLocalOnly(prev.mp.nik); } catch (_e) { /* ignore */ }
      }
    });

    // Also auto-resolve orphan alerts whose MP moved to a new line in Master Pool or no longer exists
    // Collect all changes first and emit at most ONE broadcastSyncSignal at the end to avoid sync storms
    const resolvedOrphansBatch = [];
    try {
      const activeAlerts = loadOrphanMpAlerts();
      if (activeAlerts.length > 0) {
        const masterByNik = new Map();
        master.forEach(m => {
          masterByNik.set(m.nik, m);
          const sn = normalizeNikKey(m.nik);
          if (sn && !masterByNik.has(sn)) masterByNik.set(sn, m);
        });
        activeAlerts.forEach(al => {
          const found = masterByNik.get(al.nik) || masterByNik.get(normalizeNikKey(al.nik));
          if (!found) {
            resolveOrphanMpAlertLocalOnly(al.nik);
            resolvedOrphansBatch.push({ nik: al.nik, resolvedToLine: 'DELETED_FROM_MASTER' });
          } else {
            const curLine = resolveMpCanonicalLine(found);
            if (curLine && al.removedFromLine && curLine !== canonicalLineName(al.removedFromLine)) {
              unexcludeMpFromModule(curLine, 'both', found);
              resolveOrphanMpAlertLocalOnly(al.nik);
              resolvedOrphansBatch.push({ nik: al.nik, resolvedToLine: curLine });
            }
          }
        });
      }
    } catch (_e) { /* ignore */ }

    // Save updated rosters for BOTH Absensi and Achievements across all 8 lines
    ALL_LINES.forEach(line => {
      const excludedAbs = getExcludedMpKeys(line, 'abs');
      const excludedAch = getExcludedMpKeys(line, 'ach');
      const sortedAbs = newRosterByLine[line]
        .filter(m => !isMpExcludedFromModule(excludedAbs, m))
        .sort((a, b) =>
          (a.shift || '').localeCompare(b.shift || '') || (a.name || '').localeCompare(b.name || '')
        );
      saveLineRoster(line, sortedAbs);

      const sortedAch = newRosterByLine[line]
        .filter(m =>
          String(m.proses || 'DIRECT').toUpperCase().trim() === 'DIRECT' &&
          !isMpExcludedFromModule(excludedAch, m)
        )
        .sort((a, b) =>
          (a.shift || '').localeCompare(b.shift || '') || (a.name || '').localeCompare(b.name || '')
        );
      saveAchievementLineRoster(line, sortedAch);
    });

    if (resolvedOrphansBatch.length > 0) {
      const sb = getSupabaseSync();
      if (sb && typeof sb.resolveOrphanMpAlert === 'function') {
        void Promise.allSettled(
          resolvedOrphansBatch.map(item => sb.resolveOrphanMpAlert(item.nik, item.resolvedToLine))
        );
      }
      const lastNik = resolvedOrphansBatch[resolvedOrphansBatch.length - 1].nik;
      void broadcastSyncSignal({
        triggeredBy: 'Update Status MP Tanpa Line',
        totalMp: master.length,
        changes: {
          orphanAlertsChanged: true,
          resolvedOrphanNik: lastNik,
          resolvedOrphanNiks: resolvedOrphansBatch.map(item => item.nik)
        },
        orphanAlertsChanged: true,
        resolvedOrphanNik: lastNik
      }).catch(() => {});
    }

    return summary;
  }

  /* ================= ORPHAN MP ("TIDAK MEMILIKI LINE LAIN") & INDIRECT HELPERS ================= */
  const ORPHAN_ALERTS_KEY = 'mp_orphan_alerts_v1';

  function loadOrphanMpAlerts() {
    try {
      const raw = safeGetItem(ORPHAN_ALERTS_KEY);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed.filter(a => a && a.nik);
      }
    } catch (_e) { /* ignore */ }
    return [];
  }

  function saveOrphanMpAlerts(list) {
    const dedup = new Map();
    (Array.isArray(list) ? list : []).forEach(item => {
      const nik = String(item?.nik || '').trim();
      if (!nik) return;
      dedup.set(nik, {
        id: item.id || `ORPHAN_${nik}`,
        nik,
        mpId: item.mpId || nik,
        name: String(item.name || nik).trim(),
        removedFromLine: canonicalLineName(item.removedFromLine) || String(item.removedFromLine || '').trim(),
        section: String(item.section || '-').trim(),
        shift: String(item.shift || 'Shift A').trim(),
        createdAt: item.createdAt || new Date().toISOString()
      });
    });
    const out = Array.from(dedup.values()).sort((a, b) =>
      String(b.createdAt || '').localeCompare(String(a.createdAt || ''))
    );
    try {
      safeSetItem(ORPHAN_ALERTS_KEY, JSON.stringify(out));
    } catch (_e) { /* ignore */ }
    return out;
  }

  function resolveOrphanMpAlertLocalOnly(nik) {
    const cleanNik = String(nik || '').trim();
    if (!cleanNik) return loadOrphanMpAlerts();
    const normNik = normalizeNikKey(cleanNik);
    const next = loadOrphanMpAlerts().filter(a =>
      a.nik !== cleanNik && (!normNik || normalizeNikKey(a.nik) !== normNik)
    );
    return saveOrphanMpAlerts(next);
  }

  async function syncOrphanMpAlertsFromCloud() {
    const sb = getSupabaseSync();
    if (!sb || typeof sb.fetchOrphanMpAlerts !== 'function') {
      return loadOrphanMpAlerts();
    }
    try {
      const cloudAlerts = await sb.fetchOrphanMpAlerts();
      if (Array.isArray(cloudAlerts)) {
        return saveOrphanMpAlerts(cloudAlerts);
      }
    } catch (_e) { /* fallback local */ }
    return loadOrphanMpAlerts();
  }

  function findOtherActiveLinesForMp(mpOrNik, excludedLine) {
    const canonExcl = canonicalLineName(excludedLine) || String(excludedLine || '').trim();
    const nik = typeof mpOrNik === 'string' ? mpOrNik.trim() : String(mpOrNik?.nik || '').trim();
    const normNik = normalizeNikKey(nik);
    if (!nik) return [];

    const isSame = (m) => m && (m.nik === nik || (normNik && normalizeNikKey(m.nik) === normNik));
    const otherLines = [];

    ALL_LINES.forEach(line => {
      if (line === canonExcl) return;
      const roster = loadLineRoster(line);
      if (roster.some(isSame)) {
        otherLines.push(line);
      }
    });

    return otherLines;
  }

  async function reportOrphanedMpAlert(alertInfo) {
    const nik = String(alertInfo?.nik || '').trim();
    if (!nik) return null;
    const removedLine = canonicalLineName(alertInfo?.removedFromLine) || String(alertInfo?.removedFromLine || '').trim();
    const alertObj = {
      id: `ORPHAN_${nik}`,
      nik,
      mpId: String(alertInfo?.mpId || nik).trim(),
      name: String(alertInfo?.name || nik).trim(),
      removedFromLine: removedLine,
      section: String(alertInfo?.section || '-').trim(),
      shift: String(alertInfo?.shift || 'Shift A').trim(),
      createdAt: new Date().toISOString()
    };

    const existing = loadOrphanMpAlerts().filter(a => a.nik !== nik);
    existing.unshift(alertObj);
    saveOrphanMpAlerts(existing);

    const sb = getSupabaseSync();
    if (sb && typeof sb.upsertOrphanMpAlert === 'function') {
      try {
        await sb.upsertOrphanMpAlert(alertObj);
      } catch (_e) { /* keep local alert */ }
    }

    try {
      await broadcastSyncSignal({
        triggeredBy: `Keluarkan dari Line ${removedLine}`,
        totalMp: getMasterPool().length,
        changes: { orphanAlertsChanged: true, orphanAlert: alertObj },
        orphanAlertsChanged: true,
        orphanAlert: alertObj
      });
    } catch (_e) { /* ignore */ }

    return alertObj;
  }

  async function resolveOrphanMpAlert(nik, resolvedToLine) {
    const cleanNik = String(nik || '').trim();
    if (!cleanNik) return false;
    resolveOrphanMpAlertLocalOnly(cleanNik);

    const sb = getSupabaseSync();
    if (sb && typeof sb.resolveOrphanMpAlert === 'function') {
      try {
        await sb.resolveOrphanMpAlert(cleanNik, resolvedToLine || 'RESOLVED');
      } catch (_e) { /* ignore */ }
    }

    try {
      await broadcastSyncSignal({
        triggeredBy: 'Update Status MP Tanpa Line',
        totalMp: getMasterPool().length,
        changes: { orphanAlertsChanged: true, resolvedOrphanNik: cleanNik },
        orphanAlertsChanged: true,
        resolvedOrphanNik: cleanNik
      });
    } catch (_e) { /* ignore */ }

    return true;
  }

  async function setMpIndirectAcrossSystem(mpOrNik, activeLine) {
    const canon = canonicalLineName(activeLine) || String(activeLine || '').trim();
    const nik = typeof mpOrNik === 'string' ? mpOrNik.trim() : String(mpOrNik?.nik || '').trim();
    const normNik = normalizeNikKey(nik);
    if (!nik) return { ok: false, error: 'NIK tidak valid.' };

    const isSame = (m) => m && (m.nik === nik || (normNik && normalizeNikKey(m.nik) === normNik));

    // 1. Update Master Pool -> proses = 'INDIRECT'
    let pool = getMasterPool();
    let updatedMp = null;
    pool = pool.map(m => {
      if (!isSame(m)) return m;
      updatedMp = normalizeMpRecord({ ...m, proses: 'INDIRECT', kategori: 'INDIRECT' });
      return updatedMp;
    });
    if (!updatedMp && mpOrNik && typeof mpOrNik === 'object') {
      updatedMp = normalizeMpRecord({ ...mpOrNik, line: canon || mpOrNik.line, proses: 'INDIRECT', kategori: 'INDIRECT' });
      pool.push(updatedMp);
    }
    pool = saveMasterPool(pool);

    // 2. Keep in Absensi roster with proses='INDIRECT', remove from Achievements roster
    if (canon) {
      unexcludeMpFromModule(canon, 'abs', updatedMp || nik);
      excludeMpFromModule(canon, 'ach', updatedMp || nik);

      const curAbs = loadLineRoster(canon);
      const nextAbs = curAbs.map(m => (isSame(m) ? normalizeMpRecord({ ...m, proses: 'INDIRECT', kategori: 'INDIRECT' }) : m));
      saveLineRoster(canon, nextAbs);

      const curAch = loadAchievementLineRoster(canon);
      const nextAch = curAch.filter(m => !isSame(m));
      saveAchievementLineRoster(canon, nextAch);
    }

    // 3. Persist to Supabase & Google Sheets Database MP (with local outbox retry queue)
    const sb = getSupabaseSync();
    if (updatedMp && sb && typeof sb.updateSingleManpowerAndSync === 'function') {
      const reg = loadIdentityRegistry();
      const qItem = enqueuePendingSyncItem('updateSingleManpower', 'master', {
        mp: updatedMp,
        nikHistory: reg.byMpId || {}
      });
      try {
        await sb.updateSingleManpowerAndSync(updatedMp, pool, reg.byMpId || {});
        removePendingSyncItem(qItem.id);
      } catch (err) {
        markPendingSyncItemFailed(qItem.id, err instanceof Error ? err.message : String(err));
      }
    }

    // 4. Broadcast realtime to Distribusi MP & all lines
    try {
      await broadcastSyncSignal({
        triggeredBy: `Jadikan Indirect (${canon})`,
        totalMp: pool.length,
        changes: { madeIndirectNik: nik, line: canon },
        masterPool: pool
      });
    } catch (_e) { /* ignore */ }

    return {
      ok: true,
      mp: updatedMp,
      masterPool: pool,
      lineRoster: canon ? loadLineRoster(canon) : [],
      achRoster: canon ? loadAchievementLineRoster(canon) : []
    };
  }

  /* ================= CROSS-TAB SYNC BROADCAST & SMART CLOUD POLLING ================= */
  let syncBroadcastChannel = null;
  function getSyncChannel() {
    if (!syncBroadcastChannel && typeof BroadcastChannel !== 'undefined') {
      try {
        syncBroadcastChannel = new BroadcastChannel(SYNC_CHANNEL_NAME);
      } catch (e) { /* ignore */ }
    }
    return syncBroadcastChannel;
  }

  async function broadcastSyncSignal(payload) {
    const masterSnapshot = Array.isArray(payload?.masterPool) ? payload.masterPool : null;
    const eventObj = {
      id: `SYNC_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      timestamp: new Date().toISOString(),
      triggeredBy: payload?.triggeredBy || 'Distribusi MP',
      totalMp: payload?.totalMp || (masterSnapshot ? masterSnapshot.length : 0),
      changes: payload?.changes || {}
    };

    try {
      safeSetItem(SYNC_EVENT_KEY, JSON.stringify(eventObj));
    } catch (e) { /* ignore */ }

    const ch = getSyncChannel();
    if (ch) {
      try { ch.postMessage({ ...eventObj, masterPool: masterSnapshot }); } catch (e) { /* ignore */ }
    }

    // Also notify same-origin parent shell if running inside an iframe (never post internal payload to cross-origin parent)
    try {
      if (isSameOriginParent()) {
        const targetOrigin = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : '*';
        window.parent.postMessage({ type: 'mpSyncSignal', event: eventObj, masterPool: masterSnapshot }, targetOrigin);
      }
    } catch (_e) { /* ignore */ }

    if (hasApiBackend()) {
      try {
        const fetchOpts = {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...eventObj, masterPool: masterSnapshot })
        };
        if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
          fetchOpts.signal = AbortSignal.timeout(4000);
        }
        const r = await fetch(appUrl('api/sync-broadcast'), fetchOpts);
        if (r && (r.status === 404 || r.status === 405)) {
          _apiBackendAvailable = false;
        }
      } catch (e) { /* ignore offline */ }
    }

    return eventObj;
  }

  let _smartCloudSyncCtrl = null;

  function startSmartCloudSync(options) {
    const opts = options || {};
    const onSyncUpdate = typeof opts.onUpdate === 'function' ? opts.onUpdate : () => {};

    if (_smartCloudSyncCtrl) {
      _smartCloudSyncCtrl.listeners.add(onSyncUpdate);
      if (opts.line) _smartCloudSyncCtrl.line = canonicalLineName(opts.line) || opts.line;
      if (opts.mode) _smartCloudSyncCtrl.mode = opts.mode;
      return _smartCloudSyncCtrl;
    }

    const ctrl = {
      mode: opts.mode || ((opts.line || (global.APP_CONFIG && global.APP_CONFIG.line)) ? 'line' : 'master'),
      line: canonicalLineName(opts.line || (global.APP_CONFIG && global.APP_CONFIG.line) || '') || '',
      listeners: new Set([onSyncUpdate]),
      timerId: null,
      realtimeDebounceId: null,
      pendingRealtimeHints: new Set(),
      running: false,
      stopped: false,
      cycleCount: 0,
      backoffMs: 0,
      lastProbeAt: 0,
      hashes: {
        master: fnv1aHash(JSON.stringify(getMasterPool())),
        absByYm: new Map(),
        achByYm: new Map()
      }
    };

    const MIN_POLL_INTERVAL_MS = 600000; // 10 minutes minimum
    const DEFAULT_POLL_INTERVAL_MS = 900000; // 15 minutes default
    const REALTIME_DEBOUNCE_MS = 1500;
    const baseIntervalMs = Math.max(MIN_POLL_INTERVAL_MS, Number(opts.intervalMs) || DEFAULT_POLL_INTERVAL_MS);

    function emitToListeners(detail) {
      ctrl.listeners.forEach(fn => {
        try { fn(detail); } catch (_e) { /* ignore */ }
      });
    }

    function scheduleRealtimePoll(kinds) {
      if (ctrl.stopped) return;
      if (Array.isArray(kinds) && kinds.length > 0) {
        kinds.forEach(k => ctrl.pendingRealtimeHints.add(k));
      } else {
        ctrl.pendingRealtimeHints.add('orphan_alerts');
      }
      if (ctrl.realtimeDebounceId) clearTimeout(ctrl.realtimeDebounceId);
      ctrl.realtimeDebounceId = setTimeout(() => {
        ctrl.realtimeDebounceId = null;
        if (ctrl.stopped) return;
        const batch = Array.from(ctrl.pendingRealtimeHints);
        ctrl.pendingRealtimeHints.clear();
        if (batch.length > 0) {
          runPollCycle(true, batch);
        }
      }, REALTIME_DEBOUNCE_MS);
    }

    async function runPollCycle(force, hintKinds) {
      if (ctrl.stopped || ctrl.running) return;
      if (typeof document !== 'undefined' && document.visibilityState === 'hidden') return;
      if (typeof navigator !== 'undefined' && navigator.onLine === false) return;

      const sb = getSupabaseSync();
      if (sb && typeof sb.isSupabaseConfigured === 'function' && !sb.isSupabaseConfigured()) {
        return;
      }
      const fb = typeof window !== 'undefined' ? window.FirebaseBucketSync : null;
      const quotaCooling = Boolean(
        (sb && typeof sb.isQuotaCooldownActive === 'function' && sb.isQuotaCooldownActive()) ||
        (fb && typeof fb.isQuotaCooldownActive === 'function' && fb.isQuotaCooldownActive())
      );
      if (!force && quotaCooling) {
        scheduleNext();
        return;
      }

      const nowMs = Date.now();
      const hasHints = Array.isArray(hintKinds) && hintKinds.length > 0;
      if (!force && nowMs - ctrl.lastProbeAt < 60000) return;

      ctrl.running = true;
      ctrl.lastProbeAt = nowMs;
      ctrl.cycleCount++;

      const hints = hasHints ? new Set(hintKinds) : null;

      try {
        // Check orphan alerts & cloud line exclusions only when hinted or during routine cycles
        let orphanAlertsChanged = false;
        let exclusionsChanged = false;
        let orphanAlerts = null;
        const shouldCheckExclusions = hints ? hints.has('orphan_alerts') : true;
        if (shouldCheckExclusions) {
          try {
            const prevAlertsHash = fnv1aHash(JSON.stringify(loadOrphanMpAlerts()));
            const exclRes = await syncLineExclusionsFromCloud();
            if (exclRes && exclRes.changed) {
              exclusionsChanged = true;
            }
            const latestAlerts = loadOrphanMpAlerts();
            const nextAlertsHash = fnv1aHash(JSON.stringify(latestAlerts));
            if (nextAlertsHash !== prevAlertsHash || (hints && hints.has('orphan_alerts'))) {
              orphanAlertsChanged = true;
              orphanAlerts = latestAlerts;
            }
          } catch (_e) { /* ignore */ }
        }

        if (ctrl.mode === 'line' && ctrl.line) {
          const canon = canonicalLineName(ctrl.line) || ctrl.line;
          const active = getActiveGsheetMonth(canon) || { year: new Date().getFullYear(), month: new Date().getMonth() + 1 };
          const y = active.year;
          const m = active.month;
          const ymKey = `${canon}_${y}_${pad2(m)}`;

          // When triggered by Realtime hints, ONLY pull tables explicitly hinted (never pull attendance/achievements on manpower/target/orphan events!)
          const shouldPullAbs = hints ? hints.has('attendance') : true;
          const shouldPullAch = hints ? hints.has('achievements') : true;
          // Do NOT refetch Master MP on routine polls if masterPool is already populated in session
          const masterAlreadyCached = getMasterPool().length > 0;
          const shouldPullMaster = hints ? hints.has('manpower') : !masterAlreadyCached;
          const shouldPullTarget = Boolean(hints && hints.has('line_targets'));

          let absRes = null;
          let achRes = null;
          let targetConfig = null;
          const results = await Promise.allSettled([
            shouldPullAbs ? gsheetGet('abs', { action: 'getAttendance', year: y, month: m, line: canon }, DEFAULT_GSHEET_ABS_URL) : Promise.resolve(null),
            shouldPullAch ? gsheetGet('ach', { action: 'getAchievements', year: y, month: m, line: canon }, DEFAULT_GSHEET_ACH_URL) : Promise.resolve(null),
            shouldPullTarget && typeof fetchLineTargetFromCloud === 'function' ? fetchLineTargetFromCloud(canon) : Promise.resolve(null)
          ]);
          if (results[0].status === 'fulfilled') absRes = results[0].value;
          if (results[1].status === 'fulfilled') achRes = results[1].value;
          if (results[2].status === 'fulfilled' && results[2].value && results[2].value.targetConfig) {
            targetConfig = results[2].value.targetConfig;
          }

          let masterChanged = false;
          let updatedMaster = null;
          if (shouldPullMaster) {
            try {
              const masterBefore = fnv1aHash(JSON.stringify(getMasterPool()));
              ctrl.hashes.master = masterBefore;
              const pulled = await fetchMasterManpowerFromGsheets();
              const masterAfter = fnv1aHash(JSON.stringify(pulled));
              if (pulled.length > 0 && masterAfter !== masterBefore) {
                ctrl.hashes.master = masterAfter;
                masterChanged = true;
                updatedMaster = pulled;
                try { validateAndMigrateAllLines(pulled); } catch (_e) { /* ignore */ }
              }
            } catch (_e) { /* ignore transient master error */ }
          }

          let absChanged = false;
          let parsedAbs = null;
          if (absRes && (absRes.status === 'success' || absRes.data || absRes.attendance)) {
            const pAbs = parseAttendanceResponse(absRes, y, m);
            const hAbs = fnv1aHash(JSON.stringify(pAbs.parsed));
            const prevLocalHash = ctrl.hashes.absByYm.get(ymKey) || fnv1aHash(JSON.stringify(loadMonthStore('attendance', canon, y, m, () => ({}))));
            if ((pAbs.totalEntries > 0 || (hints && hints.has('attendance'))) && hAbs !== prevLocalHash) {
              ctrl.hashes.absByYm.set(ymKey, hAbs);
              replaceAttendanceStoreFromGsheets(canon, y, m, pAbs.parsed);
              setActiveGsheetMonth(canon, y, m);
              absChanged = true;
              parsedAbs = loadMonthStore('attendance', canon, y, m, () => ({}));
            }
          }

          let achChanged = false;
          let parsedAch = null;
          if (achRes && (achRes.success || achRes.achievements || achRes.data)) {
            const pAch = parseAchievementResponse(achRes, y, m);
            const hAch = fnv1aHash(JSON.stringify(pAch.parsed));
            const prevAchHash = ctrl.hashes.achByYm.get(ymKey) || fnv1aHash(JSON.stringify(loadMonthStore('achievements', canon, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }))));
            if ((pAch.totalEntries > 0 || (hints && hints.has('achievements'))) && hAch !== prevAchHash) {
              ctrl.hashes.achByYm.set(ymKey, hAch);
              replaceAchievementStoreFromGsheets(canon, y, m, pAch.parsed);
              setActiveGsheetMonth(canon, y, m);
              achChanged = true;
              parsedAch = loadMonthStore('achievements', canon, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
            }
          }

          if (exclusionsChanged && !masterChanged) {
            const curPool = getMasterPool();
            if (curPool.length > 0) {
              reconcileLineRosterWithMaster(canon, curPool, [], { directOnly: false });
              reconcileLineRosterWithMaster(canon, curPool, [], { directOnly: true });
            }
          }

          if (masterChanged || exclusionsChanged || absChanged || achChanged || orphanAlertsChanged || Boolean(targetConfig)) {
            emitToListeners({
              id: `CLOUD_${Date.now()}`,
              source: 'smart-cloud-sync',
              line: canon,
              year: y,
              month: m,
              masterChanged: masterChanged || exclusionsChanged,
              exclusionsChanged,
              absChanged,
              achChanged,
              orphanAlertsChanged,
              orphanAlerts,
              targetConfig,
              masterPool: updatedMaster || (exclusionsChanged ? getMasterPool() : null),
              attendanceStore: parsedAbs,
              achievementStore: parsedAch
            });
          }
          ctrl.backoffMs = 0;
        } else {
          // Master pool refresh: ONLY pull Master MP when empty in session or explicitly hinted by Realtime 'manpower'
          const currentPool = getMasterPool();
          const prevHash = fnv1aHash(JSON.stringify(currentPool));
          ctrl.hashes.master = prevHash;
          let masterChanged = false;
          let updatedMaster = null;
          const shouldPullMaster = hints ? hints.has('manpower') : (currentPool.length === 0);
          if (shouldPullMaster) {
            const pulled = await fetchMasterManpowerFromGsheets();
            const nextHash = fnv1aHash(JSON.stringify(pulled));
            if (pulled.length > 0 && nextHash !== prevHash) {
              ctrl.hashes.master = nextHash;
              masterChanged = true;
              updatedMaster = pulled;
              try { validateAndMigrateAllLines(pulled); } catch (_e) { /* ignore */ }
            }
          }
          if (masterChanged || orphanAlertsChanged || exclusionsChanged) {
            emitToListeners({
              id: `CLOUD_MASTER_${Date.now()}`,
              source: 'smart-cloud-sync',
              masterChanged,
              exclusionsChanged,
              orphanAlertsChanged,
              orphanAlerts,
              masterPool: updatedMaster
            });
          }
          ctrl.backoffMs = 0;
        }
      } catch (_err) {
        ctrl.backoffMs = Math.min(600000, ctrl.backoffMs ? ctrl.backoffMs * 2 : baseIntervalMs);
      } finally {
        ctrl.running = false;
        scheduleNext();
      }
    }

    function scheduleNext() {
      if (ctrl.stopped) return;
      if (ctrl.timerId) clearTimeout(ctrl.timerId);
      const delay = Math.max(MIN_POLL_INTERVAL_MS, ctrl.backoffMs || baseIntervalMs);
      ctrl.timerId = setTimeout(() => runPollCycle(false), delay);
    }

    // Subscribe to lightweight Supabase Realtime tables only (manpower, mp_transfer_logs, line_targets)
    let realtimeSub = null;
    const sb = getSupabaseSync();
    if (sb && typeof sb.subscribeRealtimeTables === 'function') {
      realtimeSub = sb.subscribeRealtimeTables({
        line: ctrl.line,
        debounceMs: REALTIME_DEBOUNCE_MS,
        onTableChange: (evt) => {
          scheduleRealtimePoll(evt && evt.kinds);
        },
        onReconnect: () => {
          scheduleRealtimePoll(['orphan_alerts']);
        }
      });
    }

    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible' && (Date.now() - ctrl.lastProbeAt >= MIN_POLL_INTERVAL_MS)) {
        runPollCycle(false);
      }
    };
    const onOnline = () => {
      flushPendingSyncQueue({ force: true, silent: true }).catch(() => {});
      if (Date.now() - ctrl.lastProbeAt >= 30000) {
        runPollCycle(false);
      }
    };
    const onUnload = () => {
      if (ctrl && typeof ctrl.stop === 'function') ctrl.stop();
    };

    if (typeof document !== 'undefined' && typeof document.addEventListener === 'function') {
      document.addEventListener('visibilitychange', onVisibilityChange);
    }
    if (typeof window !== 'undefined' && typeof window.addEventListener === 'function') {
      window.addEventListener('online', onOnline);
      window.addEventListener('beforeunload', onUnload);
      window.addEventListener('pagehide', onUnload);
    }

    ctrl.triggerNow = (hintKinds) => runPollCycle(true, hintKinds);
    ctrl.stop = () => {
      if (ctrl.stopped) return;
      ctrl.stopped = true;
      if (ctrl.timerId) clearTimeout(ctrl.timerId);
      if (ctrl.realtimeDebounceId) clearTimeout(ctrl.realtimeDebounceId);
      ctrl.pendingRealtimeHints.clear();
      if (typeof document !== 'undefined' && typeof document.removeEventListener === 'function') {
        document.removeEventListener('visibilitychange', onVisibilityChange);
      }
      if (typeof window !== 'undefined' && typeof window.removeEventListener === 'function') {
        window.removeEventListener('online', onOnline);
        window.removeEventListener('beforeunload', onUnload);
        window.removeEventListener('pagehide', onUnload);
      }
      if (realtimeSub && typeof realtimeSub.stop === 'function') {
        realtimeSub.stop();
      }
      if (_smartCloudSyncCtrl === ctrl) {
        _smartCloudSyncCtrl = null;
      }
    };

    _smartCloudSyncCtrl = ctrl;
    scheduleNext();
    return ctrl;
  }

  function subscribeSyncSignal(onEvent, options) {
    const opts = options || {};
    let lastHandledId = '';
    try {
      const existing = safeGetItem(SYNC_EVENT_KEY);
      if (existing) lastHandledId = JSON.parse(existing).id || '';
    } catch (e) { /* ignore */ }

    function dispatch(ev) {
      if (!ev || !ev.id || ev.id === lastHandledId) return;
      lastHandledId = ev.id;
      onEvent(ev);
    }

    // 1. BroadcastChannel (same-origin tabs & iframes when permitted)
    const ch = getSyncChannel();
    if (ch) {
      try {
        ch.addEventListener('message', (e) => dispatch(e.data));
      } catch (_e) { /* ignore */ }
    }

    // 2. safe localStorage storage event (other tabs)
    safeAddStorageListener((e) => {
      if (e && e.key === SYNC_EVENT_KEY && e.newValue) {
        try { dispatch(JSON.parse(e.newValue)); } catch (err) { /* ignore */ }
      } else if (e && e.key === ORPHAN_ALERTS_KEY) {
        dispatch({ id: `ORPHAN_LS_${Date.now()}`, source: 'storage', orphanAlertsChanged: true });
      }
    });

    // 3. Start Smart Cloud Sync (low-frequency 15-minute cached polling)
    //    unless explicitly disabled or inside an embedded line child frame (whose parent line-app.js runs it)
    const allowCloudPoll = opts.forceCloudPoll || (!opts.disableCloudPoll && !isEmbeddedChild());
    if (allowCloudPoll) {
      startSmartCloudSync({
        mode: opts.mode,
        line: opts.line,
        intervalMs: Math.max(600000, Number(opts.intervalMs) || 900000),
        onUpdate: (ev) => dispatch(ev)
      });
    }

    // 4. Express SSE channel (/api/sync-events) for instant cross-tab broadcast when backend is active
    if (hasApiBackend() && typeof EventSource !== 'undefined') {
      try {
        const es = new EventSource(appUrl('api/sync-events'));
        let sseErrors = 0;
        es.addEventListener('mp-sync', (e) => {
          sseErrors = 0;
          try { dispatch(JSON.parse(e.data)); } catch (err) { /* ignore */ }
        });
        es.addEventListener('open', () => { sseErrors = 0; });
        es.onerror = () => {
          sseErrors++;
          if (es.readyState === 2 || sseErrors >= 2) {
            try { es.close(); } catch (_err) { /* ignore */ }
            _apiBackendAvailable = false;
          }
        };
      } catch (_e) { /* ignore */ }
    }
  }

  function mountSyncBanner(activeLine, onRefreshCallback, options) {
    const opts = options || {};
    subscribeSyncSignal((ev) => {
      if (Array.isArray(ev.masterPool) && ev.masterPool.length > 0 && !ev.masterChanged) {
        try {
          validateAndMigrateAllLines(ev.masterPool);
        } catch (_e) { /* ignore */ }
      }

      if (typeof onRefreshCallback === 'function') {
        onRefreshCallback(ev);
      } else {
        window.location.reload();
      }
    }, {
      line: activeLine || opts.line,
      mode: opts.mode || (activeLine ? 'line' : 'master'),
      disableCloudPoll: Boolean(opts.disableCloudPoll)
    });
  }

  /* ================= ATTENDANCE GATEKEEPER HELPERS ================= */
  function loadAttendanceMeta(line, year, month) {
    return loadMonthStore('attendance_meta', canonicalLineName(line) || line, year, month, () => ({}));
  }

  function saveAttendanceMeta(line, year, month, day, metaObj) {
    const canon = canonicalLineName(line) || line;
    const all = loadAttendanceMeta(canon, year, month);
    all[day] = { ...(all[day] || {}), ...metaObj, updatedAt: new Date().toISOString() };
    saveMonthStore('attendance_meta', canon, year, month, all);
  }

  function getWibMinutes(nowDate) {
    const d = nowDate instanceof Date ? nowDate : new Date();
    try {
      const parts = new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Asia/Jakarta',
        hour: '2-digit',
        minute: '2-digit',
        hour12: false
      }).formatToParts(d);
      const hh = Number(parts.find(p => p.type === 'hour')?.value);
      const mm = Number(parts.find(p => p.type === 'minute')?.value);
      if (Number.isFinite(hh) && Number.isFinite(mm)) {
        return (hh % 24) * 60 + mm;
      }
    } catch (_e) { /* fallback */ }
    const utcMins = d.getUTCHours() * 60 + d.getUTCMinutes();
    return (utcMins + 7 * 60) % (24 * 60);
  }

  function isNsShift(shiftValue) {
    const s = String(shiftValue || '').trim().toUpperCase();
    return s === 'NON-SHIFT' || s === 'NON SHIFT' || s === 'NS';
  }

  function getNsTimeWindow(nowDate) {
    const mins = getWibMinutes(nowDate);
    if (mins >= 7 * 60 && mins <= 17 * 60) return 'DAY_ALWAYS_SHOW'; // 07:00 - 17:00 WIB
    if (mins >= 21 * 60 || mins <= 6 * 60 + 30) return 'NIGHT_HIDE'; // 21:00 - 06:30 WIB
    return 'NORMAL';
  }

  function matchesShiftFilter(mpShift, selectedFilter, nowDate) {
    const sel = String(selectedFilter || 'ALL').trim();
    if (!sel) return false;
    const win = getNsTimeWindow(nowDate);
    if (isNsShift(mpShift)) {
      if (win === 'DAY_ALWAYS_SHOW') return true;
      if (win === 'NIGHT_HIDE' && sel !== 'ALL') return false;
    }
    if (sel === 'ALL') return true;
    return mpShift === sel;
  }

  function normalizeAttendanceCode(val) {
    const raw = String(val == null ? '' : val).trim().toUpperCase();
    if (!raw) return '';
    if (raw === '✓' || raw === 'HADIR' || raw === 'H') return 'H';
    if (raw === 'L' || raw === 'LIBUR') return 'LIBUR';
    return raw;
  }

  function getAttendanceStatusForMp(line, mp, year, month, day) {
    const canon = canonicalLineName(line) || line;
    const map = loadMonthStore('attendance', canon, year, month, () => ({}));
    return normalizeAttendanceCode(resolveMpDayValue(map, mp, day) || '');
  }

  function evaluateAttendanceGate(line, mpList, isoDate) {
    const d = parseFlexibleDate(isoDate);
    if (!d) return { hasAnyRecord: false, present: [], absent: [], unmarked: mpList || [] };
    const y = d.getFullYear();
    const m = d.getMonth() + 1;
    const day = d.getDate();
    const canon = canonicalLineName(line) || line;
    const map = loadMonthStore('attendance', canon, y, m, () => ({}));

    const present = [];
    const absent = [];
    const unmarked = [];

    (mpList || []).forEach(mp => {
      const st = normalizeAttendanceCode(resolveMpDayValue(map, mp, day) || '');
      if (st === 'H') present.push({ mp, status: 'H' });
      else if (st) absent.push({ mp, status: st });
      else unmarked.push({ mp, status: '' });
    });

    return {
      year: y,
      month: m,
      day,
      hasAnyRecord: present.length > 0 || absent.length > 0,
      present,
      absent,
      unmarked
    };
  }

  /* ================= TARGET CONFIG HELPER (SHARED + SUPABASE RELATIONAL SYNC) ================= */
  function loadLineTargetConfig(line) {
    const canon = canonicalLineName(line) || line;
    const keys = [`target_proses_${canon}`, `target_proses_cfg_${canon}`];
    for (const k of keys) {
      try {
        const raw = safeGetItem(k);
        if (raw) {
          const parsed = JSON.parse(raw);
          if (parsed && (parsed.main || parsed.matrix)) {
            return { main: parsed.main || {}, matrix: parsed.matrix || {} };
          }
        }
      } catch (e) { /* ignore */ }
    }
    return { main: {}, matrix: {} };
  }

  async function saveLineTargetConfig(line, cfg, options) {
    const canon = canonicalLineName(line) || line;
    const normalized = {
      main: (cfg && cfg.main && typeof cfg.main === 'object') ? cfg.main : {},
      matrix: (cfg && cfg.matrix && typeof cfg.matrix === 'object') ? cfg.matrix : {}
    };
    safeSetItem(`target_proses_${canon}`, JSON.stringify(normalized));

    const sb = getSupabaseSync();
    const pushToCloud = !options || options.pushToCloud !== false;
    if (!pushToCloud || !sb || typeof sb.saveLineTarget !== 'function' || (typeof sb.isSupabaseConfigured === 'function' && !sb.isSupabaseConfigured())) {
      return { ok: true, localOnly: true, line: canon, targetConfig: normalized };
    }
    const updatedBy = (options && options.updatedBy) || 'Monitoring Line';
    const qItem = enqueuePendingSyncItem('saveLineTarget', 'target', {
      line: canon,
      targetConfig: normalized,
      updatedBy
    });
    try {
      const res = await sb.saveLineTarget(canon, normalized, { updatedBy });
      removePendingSyncItem(qItem.id);
      return { ok: true, localOnly: false, line: canon, targetConfig: { main: res.main, matrix: res.matrix }, version: res.version };
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      markPendingSyncItemFailed(qItem.id, msg);
      return { ok: false, queued: true, localOnly: true, line: canon, targetConfig: normalized, error: msg };
    }
  }

  async function fetchLineTargetFromCloud(line, options) {
    const canon = canonicalLineName(line) || line;
    const sb = getSupabaseSync();
    if (!canon || !sb || typeof sb.fetchLineTarget !== 'function') {
      return null;
    }
    const res = await sb.fetchLineTarget(canon, options);
    if (res && res.exists) {
      const normalized = { main: res.main || {}, matrix: res.matrix || {} };
      safeSetItem(`target_proses_${canon}`, JSON.stringify(normalized));
      return { ...res, targetConfig: normalized };
    }
    return res;
  }

  function subscribeLineTargetCloud(line, onUpdate) {
    const canon = canonicalLineName(line) || line;
    const sb = getSupabaseSync();
    if (!canon || !sb || typeof sb.subscribeLineTarget !== 'function') {
      return () => {};
    }
    let lastHash = fnv1aHash(JSON.stringify(loadLineTargetConfig(canon)));
    return sb.subscribeLineTarget(canon, (res) => {
      if (!res || !res.exists) return;
      const normalized = { main: res.main || {}, matrix: res.matrix || {} };
      const nextHash = fnv1aHash(JSON.stringify(normalized));
      safeSetItem(`target_proses_${canon}`, JSON.stringify(normalized));
      if (nextHash !== lastHash) {
        lastHash = nextHash;
        if (typeof onUpdate === 'function') {
          onUpdate({ ...res, line: canon, targetConfig: normalized });
        }
      }
    });
  }

  function syncAllLineTargetsFromCloud(onLineUpdate) {
    const sb = getSupabaseSync();
    if (!sb || typeof sb.subscribeAllLineTargets !== 'function') {
      return () => {};
    }
    const lastHashByLine = new Map();
    ALL_LINES.forEach((l) => {
      lastHashByLine.set(l, fnv1aHash(JSON.stringify(loadLineTargetConfig(l))));
    });

    if (typeof sb.fetchAllLineTargets === 'function') {
      sb.fetchAllLineTargets().then((map) => {
        if (!map) return;
        let anyChanged = false;
        Object.keys(map).forEach((l) => {
          const item = map[l];
          if (!item || !item.exists) return;
          const normalized = { main: item.main || {}, matrix: item.matrix || {} };
          const h = fnv1aHash(JSON.stringify(normalized));
          safeSetItem(`target_proses_${l}`, JSON.stringify(normalized));
          if (h !== lastHashByLine.get(l)) {
            lastHashByLine.set(l, h);
            anyChanged = true;
          }
        });
        if (anyChanged && typeof onLineUpdate === 'function') {
          onLineUpdate({ bulkInit: true });
        }
      }).catch(() => {});
    }

    return sb.subscribeAllLineTargets((res) => {
      if (!res || !res.exists) return;
      const canon = canonicalLineName(res.line) || res.line;
      const normalized = { main: res.main || {}, matrix: res.matrix || {} };
      const nextHash = fnv1aHash(JSON.stringify(normalized));
      safeSetItem(`target_proses_${canon}`, JSON.stringify(normalized));
      if (nextHash !== lastHashByLine.get(canon)) {
        lastHashByLine.set(canon, nextHash);
        if (typeof onLineUpdate === 'function') {
          onLineUpdate({ ...res, line: canon, targetConfig: normalized });
        }
      }
    });
  }

  function normalizeTargetIsoDate(refDate) {
    if (!refDate) return toISODate(new Date());
    if (refDate instanceof Date && !Number.isNaN(refDate.getTime())) return toISODate(refDate);
    const s = String(refDate).trim();
    if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
    const d = parseFlexibleDate(s);
    return d ? toISODate(d) : toISODate(new Date());
  }

  function resolveSectionTargetForDate(cfg, section, refDate) {
    const safeCfg = cfg && typeof cfg === 'object' ? cfg : { main: {}, matrix: {} };
    const mainMap = safeCfg.main || {};
    const targetIso = normalizeTargetIsoDate(refDate);
    const secStr = String(section || '-').trim();
    const esc = secStr.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const re = new RegExp(`^__SE_(\\d{4}-\\d{2}-\\d{2})__${esc}$`);
    const matches = [];
    Object.keys(mainMap).forEach(k => {
      const m = k.match(re);
      if (m) matches.push({ date: m[1], val: mainMap[k] });
    });
    if (matches.length > 0) {
      matches.sort((a, b) => a.date.localeCompare(b.date));
      let chosen = null;
      for (let i = 0; i < matches.length; i++) {
        if (matches[i].date <= targetIso) chosen = matches[i];
      }
      if (!chosen) chosen = matches[0];
      if (chosen && chosen.val) {
        return { output: Number(chosen.val.output || 0), wos: Number(chosen.val.wos || 0), effectiveFrom: chosen.date };
      }
    }
    const base = mainMap[secStr] || { output: 0, wos: 0 };
    return { output: Number(base.output || 0), wos: Number(base.wos || 0), effectiveFrom: null };
  }

  function upsertSectionTargetVersion(cfg, section, nextOut, nextWos, effectiveIso) {
    const safeCfg = cfg && typeof cfg === 'object' ? cfg : { main: {}, matrix: {} };
    if (!safeCfg.main) safeCfg.main = {};
    const effIso = normalizeTargetIsoDate(effectiveIso);
    const sec = String(section || '-').trim().slice(0, 44);
    if (!sec || sec === '-' || sec.startsWith('__')) return safeCfg;

    const existingVersions = Object.keys(safeCfg.main).filter(k => k.startsWith('__SE_') && k.endsWith(`__${sec}`));
    const curVal = safeCfg.main[sec];
    if (existingVersions.length === 0 && effIso > '2000-01-01' && curVal && (Number(curVal.output) > 0 || Number(curVal.wos) > 0)) {
      const baseKey = `__SE_2000-01-01__${sec}`.slice(0, 64);
      safeCfg.main[baseKey] = { output: Number(curVal.output || 0), wos: Number(curVal.wos || 0) };
    }
    const verKey = `__SE_${effIso}__${sec}`.slice(0, 64);
    safeCfg.main[verKey] = { output: Number(nextOut || 0), wos: Number(nextWos || 0) };
    if (effIso <= toISODate(new Date())) {
      safeCfg.main[sec] = { output: Number(nextOut || 0), wos: Number(nextWos || 0) };
    }
    return safeCfg;
  }

  function listWcTargetVersions(cfg) {
    const safeCfg = cfg && typeof cfg === 'object' ? cfg : { main: {}, matrix: {} };
    const mainMap = safeCfg.main || {};
    const matMap = safeCfg.matrix || {};
    const defMain = mainMap.__WC_PP_DEFAULTS__ || null;
    const defMat = matMap.__WC_PP_DEFAULTS__ || null;
    const legacy = (safeCfg.wcPpDefaults && typeof safeCfg.wcPpDefaults === 'object') ? safeCfg.wcPpDefaults : {};

    const legacyGroupWd = Number(defMain && defMain.output > 0 ? defMain.output : legacy.weekdayTarget) || 45000;
    const legacyGroupWe = Number(defMain && defMain.wos > 0 ? defMain.wos : legacy.weekendTarget) || 0;
    const legacyWdH = Number(defMat && defMat.lt1m > 0 ? defMat.lt1m : legacy.weekdayHours) || 8;
    const legacyWeH = Number(defMat && defMat['1_3m'] > 0 ? defMat['1_3m'] : legacy.weekendHours) || 7;

    const versions = [];
    Object.keys(mainMap).forEach(k => {
      const m = k.match(/^__WC_EFF_(\d{4}-\d{2}-\d{2})__$/);
      if (!m) return;
      const iso = m[1];
      const effMain = mainMap[k] || {};
      const effMat = matMap[k] || {};
      const ppcMain = mainMap[`__WC_PPC_${iso}__`] || {};
      const targetWc = Number(effMain.output) > 0 ? Number(effMain.output) : (legacyGroupWd * 2);
      const targetCc = Number(effMain.wos) >= 0 ? Number(effMain.wos) : 0;
      const planPpc = Number(ppcMain.output) > 0 ? Number(ppcMain.output) : targetWc;
      const weekendTarget = Number(ppcMain.wos) > 0 ? Number(ppcMain.wos) : 0;
      const wdHours = Number(effMat.lt1m) > 0 ? Number(effMat.lt1m) : legacyWdH;
      const weHours = Number(effMat['1_3m']) > 0 ? Number(effMat['1_3m']) : legacyWeH;
      versions.push({
        effectiveFrom: iso,
        planPpc,
        targetWireCollect: targetWc,
        groupTarget: Math.round(targetWc / 2),
        targetCc,
        weekendTarget,
        weekendGroupTarget: weekendTarget > 0 ? Math.round(weekendTarget / 2) : Math.round(targetWc / 2),
        weekdayHours: wdHours,
        weekendHours: weHours
      });
    });

    if (versions.length === 0) {
      const totalWc = legacyGroupWd * 2;
      const totalWe = legacyGroupWe > 0 ? legacyGroupWe * 2 : 0;
      versions.push({
        effectiveFrom: '2000-01-01',
        planPpc: totalWc,
        targetWireCollect: totalWc,
        groupTarget: Math.round(totalWc / 2),
        targetCc: 0,
        weekendTarget: totalWe,
        weekendGroupTarget: totalWe > 0 ? Math.round(totalWe / 2) : Math.round(totalWc / 2),
        weekdayHours: legacyWdH,
        weekendHours: legacyWeH,
        isBaselineFallback: true
      });
    }

    versions.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
    return versions;
  }

  function resolveWcTargetForDate(cfg, refDate) {
    const versions = listWcTargetVersions(cfg);
    const iso = normalizeTargetIsoDate(refDate);
    let chosen = versions[0];
    for (let i = 0; i < versions.length; i++) {
      if (versions[i].effectiveFrom <= iso) chosen = versions[i];
    }
    return chosen;
  }

  function upsertWcTargetVersion(cfg, entry) {
    const safeCfg = cfg && typeof cfg === 'object' ? cfg : { main: {}, matrix: {} };
    if (!safeCfg.main) safeCfg.main = {};
    if (!safeCfg.matrix) safeCfg.matrix = {};
    const effIso = normalizeTargetIsoDate(entry && entry.effectiveFrom);

    // Snapshot baseline at 2000-01-01 if adding a forward-dated version and no explicit versions exist yet
    const hasExplicit = Object.keys(safeCfg.main).some(k => /^__WC_EFF_\d{4}-\d{2}-\d{2}__$/.test(k));
    if (!hasExplicit && effIso > '2000-01-01') {
      const baseline = resolveWcTargetForDate(safeCfg, '2000-01-01');
      safeCfg.main['__WC_EFF_2000-01-01__'] = { output: baseline.targetWireCollect, wos: baseline.targetCc || 0 };
      safeCfg.matrix['__WC_EFF_2000-01-01__'] = { lt1m: baseline.weekdayHours, '1_3m': baseline.weekendHours };
      safeCfg.main['__WC_PPC_2000-01-01__'] = { output: baseline.planPpc, wos: baseline.weekendTarget || 0 };
    }

    const targetWc = Math.max(0, Number(entry && entry.targetWireCollect) || 0);
    const planPpc = Number(entry && entry.planPpc) > 0 ? Number(entry.planPpc) : targetWc;
    const targetCc = Math.max(0, Number(entry && entry.targetCc) || 0);
    const weekendTarget = Math.max(0, Number(entry && entry.weekendTarget) || 0);
    const wdHours = Number(entry && entry.weekdayHours) > 0 ? Number(entry.weekdayHours) : 8;
    const weHours = Number(entry && entry.weekendHours) > 0 ? Number(entry.weekendHours) : 7;

    safeCfg.main[`__WC_EFF_${effIso}__`] = { output: targetWc, wos: targetCc };
    safeCfg.matrix[`__WC_EFF_${effIso}__`] = { lt1m: wdHours, '1_3m': weHours };
    safeCfg.main[`__WC_PPC_${effIso}__`] = { output: planPpc, wos: weekendTarget };

    // Sync active today defaults to __WC_PP_DEFAULTS__
    const activeToday = resolveWcTargetForDate(safeCfg, new Date());
    safeCfg.main.__WC_PP_DEFAULTS__ = {
      output: activeToday.groupTarget,
      wos: activeToday.weekendTarget > 0 ? activeToday.weekendGroupTarget : activeToday.groupTarget
    };
    safeCfg.matrix.__WC_PP_DEFAULTS__ = {
      lt1m: activeToday.weekdayHours,
      '1_3m': activeToday.weekendHours
    };
    safeCfg.wcPpDefaults = {
      weekdayTarget: activeToday.groupTarget,
      weekendTarget: activeToday.weekendTarget > 0 ? activeToday.weekendGroupTarget : activeToday.groupTarget,
      weekdayHours: activeToday.weekdayHours,
      weekendHours: activeToday.weekendHours,
      planPpc: activeToday.planPpc,
      targetWireCollect: activeToday.targetWireCollect,
      targetCc: activeToday.targetCc
    };
    return safeCfg;
  }

  function deleteWcTargetVersion(cfg, effectiveFrom) {
    if (!cfg || typeof cfg !== 'object') return cfg;
    const iso = normalizeTargetIsoDate(effectiveFrom);
    if (cfg.main) {
      delete cfg.main[`__WC_EFF_${iso}__`];
      delete cfg.main[`__WC_PPC_${iso}__`];
    }
    if (cfg.matrix) {
      delete cfg.matrix[`__WC_EFF_${iso}__`];
    }
    const activeToday = resolveWcTargetForDate(cfg, new Date());
    if (!cfg.main) cfg.main = {};
    if (!cfg.matrix) cfg.matrix = {};
    cfg.main.__WC_PP_DEFAULTS__ = {
      output: activeToday.groupTarget,
      wos: activeToday.weekendTarget > 0 ? activeToday.weekendGroupTarget : activeToday.groupTarget
    };
    cfg.matrix.__WC_PP_DEFAULTS__ = {
      lt1m: activeToday.weekdayHours,
      '1_3m': activeToday.weekendHours
    };
    return cfg;
  }

  function computeEffectiveTargetForMp(line, mp, refDate) {
    const cfg = loadLineTargetConfig(line);
    const sec = mp.section || '-';
    const base = resolveSectionTargetForDate(cfg, sec, refDate);
    const mat = cfg.matrix[sec] || {};
    const tenure = calculateTenure(mp.joinDate, refDate);
    const bucket = TENURE_BUCKETS.find(b => b.key === tenure.bucketKey);
    const pct = mat[tenure.bucketKey] !== undefined ? Number(mat[tenure.bucketKey]) : (bucket ? bucket.defaultPct : 100);
    return {
      baseOutput: Number(base.output || 0),
      baseWos: Number(base.wos || 0),
      ratioPct: pct,
      effOutput: Math.round(Number(base.output || 0) * (pct / 100)),
      effWos: Math.round(Number(base.wos || 0) * (pct / 100)),
      tenure
    };
  }

  /* ================= UNIFIED CHRONOLOGICAL MP DOSSIER BUILDER ================= */
  function resolveDayFast(monthMap, primaryNik, allNiks, day) {
    if (!monthMap) return undefined;
    if (primaryNik && monthMap[primaryNik] && monthMap[primaryNik][day] !== undefined) {
      return monthMap[primaryNik][day];
    }
    for (let i = allNiks.length - 1; i >= 0; i--) {
      const k = allNiks[i];
      if (monthMap[k] && monthMap[k][day] !== undefined) {
        return monthMap[k][day];
      }
    }
    if (primaryNik) {
      const strippedRow = getStrippedRowFromMap(monthMap, primaryNik);
      if (strippedRow && strippedRow[day] !== undefined) {
        return strippedRow[day];
      }
    }
    for (let i = allNiks.length - 1; i >= 0; i--) {
      const strippedRow = getStrippedRowFromMap(monthMap, allNiks[i]);
      if (strippedRow && strippedRow[day] !== undefined) {
        return strippedRow[day];
      }
    }
    return undefined;
  }

  function hasNonEmptyMetric(v) {
    return v !== undefined && v !== null && v !== '';
  }

  function buildUnifiedMpChronology(mp, lineName, startIso, endIso) {
    const canon = canonicalLineName(lineName || mp.line) || lineName;
    const start = parseFlexibleDate(startIso);
    const end = parseFlexibleDate(endIso);
    const rows = [];

    const summary = {
      totalDaysRange: 0,
      attRecordedDays: 0,
      hadir: 0, izin: 0, sakit: 0, cuti: 0, alpha: 0, off: 0, libur: 0,
      attPct: 0,
      totalOut: 0, totalWos: 0, totalDt: 0,
      achActiveDays: 0,
      avgOutPerHadir: 0, avgWosPerHadir: 0, avgDtPerHadir: 0,
      avgTargetPct: null,
      greenDays: 0, orangeDays: 0, redDays: 0,
      currentStreakHadir: 0, maxStreakHadir: 0,
      consistencyIdx: 0
    };

    if (!start || !end || start > end) return { rows, summary };

    // Preload identity NIKs and line target config ONCE per chronology call
    const primaryNik = mp && mp.nik ? String(mp.nik) : '';
    const allNiks = getAllNiksForMp(mp);
    const targetCfg = loadLineTargetConfig(canon);
    const secKey = mp.section || '-';
    const matTgt = targetCfg.matrix[secKey] || {};
    const joinStart = parseFlexibleDate(mp.joinDate);

    function getEffTargetForDate(refDateObj) {
      const resolvedBase = resolveSectionTargetForDate(targetCfg, secKey, refDateObj);
      const baseOut = Number(resolvedBase.output || 0);
      const baseWos = Number(resolvedBase.wos || 0);
      if (baseOut <= 0 && baseWos <= 0) {
        return { effOutput: 0, effWos: 0 };
      }
      let bucketKey = 'gt1y';
      if (joinStart) {
        if (refDateObj < joinStart) {
          bucketKey = 'lt1m';
        } else {
          let yrs = refDateObj.getFullYear() - joinStart.getFullYear();
          let mos = refDateObj.getMonth() - joinStart.getMonth();
          let dys = refDateObj.getDate() - joinStart.getDate();
          if (dys < 0) {
            dys += new Date(refDateObj.getFullYear(), refDateObj.getMonth(), 0).getDate();
            mos--;
          }
          if (mos < 0) { mos += 12; yrs--; }
          const totalMonths = yrs * 12 + mos + (dys / 30);
          if (totalMonths < 1) bucketKey = 'lt1m';
          else if (totalMonths < 4) bucketKey = '1_3m';
          else if (totalMonths < 6) bucketKey = '4_6m';
          else if (totalMonths < 12) bucketKey = '6_12m';
          else bucketKey = 'gt1y';
        }
      }
      const bucket = TENURE_BUCKETS.find(b => b.key === bucketKey);
      const pct = matTgt[bucketKey] !== undefined ? Number(matTgt[bucketKey]) : (bucket ? bucket.defaultPct : 100);
      return {
        effOutput: Math.round(baseOut * (pct / 100)),
        effWos: Math.round(baseWos * (pct / 100))
      };
    }

    const attCache = {};
    const achCache = {};
    const getAtt = (y, m) => {
      const k = `${y}_${pad2(m)}`;
      if (!attCache[k]) attCache[k] = loadMonthStore('attendance', canon, y, m, () => ({}));
      return attCache[k];
    };
    const getAch = (y, m) => {
      const k = `${y}_${pad2(m)}`;
      if (!achCache[k]) achCache[k] = loadMonthStore('achievements', canon, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
      return achCache[k];
    };

    const dayNames = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];
    let curStreak = 0;
    let pctSum = 0;
    let pctCnt = 0;

    const cur = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    while (cur <= end) {
      summary.totalDaysRange++;
      const y = cur.getFullYear();
      const m = cur.getMonth() + 1;
      const d = cur.getDate();
      const iso = `${y}-${pad2(m)}-${pad2(d)}`;

      const attMap = getAtt(y, m);
      const achMap = getAch(y, m);

      const attStatus = resolveDayFast(attMap, primaryNik, allNiks, d) || '';
      const outRaw = resolveDayFast(achMap.OUTPUT, primaryNik, allNiks, d);
      const wosRaw = resolveDayFast(achMap.WOS, primaryNik, allNiks, d);
      const dtRaw = resolveDayFast(achMap.DOWNTIME, primaryNik, allNiks, d);
      const achStatus = resolveDayFast(achMap.STATUS, primaryNik, allNiks, d) || '';

      const hasAch = hasNonEmptyMetric(outRaw) || hasNonEmptyMetric(wosRaw) || hasNonEmptyMetric(dtRaw);
      const outVal = Number(outRaw || 0) || 0;
      const wosVal = Number(wosRaw || 0) || 0;
      const dtVal = Number(dtRaw || 0) || 0;

      if (attStatus) {
        summary.attRecordedDays++;
        if (attStatus === 'H') {
          summary.hadir++;
          curStreak++;
          if (curStreak > summary.maxStreakHadir) summary.maxStreakHadir = curStreak;
        } else {
          if (attStatus !== 'OFF' && attStatus !== 'LIBUR') curStreak = 0;
          if (attStatus === 'I') summary.izin++;
          else if (attStatus === 'S') summary.sakit++;
          else if (attStatus === 'C') summary.cuti++;
          else if (attStatus === 'A') summary.alpha++;
          else if (attStatus === 'OFF') summary.off++;
          else if (attStatus === 'LIBUR') summary.libur++;
        }
      }

      const tgt = (hasAch || attStatus || achStatus) ? getEffTargetForDate(cur) : { effOutput: 0, effWos: 0 };
      let outPct = null;
      let wosPct = null;
      let combinedPct = null;
      let tier = '';

      if (hasAch) {
        summary.achActiveDays++;
        summary.totalOut += outVal;
        summary.totalWos += wosVal;
        summary.totalDt += dtVal;

        if (tgt.effOutput > 0) outPct = Math.round((outVal / tgt.effOutput) * 100);
        if (tgt.effWos > 0) wosPct = Math.round((wosVal / tgt.effWos) * 100);

        if (outPct !== null && wosPct !== null) combinedPct = Math.round((outPct + wosPct) / 2);
        else if (outPct !== null) combinedPct = outPct;
        else if (wosPct !== null) combinedPct = wosPct;

        if (combinedPct !== null) {
          pctSum += combinedPct;
          pctCnt++;
          if (combinedPct >= 91) { tier = 'green'; summary.greenDays++; }
          else if (combinedPct >= 71) { tier = 'orange'; summary.orangeDays++; }
          else { tier = 'red'; summary.redDays++; }
        }
      }

      if (attStatus || hasAch || achStatus) {
        rows.push({
          iso,
          label: `${pad2(d)}/${pad2(m)}`,
          displayDate: `${pad2(d)} ${MONTH_SHORT[m - 1]} ${y}`,
          dayName: dayNames[cur.getDay()],
          attStatus: attStatus || (achStatus === 'LIBUR' ? 'LIBUR' : ''),
          hasAch,
          out: hasAch ? outVal : null,
          wos: hasAch ? wosVal : null,
          dt: hasAch ? dtVal : null,
          effOutput: tgt.effOutput,
          effWos: tgt.effWos,
          outPct,
          wosPct,
          combinedPct,
          tier
        });
      }

      cur.setDate(cur.getDate() + 1);
    }

    summary.currentStreakHadir = curStreak;
    const effWorkDays = summary.hadir + summary.izin + summary.sakit + summary.cuti + summary.alpha;
    summary.attPct = effWorkDays > 0 ? Math.round((summary.hadir / effWorkDays) * 1000) / 10 : 0;
    const denom = summary.achActiveDays || summary.hadir || 0;
    summary.avgOutPerHadir = denom > 0 ? Math.round(summary.totalOut / denom) : 0;
    summary.avgWosPerHadir = denom > 0 ? Math.round(summary.totalWos / denom) : 0;
    summary.avgDtPerHadir = denom > 0 ? Math.round(summary.totalDt / denom) : 0;
    summary.avgTargetPct = pctCnt > 0 ? Math.round(pctSum / pctCnt) : null;
    summary.consistencyIdx = summary.achActiveDays > 0
      ? Math.round((summary.greenDays / summary.achActiveDays) * 100)
      : 0;

    return { rows, summary };
  }

  /* ================= CORRELATION TIMELINE CHART (PURE SVG) ================= */
  function renderCorrelationChart(container, rows) {
    if (!container) return;
    if (!rows || rows.length === 0) {
      container.innerHTML = '<div class="empty-state"><div class="empty-state-desc">Belum ada data kronologis pada rentang tanggal ini.</div></div>';
      return;
    }

    const w = Math.max(container.clientWidth || 640, 360);
    const h = Math.max(container.clientHeight || 260, 220);
    const pad = { top: 28, right: 20, bottom: 52, left: 48 };
    const cw = w - pad.left - pad.right;
    const ch = h - pad.top - pad.bottom;

    const usePct = rows.some(r => r.combinedPct !== null);
    const vals = rows.map(r => usePct ? (r.combinedPct || 0) : (r.out || 0));
    let maxVal = usePct ? Math.max(120, ...vals) : Math.max(100, ...vals);
    if (!usePct) maxVal = Math.ceil(maxVal * 1.15);

    const statusColors = {
      H: '#059669',
      I: '#2563eb',
      S: '#d97706',
      C: '#7e22ce',
      A: '#dc2626',
      OFF: '#94a3b8',
      LIBUR: '#0f766e',
      '': '#e2e8f0'
    };

    const stepW = cw / Math.max(1, rows.length);
    const barW = Math.max(3, Math.min(26, stepW * 0.68));
    const xCenter = i => pad.left + i * stepW + stepW / 2;
    const yOf = v => pad.top + ch - (Math.max(0, Math.min(maxVal, v)) / maxVal) * ch;

    let svg = `<svg width="100%" height="100%" viewBox="0 0 ${w} ${h}" style="overflow:visible;">`;

    // Legend
    svg += `
      <rect x="${pad.left}" y="4" width="10" height="10" rx="2" fill="#2563eb"/>
      <text x="${pad.left + 14}" y="13" font-size="11" fill="#475569" font-weight="600">${usePct ? '% Pencapaian Target' : 'Output Harian'}</text>
      <rect x="${pad.left + 152}" y="4" width="10" height="10" rx="2" fill="#059669"/>
      <text x="${pad.left + 166}" y="13" font-size="11" fill="#475569" font-weight="600">Band Absensi (H/S/I/C/A/OFF)</text>
    `;

    // Horizontal grid lines
    for (let i = 0; i <= 4; i++) {
      const val = Math.round((maxVal / 4) * i);
      const y = yOf(val);
      svg += `<line x1="${pad.left}" y1="${y}" x2="${w - pad.right}" y2="${y}" stroke="#e2e8f0" stroke-width="1"/>`;
      svg += `<text x="${pad.left - 8}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="#64748b" font-family="JetBrains Mono, monospace">${val}${usePct ? '%' : ''}</text>`;
    }

    if (usePct && maxVal >= 91) {
      const ty = yOf(91);
      svg += `<line x1="${pad.left}" y1="${ty}" x2="${w - pad.right}" y2="${ty}" stroke="#059669" stroke-width="1.2" stroke-dasharray="4 4"/>`;
      svg += `<text x="${w - pad.right}" y="${ty - 5}" text-anchor="end" font-size="10" fill="#059669" font-weight="600">Target ≥91%</text>`;
    }

    // Bars + Attendance status ribbon at bottom
    const ribbonY = pad.top + ch + 8;
    const skip = Math.max(1, Math.ceil(rows.length / 14));
    const linePts = [];

    rows.forEach((r, i) => {
      const cx = xCenter(i);
      const val = usePct ? (r.combinedPct || 0) : (r.out || 0);
      const stColor = statusColors[r.attStatus] || '#cbd5e1';

      if (r.hasAch) {
        const bh = (val / maxVal) * ch;
        const by = pad.top + ch - bh;
        const barColor = r.tier === 'green' ? '#059669' : (r.tier === 'orange' ? '#d97706' : (r.tier === 'red' ? '#dc2626' : '#2563eb'));
        const tip = `<strong>${escapeHtml(r.displayDate)} (${r.dayName})</strong><br>Absensi: <strong>${escapeHtml(r.attStatus || '-')}</strong><br>Output: ${Number(r.out).toLocaleString()} · WOS: ${Number(r.wos).toLocaleString()} · DT: ${Number(r.dt)}m${r.combinedPct !== null ? `<br>Target: <strong>${r.combinedPct}%</strong>` : ''}`;
        svg += `<rect x="${cx - barW / 2}" y="${by}" width="${barW}" height="${Math.max(2, bh)}" rx="3" fill="${barColor}" opacity="0.86" class="svg-tip-node" data-tip="${escapeHtml(tip)}" style="cursor:pointer;"/>`;
        linePts.push(`${cx},${by}`);
      }

      // Attendance band chip on timeline
      const attTip = `<strong>${escapeHtml(r.displayDate)}</strong><br>Status Kehadiran: <strong>${escapeHtml(r.attStatus || 'Belum Absen')}</strong>${r.hasAch ? `<br>Output: ${Number(r.out).toLocaleString()} · WOS: ${Number(r.wos).toLocaleString()}` : '<br>Tidak ada Achievement'}`;
      svg += `<rect x="${cx - barW / 2}" y="${ribbonY}" width="${barW}" height="14" rx="3" fill="${stColor}" class="svg-tip-node" data-tip="${escapeHtml(attTip)}" style="cursor:pointer;"/>`;
      if (barW >= 14 && r.attStatus) {
        svg += `<text x="${cx}" y="${ribbonY + 10.5}" text-anchor="middle" font-size="8.5" font-weight="700" fill="#ffffff" font-family="JetBrains Mono, monospace" pointer-events="none">${escapeHtml(r.attStatus.slice(0, 2))}</text>`;
      }

      if (i % skip === 0 || i === rows.length - 1) {
        svg += `<text x="${cx}" y="${ribbonY + 30}" text-anchor="middle" font-size="10" fill="#64748b" font-family="JetBrains Mono, monospace">${escapeHtml(r.label)}</text>`;
      }
    });

    if (linePts.length > 1) {
      svg += `<polyline fill="none" stroke="#0f172a" stroke-width="1.6" stroke-dasharray="3 2" opacity="0.5" points="${linePts.join(' ')}" pointer-events="none"/>`;
    }

    svg += `</svg>`;
    container.innerHTML = svg;
    bindSvgTooltips(container);
  }

  /* ================= DEMO DATA SEED (UNIFIED ABS + ACH + MASTER) ================= */
  function generateDemoManpower(activeLine) {
    const sectionsByLine = {
      ACCESSORIES: ['Acc Clip', 'Acc Tube', 'Acc Tape'],
      CAT: ['CAT 1', 'CAT 2', 'CAT QC'],
      CRIMPING: ['Crimp Semi-Auto', 'Crimp Manual', 'Crimp Terminal'],
      CUTTING: ['Cutting Komax', 'Cutting Schleuniger', 'Cutting Prep'],
      JOINTING: ['Joint Ultrasonic', 'Joint Twist', 'Joint Tape'],
      MVVS: ['MVVS Sub-A', 'MVVS Sub-B', 'MVVS Check'],
      SMV: ['SMV Assy 1', 'SMV Assy 2', 'SMV Inspect'],
      'WIRE COLLECT': ['WC Sorting', 'WC Kitting', 'WC Supply']
    };
    const secs = sectionsByLine[activeLine] || ['Section A', 'Section B', 'Section C'];
    const names = [
      'Ahmad Fauzi', 'Budi Santoso', 'Citra Lestari', 'Dewi Anggraini',
      'Eko Prasetyo', 'Fitri Handayani', 'Gilang Ramadhan', 'Hendra Wijaya',
      'Intan Permata', 'Joko Susilo', 'Kartika Sari', 'Lukman Hakim'
    ];
    const shifts = ['Shift A', 'Shift A', 'Shift A', 'Shift A', 'Shift B', 'Shift B', 'Shift B', 'Shift B', 'Non-shift', 'Shift A', 'Shift B', 'Non-shift'];
    const joinDates = [
      '2023-03-14', '2025-09-02', '2026-07-10', '2026-10-05',
      '2024-06-18', '2026-11-12', '2022-01-20', '2026-02-15',
      '2025-04-01', '2026-08-22', '2024-11-05', '2023-08-19'
    ];

    const lineIndex = Math.max(0, ALL_LINES.indexOf(canonicalLineName(activeLine)));
    const list = names.map((name, idx) => {
      const baseNum = 240100 + lineIndex * 100 + idx * 7;
      const nik = `EMP${baseNum}`;
      const rec = {
        nik,
        name: lineIndex === 0 ? name : `${name} (${getLineCode(activeLine).toUpperCase()})`,
        line: canonicalLineName(activeLine) || activeLine,
        section: secs[idx % secs.length],
        shift: shifts[idx],
        proses: 'DIRECT',
        joinDate: joinDates[idx]
      };
      if (idx === 0) {
        rec.oldNik = `EMP220${lineIndex}45`;
        rec.nikChangeDate = '2025-03-14';
      }
      if (idx === 4) {
        rec.oldNik = `EMP230${lineIndex}88`;
        rec.nikChangeDate = '2026-06-18';
      }
      return normalizeMpRecord(rec);
    });
    return list;
  }

  /**
   * Seeds realistic linked Attendance + Achievement + Target Proses data across the
   * past 60 days for the specified line (or default 3 lines for plant-wide views).
   */
  function seedUnifiedDemoData(targetLine) {
    const linesToSeed = targetLine ? [canonicalLineName(targetLine)] : ['ACCESSORIES', 'CUTTING', 'CRIMPING'];
    const today = new Date();
    const existingMaster = getMasterPool();
    const masterByNik = new Map(existingMaster.map(m => [m.nik, m]));

    linesToSeed.forEach(line => {
      const demoMps = generateDemoManpower(line);
      demoMps.forEach(m => masterByNik.set(m.nik, m));
      saveLineRoster(line, demoMps);

      // Default target config per section
      const secs = [...new Set(demoMps.map(m => m.section))];
      const cfg = loadLineTargetConfig(line);
      secs.forEach((sec, si) => {
        if (!cfg.main[sec]) {
          cfg.main[sec] = { output: 480 + si * 40, wos: 380 + si * 25 };
        }
        if (!cfg.matrix[sec]) {
          cfg.matrix[sec] = { lt1m: 70, '1_3m': 80, '4_6m': 90, '6_12m': 95, gt1y: 100 };
        }
      });
      safeSetItem(`target_proses_cfg_${line}`, JSON.stringify(cfg));

      // Seed past 45 days (linked Attendance -> Achievement strictly for 'H' days!)
      const attMonths = {};
      const achMonths = {};

      for (let offset = 45; offset >= 0; offset--) {
        const dt = new Date(today.getFullYear(), today.getMonth(), today.getDate() - offset);
        const dow = dt.getDay();
        const y = dt.getFullYear();
        const m = dt.getMonth() + 1;
        const d = dt.getDate();
        const mk = `${y}_${pad2(m)}`;

        if (!attMonths[mk]) attMonths[mk] = loadMonthStore('attendance', line, y, m, () => ({}));
        if (!achMonths[mk]) achMonths[mk] = loadMonthStore('achievements', line, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));

        demoMps.forEach((mp, idx) => {
          const seed = (idx * 31 + offset * 17 + d * 13) % 100;
          let st = 'H';
          if (dow === 0) st = 'OFF';
          else if (dow === 6) st = seed < 25 ? 'H' : 'LIBUR';
          else if (seed < 4) st = 'S';
          else if (seed < 7) st = 'I';
          else if (seed < 9) st = 'C';
          else if (seed < 11) st = 'A';

          if (!attMonths[mk][mp.nik]) attMonths[mk][mp.nik] = {};
          attMonths[mk][mp.nik][d] = st;

          if (st === 'H') {
            const tgt = computeEffectiveTargetForMp(line, mp, toISODate(dt));
            const factor = 0.68 + ((seed % 42) / 100); // 68% - 109%
            const outVal = Math.max(100, Math.round((tgt.effOutput || 480) * factor));
            const wosVal = Math.max(80, Math.round((tgt.effWos || 380) * (factor + 0.03)));
            const dtVal = factor < 0.78 ? 25 + (seed % 30) : (seed % 15);

            if (!achMonths[mk].OUTPUT[mp.nik]) achMonths[mk].OUTPUT[mp.nik] = {};
            if (!achMonths[mk].WOS[mp.nik]) achMonths[mk].WOS[mp.nik] = {};
            if (!achMonths[mk].DOWNTIME[mp.nik]) achMonths[mk].DOWNTIME[mp.nik] = {};

            achMonths[mk].OUTPUT[mp.nik][d] = outVal;
            achMonths[mk].WOS[mp.nik][d] = wosVal;
            achMonths[mk].DOWNTIME[mp.nik][d] = dtVal;
          } else if (st === 'LIBUR') {
            if (!achMonths[mk].STATUS[mp.nik]) achMonths[mk].STATUS[mp.nik] = {};
            achMonths[mk].STATUS[mp.nik][d] = 'LIBUR';
          }
        });
      }

      Object.keys(attMonths).forEach(mk => {
        const [y, m] = mk.split('_').map(Number);
        saveMonthStore('attendance', line, y, m, attMonths[mk]);
      });
      Object.keys(achMonths).forEach(mk => {
        const [y, m] = mk.split('_').map(Number);
        saveMonthStore('achievements', line, y, m, achMonths[mk]);
      });
    });

    const combinedMaster = Array.from(masterByNik.values());
    saveMasterPool(combinedMaster);
    return combinedMaster;
  }

  /* ================= STANDALONE PORTAL BUTTON ================= */
  function isInIframe() {
    try {
      return window.self !== window.top;
    } catch (e) {
      return true;
    }
  }

  global.MonitoringCommon = {
    APP_BASE_PATH,
    appUrl,
    isStaticHosting,
    hasApiBackend,
    isEmbeddedChild,
    isSameOriginParent,
    safeGetItem,
    safeSetItem,
    safeRemoveItem,
    safeListKeys,
    safeAddStorageListener,
    fnv1aHash,
    startSmartCloudSync,
    MONTH_LABELS,
    MONTH_SHORT,
    TENURE_BUCKETS,
    ALL_LINES,
    LINE_CODE_MAP,
    DEFAULT_GSHEET_ABS_URL,
    DEFAULT_GSHEET_ACH_URL,
    DEFAULT_GSHEET_MASTER_URL,
    MONITORING_CONFIG: (global && global.MONITORING_CONFIG) || null,
    ICONS,
    escapeHtml,
    pad2,
    toISODate,
    formatDisplayDate,
    parseFlexibleDate,
    isLineMatch,
    canonicalLineName,
    resolveMpCanonicalLine,
    getLineCode,
    gsheetGet,
    gsheetPost,
    loadPendingSyncQueue,
    getPendingSyncCount,
    flushPendingSyncQueue,
    applyPendingQueueToAttendanceStore,
    applyPendingQueueToAchievementStore,
    isDemoNik,
    hasRealManpower,
    getActiveGsheetMonth,
    setActiveGsheetMonth,
    fetchMasterManpowerFromGsheets,
    parseAttendanceResponse,
    parseAchievementResponse,
    hasNonEmptyMonthData,
    replaceAttendanceStoreFromGsheets,
    replaceAchievementStoreFromGsheets,
    mergeAttendanceStoreIntoLocal,
    mergeAchievementStoreIntoLocal,
    normalizeName,
    normalizeNikKey,
    stripLeadingZeros: normalizeNikKey,
    normalizeMpRecord,
    calculateTenure,
    syncIdentities,
    getIdentityInfo,
    getAllNiksForMp,
    resolveMpDayValue,
    resolveDayFast,
    registerManualNikChange,
    getMasterPool,
    saveMasterPool,
    loadLineRoster,
    saveLineRoster,
    loadWireCollectSectionRoster,
    isMpActiveOnDate,
    loadAchievementLineRoster,
    saveAchievementLineRoster,
    getExcludedMpKeys,
    excludeMpFromModule,
    unexcludeMpFromModule,
    isMpExcludedFromModule,
    syncLineExclusionsFromCloud,
    reconcileLineRosterWithMaster,
    reconcileAllLineRostersFromMaster,
    syncAllLinesFromGsheets,
    forceRefreshLineFromGsheets,
    loadTransferLog,
    recordTransfer,
    getMpTransfers,
    countMpRecordsInLine,
    loadMigrationAuditLog,
    saveMigrationAuditLog,
    queueSyncConflicts,
    approveMigrationAuditItem,
    rejectMigrationAuditItem,
    migrateMpRecordsAcrossLines,
    syncLineTransfersToCloud,
    validateAndMigrateAllLines,
    loadOrphanMpAlerts,
    saveOrphanMpAlerts,
    syncOrphanMpAlertsFromCloud,
    findOtherActiveLinesForMp,
    reportOrphanedMpAlert,
    resolveOrphanMpAlert,
    setMpIndirectAcrossSystem,
    broadcastSyncSignal,
    subscribeSyncSignal,
    mountSyncBanner,
    loadAttendanceMeta,
    saveAttendanceMeta,
    getWibMinutes,
    isNsShift,
    getNsTimeWindow,
    matchesShiftFilter,
    normalizeAttendanceCode,
    getAttendanceStatusForMp,
    evaluateAttendanceGate,
    loadLineTargetConfig,
    saveLineTargetConfig,
    fetchLineTargetFromCloud,
    subscribeLineTargetCloud,
    syncAllLineTargetsFromCloud,
    resolveSectionTargetForDate,
    upsertSectionTargetVersion,
    listWcTargetVersions,
    resolveWcTargetForDate,
    upsertWcTargetVersion,
    deleteWcTargetVersion,
    computeEffectiveTargetForMp,
    buildUnifiedMpChronology,
    monthKey,
    loadMonthStore,
    saveMonthStore,
    listStoredMonths,
    showHoverPopover,
    hideHoverPopover,
    buildNamePopoverHtml,
    buildNikPopoverHtml,
    showToast,
    bindExcelNavigation,
    updateTodayButtonVisibility,
    scrollToTodayCenter,
    downloadBlob,
    exportHtmlTableToExcel,
    renderLineChart,
    renderGroupedBarChart,
    renderHorizontalBarChart,
    renderDonutChart,
    renderCorrelationChart,
    generateDemoManpower,
    seedUnifiedDemoData,
    isInIframe
  };
})(window);
