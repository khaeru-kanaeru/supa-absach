(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const appUrl = (p) => (C && typeof C.appUrl === 'function') ? C.appUrl(p) : p;

  const ADMIN_PAGES = [
    {
      code: 'distribusi',
      name: 'Distribusi MP (Master DB)',
      short: 'ADMIN',
      cardType: 'ach',
      iconClass: 'icon-dist',
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
      cta: 'Kelola Database MP',
      desc: 'Kelola master MP, batch mutasi Line/Section, audit log sinkronisasi, dan push validasi ke semua line.',
      url: 'adm/distribusi.html'
    },
    {
      code: 'dossier',
      name: 'Dossier Terpadu (360°)',
      short: '360°',
      cardType: 'abs',
      iconClass: 'icon-dossier',
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>`,
      cta: 'Buka Analitik Per MP',
      desc: 'Pantau kronologi harian gabungan Absensi & Achievement per manpower beserta ekspor laporan Excel.',
      url: 'adm/dossier.html'
    },
    {
      code: 'resume',
      name: 'Resume Laporan (Harian / Mingguan / Bulanan)',
      short: 'LAPORAN',
      cardType: 'leader',
      iconClass: 'icon-leader',
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`,
      cta: 'Buka Resume & Export',
      desc: 'Rekap harian, mingguan, dan bulanan lengkap: total absensi, daftar ketidakhadiran MP, achievements, serta ekspor PDF ringkas & Excel multi-sheet.',
      url: 'adm/resume.html'
    }
  ];

  const LINES = [
    { code: 'acc', name: 'ACCESSORIES', short: 'ACC' },
    { code: 'cat', name: 'CAT', short: 'CAT' },
    { code: 'crimping', name: 'CRIMPING', short: 'CRMP' },
    { code: 'cutting', name: 'CUTTING', short: 'CUT' },
    { code: 'jointing', name: 'JOINTING', short: 'JNT' },
    { code: 'mvvs', name: 'MVVS', short: 'MVVS' },
    { code: 'smv', name: 'SMV', short: 'SMV' },
    { code: 'wc', name: 'WIRE COLLECT', short: 'WC' }
  ];

  const MODULES = {
    adm: {
      label: 'Manajemen & Laporan',
      prefix: 'adm/'
    },
    line: {
      label: 'Monitoring Line (Abs & Ach)',
      prefix: 'abs/abs-'
    },
    abs: {
      label: 'Attendance Monitoring',
      prefix: 'abs/abs-'
    },
    ach: {
      label: 'Achievement Monitoring',
      prefix: 'ach/ach-'
    }
  };

  let activeSelection = null; // { type: 'adm'|'line'|'abs'|'ach', code: string }

  const sidebar = document.getElementById('portalSidebar');
  const btnSidebarHomeMonitoring = document.getElementById('btnSidebarHomeMonitoring');
  const sidebarHomeCode = document.getElementById('sidebarHomeCode');
  const sidebarAdmList = document.getElementById('sidebarAdmList');
  const sidebarLineList = document.getElementById('sidebarLineList');
  const gridLineMonitoring = document.getElementById('gridLineMonitoring');
  const lmLineCountMeta = document.getElementById('lmLineCountMeta');
  const lmSummaryMeta = document.getElementById('lmSummaryMeta');
  const lmCheckDateInput = document.getElementById('lmCheckDate');
  const btnLmToday = document.getElementById('btnLmToday');
  const btnLmRefresh = document.getElementById('btnLmRefresh');
  const lmAbsentSummaryMeta = document.getElementById('lmAbsentSummaryMeta');
  const lmAbsentLineFilter = document.getElementById('lmAbsentLineFilter');
  const lmAbsentStatusTabs = document.getElementById('lmAbsentStatusTabs');
  const lmAbsentListWrap = document.getElementById('lmAbsentListWrap');
  const lmAchSummaryMeta = document.getElementById('lmAchSummaryMeta');
  const lmAchMetricTabs = document.getElementById('lmAchMetricTabs');
  const lmLineTotalsWrap = document.getElementById('lmLineTotalsWrap');
  const lmLbTitle = document.getElementById('lmLbTitle');
  const lmLbSubtitle = document.getElementById('lmLbSubtitle');
  const lmLbLineTabs = document.getElementById('lmLbLineTabs');
  const lmLeaderboardWrap = document.getElementById('lmLeaderboardWrap');
  const gridAdm = document.getElementById('gridAdm');
  const gridLine = document.getElementById('gridLine');
  const launcherView = document.getElementById('launcherView');
  const frameWrap = document.getElementById('frameWrap');
  const appFrame = document.getElementById('appFrame');
  const breadcrumb = document.getElementById('portalBreadcrumb');
  const btnBackLauncher = document.getElementById('btnBackLauncher');
  const btnOpenDirect = document.getElementById('btnOpenDirect');
  const launcherSearch = document.getElementById('launcherSearch');
  const btnPortalSyncGsheets = document.getElementById('btnPortalSyncGsheets');
  const portalSyncLabel = document.getElementById('portalSyncLabel');
  const btnPortalBackupFirebase = document.getElementById('btnPortalBackupFirebase');
  const portalBackupFbLabel = document.getElementById('portalBackupFbLabel');
  let portalSyncBusy = false;
  let portalBackupFbBusy = false;
  let portalSyncProgress = { pct: 0, label: 'Memuat daftar Manpower & data Line...' };

  let lmAbsentStatusFilter = 'ALL';
  let lmAbsentLineFilterVal = 'ALL';
  let lmAchMetric = 'OUTPUT';
  let lmLbSelectedLine = 'ALL';
  const lmHydratedMonths = new Set();
  let lmMonthLoadingYm = '';

  const LM_ABSENT_META = {
    S: { code: 'S', label: 'Sakit (SKD)', short: 'Sakit', order: 1 },
    I: { code: 'I', label: 'Izin Resmi', short: 'Izin', order: 2 },
    C: { code: 'C', label: 'Cuti', short: 'Cuti', order: 3 },
    A: { code: 'A', label: 'Alpa', short: 'Alpa', order: 0 },
    GH: { code: 'GH', label: 'Ganti Hari', short: 'GH', order: 4 }
  };

  if (lmAbsentLineFilter) {
    LINES.forEach((line) => {
      const opt = document.createElement('option');
      opt.value = line.name;
      opt.textContent = `${line.name} (${line.short})`;
      lmAbsentLineFilter.appendChild(opt);
    });
  }

  const LM_DAY_NAMES = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const LM_MONTH_SHORT = (C && C.MONTH_SHORT) || ['Jan', 'Feb', 'Mar', 'Apr', 'Mei', 'Jun', 'Jul', 'Agu', 'Sep', 'Okt', 'Nov', 'Des'];
  const LM_MONTH_LABELS = (C && C.MONTH_LABELS) || ['Januari', 'Februari', 'Maret', 'April', 'Mei', 'Juni', 'Juli', 'Agustus', 'September', 'Oktober', 'November', 'Desember'];

  function lmPad2(n) {
    return String(n).padStart(2, '0');
  }

  function lmTodayIso() {
    const now = new Date();
    return `${now.getFullYear()}-${lmPad2(now.getMonth() + 1)}-${lmPad2(now.getDate())}`;
  }

  function lmParseIso(str) {
    const p = String(str || '').split('-').map(Number);
    if (p.length !== 3 || !p[0] || !p[1] || !p[2]) return new Date();
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function lmFormatShort(dt) {
    return `${lmPad2(dt.getDate())} ${LM_MONTH_SHORT[dt.getMonth()]}`;
  }

  function lmFormatLong(dt) {
    return `${LM_DAY_NAMES[dt.getDay()]}, ${lmPad2(dt.getDate())} ${LM_MONTH_LABELS[dt.getMonth()]} ${dt.getFullYear()}`;
  }

  function lmCompactNum(val) {
    const n = Math.round(Number(val || 0));
    if (!Number.isFinite(n)) return '0';
    if (n >= 1000000) return `${(n / 1000000).toFixed(1)}jt`;
    if (n >= 10000) return `${(n / 1000).toFixed(1)}k`;
    return n.toLocaleString('id-ID');
  }

  let lmSelectedDateIso = lmTodayIso();
  if (lmCheckDateInput) lmCheckDateInput.value = lmSelectedDateIso;

  function lmNormShift(raw) {
    const u = String(raw || '').trim().toUpperCase();
    if (u.includes('SHIFT A') || u === 'A' || u === 'WC_SHIFT_A') return 'Shift A';
    if (u.includes('SHIFT B') || u === 'B' || u === 'WC_SHIFT_B') return 'Shift B';
    return 'Non-shift';
  }

  function lmIsIndirect(mp) {
    const raw = String((mp && (mp.proses || mp.kategori)) || '').trim().toUpperCase();
    if (raw.includes('INDIRECT')) return true;
    const sec = String((mp && mp.section) || '').trim().toUpperCase();
    return sec.includes('INDIRECT');
  }

  function lmFormatShiftList(shifts) {
    return shifts.map(s => (s === 'Non-shift' ? 'NS' : s)).join(', ');
  }

  function lmEsc(val) {
    if (C && typeof C.escapeHtml === 'function') return C.escapeHtml(val);
    return String(val == null ? '' : val)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function lmNormCategory(mp) {
    const raw = String((mp && (mp.proses || mp.kategori || mp.category)) || '').trim().toUpperCase();
    if (raw.includes('INDIRECT')) return 'Indirect';
    if (raw.includes('SUPPORT')) return 'Supporting';
    const sec = String((mp && mp.section) || '').trim().toUpperCase();
    if (sec.includes('INDIRECT')) return 'Indirect';
    if (sec.includes('SUPPORT')) return 'Supporting';
    return 'Direct';
  }

  function lmNormAttCode(raw) {
    const u = String(raw || '').trim().toUpperCase();
    if (!u || u === '-') return '';
    if (u === 'H' || u === 'HADIR') return 'H';
    if (u === 'S' || u === 'SAKIT' || u === 'SKD') return 'S';
    if (u === 'I' || u === 'IZIN') return 'I';
    if (u === 'C' || u === 'CUTI') return 'C';
    if (u === 'A' || u === 'ALPA' || u === 'ALPHA') return 'A';
    if (u === 'GH' || u === 'GANTI HARI') return 'GH';
    if (u === 'OFF' || u === 'LIBUR' || u === 'L') return 'LIBUR';
    return u;
  }

  function lmResolveDayVal(map, primaryNik, altNiks, d) {
    if (!map || typeof map !== 'object') return undefined;
    const dStr = String(d);
    const tryKey = (k) => {
      if (!k) return undefined;
      const row = map[k];
      if (!row || typeof row !== 'object') return undefined;
      if (row[d] !== undefined && row[d] !== null && row[d] !== '') return row[d];
      if (row[dStr] !== undefined && row[dStr] !== null && row[dStr] !== '') return row[dStr];
      return undefined;
    };

    const keys = [];
    if (primaryNik) keys.push(String(primaryNik));
    if (Array.isArray(altNiks)) {
      altNiks.forEach((n) => {
        if (n) keys.push(String(n));
      });
    }
    const normFn = C && typeof C.normalizeNikKey === 'function' ? C.normalizeNikKey : null;
    for (let i = 0; i < keys.length; i++) {
      const hit = tryKey(keys[i]);
      if (hit !== undefined) return hit;
      if (normFn) {
        const nk = normFn(keys[i]);
        if (nk && nk !== keys[i]) {
          const hitNorm = tryKey(nk);
          if (hitNorm !== undefined) return hitNorm;
        }
      }
    }
    return undefined;
  }

  function lmMonthHasAnyLocalData(y, m) {
    if (!C || typeof C.loadMonthStore !== 'function') return false;
    for (let i = 0; i < LINES.length; i++) {
      const ln = LINES[i].name;
      const att = C.loadMonthStore('attendance', ln, y, m, () => ({}));
      if (att && typeof att === 'object' && Object.keys(att).length > 0) return true;
      const ach = C.loadMonthStore('achievements', ln, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
      if (ach && typeof ach === 'object') {
        if ((ach.OUTPUT && Object.keys(ach.OUTPUT).length > 0) || (ach.WOS && Object.keys(ach.WOS).length > 0)) {
          return true;
        }
      }
    }
    return false;
  }

  async function ensureMonthDataLoadedForDate(dateIso) {
    if (!C) return;
    const dt = lmParseIso(dateIso);
    const y = dt.getFullYear();
    const m = dt.getMonth() + 1;
    const ymKey = `${y}-${lmPad2(m)}`;
    if (lmMonthHasAnyLocalData(y, m)) {
      lmHydratedMonths.add(ymKey);
      return;
    }
    if (lmHydratedMonths.has(ymKey) || lmMonthLoadingYm === ymKey) return;
    const fb = window.FirebaseBucketSync;
    if (!fb || typeof fb.fetchMonthBundle !== 'function') return;

    lmMonthLoadingYm = ymKey;
    renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    try {
      const bundle = await fb.fetchMonthBundle(y, m, { force: false });
      if (bundle && bundle.ok) {
        const attByLine = bundle.attendance && typeof bundle.attendance === 'object' ? bundle.attendance : {};
        const achByLine = bundle.achievements && typeof bundle.achievements === 'object' ? bundle.achievements : {};
        LINES.forEach((line) => {
          const ln = line.name;
          if (attByLine[ln] && typeof C.replaceAttendanceStoreFromGsheets === 'function') {
            C.replaceAttendanceStoreFromGsheets(ln, y, m, attByLine[ln]);
          }
          if (achByLine[ln] && typeof C.replaceAchievementStoreFromGsheets === 'function') {
            C.replaceAchievementStoreFromGsheets(ln, y, m, achByLine[ln]);
          }
        });
      }
      lmHydratedMonths.add(ymKey);
    } catch (_err) {
      // Keep UI responsive; user can retry via Cek Ulang if offline
    } finally {
      if (lmMonthLoadingYm === ymKey) lmMonthLoadingYm = '';
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    }
  }

  function renderLineMonitoring(query) {
    if (!gridLineMonitoring || !C || typeof C.loadMonthStore !== 'function') return;

    const q = (query || '').trim().toLowerCase();
    const targetDt = lmParseIso(lmSelectedDateIso);
    const todayIso = lmTodayIso();
    const isToday = lmSelectedDateIso === todayIso;
    const dateTag = lmFormatShort(targetDt);

    const storeCache = new Map();
    const getStore = (prefix, lineName, y, m) => {
      const k = `${prefix}|${lineName}|${y}|${m}`;
      if (!storeCache.has(k)) {
        const emptyFn = prefix === 'achievements'
          ? () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} })
          : () => ({});
        storeCache.set(k, C.loadMonthStore(prefix, lineName, y, m, emptyFn) || emptyFn());
      }
      return storeCache.get(k);
    };

    const rosterMetaCache = new Map();
    const getLineShiftMeta = (lineName, modType) => {
      const k = `${lineName}|${modType}`;
      if (rosterMetaCache.has(k)) return rosterMetaCache.get(k);

      const canon = (typeof C.canonicalLineName === 'function' ? C.canonicalLineName(lineName) : lineName) || lineName;
      const isWC = canon === 'WIRE COLLECT';
      const nikToShift = new Map();
      const shiftOrder = ['Shift A', 'Shift B', 'Non-shift'];
      const presentShifts = new Set();

      if (isWC && modType === 'ach') {
        nikToShift.set('WC_SHIFT_A', 'Shift A');
        nikToShift.set('WC_SHIFT_B', 'Shift B');
        presentShifts.add('Shift A');
        presentShifts.add('Shift B');
      } else {
        let roster = [];
        if (modType === 'ach' && typeof C.loadAchievementLineRoster === 'function') {
          roster = C.loadAchievementLineRoster(canon) || [];
        }
        if ((!Array.isArray(roster) || roster.length === 0) && typeof C.loadLineRoster === 'function') {
          roster = C.loadLineRoster(canon) || [];
        }
        if ((!Array.isArray(roster) || roster.length === 0) && typeof C.getMasterPool === 'function') {
          roster = (C.getMasterPool() || []).filter(mp =>
            typeof C.resolveMpCanonicalLine === 'function' ? C.resolveMpCanonicalLine(mp) === canon : false
          );
        }
        if (modType === 'ach') {
          roster = roster.filter(mp => mp && !lmIsIndirect(mp));
        }

        roster.forEach((mp) => {
          if (!mp) return;
          const sh = lmNormShift(mp.shift);
          presentShifts.add(sh);
          const allNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : [mp.nik];
          allNiks.forEach((n) => {
            if (!n) return;
            nikToShift.set(String(n), sh);
            if (typeof C.normalizeNikKey === 'function') {
              const norm = C.normalizeNikKey(n);
              if (norm) nikToShift.set(norm, sh);
            }
          });
        });
      }

      const expectedShifts = shiftOrder.filter(s => presentShifts.has(s));
      const meta = {
        isWC,
        nikToShift,
        expectedShifts: expectedShifts.length > 0 ? expectedShifts : ['Shift A', 'Shift B']
      };
      rosterMetaCache.set(k, meta);
      return meta;
    };

    const resolveShiftForKey = (meta, key) => {
      if (!key) return null;
      const sKey = String(key);
      if (meta.nikToShift.has(sKey)) return meta.nikToShift.get(sKey);
      if (typeof C.normalizeNikKey === 'function') {
        const norm = C.normalizeNikKey(sKey);
        if (norm && meta.nikToShift.has(norm)) return meta.nikToShift.get(norm);
      }
      if (sKey === 'WC_SHIFT_A') return 'Shift A';
      if (sKey === 'WC_SHIFT_B') return 'Shift B';
      return null;
    };

    const checkAbsDay = (lineName, y, m, d) => {
      const map = getStore('attendance', lineName, y, m);
      const meta = getLineShiftMeta(lineName, 'abs');
      let count = 0;
      let nonLibur = 0;
      const filledShifts = new Set();
      const shiftCounts = {};
      const dStr = String(d);
      Object.keys(map).forEach((nik) => {
        const row = map[nik];
        if (!row || typeof row !== 'object') return;
        const val = row[d] !== undefined ? row[d] : row[dStr];
        const code = String(val || '').trim().toUpperCase();
        if (!code || code === '-') return;
        count++;
        if (code !== 'LIBUR' && code !== 'OFF' && code !== 'L') nonLibur++;
        const sh = resolveShiftForKey(meta, nik);
        if (sh) {
          filledShifts.add(sh);
          shiftCounts[sh] = (shiftCounts[sh] || 0) + 1;
        }
      });
      const fallbackAllDone = count > 0 && filledShifts.size === 0;
      const filledList = fallbackAllDone
        ? meta.expectedShifts.slice()
        : meta.expectedShifts.filter(s => filledShifts.has(s));
      const missingShifts = meta.expectedShifts.filter(s => !filledList.includes(s));
      return {
        filled: count > 0,
        complete: count > 0 && missingShifts.length === 0,
        count,
        allLibur: count > 0 && nonLibur === 0,
        expectedShifts: meta.expectedShifts,
        filledShifts: filledList,
        missingShifts,
        shiftCounts,
        shiftOutputs: {}
      };
    };

    const checkAchDay = (lineName, y, m, d) => {
      const ach = getStore('achievements', lineName, y, m);
      const meta = getLineShiftMeta(lineName, 'ach');
      const mpSet = new Set();
      const filledShifts = new Set();
      const shiftMpSets = {};
      const shiftOutputs = {};
      let liburOnlyCount = 0;
      let totalOutput = 0;
      const dStr = String(d);

      const markShift = (sh, nik, addOut) => {
        if (!sh) return;
        filledShifts.add(sh);
        if (!shiftMpSets[sh]) shiftMpSets[sh] = new Set();
        shiftMpSets[sh].add(nik);
        if (addOut) shiftOutputs[sh] = (shiftOutputs[sh] || 0) + addOut;
      };

      const scanMetric = (metricMap, isOut) => {
        if (!metricMap || typeof metricMap !== 'object') return;
        Object.keys(metricMap).forEach((nik) => {
          const row = metricMap[nik];
          if (!row || typeof row !== 'object') return;
          const raw = row[d] !== undefined ? row[d] : row[dStr];
          if (raw === undefined || raw === null || raw === '') return;
          const num = Number(raw);
          if (!Number.isFinite(num)) return;
          mpSet.add(nik);
          if (isOut) totalOutput += num;
          const sh = resolveShiftForKey(meta, nik);
          markShift(sh, nik, isOut ? num : 0);
        });
      };

      scanMetric(ach.OUTPUT, true);
      scanMetric(ach.WOS, false);
      scanMetric(ach.DOWNTIME, false);

      if (ach.STATUS && typeof ach.STATUS === 'object') {
        Object.keys(ach.STATUS).forEach((nik) => {
          const row = ach.STATUS[nik];
          if (!row || typeof row !== 'object') return;
          const st = String(row[d] !== undefined ? row[d] : (row[dStr] || '')).trim().toUpperCase();
          if (st === 'LIBUR') {
            if (!mpSet.has(nik)) liburOnlyCount++;
            mpSet.add(nik);
            const sh = resolveShiftForKey(meta, nik);
            markShift(sh, nik, 0);
          }
        });
      }

      const shiftCounts = {};
      Object.keys(shiftMpSets).forEach((sh) => {
        shiftCounts[sh] = shiftMpSets[sh].size;
      });

      const count = mpSet.size;
      const fallbackAllDone = count > 0 && filledShifts.size === 0;
      const filledList = fallbackAllDone
        ? meta.expectedShifts.slice()
        : meta.expectedShifts.filter(s => filledShifts.has(s));
      const missingShifts = meta.expectedShifts.filter(s => !filledList.includes(s));
      return {
        filled: count > 0,
        complete: count > 0 && missingShifts.length === 0,
        count,
        totalOutput,
        allLibur: count > 0 && liburOnlyCount === count && totalOutput === 0,
        expectedShifts: meta.expectedShifts,
        filledShifts: filledList,
        missingShifts,
        shiftCounts,
        shiftOutputs
      };
    };

    const lmShortShiftCode = (sh) => {
      if (sh === 'Shift A') return 'A';
      if (sh === 'Shift B') return 'B';
      return 'NS';
    };

    const inspectModule = (lineName, checkFn) => {
      const cur = checkFn(lineName, targetDt.getFullYear(), targetDt.getMonth() + 1, targetDt.getDate());
      const MAX_LOOKBACK = 31;

      const shifts = cur.expectedShifts.map((sh) => {
        const isDone = cur.filledShifts.includes(sh);
        if (isDone) {
          return {
            shift: sh,
            short: lmShortShiftCode(sh),
            status: 'done',
            missingDays: 0,
            lastFilledDate: targetDt,
            neverFilled: false,
            count: cur.shiftCounts[sh] || 0,
            output: cur.shiftOutputs[sh] || 0
          };
        }

        let lastFilledDate = null;
        let missingDays = 1;
        for (let back = 1; back <= MAX_LOOKBACK; back++) {
          const dt = new Date(targetDt.getFullYear(), targetDt.getMonth(), targetDt.getDate() - back);
          const st = checkFn(lineName, dt.getFullYear(), dt.getMonth() + 1, dt.getDate());
          if (st.filledShifts && st.filledShifts.includes(sh)) {
            lastFilledDate = dt;
            missingDays = back;
            break;
          }
          missingDays = back + 1;
        }

        const isOverdue = missingDays > 1;
        return {
          shift: sh,
          short: lmShortShiftCode(sh),
          status: isOverdue ? 'overdue' : 'pending',
          missingDays,
          lastFilledDate,
          neverFilled: !lastFilledDate,
          count: 0,
          output: 0
        };
      });

      const hasOverdue = shifts.some(s => s.status === 'overdue');
      const hasPending = shifts.some(s => s.status === 'pending');

      return {
        ...cur,
        shifts,
        hasOverdue,
        hasPending
      };
    };

    const filteredLines = LINES.filter(l =>
      !q || l.name.toLowerCase().includes(q) || l.code.includes(q) || l.short.toLowerCase().includes(q)
    );

    let absCompleteLines = 0;
    let achCompleteLines = 0;
    let overdueLines = 0;
    let pendingOnlyLines = 0;

    gridLineMonitoring.innerHTML = '';

    const hasMasterCache = typeof C.getMasterPool === 'function' && C.getMasterPool().length > 0;
    const hasSyncedAnyMonth = typeof C.getActiveGsheetMonth === 'function' && Boolean(C.getActiveGsheetMonth());

    if (lmLineCountMeta) {
      lmLineCountMeta.textContent = `${filteredLines.length} Line`;
    }

    if (portalSyncBusy) {
      const bar = document.createElement('div');
      bar.className = 'portal-loading-banner';
      bar.setAttribute('role', 'status');
      bar.setAttribute('aria-live', 'polite');
      const pct = Math.max(8, Math.min(99, Math.round(portalSyncProgress.pct || 20)));
      bar.innerHTML = `
        <div class="grid-sync-left">
          <span class="grid-load-spinner" aria-hidden="true"></span>
          <span>${C.escapeHtml(portalSyncProgress.label || 'Memuat data Manpower, Absensi & Output...')}</span>
        </div>
        <div class="grid-sync-right">
          <div class="grid-sync-mini-track">
            <div class="grid-sync-mini-fill" style="width:${pct}%;"></div>
          </div>
          <span class="grid-sync-pct mono">${pct}%</span>
        </div>
      `;
      gridLineMonitoring.appendChild(bar);

      if (!hasMasterCache && !hasSyncedAnyMonth) {
        filteredLines.forEach((line) => {
          const skCard = document.createElement('article');
          skCard.className = 'lm-card';
          skCard.setAttribute('aria-hidden', 'true');
          skCard.innerHTML = `
            <div class="lm-card-head">
              <span class="lm-line-btn" style="cursor:default;">
                <span>${line.name}</span>
                <span class="lm-line-code">${line.short}</span>
              </span>
              <span class="grid-skel-bar" style="width:62px;"></span>
            </div>
            <div class="lm-status-list" style="gap:10px;padding:6px 0;">
              <span class="grid-skel-bar" style="width:100%;height:26px;"></span>
              <span class="grid-skel-bar" style="width:100%;height:26px;"></span>
            </div>
          `;
          gridLineMonitoring.appendChild(skCard);
        });
        if (lmSummaryMeta) {
          lmSummaryMeta.textContent = `${portalSyncProgress.label || 'Memuat data Manpower & Line...'} (${pct}%)`;
        }
        renderHomeInsights(targetDt, q, getStore, true);
        return;
      }
    }

    filteredLines.forEach((line) => {
      const absSt = inspectModule(line.name, checkAbsDay);
      const achSt = inspectModule(line.name, checkAchDay);

      if (absSt.complete) absCompleteLines++;
      if (achSt.complete) achCompleteLines++;

      const bothComplete = absSt.complete && achSt.complete;
      const anyOverdue = absSt.hasOverdue || achSt.hasOverdue;
      if (!bothComplete) {
        if (anyOverdue) overdueLines++;
        else pendingOnlyLines++;
      }

      const overallCls = bothComplete ? 'is-ok' : (anyOverdue ? 'is-overdue' : 'is-pending');
      const overallText = bothComplete ? 'Lengkap' : (anyOverdue ? 'Terlambat' : 'Menunggu');

      const buildRowHtml = (kind, modType, st) => {
        const isAch = modType === 'ach';
        const badgesHtml = st.shifts.map((s) => {
          let tip = '';
          let badgeBody = s.short;
          if (s.status === 'done') {
            const extra = isAch
              ? (s.output > 0 ? ` · Output ${lmCompactNum(s.output)}` : (s.count > 0 ? ` · ${s.count} entri` : ''))
              : (s.count > 0 ? ` · ${s.count} MP` : '');
            tip = `${kind} ${s.shift} (${dateTag}): Sudah diisi${extra}`;
          } else if (s.status === 'pending') {
            tip = `${kind} ${s.shift} (${dateTag}): Belum diisi hari ini (terakhir ${lmFormatShort(s.lastFilledDate)})`;
          } else {
            const daysTxt = s.neverFilled ? '>30h' : `${s.missingDays}h`;
            badgeBody = `${s.short}<span class="lm-shift-days">${daysTxt}</span>`;
            tip = s.neverFilled
              ? `${kind} ${s.shift} (${dateTag}): Belum diisi lebih dari 30 hari`
              : `${kind} ${s.shift} (${dateTag}): Belum diisi ${s.missingDays} hari (terakhir ${lmFormatShort(s.lastFilledDate)})`;
          }
          return `<span class="lm-shift-badge is-${s.status}" title="${tip}">${badgeBody}</span>`;
        }).join('');

        return `
          <button type="button" class="lm-row-btn" data-open-type="${modType}" data-open-code="${line.code}" title="Buka ${kind} Line ${line.name}">
            <span class="lm-row-kind">${kind}</span>
            <span class="lm-shift-badges">${badgesHtml}</span>
          </button>
        `;
      };

      const card = document.createElement('article');
      card.className = `lm-card ${bothComplete ? 'is-complete' : (anyOverdue ? 'is-overdue' : '')}`;
      card.innerHTML = `
        <div class="lm-card-head">
          <button type="button" class="lm-line-btn" data-open-type="line" data-open-code="${line.code}" title="Buka Workspace Line ${line.name}">
            <span>${line.name}</span>
            <span class="lm-line-code">${line.short}</span>
          </button>
          <span class="lm-overall-label ${overallCls}">${overallText}</span>
        </div>
        <div class="lm-status-list">
          ${buildRowHtml('Absensi', 'abs', absSt)}
          ${buildRowHtml('Achievements', 'ach', achSt)}
        </div>
      `;

      card.querySelectorAll('[data-open-type]').forEach((el) => {
        el.addEventListener('click', () => {
          openModule(el.dataset.openType, el.dataset.openCode);
        });
      });

      gridLineMonitoring.appendChild(card);
    });

    if (lmSummaryMeta) {
      const total = filteredLines.length;
      const dayPrefix = isToday ? `Hari ini · ${lmFormatLong(targetDt)}` : lmFormatLong(targetDt);
      const statusParts = [];
      if (overdueLines > 0) statusParts.push(`${overdueLines} line terlambat >1 hari`);
      if (pendingOnlyLines > 0) statusParts.push(`${pendingOnlyLines} line menunggu shift`);
      if (statusParts.length === 0) statusParts.push('Semua line lengkap');
      lmSummaryMeta.textContent = `${dayPrefix} · Absensi ${absCompleteLines}/${total} · Achievements ${achCompleteLines}/${total} · ${statusParts.join(' · ')}`;
    }

    if (sidebarHomeCode) {
      sidebarHomeCode.classList.remove('is-overdue', 'is-pending', 'is-ok');
      if (overdueLines > 0) {
        sidebarHomeCode.textContent = `${overdueLines} TELAT`;
        sidebarHomeCode.classList.add('is-overdue');
      } else if (pendingOnlyLines > 0) {
        sidebarHomeCode.textContent = `${pendingOnlyLines} BELUM`;
        sidebarHomeCode.classList.add('is-pending');
      } else {
        sidebarHomeCode.textContent = 'OK';
        sidebarHomeCode.classList.add('is-ok');
      }
    }

    renderHomeInsights(targetDt, q, getStore, false);
  }

  function renderHomeInsights(targetDt, query, getStore, isInitialSyncLoading) {
    if (!lmAbsentListWrap && !lmLineTotalsWrap && !lmLeaderboardWrap) return;

    const y = targetDt.getFullYear();
    const m = targetDt.getMonth() + 1;
    const d = targetDt.getDate();
    const ymKey = `${y}-${lmPad2(m)}`;
    const dateLabelShort = lmFormatShort(targetDt);
    const dateLabelLong = lmFormatLong(targetDt);
    const isLoadingMonth = Boolean(isInitialSyncLoading || lmMonthLoadingYm === ymKey);
    const q = (query || '').trim().toLowerCase();

    if (isLoadingMonth) {
      const loadingHtml = `<div class="lm-empty-state"><strong>Memuat data ${lmEsc(LM_MONTH_LABELS[m - 1])} ${y}...</strong>Menarik arsip absensi &amp; achievement dari Cloud.</div>`;
      if (lmAbsentSummaryMeta) lmAbsentSummaryMeta.textContent = `Menarik data ketidakhadiran (${dateLabelShort})...`;
      if (lmAbsentListWrap) lmAbsentListWrap.innerHTML = loadingHtml;
      if (lmAchSummaryMeta) lmAchSummaryMeta.textContent = `Menarik data capaian produksi (${dateLabelShort})...`;
      if (lmLineTotalsWrap) lmLineTotalsWrap.innerHTML = loadingHtml;
      if (lmLeaderboardWrap) lmLeaderboardWrap.innerHTML = loadingHtml;
      return;
    }

    const masterPool = (C && typeof C.getMasterPool === 'function') ? (C.getMasterPool() || []) : [];
    const masterByNik = new Map();
    const normNik = C && typeof C.normalizeNikKey === 'function' ? C.normalizeNikKey : (v => String(v || '').trim().toUpperCase());
    masterPool.forEach((mp) => {
      if (!mp) return;
      const allNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : [mp.nik];
      allNiks.forEach((n) => {
        if (!n) return;
        const s = String(n);
        masterByNik.set(s, mp);
        const nk = normNik(s);
        if (nk) masterByNik.set(nk, mp);
      });
    });

    const getLineRoster = (lineName, forAchievement) => {
      let roster = [];
      if (forAchievement && typeof C.loadAchievementLineRoster === 'function') {
        roster = C.loadAchievementLineRoster(lineName) || [];
      }
      if ((!Array.isArray(roster) || roster.length === 0) && typeof C.loadLineRoster === 'function') {
        roster = C.loadLineRoster(lineName) || [];
      }
      if ((!Array.isArray(roster) || roster.length === 0) && masterPool.length > 0) {
        roster = masterPool.filter((mp) =>
          typeof C.resolveMpCanonicalLine === 'function' ? C.resolveMpCanonicalLine(mp) === lineName : false
        );
      }
      if (forAchievement) {
        roster = roster.filter(mp => mp && lmNormCategory(mp) === 'Direct');
      }
      return roster;
    };

    const getAbsentNote = (attMeta, primaryNik, altNiks, statusCode) => {
      const dayMeta = attMeta && (attMeta[d] || attMeta[String(d)]);
      const lookupMetaObj = (obj) => {
        if (!obj || typeof obj !== 'object') return '';
        if (primaryNik && obj[primaryNik]) return String(obj[primaryNik]);
        if (Array.isArray(altNiks)) {
          for (let i = 0; i < altNiks.length; i++) {
            const k = altNiks[i];
            if (k && obj[k]) return String(obj[k]);
          }
        }
        return '';
      };
      const customNote = lookupMetaObj(dayMeta && dayMeta.notes);
      if (customNote) return customNote;
      if (statusCode === 'GH') {
        const repl = lookupMetaObj(dayMeta && dayMeta.ghDates);
        return repl ? `Ganti Hari — Pengganti: ${repl}` : 'Ganti Hari (GH)';
      }
      if (statusCode === 'C') {
        const cutiInfo = lookupMetaObj(dayMeta && dayMeta.cutiDates);
        return cutiInfo ? `Jadwal Cuti: ${cutiInfo}` : `Cuti pada ${dateLabelShort} ${y}`;
      }
      if (statusCode === 'S') return 'Sakit / Surat Keterangan Dokter (SKD)';
      if (statusCode === 'I') return 'Izin resmi disetujui atasan';
      if (statusCode === 'A') return 'Alpa — Tidak hadir tanpa keterangan';
      return '-';
    };

    // =========================================================================
    // A. MP TIDAK HADIR — SEMUA LINE
    // =========================================================================
    const allAbsentRows = [];
    let totalAttRecordsToday = 0;

    LINES.forEach((line) => {
      const attMap = getStore('attendance', line.name, y, m);
      const attMeta = typeof C.loadAttendanceMeta === 'function' ? (C.loadAttendanceMeta(line.name, y, m) || {}) : {};
      const roster = getLineRoster(line.name, false);
      const seenNiks = new Set();

      roster.forEach((mp) => {
        if (!mp) return;
        const primaryNik = String(mp.nik || '').trim();
        const altNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : (primaryNik ? [primaryNik] : []);
        altNiks.forEach((n) => {
          if (!n) return;
          seenNiks.add(String(n));
          const nk = normNik(n);
          if (nk) seenNiks.add(nk);
        });
        if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, y, m, d)) return;

        const rawCode = lmResolveDayVal(attMap, primaryNik, altNiks, d);
        const code = lmNormAttCode(rawCode);
        if (code) totalAttRecordsToday++;
        if (!LM_ABSENT_META[code]) return;

        allAbsentRows.push({
          lineName: line.name,
          lineShort: line.short,
          lineCode: line.code,
          nik: primaryNik || '-',
          name: String(mp.nama || mp.name || primaryNik || '-').trim(),
          section: String(mp.section || '-').trim(),
          shift: lmNormShift(mp.shift),
          status: code,
          statusMeta: LM_ABSENT_META[code],
          note: getAbsentNote(attMeta, primaryNik, altNiks, code)
        });
      });

      // Fallback sweep for any NIK recorded in attendance store but not in current line roster
      Object.keys(attMap).forEach((nikKey) => {
        if (seenNiks.has(nikKey) || seenNiks.has(normNik(nikKey))) return;
        const rawCode = lmResolveDayVal(attMap, nikKey, null, d);
        const code = lmNormAttCode(rawCode);
        if (code) totalAttRecordsToday++;
        if (!LM_ABSENT_META[code]) return;
        const mInfo = masterByNik.get(nikKey) || masterByNik.get(normNik(nikKey));
        allAbsentRows.push({
          lineName: line.name,
          lineShort: line.short,
          lineCode: line.code,
          nik: nikKey,
          name: String((mInfo && (mInfo.nama || mInfo.name)) || nikKey).trim(),
          section: mInfo ? String(mInfo.section || '-').trim() : 'Tidak ada di Master MP',
          shift: mInfo ? lmNormShift(mInfo.shift) : '-',
          missingMaster: !mInfo,
          status: code,
          statusMeta: LM_ABSENT_META[code],
          note: getAbsentNote(attMeta, nikKey, [nikKey], code)
        });
      });
    });

    allAbsentRows.sort((a, b) => {
      if (a.statusMeta.order !== b.statusMeta.order) return a.statusMeta.order - b.statusMeta.order;
      if (a.lineName !== b.lineName) return a.lineName.localeCompare(b.lineName);
      return a.name.localeCompare(b.name);
    });

    const absentScopedByLineAndQuery = allAbsentRows.filter((row) => {
      if (lmAbsentLineFilterVal !== 'ALL' && row.lineName !== lmAbsentLineFilterVal) return false;
      if (!q) return true;
      return (
        row.name.toLowerCase().includes(q) ||
        row.nik.toLowerCase().includes(q) ||
        row.lineName.toLowerCase().includes(q) ||
        row.lineShort.toLowerCase().includes(q) ||
        row.section.toLowerCase().includes(q) ||
        row.note.toLowerCase().includes(q) ||
        row.statusMeta.label.toLowerCase().includes(q)
      );
    });

    const absentCounts = { ALL: absentScopedByLineAndQuery.length, S: 0, I: 0, C: 0, A: 0, GH: 0 };
    absentScopedByLineAndQuery.forEach((r) => {
      if (absentCounts[r.status] !== undefined) absentCounts[r.status]++;
    });

    const filteredAbsentRows = lmAbsentStatusFilter === 'ALL'
      ? absentScopedByLineAndQuery
      : absentScopedByLineAndQuery.filter(r => r.status === lmAbsentStatusFilter);

    if (lmAbsentSummaryMeta) {
      const lineScopeTxt = lmAbsentLineFilterVal === 'ALL' ? 'Semua Line' : lmAbsentLineFilterVal;
      if (totalAttRecordsToday === 0) {
        lmAbsentSummaryMeta.textContent = `${dateLabelShort} ${y} · Belum ada input absensi di ${lineScopeTxt}`;
      } else {
        lmAbsentSummaryMeta.textContent = `${dateLabelShort} ${y} · ${absentCounts.ALL} MP tidak hadir (${lineScopeTxt}) · S: ${absentCounts.S} · I: ${absentCounts.I} · C: ${absentCounts.C} · A: ${absentCounts.A} · GH: ${absentCounts.GH}`;
      }
    }

    if (lmAbsentStatusTabs) {
      const tabs = [
        { key: 'ALL', label: `Semua (${absentCounts.ALL})` },
        { key: 'S', label: `Sakit (${absentCounts.S})` },
        { key: 'I', label: `Izin (${absentCounts.I})` },
        { key: 'C', label: `Cuti (${absentCounts.C})` },
        { key: 'A', label: `Alpa (${absentCounts.A})` },
        { key: 'GH', label: `GH (${absentCounts.GH})` }
      ];
      lmAbsentStatusTabs.innerHTML = tabs.map((t) => {
        const active = lmAbsentStatusFilter === t.key;
        return `<button type="button" class="lm-seg-btn${active ? ' is-active' : ''}" data-absent-status="${t.key}" role="tab" aria-selected="${active ? 'true' : 'false'}">${lmEsc(t.label)}</button>`;
      }).join('');
    }

    if (lmAbsentListWrap) {
      if (filteredAbsentRows.length === 0) {
        const title = totalAttRecordsToday === 0
          ? `Belum ada data absensi pada ${dateLabelShort} ${y}`
          : (absentCounts.ALL === 0
            ? `Semua MP hadir pada ${dateLabelShort} ${y}`
            : 'Tidak ada MP tidak hadir untuk filter ini');
        const sub = totalAttRecordsToday === 0
          ? 'Pilih tanggal lain di kanan atas atau klik Cek Ulang untuk menarik data terbaru.'
          : (absentCounts.ALL === 0
            ? 'Tidak tercatat status Sakit, Izin, Cuti, Alpa, maupun Ganti Hari.'
            : 'Coba ubah filter status atau pilihan line.');
        lmAbsentListWrap.innerHTML = `<div class="lm-empty-state"><strong>${lmEsc(title)}</strong>${lmEsc(sub)}</div>`;
      } else {
        const rowsHtml = filteredAbsentRows.map((r) => `
          <tr>
            <td>
              <div class="lm-mp-primary">${lmEsc(r.name)}</div>
              <div class="lm-mp-sub">${r.missingMaster ? 'Tidak ada di Master MP' : `${lmEsc(r.nik)}${r.section && r.section !== '-' ? ` · ${lmEsc(r.section)}` : ''}`}</div>
            </td>
            <td>
              <button type="button" class="lm-line-link-btn" data-open-type="abs" data-open-code="${lmEsc(r.lineCode)}" title="Buka Absensi ${lmEsc(r.lineName)}">${lmEsc(r.lineShort)}</button>
            </td>
            <td style="white-space:nowrap;">${lmEsc(r.shift === 'Non-shift' ? 'NS' : r.shift)}</td>
            <td><span class="lm-status-txt st-${lmEsc(r.status)}">${lmEsc(r.statusMeta.label)}</span></td>
            <td><span class="lm-note-txt">${lmEsc(r.note)}</span></td>
          </tr>
        `).join('');
        lmAbsentListWrap.innerHTML = `
          <table class="lm-data-table">
            <thead>
              <tr>
                <th>Manpower</th>
                <th>Line</th>
                <th>Shift</th>
                <th>Status</th>
                <th>Keterangan</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        `;
        lmAbsentListWrap.querySelectorAll('[data-open-type]').forEach((btn) => {
          btn.addEventListener('click', () => openModule(btn.dataset.openType, btn.dataset.openCode));
        });
      }
    }

    // =========================================================================
    // B. TOTAL ACHIEVEMENT PER LINE & LEADERBOARD MP PER LINE
    // =========================================================================
    const metricLabel = lmAchMetric === 'WOS' ? 'WOS' : 'Output';
    const isWosMetric = lmAchMetric === 'WOS';
    const dateIsoStr = `${y}-${lmPad2(m)}-${lmPad2(d)}`;

    if (lmAchMetricTabs) {
      lmAchMetricTabs.querySelectorAll('[data-metric]').forEach((btn) => {
        const active = btn.dataset.metric === lmAchMetric;
        btn.classList.toggle('is-active', active);
        btn.setAttribute('aria-selected', active ? 'true' : 'false');
      });
    }

    const getMpTarget = (lineName, cfg, mp) => {
      if (!cfg) return { cct: 0, wos: 0 };
      const sec = mp.section || '-';
      const base = (typeof C.resolveSectionTargetForDate === 'function')
        ? C.resolveSectionTargetForDate(cfg, sec, targetDt)
        : ((cfg.main && cfg.main[sec]) || { output: 0, wos: 0 });
      const baseCct = Number((base && base.output) || 0);
      const baseWos = Number((base && base.wos) || 0);
      if (baseCct <= 0 && baseWos <= 0) return { cct: 0, wos: 0 };
      const tenure = typeof C.calculateTenure === 'function' ? C.calculateTenure(mp.joinDate, targetDt) : { bucketKey: 'gt_12m' };
      const mat = (cfg.matrix && cfg.matrix[sec]) || {};
      const bucket = (C.TENURE_BUCKETS || []).find(b => b.key === tenure.bucketKey);
      const ratioPct = mat[tenure.bucketKey] !== undefined
        ? Number(mat[tenure.bucketKey])
        : (bucket ? Number(bucket.defaultPct) : 100);
      return {
        cct: Math.round(baseCct * (ratioPct / 100)),
        wos: Math.round(baseWos * (ratioPct / 100))
      };
    };

    const getWcUnitTarget = (cfg, wcMeta, shKey, hasOut) => {
      const rec = wcMeta && wcMeta[shKey] && (wcMeta[shKey][d] || wcMeta[shKey][String(d)]);
      const manualVal = rec && (rec.target !== undefined ? rec.target : rec.TARGET);
      if (manualVal !== undefined && manualVal !== '' && Number.isFinite(Number(manualVal)) && Number(manualVal) > 0) {
        return Number(manualVal);
      }
      if (!hasOut || !cfg || typeof C.resolveWcTargetForDate !== 'function') return 0;
      const resolved = C.resolveWcTargetForDate(cfg, dateIsoStr);
      if (!resolved) return 0;
      if (rec && rec.mode === 'CC') {
        const ccTotal = Number(resolved.targetCc || 0);
        if (ccTotal <= 0) return 0;
        const halfCc = Math.round(ccTotal / 2);
        return shKey === 'A' ? halfCc : Math.max(0, ccTotal - halfCc);
      }
      const isWeekend = targetDt.getDay() === 0 || targetDt.getDay() === 6;
      if (isWeekend && Number(resolved.weekendGroupTarget || 0) > 0) {
        return Number(resolved.weekendGroupTarget);
      }
      const gA = Number(resolved.groupTarget || 0);
      const tot = Number(resolved.targetWireCollect || (gA * 2));
      return shKey === 'A' ? gA : Math.max(0, tot - gA);
    };

    const lineSummaries = [];
    const allLeaderboardEntries = [];
    let grandTotalMetric = 0;
    let grandTotalTarget = 0;
    let grandActiveMp = 0;

    LINES.forEach((line) => {
      const ach = getStore('achievements', line.name, y, m);
      const attMap = getStore('attendance', line.name, y, m);
      const cfg = typeof C.loadLineTargetConfig === 'function' ? C.loadLineTargetConfig(line.name) : null;
      const isWC = line.name === 'WIRE COLLECT';
      const lineEntries = [];

      if (isWC) {
        const wcMeta = C.loadMonthStore('wc_pp_meta', 'WIRE COLLECT', y, m, () => ({ A: {}, B: {}, SUMMARY: {} }));
        const units = [
          { shKey: 'A', nik: 'WC_SHIFT_A', name: 'Wire Collect — Shift A', shift: 'Shift A' },
          { shKey: 'B', nik: 'WC_SHIFT_B', name: 'Wire Collect — Shift B', shift: 'Shift B' }
        ];
        units.forEach((u) => {
          const rawOut = lmResolveDayVal(ach.OUTPUT, u.nik, null, d);
          const rawWos = lmResolveDayVal(ach.WOS, u.nik, null, d);
          const outVal = (rawOut !== undefined && rawOut !== '' && Number.isFinite(Number(rawOut))) ? Number(rawOut) : 0;
          const wosVal = (rawWos !== undefined && rawWos !== '' && Number.isFinite(Number(rawWos))) ? Number(rawWos) : 0;
          const activeVal = isWosMetric ? wosVal : outVal;
          if (activeVal <= 0) return;
          const targetVal = isWosMetric ? 0 : getWcUnitTarget(cfg, wcMeta, u.shKey, outVal > 0);
          const pct = targetVal > 0 ? (activeVal / targetVal) * 100 : null;
          lineEntries.push({
            lineName: line.name,
            lineShort: line.short,
            lineCode: line.code,
            nik: u.nik,
            name: u.name,
            section: 'Group Output',
            shift: u.shift,
            outputVal: outVal,
            wosVal,
            activeVal,
            targetVal,
            pct
          });
        });
      } else {
        const roster = getLineRoster(line.name, true);
        const seenNiks = new Set();

        roster.forEach((mp) => {
          if (!mp) return;
          const primaryNik = String(mp.nik || '').trim();
          const altNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : (primaryNik ? [primaryNik] : []);
          altNiks.forEach((n) => {
            if (!n) return;
            seenNiks.add(String(n));
            const nk = normNik(n);
            if (nk) seenNiks.add(nk);
          });
          if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, y, m, d)) return;

          const achSt = String(lmResolveDayVal(ach.STATUS, primaryNik, altNiks, d) || '').trim().toUpperCase();
          const attCode = lmNormAttCode(lmResolveDayVal(attMap, primaryNik, altNiks, d));
          if (achSt === 'LIBUR' || attCode === 'LIBUR') return;

          const rawOut = lmResolveDayVal(ach.OUTPUT, primaryNik, altNiks, d);
          const rawWos = lmResolveDayVal(ach.WOS, primaryNik, altNiks, d);
          const outVal = (rawOut !== undefined && rawOut !== '' && Number.isFinite(Number(rawOut))) ? Number(rawOut) : 0;
          const wosVal = (rawWos !== undefined && rawWos !== '' && Number.isFinite(Number(rawWos))) ? Number(rawWos) : 0;
          const activeVal = isWosMetric ? wosVal : outVal;
          if (activeVal <= 0) return;

          const tgt = getMpTarget(line.name, cfg, mp);
          const targetVal = isWosMetric ? tgt.wos : tgt.cct;
          const pct = targetVal > 0 ? (activeVal / targetVal) * 100 : null;

          lineEntries.push({
            lineName: line.name,
            lineShort: line.short,
            lineCode: line.code,
            nik: primaryNik || '-',
            name: String(mp.nama || mp.name || primaryNik || '-').trim(),
            section: String(mp.section || '-').trim(),
            shift: lmNormShift(mp.shift),
            outputVal: outVal,
            wosVal,
            activeVal,
            targetVal,
            pct
          });
        });

        // Capture any NIK present in achievement store that wasn't matched in current roster
        const activeMetricMap = isWosMetric ? ach.WOS : ach.OUTPUT;
        if (activeMetricMap && typeof activeMetricMap === 'object') {
          Object.keys(activeMetricMap).forEach((nikKey) => {
            if (nikKey === 'WC_SHIFT_A' || nikKey === 'WC_SHIFT_B') return;
            if (seenNiks.has(nikKey) || seenNiks.has(normNik(nikKey))) return;
            const achSt = String(lmResolveDayVal(ach.STATUS, nikKey, null, d) || '').trim().toUpperCase();
            if (achSt === 'LIBUR') return;
            const rawOut = lmResolveDayVal(ach.OUTPUT, nikKey, null, d);
            const rawWos = lmResolveDayVal(ach.WOS, nikKey, null, d);
            const outVal = (rawOut !== undefined && rawOut !== '' && Number.isFinite(Number(rawOut))) ? Number(rawOut) : 0;
            const wosVal = (rawWos !== undefined && rawWos !== '' && Number.isFinite(Number(rawWos))) ? Number(rawWos) : 0;
            const activeVal = isWosMetric ? wosVal : outVal;
            if (activeVal <= 0) return;

            const mInfo = masterByNik.get(nikKey) || masterByNik.get(normNik(nikKey));
            if (mInfo && lmNormCategory(mInfo) !== 'Direct') return;
            const tgt = mInfo ? getMpTarget(line.name, cfg, mInfo) : { cct: 0, wos: 0 };
            const targetVal = isWosMetric ? tgt.wos : tgt.cct;
            const pct = targetVal > 0 ? (activeVal / targetVal) * 100 : null;

            lineEntries.push({
              lineName: line.name,
              lineShort: line.short,
              lineCode: line.code,
              nik: nikKey,
              name: String((mInfo && (mInfo.nama || mInfo.name)) || nikKey).trim(),
              section: mInfo ? String(mInfo.section || '-').trim() : 'Tidak ada di Master MP',
              shift: mInfo ? lmNormShift(mInfo.shift) : '-',
              missingMaster: !mInfo,
              outputVal: outVal,
              wosVal,
              activeVal,
              targetVal,
              pct
            });
          });
        }
      }

      lineEntries.sort((a, b) => {
        if (b.activeVal !== a.activeVal) return b.activeVal - a.activeVal;
        if ((b.pct || 0) !== (a.pct || 0)) return (b.pct || 0) - (a.pct || 0);
        return a.name.localeCompare(b.name);
      });

      let lineTotal = 0;
      let lineTarget = 0;
      lineEntries.forEach((e) => {
        lineTotal += e.activeVal;
        lineTarget += e.targetVal;
        allLeaderboardEntries.push(e);
      });

      const linePct = lineTarget > 0 ? (lineTotal / lineTarget) * 100 : null;
      grandTotalMetric += lineTotal;
      grandTotalTarget += lineTarget;
      grandActiveMp += lineEntries.length;

      lineSummaries.push({
        name: line.name,
        short: line.short,
        code: line.code,
        isWC,
        activeTotal: lineTotal,
        totalTarget: lineTarget,
        linePct,
        activeCount: lineEntries.length,
        entries: lineEntries,
        topEntry: lineEntries[0] || null
      });
    });

    lineSummaries.sort((a, b) => {
      if (b.activeTotal !== a.activeTotal) return b.activeTotal - a.activeTotal;
      if ((b.linePct || 0) !== (a.linePct || 0)) return (b.linePct || 0) - (a.linePct || 0);
      if (b.activeCount !== a.activeCount) return b.activeCount - a.activeCount;
      return a.name.localeCompare(b.name);
    });

    allLeaderboardEntries.sort((a, b) => {
      if (b.activeVal !== a.activeVal) return b.activeVal - a.activeVal;
      if ((b.pct || 0) !== (a.pct || 0)) return (b.pct || 0) - (a.pct || 0);
      return a.name.localeCompare(b.name);
    });

    const pctTone = (pct) => {
      if (pct === null || !Number.isFinite(pct)) return 'is-muted';
      if (pct >= 100) return 'is-high';
      if (pct >= 85) return 'is-mid';
      return 'is-low';
    };

    if (lmAchSummaryMeta) {
      if (grandTotalMetric <= 0) {
        lmAchSummaryMeta.textContent = `${dateLabelShort} ${y} · Belum ada capaian ${metricLabel} tercatat`;
      } else {
        const pctTxt = grandTotalTarget > 0 ? ` · ${((grandTotalMetric / grandTotalTarget) * 100).toFixed(1)}% dari target` : '';
        lmAchSummaryMeta.textContent = `${dateLabelShort} ${y} · Total ${metricLabel}: ${Math.round(grandTotalMetric).toLocaleString('id-ID')}${pctTxt} · ${grandActiveMp} MP aktif`;
      }
    }

    // Render Total Achievement per Line
    if (lmLineTotalsWrap) {
      const topLineVal = lineSummaries.reduce((mx, s) => Math.max(mx, s.activeTotal), 0);
      const anyLineTarget = lineSummaries.some(s => s.totalTarget > 0);
      const rowsHtml = lineSummaries.map((s, idx) => {
        const rankCls = s.activeTotal > 0 ? (idx === 0 ? 'is-top1' : (idx === 1 ? 'is-top2' : (idx === 2 ? 'is-top3' : ''))) : '';
        const selectedCls = lmLbSelectedLine === s.name ? ' is-selected-line' : '';
        const sharePct = grandTotalMetric > 0 ? (s.activeTotal / grandTotalMetric) * 100 : 0;
        const barWidth = s.linePct !== null
          ? Math.max(0, Math.min(100, s.linePct))
          : (topLineVal > 0 ? Math.max(0, Math.min(100, (s.activeTotal / topLineVal) * 100)) : 0);
        const barCls = s.linePct !== null ? pctTone(s.linePct) : 'is-mid';
        const pctCell = anyLineTarget
          ? (s.linePct !== null
            ? `<span class="lm-pct-text ${pctTone(s.linePct)}">${s.linePct.toFixed(1)}%</span>`
            : `<span class="lm-pct-text is-muted">—</span>`)
          : `<span class="lm-pct-text is-muted">${s.activeTotal > 0 ? `${sharePct.toFixed(1)}%` : '0%'}</span>`;
        const topSub = s.topEntry
          ? `Top: ${s.topEntry.name} (${Math.round(s.topEntry.activeVal).toLocaleString('id-ID')})`
          : 'Belum ada input';
        return `
          <tr class="is-clickable${selectedCls}" data-select-lb-line="${lmEsc(s.name)}" title="Klik untuk melihat leaderboard MP ${lmEsc(s.name)}">
            <td><span class="lm-rank-num ${rankCls}">#${idx + 1}</span></td>
            <td>
              <div class="lm-mp-primary">
                ${lmEsc(s.name)}
                <button type="button" class="lm-line-link-btn" style="margin-left:6px;" data-open-type="ach" data-open-code="${lmEsc(s.code)}" title="Buka halaman Achievement ${lmEsc(s.name)}">(${lmEsc(s.short)})</button>
              </div>
              <div class="lm-mp-sub">${lmEsc(topSub)}</div>
            </td>
            <td class="is-num">${s.activeCount}</td>
            <td class="is-num" style="font-weight:700;">${Math.round(s.activeTotal).toLocaleString('id-ID')}</td>
            <td class="is-num">${pctCell}</td>
            <td class="lm-bar-cell">
              <div class="lm-bar-track"><div class="lm-bar-fill ${barCls}" style="width:${barWidth.toFixed(1)}%;"></div></div>
            </td>
          </tr>
        `;
      }).join('');

      lmLineTotalsWrap.innerHTML = `
        <table class="lm-data-table">
          <thead>
            <tr>
              <th style="width:38px;">#</th>
              <th>Line</th>
              <th class="is-num">MP</th>
              <th class="is-num">Total ${lmEsc(metricLabel)}</th>
              <th class="is-num">${anyLineTarget ? '% Target' : 'Porsi'}</th>
              <th>Skala</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      `;

      lmLineTotalsWrap.querySelectorAll('[data-open-type]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          openModule(btn.dataset.openType, btn.dataset.openCode);
        });
      });
      lmLineTotalsWrap.querySelectorAll('[data-select-lb-line]').forEach((tr) => {
        tr.addEventListener('click', () => {
          const ln = tr.dataset.selectLbLine;
          lmLbSelectedLine = lmLbSelectedLine === ln ? 'ALL' : ln;
          renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
        });
      });
    }

    // Render Leaderboard Line Tabs
    const summaryByName = new Map(lineSummaries.map(s => [s.name, s]));
    if (lmLbLineTabs) {
      const tabItems = [{ key: 'ALL', label: `Semua Line (${allLeaderboardEntries.length})` }]
        .concat(LINES.map((line) => {
          const s = summaryByName.get(line.name);
          const cnt = s ? s.activeCount : 0;
          return { key: line.name, label: cnt > 0 ? `${line.short} (${cnt})` : line.short };
        }));
      lmLbLineTabs.innerHTML = tabItems.map((t) => {
        const active = lmLbSelectedLine === t.key;
        return `<button type="button" class="lm-seg-btn${active ? ' is-active' : ''}" data-lb-line="${lmEsc(t.key)}" role="tab" aria-selected="${active ? 'true' : 'false'}">${lmEsc(t.label)}</button>`;
      }).join('');
    }

    // Render MP Leaderboard Table
    const baseEntries = lmLbSelectedLine === 'ALL'
      ? allLeaderboardEntries
      : ((summaryByName.get(lmLbSelectedLine) && summaryByName.get(lmLbSelectedLine).entries) || []);

    const scopedEntries = !q
      ? baseEntries
      : baseEntries.filter((e) =>
          e.name.toLowerCase().includes(q) ||
          e.nik.toLowerCase().includes(q) ||
          e.lineName.toLowerCase().includes(q) ||
          e.lineShort.toLowerCase().includes(q) ||
          e.section.toLowerCase().includes(q)
        );

    if (lmLbTitle) {
      lmLbTitle.textContent = lmLbSelectedLine === 'ALL'
        ? `Leaderboard Achievement MP — Semua Line`
        : `Leaderboard Achievement MP — ${lmLbSelectedLine}`;
    }
    if (lmLbSubtitle) {
      lmLbSubtitle.textContent = `${scopedEntries.length} MP berproduksi · Diurutkan ${metricLabel} tertinggi · ${dateLabelLong}`;
    }

    if (lmLeaderboardWrap) {
      if (scopedEntries.length === 0) {
        const lineSuffix = lmLbSelectedLine === 'ALL' ? 'semua line' : `Line ${lmLbSelectedLine}`;
        lmLeaderboardWrap.innerHTML = `
          <div class="lm-empty-state">
            <strong>Belum ada capaian ${lmEsc(metricLabel)} di ${lmEsc(lineSuffix)} pada ${lmEsc(dateLabelShort)} ${y}</strong>
            Ubah pilihan tanggal di kanan atas untuk melihat leaderboard tanggal sebelumnya.
          </div>
        `;
      } else {
        const displayList = lmLbSelectedLine === 'ALL' ? scopedEntries.slice(0, 60) : scopedEntries;
        const maxVal = displayList[0] ? displayList[0].activeVal : 0;
        const hasAnyPct = displayList.some(e => e.pct !== null);
        const showLineCol = lmLbSelectedLine === 'ALL';

        const rowsHtml = displayList.map((e, idx) => {
          const rankCls = idx === 0 ? 'is-top1' : (idx === 1 ? 'is-top2' : (idx === 2 ? 'is-top3' : ''));
          const barW = e.pct !== null
            ? Math.max(0, Math.min(100, e.pct))
            : (maxVal > 0 ? Math.max(0, Math.min(100, (e.activeVal / maxVal) * 100)) : 0);
          const barCls = e.pct !== null ? pctTone(e.pct) : (idx === 0 ? 'is-high' : 'is-mid');
          const pctHtml = e.pct !== null
            ? `<span class="lm-pct-text ${pctTone(e.pct)}">${e.pct.toFixed(1)}%</span>`
            : `<span class="lm-pct-text is-muted">—</span>`;
          const lineCell = showLineCol
            ? `<td><button type="button" class="lm-line-link-btn" data-open-type="ach" data-open-code="${lmEsc(e.lineCode)}" title="Buka Achievement ${lmEsc(e.lineName)}">${lmEsc(e.lineShort)}</button></td>`
            : '';
          const shiftShort = e.shift === 'Non-shift' ? 'NS' : e.shift;
          return `
            <tr>
              <td><span class="lm-rank-num ${rankCls}">#${idx + 1}</span></td>
              <td>
                <div class="lm-mp-primary">${lmEsc(e.name)}</div>
                <div class="lm-mp-sub">${e.missingMaster ? 'Tidak ada di Master MP' : `${lmEsc(e.nik)} · ${lmEsc(e.section)} · ${lmEsc(shiftShort)}`}</div>
              </td>
              ${lineCell}
              <td class="is-num" style="font-weight:700;">${Math.round(e.activeVal).toLocaleString('id-ID')}</td>
              ${hasAnyPct ? `<td class="is-num">${pctHtml}</td>` : ''}
              <td class="lm-bar-cell">
                <div class="lm-bar-track"><div class="lm-bar-fill ${barCls}" style="width:${barW.toFixed(1)}%;"></div></div>
              </td>
            </tr>
          `;
        }).join('');

        lmLeaderboardWrap.innerHTML = `
          <table class="lm-data-table">
            <thead>
              <tr>
                <th style="width:38px;">#</th>
                <th>Manpower</th>
                ${showLineCol ? '<th>Line</th>' : ''}
                <th class="is-num">${lmEsc(metricLabel)}</th>
                ${hasAnyPct ? '<th class="is-num">% Target</th>' : ''}
                <th>Skala</th>
              </tr>
            </thead>
            <tbody>${rowsHtml}</tbody>
          </table>
        `;

        lmLeaderboardWrap.querySelectorAll('[data-open-type]').forEach((btn) => {
          btn.addEventListener('click', () => openModule(btn.dataset.openType, btn.dataset.openCode));
        });
      }
    }
  }

  function getTargetUrl(type, code) {
    if (type === 'adm') {
      const p = ADMIN_PAGES.find(x => x.code === code);
      return appUrl(p ? p.url : 'adm/distribusi.html');
    }
    if (type === 'ach') return appUrl(`line.html?line=${code}&module=ach`);
    if (type === 'abs') return appUrl(`line.html?line=${code}&module=abs`);
    return appUrl(`line.html?line=${code}`);
  }

  function updatePortalSyncVisibility() {
    if (!btnPortalSyncGsheets) return;
    const hideForRestricted = Boolean(
      activeSelection && (
        activeSelection.type === 'line' ||
        activeSelection.type === 'abs' ||
        activeSelection.type === 'ach' ||
        (activeSelection.type === 'adm' && activeSelection.code === 'leader')
      )
    );
    btnPortalSyncGsheets.classList.toggle('hidden', hideForRestricted);
    if (btnPortalBackupFirebase) {
      btnPortalBackupFirebase.classList.toggle('hidden', hideForRestricted);
    }
  }

  function renderSidebar() {
    if (btnSidebarHomeMonitoring) {
      btnSidebarHomeMonitoring.classList.toggle('active-home', !activeSelection);
    }
    sidebarAdmList.innerHTML = '';
    sidebarLineList.innerHTML = '';

    const orphanCount = (C && typeof C.loadOrphanMpAlerts === 'function')
      ? C.loadOrphanMpAlerts().length
      : 0;

    ADMIN_PAGES.forEach(page => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn';
      if (activeSelection && activeSelection.type === 'adm' && activeSelection.code === page.code) {
        btn.classList.add(page.code === 'resume' ? 'active-leader' : 'active-adm');
      }
      const alertHtml = (page.code === 'distribusi' && orphanCount > 0)
        ? `<span class="nav-btn-alert-badge" title="${orphanCount} MP dikeluarkan &amp; tidak memiliki line lain">${orphanCount}</span>`
        : `<span class="nav-btn-code">${page.short}</span>`;
      btn.innerHTML = `
        <span>${page.name}</span>
        ${alertHtml}
      `;
      btn.addEventListener('click', () => openModule('adm', page.code));
      li.appendChild(btn);
      sidebarAdmList.appendChild(li);
    });

    LINES.forEach((line, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn';
      btn.style.setProperty('--card-i', String(idx + ADMIN_PAGES.length));
      btn.dataset.type = 'line';
      btn.dataset.code = line.code;

      if (activeSelection && (activeSelection.type === 'line' || activeSelection.type === 'abs' || activeSelection.type === 'ach') && activeSelection.code === line.code) {
        btn.classList.add('active-line');
      }

      btn.innerHTML = `
        <span>${line.name}</span>
        <span class="nav-btn-code">${line.short}</span>
      `;
      btn.addEventListener('click', () => openModule('line', line.code));
      li.appendChild(btn);
      sidebarLineList.appendChild(li);
    });
  }

  function renderLauncherCards(query) {
    const q = (query || '').trim().toLowerCase();
    gridAdm.innerHTML = '';
    gridLine.innerHTML = '';

    const arrowSvg = `<svg class="line-card-arrow" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;
    const totalMp = (window.MonitoringCommon && typeof window.MonitoringCommon.getMasterPool === 'function')
      ? window.MonitoringCommon.getMasterPool().length
      : 0;

    const filteredAdm = ADMIN_PAGES.filter(p =>
      !q || p.name.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q) || p.code.includes(q)
    );

    const orphanCount = (C && typeof C.loadOrphanMpAlerts === 'function')
      ? C.loadOrphanMpAlerts().length
      : 0;

    filteredAdm.forEach((page, idx) => {
      const statText = page.code === 'resume'
        ? 'PDF & Excel · Rekap'
        : (totalMp > 0 ? `${totalMp} MP Aktif` : '8 Line Terpadu');
      const badgeHtml = (page.code === 'distribusi' && orphanCount > 0)
        ? `<span class="adm-card-alert-badge" title="Ada MP yang dikeluarkan dan belum memiliki line lain">⚠ ${orphanCount} MP Tanpa Line</span>`
        : `<span class="adm-card-role">${statText}</span>`;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `line-card adm-card type-${page.cardType || 'ach'}`;
      card.style.setProperty('--card-i', String(idx));
      card.innerHTML = `
        <div class="adm-card-head">
          <span class="adm-card-icon ${page.iconClass || ''}" aria-hidden="true">${page.iconSvg || ''}</span>
          ${badgeHtml}
        </div>
        <div>
          <div class="line-card-name">${page.name}</div>
          <p class="adm-card-desc">${page.desc}</p>
        </div>
        <div class="adm-card-foot">
          <span>${page.cta || 'Buka Modul'}</span>
          ${arrowSvg}
        </div>
      `;
      card.addEventListener('click', () => openModule('adm', page.code));
      gridAdm.appendChild(card);
    });

    const filtered = LINES.filter(l =>
      !q || l.name.toLowerCase().includes(q) || l.code.includes(q) || l.short.toLowerCase().includes(q)
    );

    filtered.forEach((line, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'line-card type-line';
      card.style.setProperty('--card-i', String(filteredAdm.length + idx));
      card.innerHTML = `
        <div class="line-card-top">
          <span class="line-card-name">${line.name}</span>
          ${arrowSvg}
        </div>
        <div style="font-size:12px;color:#475569;">Absensi &amp; Achievements (${line.short})</div>
      `;
      card.addEventListener('click', () => openModule('line', line.code));
      gridLine.appendChild(card);
    });
  }

  function openModule(type, code, pushHash = true) {
    let titleLabel = '';
    if (type === 'adm') {
      const page = ADMIN_PAGES.find(p => p.code === code);
      if (!page) return;
      titleLabel = page.name;
    } else {
      const line = LINES.find(l => l.code === code);
      if (!line || !MODULES[type]) return;
      titleLabel = `Line ${line.name}`;
    }

    activeSelection = { type, code };
    const url = getTargetUrl(type, code);

    launcherView.classList.add('hidden');
    frameWrap.classList.add('visible');
    appFrame.src = url;

    breadcrumb.innerHTML = `
      <span>${MODULES[type].label}</span>
      <span>/</span>
      <span class="breadcrumb-active">${titleLabel}</span>
    `;

    btnBackLauncher.classList.remove('hidden');
    btnOpenDirect.classList.remove('hidden');
    btnOpenDirect.href = url;

    updatePortalSyncVisibility();
    renderSidebar();

    if (pushHash) {
      const targetHash = `#${type}/${code}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
    }
  }

  function showLauncher(pushHash = true) {
    activeSelection = null;
    appFrame.src = 'about:blank';
    frameWrap.classList.remove('visible');
    launcherView.classList.remove('hidden');
    breadcrumb.innerHTML = `<span class="breadcrumb-active">Beranda Portal</span>`;
    btnBackLauncher.classList.add('hidden');
    btnOpenDirect.classList.add('hidden');
    updatePortalSyncVisibility();
    renderSidebar();
    renderLineMonitoring(launcherSearch ? launcherSearch.value : '');

    if (pushHash && window.location.hash) {
      window.history.pushState(null, '', window.location.pathname);
    }
  }

  function syncFromHash() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    const parts = raw.split('/');
    if (parts.length === 2 && parts[0] === 'adm' && ADMIN_PAGES.some(p => p.code === parts[1])) {
      openModule('adm', parts[1], false);
    } else if (parts.length === 2 && MODULES[parts[0]] && LINES.some(l => l.code === parts[1])) {
      openModule(parts[0], parts[1], false);
    } else {
      showLauncher(false);
    }
  }

  async function runPortalFullGsheetsSync(reloadFrame, forceCloud = false) {
    const C = window.MonitoringCommon;
    if (!C || typeof C.syncAllLinesFromGsheets !== 'function' || portalSyncBusy) return;
    portalSyncBusy = true;
    portalSyncProgress = { pct: 12, label: 'Menarik daftar Master Manpower...' };
    if (btnPortalSyncGsheets) btnPortalSyncGsheets.disabled = true;
    if (portalSyncLabel) portalSyncLabel.textContent = 'Menyinkronkan Cloud...';
    renderLineMonitoring(launcherSearch ? launcherSearch.value : '');

    try {
      const totalSteps = (C.ALL_LINES ? C.ALL_LINES.length : 8) + 1;
      const res = await C.syncAllLinesFromGsheets((p) => {
        if (p && p.phase === 'line') {
          const curStep = Math.max(1, Number(p.step || 1));
          portalSyncProgress = {
            pct: Math.round((curStep / totalSteps) * 95),
            label: `Memuat Absensi & Output ${p.line} (${curStep - 1}/${C.ALL_LINES.length})...`
          };
          if (portalSyncLabel) {
            portalSyncLabel.textContent = `Sync ${p.step - 1}/${C.ALL_LINES.length} (${p.line})...`;
          }
          renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
        } else if (p && p.phase === 'master_done') {
          portalSyncProgress = {
            pct: 22,
            label: `${p.masterCount} Manpower termuat · Menarik data line...`
          };
          if (portalSyncLabel) {
            portalSyncLabel.textContent = `${p.masterCount} MP · Sync Supabase...`;
          }
          renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
        }
      }, { force: Boolean(forceCloud) });
      portalSyncProgress = { pct: 100, label: 'Selesai' };
      if (portalSyncLabel) {
        portalSyncLabel.textContent = `Tersinkron (${res.masterCount} MP)`;
      }
      if (forceCloud) {
        lmHydratedMonths.clear();
      }
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
      renderLauncherCards(launcherSearch ? launcherSearch.value : '');
      if (reloadFrame && activeSelection && appFrame && appFrame.src && appFrame.src !== 'about:blank') {
        const url = getTargetUrl(activeSelection.type, activeSelection.code);
        const sep = url.includes('?') ? '&' : '?';
        appFrame.src = `${url}${sep}sync=${Date.now()}`;
      }
      setTimeout(() => {
        if (portalSyncLabel && !portalSyncBusy) portalSyncLabel.textContent = 'Sync Cloud';
      }, 4000);
    } catch (_err) {
      if (portalSyncLabel) portalSyncLabel.textContent = 'Gagal Sync — Coba Lagi';
      setTimeout(() => {
        if (portalSyncLabel && !portalSyncBusy) portalSyncLabel.textContent = 'Sync Cloud';
      }, 4000);
    } finally {
      portalSyncBusy = false;
      if (btnPortalSyncGsheets) btnPortalSyncGsheets.disabled = false;
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
      ensureMonthDataLoadedForDate(lmSelectedDateIso);
    }
  }

  document.getElementById('btnToggleSidebar').addEventListener('click', () => {
    sidebar.classList.toggle('collapsed');
  });

  if (btnPortalSyncGsheets) {
    btnPortalSyncGsheets.addEventListener('click', () => runPortalFullGsheetsSync(true, true));
  }

  async function runPortalFirebaseBackup() {
    const fb = window.FirebaseBucketSync;
    if (!fb || typeof fb.backupFullDatasetFromBestSource !== 'function' || portalBackupFbBusy) return;
    portalBackupFbBusy = true;
    if (btnPortalBackupFirebase) btnPortalBackupFirebase.disabled = true;
    if (portalBackupFbLabel) portalBackupFbLabel.textContent = 'Menyiapkan Backup...';
    try {
      const res = await fb.backupFullDatasetFromBestSource({
        months: [
          { year: 2026, month: 11 },
          { year: 2026, month: 12 }
        ],
        onProgress: (p) => {
          if (!portalBackupFbLabel || !p) return;
          if (p.phase === 'master') {
            portalBackupFbLabel.textContent = 'Backup Master MP...';
          } else if (p.phase === 'line') {
            portalBackupFbLabel.textContent = `Backup ${p.step}/${p.totalSteps} (${p.line})...`;
          }
        }
      });
      if (portalBackupFbLabel) {
        portalBackupFbLabel.textContent = `Backup OK (${res.masterCount || 0} MP)`;
      }
      setTimeout(() => {
        if (portalBackupFbLabel && !portalBackupFbBusy) portalBackupFbLabel.textContent = 'Backup Firebase';
      }, 4500);
    } catch (_err) {
      if (portalBackupFbLabel) portalBackupFbLabel.textContent = 'Backup Gagal — Coba Lagi';
      setTimeout(() => {
        if (portalBackupFbLabel && !portalBackupFbBusy) portalBackupFbLabel.textContent = 'Backup Firebase';
      }, 4500);
    } finally {
      portalBackupFbBusy = false;
      if (btnPortalBackupFirebase) btnPortalBackupFirebase.disabled = false;
    }
  }

  if (btnPortalBackupFirebase) {
    btnPortalBackupFirebase.addEventListener('click', runPortalFirebaseBackup);
  }

  if (lmCheckDateInput) {
    lmCheckDateInput.addEventListener('change', () => {
      if (lmCheckDateInput.value) {
        lmSelectedDateIso = lmCheckDateInput.value;
        renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
        ensureMonthDataLoadedForDate(lmSelectedDateIso);
      }
    });
  }

  if (btnLmToday) {
    btnLmToday.addEventListener('click', () => {
      lmSelectedDateIso = lmTodayIso();
      if (lmCheckDateInput) lmCheckDateInput.value = lmSelectedDateIso;
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
      ensureMonthDataLoadedForDate(lmSelectedDateIso);
    });
  }

  if (btnLmRefresh) {
    btnLmRefresh.addEventListener('click', () => runPortalFullGsheetsSync(false, true));
  }

  if (lmAbsentLineFilter) {
    lmAbsentLineFilter.addEventListener('change', () => {
      lmAbsentLineFilterVal = lmAbsentLineFilter.value || 'ALL';
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    });
  }

  if (lmAbsentStatusTabs) {
    lmAbsentStatusTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-absent-status]');
      if (!btn) return;
      lmAbsentStatusFilter = btn.dataset.absentStatus || 'ALL';
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    });
  }

  if (lmAchMetricTabs) {
    lmAchMetricTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-metric]');
      if (!btn) return;
      lmAchMetric = btn.dataset.metric === 'WOS' ? 'WOS' : 'OUTPUT';
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    });
  }

  if (lmLbLineTabs) {
    lmLbLineTabs.addEventListener('click', (e) => {
      const btn = e.target.closest('[data-lb-line]');
      if (!btn) return;
      lmLbSelectedLine = btn.dataset.lbLine || 'ALL';
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    });
  }

  if (btnSidebarHomeMonitoring) {
    btnSidebarHomeMonitoring.addEventListener('click', () => {
      showLauncher(true);
      if (launcherView) launcherView.scrollTo({ top: 0, behavior: 'smooth' });
    });
  }

  document.getElementById('btnHomeLogo').addEventListener('click', () => showLauncher(true));
  btnBackLauncher.addEventListener('click', () => showLauncher(true));
  launcherSearch.addEventListener('input', (e) => {
    renderLineMonitoring(e.target.value);
    renderLauncherCards(e.target.value);
  });
  window.addEventListener('hashchange', syncFromHash);
  window.addEventListener('storage', () => {
    if (!activeSelection) {
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    }
  });

  document.body.classList.add('portal-anim-enter');
  renderSidebar();
  renderLineMonitoring('');
  renderLauncherCards('');
  syncFromHash();
  setTimeout(() => document.body.classList.remove('portal-anim-enter'), 720);

  // Auto-sync all 8 lines cleanly in background if no active GSheets month has been synced yet
  if (window.MonitoringCommon && typeof window.MonitoringCommon.syncAllLineTargetsFromCloud === 'function') {
    Promise.resolve(window.MonitoringCommon.syncAllLineTargetsFromCloud()).then(() => {
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    }).catch(() => {});
  }
  if (window.MonitoringCommon && typeof window.MonitoringCommon.syncOrphanMpAlertsFromCloud === 'function') {
    window.MonitoringCommon.syncOrphanMpAlertsFromCloud().then(() => {
      renderSidebar();
      renderLauncherCards(launcherSearch ? launcherSearch.value : '');
    }).catch(() => {});
  }
  if (window.MonitoringCommon && typeof window.MonitoringCommon.subscribeSyncSignal === 'function') {
    window.MonitoringCommon.subscribeSyncSignal((ev) => {
      if (!ev) return;
      const changes = ev.changes || {};
      if (ev.masterChanged || Array.isArray(ev.masterPool) || ev.orphanAlertsChanged || changes.orphanAlertsChanged || ev.orphanAlert || changes.orphanAlert || ev.absChanged || ev.achChanged) {
        renderSidebar();
        renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
        renderLauncherCards(launcherSearch ? launcherSearch.value : '');
      }
    }, {
      mode: 'master',
      intervalMs: 900000,
      forceCloudPoll: true
    });
  }
  if (window.MonitoringCommon && !window.MonitoringCommon.getActiveGsheetMonth()) {
    runPortalFullGsheetsSync(false, false);
  } else {
    ensureMonthDataLoadedForDate(lmSelectedDateIso);
  }

  // Background check against Google Sheets Master MP on tab refresh (throttled max 1x / 30s)
  // so MP additions, removals, and line transfers done directly in Google Sheets auto-sync & migrate data.
  if (window.MonitoringCommon && typeof window.MonitoringCommon.fetchMasterManpowerFromGsheets === 'function') {
    try {
      const bgKey = '__gsheet_master_bg_chk_ts_v1';
      const lastChk = Number(window.localStorage.getItem(bgKey) || 0);
      if (Date.now() - lastChk > 30000) {
        window.localStorage.setItem(bgKey, String(Date.now()));
        setTimeout(() => {
          const C = window.MonitoringCommon;
          const prevPool = typeof C.getMasterPool === 'function' ? C.getMasterPool() : [];
          C.fetchMasterManpowerFromGsheets({ forceGsheet: true, force: true }).then((pulled) => {
            if (!Array.isArray(pulled) || pulled.length === 0) return;
            const prevSig = prevPool.map(m => `${m.nik}|${C.resolveMpCanonicalLine(m)}|${m.section || ''}|${m.shift || ''}|${m.name || ''}|${m.proses || ''}`).sort().join('\n');
            const nextSig = pulled.map(m => `${m.nik}|${C.resolveMpCanonicalLine(m)}|${m.section || ''}|${m.shift || ''}|${m.name || ''}|${m.proses || ''}`).sort().join('\n');
            if (prevSig !== nextSig) {
              const changes = C.validateAndMigrateAllLines(pulled);
              if (changes && changes.movedLine && changes.movedLine.length > 0 && typeof C.syncLineTransfersToCloud === 'function') {
                void C.syncLineTransfersToCloud(changes.movedLine, 'gsheet_bg_sync').catch(() => null);
              }
              lmHydratedMonths.clear();
              ensureMonthDataLoadedForDate(lmSelectedDateIso);
              renderSidebar();
              renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
              renderLauncherCards(launcherSearch ? launcherSearch.value : '');
              if (typeof C.broadcastSyncSignal === 'function') {
                void C.broadcastSyncSignal({
                  triggeredBy: 'Google Sheets Auto Sync',
                  totalMp: pulled.length,
                  changes,
                  masterPool: pulled
                }).catch(() => {});
              }
            }
          }).catch(() => {});
        }, 1200);
      }
    } catch (_e) { /* ignore */ }
  }
})();
