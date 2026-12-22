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
  const lmSummaryMeta = document.getElementById('lmSummaryMeta');
  const lmCheckDateInput = document.getElementById('lmCheckDate');
  const btnLmToday = document.getElementById('btnLmToday');
  const btnLmRefresh = document.getElementById('btnLmRefresh');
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

    if (portalSyncBusy) {
      const bar = document.createElement('div');
      bar.className = 'portal-loading-banner';
      bar.style.gridColumn = '1 / -1';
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
      }
    });
  }

  if (btnLmToday) {
    btnLmToday.addEventListener('click', () => {
      lmSelectedDateIso = lmTodayIso();
      if (lmCheckDateInput) lmCheckDateInput.value = lmSelectedDateIso;
      renderLineMonitoring(launcherSearch ? launcherSearch.value : '');
    });
  }

  if (btnLmRefresh) {
    btnLmRefresh.addEventListener('click', () => runPortalFullGsheetsSync(false, true));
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
    window.MonitoringCommon.syncAllLineTargetsFromCloud();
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
  }
})();
