(function () {
  'use strict';

  const C = window.MonitoringCommon;
  if (!C) return;

  /* =========================================================================
     CONSTANTS & HELPERS
     ========================================================================= */
  const DAY_NAMES_FULL = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
  const DAY_NAMES_SHORT = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

  const STATUS_META = {
    H: { code: 'H', label: 'Hadir', longLabel: 'Hadir', isAbsent: false, cls: 'st-H', color: '#15803d', bg: '#f0fdf4' },
    S: { code: 'S', label: 'Sakit (SKD)', longLabel: 'Sakit / SKD', isAbsent: true, cls: 'st-S', color: '#b45309', bg: '#fffbeb' },
    I: { code: 'I', label: 'Izin Resmi', longLabel: 'Izin Resmi', isAbsent: true, cls: 'st-I', color: '#1d4ed8', bg: '#eff6ff' },
    A: { code: 'A', label: 'Alpa', longLabel: 'Alpa (Tanpa Keterangan)', isAbsent: true, cls: 'st-A', color: '#b91c1c', bg: '#fef2f2' },
    C: { code: 'C', label: 'Cuti', longLabel: 'Cuti Tahunan / Khusus', isAbsent: true, cls: 'st-C', color: '#7e22ce', bg: '#faf5ff' },
    GH: { code: 'GH', label: 'Ganti Hari', longLabel: 'Ganti Hari (GH)', isAbsent: true, cls: 'st-GH', color: '#0f766e', bg: '#f0fdfa' },
    OFF: { code: 'OFF', label: 'OFF', longLabel: 'OFF / Jadwal Libur', isAbsent: false, cls: 'st-OFF', color: '#64748b', bg: '#f8fafc' },
    LIBUR: { code: 'L', label: 'Libur', longLabel: 'Hari Libur', isAbsent: false, cls: 'st-OFF', color: '#64748b', bg: '#f8fafc' },
    L: { code: 'L', label: 'Libur', longLabel: 'Hari Libur', isAbsent: false, cls: 'st-OFF', color: '#64748b', bg: '#f8fafc' }
  };

  const WC_SHIFT_UNITS = [
    { nik: 'WC_SHIFT_A', mpId: 'WC_SHIFT_A', name: 'Wire Collect Shift A', section: 'WIRE COLLECT', shift: 'Shift A', line: 'WIRE COLLECT', proses: 'DIRECT' },
    { nik: 'WC_SHIFT_B', mpId: 'WC_SHIFT_B', name: 'Wire Collect Shift B', section: 'WIRE COLLECT', shift: 'Shift B', line: 'WIRE COLLECT', proses: 'DIRECT' }
  ];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toIso(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseIso(str) {
    if (!str) return null;
    const p = String(str).split('-').map(Number);
    if (p.length !== 3 || !p[0] || !p[1] || !p[2]) return null;
    return new Date(p[0], p[1] - 1, p[2]);
  }

  function formatIndoDate(isoStr) {
    const dt = parseIso(isoStr);
    if (!dt) return '-';
    return `${DAY_NAMES_FULL[dt.getDay()]}, ${pad2(dt.getDate())} ${C.MONTH_LABELS[dt.getMonth()]} ${dt.getFullYear()}`;
  }

  function formatShortDate(isoStr) {
    const dt = parseIso(isoStr);
    if (!dt) return '-';
    return `${pad2(dt.getDate())} ${C.MONTH_SHORT[dt.getMonth()]} ${dt.getFullYear()}`;
  }

  function fmtNum(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n)) return '0';
    return Number.isInteger(n)
      ? n.toLocaleString('id-ID')
      : n.toLocaleString('id-ID', { maximumFractionDigits: 1 });
  }

  function fmtPct(val, decimals) {
    if (val === null || val === undefined || !Number.isFinite(val)) return '-';
    return `${Number(val).toFixed(decimals === undefined ? 1 : decimals)}%`;
  }

  function fmtGap(val) {
    const n = Math.round(Number(val || 0));
    if (n > 0) return `+${fmtNum(n)}`;
    return fmtNum(n);
  }

  function getMondayOfWeek(dt) {
    const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    const day = d.getDay();
    const diff = day === 0 ? -6 : 1 - day;
    d.setDate(d.getDate() + diff);
    return d;
  }

  function addDays(dt, n) {
    const d = new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
    d.setDate(d.getDate() + n);
    return d;
  }

  function normShiftBucket(s) {
    const u = String(s || '').trim().toUpperCase();
    if (u.includes('SHIFT A') || u === 'A') return 'Shift A';
    if (u.includes('SHIFT B') || u === 'B') return 'Shift B';
    return 'Non-shift';
  }

  function isNsMp(mp) {
    if (!mp) return false;
    if (typeof C.isNsShift === 'function') return Boolean(C.isNsShift(mp.shift));
    return normShiftBucket(mp.shift) === 'Non-shift';
  }

  function normalizeCategory(mp) {
    const raw = String((mp && (mp.proses || mp.kategori)) || '').trim().toUpperCase();
    if (raw.includes('INDIRECT')) return 'Indirect';
    if (raw.includes('SUPPORT')) return 'Supporting';
    if (raw.includes('DIRECT')) return 'Direct';
    const sec = String((mp && mp.section) || '').trim().toUpperCase();
    if (sec.includes('INDIRECT')) return 'Indirect';
    if (sec.includes('SUPPORT') || sec.includes('LEADER') || sec.includes('MATERIAL') || sec.includes('QC')) return 'Supporting';
    return 'Direct';
  }

  function matchesDailyShift(mp, shiftFilter) {
    if (!shiftFilter || shiftFilter === 'ALL') return true;
    return normShiftBucket(mp.shift) === shiftFilter;
  }

  function matchesSpreadsheetShift(mp, shiftFilter) {
    if (!shiftFilter || shiftFilter === 'ALL') return true;
    const sb = normShiftBucket(mp.shift);
    if (shiftFilter === 'A_NS') return sb === 'Shift A' || sb === 'Non-shift';
    if (shiftFilter === 'B_NS') return sb === 'Shift B' || sb === 'Non-shift';
    if (shiftFilter === 'NS') return sb === 'Non-shift';
    return sb === shiftFilter;
  }

  function matchesCategory(mp, catFilter) {
    if (!catFilter || catFilter === 'ALL') return true;
    return normalizeCategory(mp) === catFilter;
  }

  function getRosterForLine(line) {
    const canon = C.canonicalLineName(line) || line;
    const direct = C.loadLineRoster(canon);
    if (Array.isArray(direct) && direct.length > 0) return direct;
    const master = C.getMasterPool();
    return master.filter(mp => C.resolveMpCanonicalLine(mp) === canon);
  }

  function resolveDayVal(monthMap, primaryNik, altNiks, day) {
    if (!monthMap) return undefined;
    if (typeof C.resolveDayFast === 'function') {
      return C.resolveDayFast(monthMap, primaryNik, altNiks || [], day);
    }
    if (primaryNik && monthMap[primaryNik] && monthMap[primaryNik][day] !== undefined) {
      return monthMap[primaryNik][day];
    }
    if (altNiks && altNiks.length > 0) {
      for (let i = altNiks.length - 1; i >= 0; i--) {
        const r = monthMap[altNiks[i]];
        if (r && r[day] !== undefined) return r[day];
      }
    }
    return undefined;
  }

  function normalizeAttCode(val) {
    if (val === undefined || val === null) return '';
    const u = String(val).trim().toUpperCase();
    if (!u || u === '-') return '';
    if (u === 'HADIR') return 'H';
    if (u === 'SAKIT' || u === 'SKD') return 'S';
    if (u === 'IZIN') return 'I';
    if (u === 'ALPHA' || u === 'ALPA') return 'A';
    if (u === 'CUTI') return 'C';
    if (u === 'GANTI HARI' || u === 'GH') return 'GH';
    if (u === 'LIBUR' || u === 'L') return 'LIBUR';
    if (u === 'OFF') return 'OFF';
    return u;
  }

  function getPctClass(pct) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return 'rc-pct-muted';
    if (pct >= 100) return 'rc-pct-high';
    if (pct >= 85) return 'rc-pct-mid';
    return 'rc-pct-low';
  }

  function getPctBadgeClass(pct) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return '';
    if (pct >= 100) return 'high';
    if (pct >= 85) return 'mid';
    return 'low';
  }

  function getBarColor(pct) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return '#94a3b8';
    if (pct >= 100) return '#16a34a';
    if (pct >= 85) return '#d97706';
    return '#dc2626';
  }

  /* =========================================================================
     DATA CACHE & TARGET EVALUATION ENGINE
     ========================================================================= */
  function createLineDataContext(lineSelection) {
    const targetLines = lineSelection === 'ALL'
      ? (C.ALL_LINES || []).slice()
      : [C.canonicalLineName(lineSelection) || lineSelection];

    const attCache = new Map();
    const attMetaCache = new Map();
    const achCache = new Map();
    const targetCache = new Map();
    const rosterByLine = new Map();

    targetLines.forEach(line => {
      const isWC = C.canonicalLineName(line) === 'WIRE COLLECT';
      const rawRoster = getRosterForLine(line).map(mp => {
        const allNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : [mp.nik];
        const primaryNik = String(mp.nik || '');
        const altNiks = allNiks.filter(k => k && k !== primaryNik);
        return {
          ...mp,
          line,
          category: normalizeCategory(mp),
          shiftBucket: normShiftBucket(mp.shift),
          isNs: isNsMp(mp),
          primaryNik,
          altNiks,
          allNiks
        };
      });
      rosterByLine.set(line, { line, isWC, roster: rawRoster });
      targetCache.set(line, C.loadLineTargetConfig(line));
    });

    function getAttStore(line, y, m) {
      const k = `${line}|${y}|${m}`;
      if (!attCache.has(k)) {
        attCache.set(k, C.loadMonthStore('attendance', line, y, m, () => ({})));
      }
      return attCache.get(k);
    }

    function getAttMetaStore(line, y, m) {
      const k = `${line}|${y}|${m}`;
      if (!attMetaCache.has(k)) {
        attMetaCache.set(k, typeof C.loadAttendanceMeta === 'function' ? (C.loadAttendanceMeta(line, y, m) || {}) : {});
      }
      return attMetaCache.get(k);
    }

    function getAchStore(line, y, m) {
      const k = `${line}|${y}|${m}`;
      if (!achCache.has(k)) {
        achCache.set(k, C.loadMonthStore('achievements', line, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} })));
      }
      return achCache.get(k);
    }

    function getTargetForMpOnDate(line, mp, dateObj) {
      const cat = mp.category || normalizeCategory(mp);
      const tenure = C.calculateTenure(mp.joinDate, dateObj);
      if (cat === 'Indirect') {
        return {
          baseCct: 0,
          baseWos: 0,
          ratioPct: 0,
          tenureCct: 0,
          tenureWos: 0,
          tenure
        };
      }
      const cfg = targetCache.get(line) || { main: {}, matrix: {} };
      const sec = mp.section || '-';
      const base = (cfg.main && cfg.main[sec]) || { output: 0, wos: 0 };
      const mat = (cfg.matrix && cfg.matrix[sec]) || {};
      const bucket = (C.TENURE_BUCKETS || []).find(b => b.key === tenure.bucketKey);
      const ratioPct = mat[tenure.bucketKey] !== undefined
        ? Number(mat[tenure.bucketKey])
        : (bucket ? Number(bucket.defaultPct) : 100);
      const baseCct = Number(base.output || 0);
      const baseWos = Number(base.wos || 0);
      return {
        baseCct,
        baseWos,
        ratioPct,
        tenureCct: Math.round(baseCct * (ratioPct / 100)),
        tenureWos: Math.round(baseWos * (ratioPct / 100)),
        tenure
      };
    }

    function getAttendanceNote(line, mp, y, m, d, statusCode) {
      const meta = getAttMetaStore(line, y, m);
      const dayMeta = meta && (meta[d] || meta[String(d)]);
      const perMpNote = dayMeta && dayMeta.notes && (dayMeta.notes[mp.primaryNik] || dayMeta.notes[mp.nik]);
      if (perMpNote) return String(perMpNote);
      if (statusCode === 'GH') {
        const repl = dayMeta && dayMeta.ghDates && (dayMeta.ghDates[mp.primaryNik] || dayMeta.ghDates[mp.nik]);
        return repl ? `Ganti Hari — Pengganti: ${repl}` : 'Ganti Hari (GH) — Jadwal pengganti tercatat di rekap absensi';
      }
      if (statusCode === 'C') {
        const cutiInfo = dayMeta && dayMeta.cutiDates && (dayMeta.cutiDates[mp.primaryNik] || dayMeta.cutiDates[mp.nik]);
        return cutiInfo ? `Jadwal Cuti: ${cutiInfo}` : `Cuti terdaftar pada ${pad2(d)} ${C.MONTH_SHORT[m - 1]} ${y}`;
      }
      if (statusCode === 'S') return 'Sakit / Surat Keterangan Dokter (SKD)';
      if (statusCode === 'I') return 'Izin resmi disetujui atasan';
      if (statusCode === 'A') return 'Alpa — Tidak hadir tanpa keterangan';
      if (statusCode === 'H') return mp.isNs ? 'Hadir (Non-Shift · Dikecualikan dari % kehadiran)' : 'Hadir normal';
      if (statusCode === 'OFF' || statusCode === 'LIBUR' || statusCode === 'L') return 'Hari libur / OFF sesuai jadwal shift';
      return 'Belum ada catatan presensi';
    }

    function getMpDaySnapshot(line, mp, y, m, d, dateObj) {
      const attMap = getAttStore(line, y, m);
      const ach = getAchStore(line, y, m);
      const rawAtt = resolveDayVal(attMap, mp.primaryNik, mp.altNiks, d);
      const attCode = normalizeAttCode(rawAtt);
      const achStatus = resolveDayVal(ach.STATUS, mp.primaryNik, mp.altNiks, d) || '';
      const isLibur = achStatus === 'LIBUR' || attCode === 'LIBUR' || attCode === 'OFF' || attCode === 'L';

      const rawCct = resolveDayVal(ach.OUTPUT, mp.primaryNik, mp.altNiks, d);
      const rawWos = resolveDayVal(ach.WOS, mp.primaryNik, mp.altNiks, d);
      const rawDt = resolveDayVal(ach.DOWNTIME, mp.primaryNik, mp.altNiks, d);

      const hasCct = !isLibur && rawCct !== undefined && rawCct !== '' && Number.isFinite(Number(rawCct));
      const hasWos = !isLibur && rawWos !== undefined && rawWos !== '' && Number.isFinite(Number(rawWos));
      const hasDt = !isLibur && rawDt !== undefined && rawDt !== '' && Number.isFinite(Number(rawDt));

      const actualCct = hasCct ? Number(rawCct) : 0;
      const actualWos = hasWos ? Number(rawWos) : 0;
      const downtime = hasDt ? Number(rawDt) : 0;
      const hasOutputRecord = hasCct || hasWos || hasDt;

      const tgt = getTargetForMpOnDate(line, mp, dateObj);
      const isPresent = attCode === 'H';
      const isEligibleOutput = !isLibur && (isPresent || hasOutputRecord) && mp.category !== 'Indirect';

      // Fallback rule: if Hadir (H) and no output record, still apply effective target (actual = 0)
      const effTargetCct = isEligibleOutput ? tgt.tenureCct : 0;
      const effTargetWos = isEligibleOutput ? tgt.tenureWos : 0;

      const cctPct = effTargetCct > 0 ? (actualCct / effTargetCct) * 100 : (hasCct && actualCct > 0 ? 100 : null);
      const wosPct = effTargetWos > 0 ? (actualWos / effTargetWos) * 100 : (hasWos && actualWos > 0 ? 100 : null);
      const note = getAttendanceNote(line, mp, y, m, d, attCode);

      return {
        attCode,
        isPresent,
        isAbsent: Boolean(STATUS_META[attCode] && STATUS_META[attCode].isAbsent),
        isLibur,
        hasCct,
        hasWos,
        hasDt,
        hasOutputRecord,
        actualCct,
        actualWos,
        downtime,
        baseCct: tgt.baseCct,
        baseWos: tgt.baseWos,
        ratioPct: tgt.ratioPct,
        tenure: tgt.tenure,
        effTargetCct,
        effTargetWos,
        cctPct,
        wosPct,
        note
      };
    }

    function getFilteredEntries(shiftFilter, catFilter, modeType) {
      const list = [];
      targetLines.forEach(line => {
        const bundle = rosterByLine.get(line);
        if (!bundle) return;
        bundle.roster.forEach(mp => {
          const shiftOk = modeType === 'daily'
            ? matchesDailyShift(mp, shiftFilter)
            : matchesSpreadsheetShift(mp, shiftFilter);
          if (!shiftOk) return;
          if (!matchesCategory(mp, catFilter)) return;
          list.push({ line, isWC: bundle.isWC, mp });
        });
      });
      return list;
    }

    function getWcShiftActualForDay(y, m, d, shiftFilter) {
      if (!targetLines.includes('WIRE COLLECT')) return 0;
      const ach = getAchStore('WIRE COLLECT', y, m);
      let sum = 0;
      WC_SHIFT_UNITS.forEach(u => {
        if (shiftFilter && shiftFilter !== 'ALL') {
          if (shiftFilter === 'A_NS' && u.shift !== 'Shift A') return;
          if (shiftFilter === 'B_NS' && u.shift !== 'Shift B') return;
          if (shiftFilter === 'NS') return;
          if ((shiftFilter === 'Shift A' || shiftFilter === 'Shift B') && u.shift !== shiftFilter) return;
          if (shiftFilter === 'Non-shift') return;
        }
        const v = resolveDayVal(ach.OUTPUT, u.nik, null, d);
        if (v !== undefined && v !== '' && Number.isFinite(Number(v))) {
          sum += Number(v);
        }
      });
      return sum;
    }

    return {
      targetLines,
      rosterByLine,
      getAttStore,
      getAchStore,
      getTargetForMpOnDate,
      getMpDaySnapshot,
      getFilteredEntries,
      getWcShiftActualForDay
    };
  }

  function findBestDefaultDateForLine(lineSelection) {
    const today = new Date();
    const ctx = createLineDataContext(lineSelection);
    const activeLine = ctx.targetLines[0];
    const activeMon = activeLine ? C.getActiveGsheetMonth(activeLine) : null;
    const y = (activeMon && activeMon.year) || today.getFullYear();
    const m = (activeMon && activeMon.month) || (today.getMonth() + 1);
    const maxDay = (y === today.getFullYear() && m === today.getMonth() + 1)
      ? today.getDate()
      : new Date(y, m, 0).getDate();

    for (let d = maxDay; d >= 1; d--) {
      let hasData = false;
      for (const line of ctx.targetLines) {
        const ach = ctx.getAchStore(line, y, m);
        const att = ctx.getAttStore(line, y, m);
        const outKeys = Object.keys(ach.OUTPUT || {});
        for (let i = 0; i < outKeys.length; i++) {
          const v = ach.OUTPUT[outKeys[i]] && ach.OUTPUT[outKeys[i]][d];
          if (v !== undefined && v !== '' && Number(v) > 0) { hasData = true; break; }
        }
        if (hasData) break;
        const attKeys = Object.keys(att || {});
        for (let i = 0; i < attKeys.length; i++) {
          const v = att[attKeys[i]] && att[attKeys[i]][d];
          if (v !== undefined && v !== '') { hasData = true; break; }
        }
        if (hasData) break;
      }
      if (hasData) return `${y}-${pad2(m)}-${pad2(d)}`;
    }
    return toIso(today);
  }

  /* =========================================================================
     COMPUTATION: DAILY EXECUTIVE REPORT
     ========================================================================= */
  function computeDailyReport(ctx, state) {
    const dt = parseIso(state.dailyDate) || new Date();
    const y = dt.getFullYear();
    const m = dt.getMonth() + 1;
    const d = dt.getDate();
    const outType = state.dailyOutputType || 'CCT';
    const entries = ctx.getFilteredEntries(state.dailyShift, state.dailyCategory, 'daily');

    let totalTargetCct = 0;
    let totalActualCct = 0;
    let totalTargetWos = 0;
    let totalActualWos = 0;
    let totalDowntime = 0;

    let totalMp = 0;
    let nsExcludedCount = 0;
    let eligibleAttTotal = 0;
    let eligibleHadir = 0;
    let eligibleAbsent = 0;
    let eligibleAlpa = 0;
    let presentForCapacity = 0;

    const categoryCounts = { Direct: 0, Supporting: 0, Indirect: 0 };
    const statusBuckets = {
      H: [],
      S: [],
      I: [],
      A: [],
      C: [],
      GH: []
    };
    const absentList = [];
    const stationMap = new Map();
    const rosterRows = [];

    entries.forEach(({ line, isWC, mp }) => {
      totalMp++;
      categoryCounts[mp.category] = (categoryCounts[mp.category] || 0) + 1;
      if (mp.isNs) nsExcludedCount++;

      const snap = ctx.getMpDaySnapshot(line, mp, y, m, d, dt);
      const st = snap.attCode;

      if (statusBuckets[st]) {
        statusBuckets[st].push({
          nik: mp.nik,
          name: mp.name,
          line,
          section: mp.section || '-',
          shift: mp.shiftBucket,
          isNs: mp.isNs,
          status: st,
          note: snap.note
        });
      }

      if (!mp.isNs) {
        if (st === 'H') {
          eligibleAttTotal++;
          eligibleHadir++;
        } else if (snap.isAbsent) {
          eligibleAttTotal++;
          eligibleAbsent++;
          if (st === 'A') eligibleAlpa++;
        }
      }

      if (st === 'H' && mp.category !== 'Indirect') {
        presentForCapacity++;
      }

      if (snap.isAbsent) {
        absentList.push({
          nik: mp.nik,
          name: mp.name,
          line,
          section: mp.section || '-',
          shift: mp.shiftBucket,
          isNs: mp.isNs,
          status: st,
          statusLabel: (STATUS_META[st] && STATUS_META[st].label) || st,
          note: snap.note
        });
      }

      if (!isWC) {
        totalTargetCct += snap.effTargetCct;
        totalActualCct += snap.actualCct;
        totalTargetWos += snap.effTargetWos;
        totalActualWos += snap.actualWos;
        totalDowntime += snap.downtime;
      }

      const activeTarget = outType === 'WOS' ? snap.effTargetWos : snap.effTargetCct;
      const activeBase = outType === 'WOS' ? snap.baseWos : snap.baseCct;
      const activeActual = outType === 'WOS' ? snap.actualWos : snap.actualCct;
      const activePct = outType === 'WOS' ? snap.wosPct : snap.cctPct;

      if (!isWC && mp.category !== 'Indirect' && (activeTarget > 0 || activeActual > 0)) {
        const stKey = mp.section && mp.section !== '-' ? mp.section : line;
        if (!stationMap.has(stKey)) {
          stationMap.set(stKey, { station: stKey, target: 0, actual: 0, mpCount: 0, downtime: 0 });
        }
        const sObj = stationMap.get(stKey);
        sObj.target += activeTarget;
        sObj.actual += activeActual;
        sObj.mpCount += 1;
        sObj.downtime += snap.downtime;
      }

      rosterRows.push({
        line,
        isWC,
        nik: mp.nik || '-',
        name: mp.name || '-',
        category: mp.category,
        section: mp.section || '-',
        shift: mp.shiftBucket,
        isNs: mp.isNs,
        joinDate: mp.joinDate || '',
        tenure: snap.tenure,
        ratioPct: snap.ratioPct,
        baseCct: snap.baseCct,
        baseWos: snap.baseWos,
        effTargetCct: snap.effTargetCct,
        effTargetWos: snap.effTargetWos,
        actualCct: snap.actualCct,
        actualWos: snap.actualWos,
        cctPct: snap.cctPct,
        wosPct: snap.wosPct,
        activeBase,
        activeTarget,
        activeActual,
        activePct,
        downtime: snap.downtime,
        attCode: st || '-',
        isPresent: snap.isPresent,
        isAbsent: snap.isAbsent,
        note: snap.note
      });
    });

    // Include Wire Collect per-shift output if applicable
    if (ctx.targetLines.includes('WIRE COLLECT') && state.dailyCategory !== 'Indirect') {
      const wcOut = ctx.getWcShiftActualForDay(y, m, d, state.dailyShift);
      totalActualCct += wcOut;
    }

    const activeTargetTotal = outType === 'WOS' ? totalTargetWos : totalTargetCct;
    const activeActualTotal = outType === 'WOS' ? totalActualWos : totalActualCct;
    const outputGap = activeActualTotal - activeTargetTotal;
    const outputPct = activeTargetTotal > 0
      ? (activeActualTotal / activeTargetTotal) * 100
      : (activeActualTotal > 0 ? 100 : 0);

    const attendancePct = eligibleAttTotal > 0
      ? (eligibleHadir / eligibleAttTotal) * 100
      : (statusBuckets.H.length > 0 ? 100 : 0);

    // Line Health Score (0-100): Output 40%, Attendance 30%, Downtime Control 15%, Readiness/No Alpa 15%
    const scoreOutput = Math.min(100, Math.max(0, outputPct));
    const scoreAttendance = Math.min(100, Math.max(0, attendancePct));
    let scoreDowntime = 100;
    if (totalDowntime >= 30 && totalDowntime <= 60) {
      scoreDowntime = 100 - ((totalDowntime - 30) / 30) * 35;
    } else if (totalDowntime > 60) {
      scoreDowntime = Math.max(0, 65 - (totalDowntime - 60) * 0.65);
    }
    const scoreNoAlpa = eligibleAlpa === 0
      ? 100
      : Math.max(0, 100 - (eligibleAlpa / Math.max(1, eligibleAttTotal)) * 400);

    const healthScore = Math.round(
      scoreOutput * 0.40 +
      scoreAttendance * 0.30 +
      scoreDowntime * 0.15 +
      scoreNoAlpa * 0.15
    );

    let healthGrade = 'C';
    let healthLabel = 'Grade C • Attention';
    let healthClass = 'rc-grade-c';
    let healthColor = '#dc2626';
    if (healthScore >= 90) {
      healthGrade = 'A';
      healthLabel = 'Grade A • Optimal';
      healthClass = 'rc-grade-a';
      healthColor = '#16a34a';
    } else if (healthScore >= 75) {
      healthGrade = 'B';
      healthLabel = 'Grade B • Stabil';
      healthClass = 'rc-grade-b';
      healthColor = '#d97706';
    }

    // Top 3 MVP Operators (Direct / Supporting only, with actual > 0)
    const mvps = rosterRows
      .filter(r => (r.category === 'Direct' || r.category === 'Supporting') && r.activeActual > 0)
      .sort((a, b) => {
        const pa = a.activePct !== null ? a.activePct : -1;
        const pb = b.activePct !== null ? b.activePct : -1;
        if (pb !== pa) return pb - pa;
        if (b.activeActual !== a.activeActual) return b.activeActual - a.activeActual;
        return a.name.localeCompare(b.name);
      })
      .slice(0, 3);

    // Stations sorted by achievement % descending
    const stations = Array.from(stationMap.values()).map(s => ({
      ...s,
      pct: s.target > 0 ? (s.actual / s.target) * 100 : (s.actual > 0 ? 100 : 0)
    })).sort((a, b) => b.pct - a.pct || b.actual - a.actual);

    // Downtime operational metrics
    let dtStatus = 'Optimal (<30m)';
    let dtTone = 'high';
    if (totalDowntime > 60) {
      dtStatus = 'Perlu Investigasi (>60m)';
      dtTone = 'low';
    } else if (totalDowntime >= 30) {
      dtStatus = 'Toleransi (30–60m)';
      dtTone = 'mid';
    }
    const lostHours = totalDowntime / 60;
    const totalAvailMins = Math.max(480, presentForCapacity * 480);
    const remainingCapPct = Math.max(0, Math.min(100, ((totalAvailMins - totalDowntime) / totalAvailMins) * 100));

    // Monthly Daily Recap Table (Day 1 to end of active month): CCT vs WOS side-by-side
    const daysInMonth = new Date(y, m, 0).getDate();
    const dailyRecapMonth = [];
    let monthSumCctTgt = 0;
    let monthSumCctAct = 0;
    let monthSumWosTgt = 0;
    let monthSumWosAct = 0;

    for (let day = 1; day <= daysInMonth; day++) {
      const dayDt = new Date(y, m - 1, day);
      let dCctTgt = 0;
      let dCctAct = 0;
      let dWosTgt = 0;
      let dWosAct = 0;

      entries.forEach(({ line, isWC, mp }) => {
        if (isWC) return;
        const snap = ctx.getMpDaySnapshot(line, mp, y, m, day, dayDt);
        dCctTgt += snap.effTargetCct;
        dCctAct += snap.actualCct;
        dWosTgt += snap.effTargetWos;
        dWosAct += snap.actualWos;
      });
      if (ctx.targetLines.includes('WIRE COLLECT') && state.dailyCategory !== 'Indirect') {
        dCctAct += ctx.getWcShiftActualForDay(y, m, day, state.dailyShift);
      }

      monthSumCctTgt += dCctTgt;
      monthSumCctAct += dCctAct;
      monthSumWosTgt += dWosTgt;
      monthSumWosAct += dWosAct;

      dailyRecapMonth.push({
        day,
        iso: `${y}-${pad2(m)}-${pad2(day)}`,
        label: `${pad2(day)} ${C.MONTH_SHORT[m - 1]} (${DAY_NAMES_SHORT[dayDt.getDay()]})`,
        isActive: day === d,
        cctTarget: dCctTgt,
        cctActual: dCctAct,
        cctGap: dCctAct - dCctTgt,
        cctPct: dCctTgt > 0 ? (dCctAct / dCctTgt) * 100 : (dCctAct > 0 ? 100 : null),
        wosTarget: dWosTgt,
        wosActual: dWosAct,
        wosGap: dWosAct - dWosTgt,
        wosPct: dWosTgt > 0 ? (dWosAct / dWosTgt) * 100 : (dWosAct > 0 ? 100 : null)
      });
    }

    // Sort roster rows by achievement % desc then output desc
    rosterRows.sort((a, b) => {
      const aAct = a.activeActual > 0 ? 1 : 0;
      const bAct = b.activeActual > 0 ? 1 : 0;
      if (bAct !== aAct) return bAct - aAct;
      const pa = a.activePct !== null ? a.activePct : -1;
      const pb = b.activePct !== null ? b.activePct : -1;
      if (pb !== pa) return pb - pa;
      if (b.activeActual !== a.activeActual) return b.activeActual - a.activeActual;
      return a.name.localeCompare(b.name);
    });

    // WhatsApp Confirmation Text
    const lineLabel = ctx.targetLines.length === 1 ? `Line ${ctx.targetLines[0]}` : `Semua Line (${ctx.targetLines.length} Line)`;
    const shiftLabel = state.dailyShift === 'ALL' ? 'Semua Shift' : state.dailyShift;
    const waLines = [
      `*LAPORAN HARIAN PRODUKSI & ABSENSI*`,
      `Lini : ${lineLabel}`,
      `Tanggal : ${formatIndoDate(state.dailyDate)}`,
      `Shift : ${shiftLabel}`,
      ``,
      `*1. KONFIRMASI ABSENSI*`,
      `• Total MP : ${totalMp} org (${eligibleAttTotal} eligible${nsExcludedCount > 0 ? `, ${nsExcludedCount} NS dikecualikan dari %` : ''})`,
      `• Hadir : ${statusBuckets.H.length} org (Rate: ${attendancePct.toFixed(1)}%)`,
      `• Tidak Hadir : ${absentList.length} org (S:${statusBuckets.S.length} | I:${statusBuckets.I.length} | A:${statusBuckets.A.length} | C:${statusBuckets.C.length} | GH:${statusBuckets.GH.length})`
    ];
    if (absentList.length > 0) {
      waLines.push(`• Rincian Tidak Hadir:`);
      absentList.forEach((ab, idx) => {
        waLines.push(`  ${idx + 1}. ${ab.name} (${ab.section}) — ${ab.statusLabel}`);
      });
    } else {
      waLines.push(`• Status Kehadiran: 100% Hadir (Nihil Absen)`);
    }
    waLines.push(
      ``,
      `*2. REALISASI PRODUKSI (${outType})*`,
      `• Aktual / Target : ${fmtNum(activeActualTotal)} / ${fmtNum(activeTargetTotal)} Pcs (${outputPct.toFixed(1)}%)`,
      `• Variance (Gap) : ${fmtGap(outputGap)} Pcs`,
      `• Total Downtime : ${fmtNum(totalDowntime)} menit (${dtStatus})`,
      `• Line Health Score : ${healthScore}/100 (${healthLabel})`
    );

    return {
      dateIso: state.dailyDate,
      dateLabel: formatIndoDate(state.dailyDate),
      y, m, d,
      outType,
      lineLabel,
      shiftLabel,
      health: {
        score: healthScore,
        grade: healthGrade,
        label: healthLabel,
        cls: healthClass,
        color: healthColor,
        weights: {
          output: Math.round(scoreOutput),
          attendance: Math.round(scoreAttendance),
          downtime: Math.round(scoreDowntime),
          noAlpa: Math.round(scoreNoAlpa)
        }
      },
      mvps,
      kpi: {
        activeTargetTotal,
        activeActualTotal,
        outputGap,
        outputPct,
        totalTargetCct,
        totalActualCct,
        totalTargetWos,
        totalActualWos,
        attendancePct,
        eligibleAttTotal,
        eligibleHadir,
        eligibleAbsent,
        eligibleAlpa,
        nsExcludedCount,
        totalMp,
        categoryCounts,
        totalDowntime,
        dtStatus,
        dtTone,
        lostHours,
        remainingCapPct
      },
      statusBuckets,
      absentList,
      stations,
      rosterRows,
      dailyRecapMonth,
      dailyRecapTotal: {
        cctTarget: monthSumCctTgt,
        cctActual: monthSumCctAct,
        cctGap: monthSumCctAct - monthSumCctTgt,
        cctPct: monthSumCctTgt > 0 ? (monthSumCctAct / monthSumCctTgt) * 100 : null,
        wosTarget: monthSumWosTgt,
        wosActual: monthSumWosAct,
        wosGap: monthSumWosAct - monthSumWosTgt,
        wosPct: monthSumWosTgt > 0 ? (monthSumWosAct / monthSumWosTgt) * 100 : null
      },
      waText: waLines.join('\n')
    };
  }

  /* =========================================================================
     COMPUTATION: WEEKLY SPREADSHEET REPORT
     ========================================================================= */
  function buildMonthWeeks(year, month) {
    const firstDay = new Date(year, month - 1, 1);
    const lastDay = new Date(year, month, 0);
    const weeks = [];
    let curMon = getMondayOfWeek(firstDay);
    let idx = 1;

    while (curMon <= lastDay && idx <= 6) {
      const curSun = addDays(curMon, 6);
      const clampStart = curMon < firstDay ? firstDay : curMon;
      const clampEnd = curSun > lastDay ? lastDay : curSun;
      weeks.push({
        weekLabel: `W${idx}`,
        monIso: toIso(curMon),
        startDate: clampStart,
        endDate: clampEnd,
        rangeText: `${pad2(clampStart.getDate())}–${pad2(clampEnd.getDate())} ${C.MONTH_SHORT[month - 1]}`
      });
      curMon = addDays(curMon, 7);
      idx++;
    }
    return weeks;
  }

  function computeSpreadsheetRows(ctx, dates, shiftFilter, catFilter, searchQuery, outType) {
    const q = String(searchQuery || '').trim().toLowerCase();
    const entries = ctx.getFilteredEntries(shiftFilter, catFilter, 'spreadsheet').filter(({ mp }) => {
      if (!q) return true;
      return `${mp.nik || ''} ${mp.name || ''} ${mp.section || ''} ${mp.category || ''}`.toLowerCase().includes(q);
    });

    const mpRows = [];
    const dayTotals = dates.map(() => ({
      target: 0,
      actual: 0,
      h: 0, s: 0, i: 0, a: 0, c: 0, gh: 0
    }));

    let lineTargetSum = 0;
    let lineActualSum = 0;
    let lineH = 0, lineS = 0, lineI = 0, lineA = 0, lineC = 0, lineGH = 0;
    let lineEligibleTargetDays = 0;
    let lineEligibleHadir = 0;
    let nsCount = 0;

    entries.forEach(({ line, isWC, mp }) => {
      if (mp.isNs) nsCount++;
      const dayCells = [];
      let rowTarget = 0;
      let rowActual = 0;
      let rH = 0, rS = 0, rI = 0, rA = 0, rC = 0, rGH = 0;
      let rTargetDays = 0;

      dates.forEach((dt, idx) => {
        const y = dt.getFullYear();
        const m = dt.getMonth() + 1;
        const d = dt.getDate();
        const snap = ctx.getMpDaySnapshot(line, mp, y, m, d, dt);

        const tgt = isWC ? 0 : (outType === 'WOS' ? snap.effTargetWos : snap.effTargetCct);
        const act = isWC ? 0 : (outType === 'WOS' ? snap.actualWos : snap.actualCct);
        const pct = tgt > 0 ? (act / tgt) * 100 : (act > 0 ? 100 : null);

        rowTarget += tgt;
        rowActual += act;
        dayTotals[idx].target += tgt;
        dayTotals[idx].actual += act;

        const st = snap.attCode;
        if (st === 'H') { rH++; rTargetDays++; dayTotals[idx].h++; }
        else if (st === 'S') { rS++; rTargetDays++; dayTotals[idx].s++; }
        else if (st === 'I') { rI++; rTargetDays++; dayTotals[idx].i++; }
        else if (st === 'A') { rA++; rTargetDays++; dayTotals[idx].a++; }
        else if (st === 'C') { rC++; rTargetDays++; dayTotals[idx].c++; }
        else if (st === 'GH') { rGH++; rTargetDays++; dayTotals[idx].gh++; }

        dayCells.push({
          iso: toIso(dt),
          label: `${pad2(d)} ${C.MONTH_SHORT[m - 1]}`,
          dayName: DAY_NAMES_SHORT[dt.getDay()],
          target: tgt,
          actual: act,
          pct,
          attCode: st,
          note: snap.note,
          isPresent: snap.isPresent
        });
      });

      lineTargetSum += rowTarget;
      lineActualSum += rowActual;
      lineH += rH; lineS += rS; lineI += rI; lineA += rA; lineC += rC; lineGH += rGH;
      if (!mp.isNs) {
        lineEligibleTargetDays += rTargetDays;
        lineEligibleHadir += rH;
      }

      const rowPct = rowTarget > 0 ? (rowActual / rowTarget) * 100 : (rowActual > 0 ? 100 : null);
      const attRate = rTargetDays > 0 ? (rH / rTargetDays) * 100 : null;

      mpRows.push({
        line,
        nik: mp.nik || '-',
        name: mp.name || '-',
        section: mp.section || '-',
        category: mp.category,
        shift: mp.shiftBucket,
        isNs: mp.isNs,
        days: dayCells,
        totalTarget: rowTarget,
        totalActual: rowActual,
        totalPct: rowPct,
        h: rH, s: rS, i: rI, a: rA, c: rC, gh: rGH,
        targetDays: rTargetDays,
        actualHadir: rH,
        attRate
      });
    });

    // Include Wire Collect per-shift CCT totals if applicable
    if (outType === 'CCT' && ctx.targetLines.includes('WIRE COLLECT') && catFilter !== 'Indirect') {
      dates.forEach((dt, idx) => {
        const wcVal = ctx.getWcShiftActualForDay(dt.getFullYear(), dt.getMonth() + 1, dt.getDate(), shiftFilter);
        dayTotals[idx].actual += wcVal;
        lineActualSum += wcVal;
      });
    }

    const lineTotalPct = lineTargetSum > 0 ? (lineActualSum / lineTargetSum) * 100 : (lineActualSum > 0 ? 100 : null);
    const lineAttRate = lineEligibleTargetDays > 0 ? (lineEligibleHadir / lineEligibleTargetDays) * 100 : null;

    // Auto-calculate sticky column widths from longest name & station
    let maxNameLen = 14;
    let maxSecLen = 12;
    mpRows.forEach(r => {
      const nl = (r.name || '').length + (r.isNs ? 4 : 0);
      const sl = (r.section || '').length;
      if (nl > maxNameLen) maxNameLen = nl;
      if (sl > maxSecLen) maxSecLen = sl;
    });
    const col1W = 44;
    const col2W = Math.min(250, Math.max(150, Math.round(maxNameLen * 7.2 + 24)));
    const col3W = Math.min(200, Math.max(115, Math.round(maxSecLen * 7.0 + 22)));

    return {
      mpRows,
      dayTotals,
      totals: {
        target: lineTargetSum,
        actual: lineActualSum,
        pct: lineTotalPct,
        h: lineH, s: lineS, i: lineI, a: lineA, c: lineC, gh: lineGH,
        eligibleTargetDays: lineEligibleTargetDays,
        eligibleHadir: lineEligibleHadir,
        attRate: lineAttRate,
        nsCount
      },
      stickyWidths: { col1W, col2W, col3W }
    };
  }

  function computeWeeklyReport(ctx, state) {
    const monDate = getMondayOfWeek(parseIso(state.weekAnchorIso) || new Date());
    const subMode = state.weeklySubMode || 'achievements'; // 'achievements' | 'attendance'
    const daySpan = subMode === 'attendance' ? 5 : 7; // Mon-Fri for attendance, Mon-Sun for achievements
    const dates = [];
    for (let i = 0; i < daySpan; i++) {
      dates.push(addDays(monDate, i));
    }

    const startDate = dates[0];
    const endDate = dates[dates.length - 1];
    const rangeLabel = `${pad2(startDate.getDate())} ${C.MONTH_SHORT[startDate.getMonth()]} ${startDate.getFullYear()} – ${pad2(endDate.getDate())} ${C.MONTH_SHORT[endDate.getMonth()]} ${endDate.getFullYear()}`;

    // Weekly Recap CCT vs WOS for W1..W5 of the anchor month (use Wednesday of the week to determine month cleanly)
    const midWeek = addDays(monDate, 2);
    const refY = midWeek.getFullYear();
    const refM = midWeek.getMonth() + 1;
    const weeksInMonth = buildMonthWeeks(refY, refM);
    const entries = ctx.getFilteredEntries(state.weeklyShift, state.weeklyCategory, 'spreadsheet');

    const weeklyRecap = weeksInMonth.map(w => {
      let cctT = 0, cctA = 0, wosT = 0, wosA = 0;
      const cur = new Date(w.startDate);
      while (cur <= w.endDate) {
        const cy = cur.getFullYear();
        const cm = cur.getMonth() + 1;
        const cd = cur.getDate();
        entries.forEach(({ line, isWC, mp }) => {
          if (isWC) return;
          const snap = ctx.getMpDaySnapshot(line, mp, cy, cm, cd, cur);
          cctT += snap.effTargetCct;
          cctA += snap.actualCct;
          wosT += snap.effTargetWos;
          wosA += snap.actualWos;
        });
        if (ctx.targetLines.includes('WIRE COLLECT') && state.weeklyCategory !== 'Indirect') {
          cctA += ctx.getWcShiftActualForDay(cy, cm, cd, state.weeklyShift);
        }
        cur.setDate(cur.getDate() + 1);
      }
      return {
        ...w,
        isActive: w.monIso === toIso(monDate),
        cctTarget: cctT,
        cctActual: cctA,
        cctGap: cctA - cctT,
        cctPct: cctT > 0 ? (cctA / cctT) * 100 : (cctA > 0 ? 100 : null),
        wosTarget: wosT,
        wosActual: wosA,
        wosGap: wosA - wosT,
        wosPct: wosT > 0 ? (wosA / wosT) * 100 : (wosA > 0 ? 100 : null)
      };
    });

    const sheet = computeSpreadsheetRows(
      ctx,
      dates,
      state.weeklyShift,
      state.weeklyCategory,
      state.weeklySearch,
      state.weeklyOutputType
    );

    return {
      monIso: toIso(monDate),
      rangeLabel,
      refMonthLabel: `${C.MONTH_LABELS[refM - 1]} ${refY}`,
      dates,
      subMode,
      weeklyRecap,
      sheet
    };
  }

  /* =========================================================================
     COMPUTATION: MONTHLY & YEARLY REPORT
     ========================================================================= */
  function computeMonthlyReport(ctx, state) {
    const y = Number(state.monthlyYear) || new Date().getFullYear();
    const m = Number(state.monthlyMonth) || (new Date().getMonth() + 1);
    const daysInMonth = new Date(y, m, 0).getDate();
    const dates = [];
    for (let d = 1; d <= daysInMonth; d++) {
      dates.push(new Date(y, m - 1, d));
    }

    const entries = ctx.getFilteredEntries(state.monthlyShift, state.monthlyCategory, 'spreadsheet');
    const yearlyRecap = [];
    let yrCctT = 0, yrCctA = 0, yrWosT = 0, yrWosA = 0;

    for (let mo = 1; mo <= 12; mo++) {
      const mDays = new Date(y, mo, 0).getDate();
      let cctT = 0, cctA = 0, wosT = 0, wosA = 0;

      // Fast skip check if month has zero stored data when yearly hasn't been loaded
      let hasStoredAny = false;
      for (const line of ctx.targetLines) {
        const ach = ctx.getAchStore(line, y, mo);
        const att = ctx.getAttStore(line, y, mo);
        if (Object.keys(ach.OUTPUT || {}).length > 0 || Object.keys(ach.WOS || {}).length > 0 || Object.keys(att || {}).length > 0) {
          hasStoredAny = true;
          break;
        }
      }

      if (hasStoredAny) {
        for (let d = 1; d <= mDays; d++) {
          const dayDt = new Date(y, mo - 1, d);
          entries.forEach(({ line, isWC, mp }) => {
            if (isWC) return;
            const snap = ctx.getMpDaySnapshot(line, mp, y, mo, d, dayDt);
            cctT += snap.effTargetCct;
            cctA += snap.actualCct;
            wosT += snap.effTargetWos;
            wosA += snap.actualWos;
          });
          if (ctx.targetLines.includes('WIRE COLLECT') && state.monthlyCategory !== 'Indirect') {
            cctA += ctx.getWcShiftActualForDay(y, mo, d, state.monthlyShift);
          }
        }
      }

      yrCctT += cctT; yrCctA += cctA;
      yrWosT += wosT; yrWosA += wosA;

      yearlyRecap.push({
        month: mo,
        label: C.MONTH_LABELS[mo - 1],
        shortLabel: C.MONTH_SHORT[mo - 1],
        isActive: mo === m,
        hasData: hasStoredAny,
        cctTarget: cctT,
        cctActual: cctA,
        cctGap: cctA - cctT,
        cctPct: cctT > 0 ? (cctA / cctT) * 100 : (cctA > 0 ? 100 : null),
        wosTarget: wosT,
        wosActual: wosA,
        wosGap: wosA - wosT,
        wosPct: wosT > 0 ? (wosA / wosT) * 100 : (wosA > 0 ? 100 : null)
      });
    }

    const sheet = computeSpreadsheetRows(
      ctx,
      dates,
      state.monthlyShift,
      state.monthlyCategory,
      state.monthlySearch,
      state.monthlyOutputType
    );

    return {
      y,
      m,
      monthLabel: `${C.MONTH_LABELS[m - 1]} ${y}`,
      dates,
      subMode: state.monthlySubMode || 'achievements',
      yearlyRecap,
      yearlyTotal: {
        cctTarget: yrCctT,
        cctActual: yrCctA,
        cctGap: yrCctA - yrCctT,
        cctPct: yrCctT > 0 ? (yrCctA / yrCctT) * 100 : null,
        wosTarget: yrWosT,
        wosActual: yrWosA,
        wosGap: yrWosA - yrWosT,
        wosPct: yrWosT > 0 ? (yrWosA / yrWosT) * 100 : null
      },
      sheet
    };
  }

  /* =========================================================================
     CLIENT-SIDE EXCEL (.XLSX) EXPORTER VIA EXCELJS
     ========================================================================= */
  let excelJsPromise = null;
  function ensureExcelJs() {
    if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
    if (excelJsPromise) return excelJsPromise;
    excelJsPromise = new Promise((resolve, reject) => {
      const script = document.createElement('script');
      script.src = C.appUrl('assets/js/exceljs.min.js');
      script.async = true;
      script.onload = () => {
        if (window.ExcelJS) resolve(window.ExcelJS);
        else reject(new Error('ExcelJS gagal diinisialisasi.'));
      };
      script.onerror = () => reject(new Error('Gagal memuat library ExcelJS.'));
      document.head.appendChild(script);
    });
    return excelJsPromise;
  }

  function styleHeaderRow(row) {
    row.font = { bold: true, color: { argb: 'FFFFFFFF' }, size: 10 };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    row.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
    row.height = 24;
  }

  function styleTotalRow(row) {
    row.font = { bold: true, color: { argb: 'FF0F172A' }, size: 10 };
    row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
    row.height = 22;
  }

  function applyPctCellStyle(cell, pct) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return;
    cell.numFmt = '0.0"%"';
    cell.alignment = { horizontal: 'center', vertical: 'middle' };
    if (pct >= 100) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
      cell.font = { bold: true, color: { argb: 'FF15803D' }, size: 10 };
    } else if (pct >= 85) {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      cell.font = { bold: true, color: { argb: 'FFB45309' }, size: 10 };
    } else {
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEE2E2' } };
      cell.font = { bold: true, color: { argb: 'FFB91C1C' }, size: 10 };
    }
  }

  async function saveWorkbookXlsx(wb, filename) {
    const buffer = await wb.xlsx.writeBuffer();
    const blob = new Blob([buffer], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    C.downloadBlob(blob, filename);
  }

  async function exportDailyExcel(report, triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const ExcelJS = await ensureExcelJs();
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Report Center';
      wb.created = new Date();

      const ws = wb.addWorksheet('Daily Report', { views: [{ state: 'frozen', ySplit: 6 }] });
      ws.addRow([`DAILY PRODUCTION & MANPOWER REPORT — ${report.lineLabel}`]).font = { bold: true, size: 14, color: { argb: 'FF0F172A' } };
      ws.addRow([`Tanggal: ${report.dateLabel}`, '', `Shift: ${report.shiftLabel}`, '', `Output Mode: ${report.outType}`]);
      ws.addRow([`Line Health Score: ${report.health.score}/100 (${report.health.label})`, '', `Kehadiran: ${report.kpi.attendancePct.toFixed(1)}% (${report.kpi.eligibleHadir}/${report.kpi.eligibleAttTotal}, ${report.kpi.nsExcludedCount} NS dikecualikan)`, '', `Downtime: ${report.kpi.totalDowntime} mnt`]);
      ws.addRow([]);
      ws.addRow([]);

      const head = ws.addRow(['No', 'NIK', 'Nama Manpower', 'Kategori', 'Shift', 'Stasiun / Proses', 'Masa Kerja', 'Target 100%', 'Target Tenure', `Aktual (${report.outType})`, 'Pencapaian %', 'Downtime (Mnt)', 'Status Hadir']);
      styleHeaderRow(head);

      report.rosterRows.forEach((r, idx) => {
        const row = ws.addRow([
          idx + 1,
          r.nik,
          r.isNs ? `${r.name} (NS)` : r.name,
          r.category,
          r.shift,
          r.section,
          r.tenure ? r.tenure.bucketLabel : '-',
          r.activeBase,
          r.activeTarget,
          r.activeActual,
          r.activePct !== null ? Number(r.activePct.toFixed(1)) : '-',
          r.downtime,
          r.attCode
        ]);
        [8, 9, 10, 12].forEach(ci => { row.getCell(ci).numFmt = '#,##0'; });
        applyPctCellStyle(row.getCell(11), r.activePct);
      });

      const totRow = ws.addRow([
        '', '', 'TOTAL LINE', '', '', `${report.kpi.totalMp} MP`, '',
        '',
        report.kpi.activeTargetTotal,
        report.kpi.activeActualTotal,
        Number(report.kpi.outputPct.toFixed(1)),
        report.kpi.totalDowntime,
        `${report.kpi.attendancePct.toFixed(1)}%`
      ]);
      styleTotalRow(totRow);
      [9, 10, 12].forEach(ci => { totRow.getCell(ci).numFmt = '#,##0'; });
      applyPctCellStyle(totRow.getCell(11), report.kpi.outputPct);

      ws.columns = [
        { width: 6 }, { width: 14 }, { width: 28 }, { width: 13 }, { width: 12 },
        { width: 22 }, { width: 16 }, { width: 13 }, { width: 14 }, { width: 14 },
        { width: 14 }, { width: 14 }, { width: 14 }
      ];

      const slug = report.lineLabel.replace(/[^a-zA-Z0-9]+/g, '_');
      await saveWorkbookXlsx(wb, `Daily_Report_${slug}_${report.dateIso}_${report.outType}.xlsx`);
      C.showToast('File Excel Daily Report (.xlsx) berhasil diunduh.');
    } catch (err) {
      C.showToast((err && err.message) || 'Gagal mengekspor Excel.');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  async function exportSpreadsheetExcel(modeName, periodLabel, fileSlug, subMode, outType, shiftLabel, catLabel, dates, sheetData, triggerBtn) {
    if (triggerBtn) triggerBtn.disabled = true;
    try {
      const ExcelJS = await ensureExcelJs();
      const wb = new ExcelJS.Workbook();
      wb.creator = 'Report Center';
      wb.created = new Date();

      const wsName = subMode === 'attendance' ? `${modeName} Absensi` : `${modeName} Achievements`;
      const ws = wb.addWorksheet(wsName.slice(0, 31), { views: [{ state: 'frozen', xSplit: 3, ySplit: 6 }] });

      ws.addRow([`REPORT ${subMode === 'attendance' ? 'ABSENSI PER MP' : `ACHIEVEMENTS (${outType})`} — ${modeName.toUpperCase()}`]).font = { bold: true, size: 13 };
      ws.addRow([`Periode: ${periodLabel}`, '', `Shift: ${shiftLabel}`, '', `Kategori: ${catLabel}`]);
      ws.addRow([subMode === 'attendance' ? `Catatan: ${sheetData.totals.nsCount} MP Non-Shift (NS) dikecualikan dari kalkulasi % kehadiran lini.` : `Tipe Output: ${outType}`]);
      ws.addRow([]);

      if (subMode === 'attendance') {
        const head = ws.addRow([
          'No', 'Nama Manpower', 'Stasiun / Proses',
          ...dates.map(d => `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}`),
          'H', 'S', 'I', 'A', 'C', 'GH', 'Target Hari', 'Actual Hadir', 'Rate Kehadiran (%)'
        ]);
        styleHeaderRow(head);
        ws.views = [{ state: 'frozen', xSplit: 3, ySplit: 5 }];

        sheetData.mpRows.forEach((r, idx) => {
          const row = ws.addRow([
            idx + 1,
            r.isNs ? `${r.name} (NS)` : r.name,
            r.section,
            ...r.days.map(d => d.attCode || '-'),
            r.h, r.s, r.i, r.a, r.c, r.gh, r.targetDays, r.actualHadir,
            r.attRate !== null ? Number(r.attRate.toFixed(1)) : '-'
          ]);
          const rateCell = row.getCell(row.cellCount);
          if (r.attRate !== null) rateCell.numFmt = '0.0"%"';
        });

        const tot = sheetData.totals;
        const totRow = ws.addRow([
          '', 'TOTAL LINE (NS dikecualikan dari %)', `${sheetData.mpRows.length} MP`,
          ...dates.map(() => ''),
          tot.h, tot.s, tot.i, tot.a, tot.c, tot.gh,
          tot.eligibleTargetDays,
          tot.eligibleHadir,
          tot.attRate !== null ? Number(tot.attRate.toFixed(1)) : '-'
        ]);
        styleTotalRow(totRow);
        if (tot.attRate !== null) totRow.getCell(totRow.cellCount).numFmt = '0.0"%"';

        ws.getColumn(1).width = 6;
        ws.getColumn(2).width = 28;
        ws.getColumn(3).width = 20;
        for (let c = 4; c < 4 + dates.length; c++) ws.getColumn(c).width = 7;
        for (let c = 4 + dates.length; c <= 4 + dates.length + 8; c++) ws.getColumn(c).width = 11;
      } else {
        const topRow = ['No', 'Nama Manpower', 'Stasiun / Proses'];
        const subRow = ['', '', ''];
        dates.forEach(d => {
          const lbl = `${pad2(d.getDate())} ${C.MONTH_SHORT[d.getMonth()]} (${DAY_NAMES_SHORT[d.getDay()]})`;
          topRow.push(lbl, '', '');
          subRow.push('Target', 'Actual', '%');
        });
        topRow.push(`Total ${modeName}`, '', '');
        subRow.push('Target', 'Actual', '%');

        const r5 = ws.addRow(topRow);
        const r6 = ws.addRow(subRow);
        styleHeaderRow(r5);
        styleHeaderRow(r6);
        r6.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF334155' } };

        ws.mergeCells(5, 1, 6, 1);
        ws.mergeCells(5, 2, 6, 2);
        ws.mergeCells(5, 3, 6, 3);
        let colPtr = 4;
        for (let i = 0; i <= dates.length; i++) {
          ws.mergeCells(5, colPtr, 5, colPtr + 2);
          colPtr += 3;
        }

        sheetData.mpRows.forEach((r, idx) => {
          const vals = [idx + 1, r.isNs ? `${r.name} (NS)` : r.name, r.section];
          r.days.forEach(dc => {
            vals.push(dc.target, dc.actual, dc.pct !== null ? Number(dc.pct.toFixed(1)) : '-');
          });
          vals.push(r.totalTarget, r.totalActual, r.totalPct !== null ? Number(r.totalPct.toFixed(1)) : '-');
          const row = ws.addRow(vals);
          let c = 4;
          r.days.forEach(dc => {
            row.getCell(c).numFmt = '#,##0';
            row.getCell(c + 1).numFmt = '#,##0';
            applyPctCellStyle(row.getCell(c + 2), dc.pct);
            c += 3;
          });
          row.getCell(c).numFmt = '#,##0';
          row.getCell(c + 1).numFmt = '#,##0';
          applyPctCellStyle(row.getCell(c + 2), r.totalPct);
        });

        const totVals = ['', 'TOTAL LINE', `${sheetData.mpRows.length} MP`];
        sheetData.dayTotals.forEach(dt => {
          const p = dt.target > 0 ? (dt.actual / dt.target) * 100 : null;
          totVals.push(dt.target, dt.actual, p !== null ? Number(p.toFixed(1)) : '-');
        });
        const t = sheetData.totals;
        totVals.push(t.target, t.actual, t.pct !== null ? Number(t.pct.toFixed(1)) : '-');
        const totRow = ws.addRow(totVals);
        styleTotalRow(totRow);
        let tc = 4;
        sheetData.dayTotals.forEach(dt => {
          const p = dt.target > 0 ? (dt.actual / dt.target) * 100 : null;
          totRow.getCell(tc).numFmt = '#,##0';
          totRow.getCell(tc + 1).numFmt = '#,##0';
          applyPctCellStyle(totRow.getCell(tc + 2), p);
          tc += 3;
        });
        totRow.getCell(tc).numFmt = '#,##0';
        totRow.getCell(tc + 1).numFmt = '#,##0';
        applyPctCellStyle(totRow.getCell(tc + 2), t.pct);

        ws.getColumn(1).width = 6;
        ws.getColumn(2).width = 28;
        ws.getColumn(3).width = 20;
        for (let ci = 4; ci <= totVals.length; ci++) {
          ws.getColumn(ci).width = (ci - 4) % 3 === 2 ? 9 : 11;
        }
      }

      await saveWorkbookXlsx(wb, `${fileSlug}.xlsx`);
      C.showToast(`File Excel ${modeName} (.xlsx) berhasil diunduh.`);
    } catch (err) {
      C.showToast((err && err.message) || 'Gagal mengekspor Excel.');
    } finally {
      if (triggerBtn) triggerBtn.disabled = false;
    }
  }

  /* =========================================================================
     INTERACTIVE FLOATING HOVER CARD (STATUS CARDS & ATTENDANCE CELLS)
     ========================================================================= */
  let activeHoverEl = null;
  let hoverHideTimer = null;

  function hideHoverCard(immediate) {
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    const doRemove = () => {
      if (activeHoverEl) {
        activeHoverEl.remove();
        activeHoverEl = null;
      }
    };
    if (immediate) doRemove();
    else hoverHideTimer = setTimeout(doRemove, 140);
  }

  function showHoverCard(anchorEl, htmlContent) {
    if (hoverHideTimer) {
      clearTimeout(hoverHideTimer);
      hoverHideTimer = null;
    }
    if (!activeHoverEl) {
      activeHoverEl = document.createElement('div');
      activeHoverEl.className = 'rc-hover-card';
      activeHoverEl.addEventListener('mouseenter', () => {
        if (hoverHideTimer) { clearTimeout(hoverHideTimer); hoverHideTimer = null; }
      });
      activeHoverEl.addEventListener('mouseleave', () => hideHoverCard(false));
      document.body.appendChild(activeHoverEl);
    }
    activeHoverEl.innerHTML = htmlContent;

    const rect = anchorEl.getBoundingClientRect();
    const cardW = 310;
    const cardH = Math.min(300, activeHoverEl.offsetHeight || 180);
    let left = rect.left + rect.width / 2 - cardW / 2;
    let top = rect.bottom + 8;
    if (left < 12) left = 12;
    if (left + cardW > window.innerWidth - 12) left = window.innerWidth - cardW - 12;
    if (top + cardH > window.innerHeight - 12) {
      top = Math.max(12, rect.top - cardH - 8);
    }
    activeHoverEl.style.left = `${Math.round(left)}px`;
    activeHoverEl.style.top = `${Math.round(top)}px`;
  }

  /* =========================================================================
     WORKSPACE MOUNT: REPORT CENTER (MODAL OR STANDALONE PAGE)
     ========================================================================= */
  function createResumeWorkspace(rootEl, options) {
    const opts = options || {};
    const isModal = Boolean(opts.isModal);
    const lockedLine = opts.lockedLine ? (C.canonicalLineName(opts.lockedLine) || opts.lockedLine) : null;
    const initialLine = lockedLine || (C.ALL_LINES && C.ALL_LINES[0]) || 'ACCESSORIES';
    const bestDateIso = findBestDefaultDateForLine(initialLine);
    const bestDt = parseIso(bestDateIso) || new Date();

    const state = {
      activeTab: 'daily', // 'daily' | 'weekly' | 'monthly'
      line: initialLine,

      // Daily state
      dailyDate: bestDateIso,
      dailyOutputType: 'CCT', // 'CCT' | 'WOS'
      dailyShift: 'ALL',
      dailyCategory: 'ALL',
      dailyStationFilter: '',
      dailyRosterSearch: '',
      dailyQuickFilter: 'ALL', // ALL | GTE100 | MID | LOW | HADIR | ABSEN | DT

      // Weekly state
      weeklySubMode: 'achievements', // 'achievements' | 'attendance'
      weekAnchorIso: toIso(getMondayOfWeek(bestDt)),
      weeklyOutputType: 'CCT',
      weeklyCategory: 'ALL',
      weeklyShift: 'ALL', // ALL | A_NS | B_NS | NS
      weeklySearch: '',
      weeklyHideDetail: false,

      // Monthly state
      monthlySubMode: 'achievements', // 'achievements' | 'attendance'
      monthlyYear: bestDt.getFullYear(),
      monthlyMonth: bestDt.getMonth() + 1,
      monthlyOutputType: 'CCT',
      monthlyCategory: 'ALL',
      monthlyShift: 'ALL',
      monthlySearch: '',
      monthlyHideDetail: false,
      yearlyLoadedYears: new Set(),

      // Loading banner
      loadingText: '',
      loadingPct: 0
    };

    const fetchedMonthKeys = new Set();
    let lastDailyReport = null;
    let lastWeeklyReport = null;
    let lastMonthlyReport = null;
    let destroyed = false;

    const showHomeBtn = !isModal && !C.isInIframe();

    rootEl.innerHTML = `
      <div class="rc-shell">
        <header class="rc-topbar">
          <div class="rc-brand-zone">
            <h1 class="rc-brand-title">${lockedLine ? `Report Center — Line ${C.escapeHtml(lockedLine)}` : 'Report Center'}</h1>
            ${!lockedLine ? `
              <select id="rcLineSelect" class="rc-line-select" aria-label="Pilih Lini Produksi">
                <option value="ALL">Semua Line (${(C.ALL_LINES || []).length})</option>
                ${(C.ALL_LINES || []).map(l => `<option value="${C.escapeHtml(l)}" ${l === state.line ? 'selected' : ''}>Line ${C.escapeHtml(l)}</option>`).join('')}
              </select>
            ` : ''}
          </div>

          <nav class="rc-main-tabs" role="tablist" aria-label="Navigasi Modul Laporan">
            <button type="button" class="rc-main-tab active" data-tab="daily" role="tab">Daily Report</button>
            <button type="button" class="rc-main-tab" data-tab="weekly" role="tab">Weekly Report</button>
            <button type="button" class="rc-main-tab" data-tab="monthly" role="tab">Monthly Report</button>
          </nav>

          <div class="rc-topbar-actions">
            ${isModal
              ? `<button type="button" class="rc-btn" id="rcBtnClose" aria-label="Tutup Report Center">Tutup</button>`
              : (showHomeBtn ? `<a href="${C.appUrl('index.html')}" class="rc-btn">Portal Utama</a>` : '')
            }
          </div>
        </header>

        <section class="rc-toolbar" id="rcToolbar"></section>

        <div class="rc-body custom-scroll" id="rcScrollBody">
          <div class="rc-content" id="rcContent"></div>
        </div>
      </div>
    `;

    const q = (sel) => rootEl.querySelector(sel);

    function setLoading(text, pct) {
      state.loadingText = text || '';
      state.loadingPct = pct || 0;
      const bar = q('#rcLoadingBanner');
      if (bar) {
        bar.classList.toggle('hidden', !state.loadingText);
        const tEl = bar.querySelector('.rc-loading-text');
        const fEl = bar.querySelector('.rc-progress-fill');
        if (tEl) tEl.textContent = state.loadingText;
        if (fEl) fEl.style.width = `${Math.min(100, Math.max(0, state.loadingPct))}%`;
      }
    }

    async function fetchLineMonthFromCloud(lineSel, year, month, forceRefresh) {
      const targetLines = lineSel === 'ALL' ? (C.ALL_LINES || []).slice() : [C.canonicalLineName(lineSel) || lineSel];
      const results = [];
      for (let i = 0; i < targetLines.length; i++) {
        const ln = targetLines[i];
        const mk = `${ln}|${year}|${month}`;
        if (!forceRefresh && fetchedMonthKeys.has(mk)) continue;
        // Skip fetch if cache already has data and not forcing
        if (!forceRefresh) {
          const att = C.loadMonthStore('attendance', ln, year, month, () => ({}));
          const ach = C.loadMonthStore('achievements', ln, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
          const hasLocal = Object.keys(att || {}).length > 0 || Object.keys(ach.OUTPUT || {}).length > 0;
          if (hasLocal) {
            fetchedMonthKeys.add(mk);
            continue;
          }
        }
        try {
          const res = await C.forceRefreshLineFromGsheets(ln, year, month, {
            module: 'both',
            includeMaster: forceRefresh && i === 0
          });
          fetchedMonthKeys.add(mk);
          results.push(res);
        } catch (_err) {
          // keep local fallback silently
        }
      }
      return results;
    }

    async function handleSyncCloud(btnEl) {
      if (btnEl) {
        btnEl.disabled = true;
        btnEl.classList.add('is-spinning');
      }
      try {
        let y, m;
        if (state.activeTab === 'daily') {
          const dt = parseIso(state.dailyDate) || new Date();
          y = dt.getFullYear(); m = dt.getMonth() + 1;
        } else if (state.activeTab === 'weekly') {
          const dt = parseIso(state.weekAnchorIso) || new Date();
          y = dt.getFullYear(); m = dt.getMonth() + 1;
        } else {
          y = state.monthlyYear; m = state.monthlyMonth;
        }
        setLoading(`Menarik data terbaru ${C.MONTH_LABELS[m - 1]} ${y} dari Supabase...`, 45);
        await fetchLineMonthFromCloud(state.line, y, m, true);
        setLoading('', 0);
        renderAll();
        C.showToast(`Sync Cloud selesai (${C.MONTH_LABELS[m - 1]} ${y}).`);
      } catch (err) {
        setLoading('', 0);
        C.showToast((err && err.message) || 'Gagal melakukan Sync Cloud.');
      } finally {
        if (btnEl) {
          btnEl.disabled = false;
          btnEl.classList.remove('is-spinning');
        }
      }
    }

    async function handleLoadFullYear() {
      const y = Number(state.monthlyYear) || new Date().getFullYear();
      const now = new Date();
      const maxMonth = y === now.getFullYear() ? (now.getMonth() + 1) : 12;
      const btn = q('#rcBtnLoadYear');
      if (btn) btn.disabled = true;
      try {
        for (let mo = 1; mo <= maxMonth; mo++) {
          if (destroyed) return;
          const pct = Math.round((mo / maxMonth) * 100);
          setLoading(`Memuat data tahun ${y}: ${C.MONTH_LABELS[mo - 1]} (${mo}/${maxMonth})...`, pct);
          await fetchLineMonthFromCloud(state.line, y, mo, false);
        }
        state.yearlyLoadedYears.add(`${state.line}|${y}`);
        setLoading('', 0);
        renderAll();
        C.showToast(`Data rekap tahun berjalan ${y} (Jan–${C.MONTH_SHORT[maxMonth - 1]}) selesai dimuat.`);
      } finally {
        if (btn) btn.disabled = false;
      }
    }

    /* -----------------------------------------------------------------------
       MODAL DETAIL PROFIL OPERATOR
       ----------------------------------------------------------------------- */
    function openOperatorDetailModal(row) {
      if (!row) return;
      hideHoverCard(true);
      const existing = document.getElementById('rcOperatorDetailModal');
      if (existing) existing.remove();

      const backdrop = document.createElement('div');
      backdrop.id = 'rcOperatorDetailModal';
      backdrop.className = 'rc-submodal-backdrop';
      const stMeta = STATUS_META[row.attCode] || { label: row.attCode || '-', color: '#475569' };
      const cctPctStr = row.cctPct !== null ? `${row.cctPct.toFixed(1)}%` : '-';
      const wosPctStr = row.wosPct !== null ? `${row.wosPct.toFixed(1)}%` : '-';
      const cctGap = row.actualCct - row.effTargetCct;
      const wosGap = row.actualWos - row.effTargetWos;

      backdrop.innerHTML = `
        <div class="rc-submodal-card">
          <div class="rc-submodal-head">
            <div>
              <h3 class="rc-panel-title">${C.escapeHtml(row.name)}${row.isNs ? ' <span class="rc-ns-mark">NS</span>' : ''}</h3>
              <p class="rc-panel-meta">${C.escapeHtml(row.nik)} · ${C.escapeHtml(row.category)} · ${C.escapeHtml(row.section)} · ${C.escapeHtml(row.shift)}</p>
            </div>
            <button type="button" class="rc-btn rc-btn-sm" id="rcCloseOpDetail">Tutup</button>
          </div>
          <div class="rc-submodal-body custom-scroll">
            <div class="rc-detail-grid">
              <div class="rc-detail-kv">
                <div class="rc-detail-k">Masa Kerja (Tenure)</div>
                <div class="rc-detail-v">${C.escapeHtml(row.tenure ? row.tenure.formatted : '-')}</div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;">Bracket: ${C.escapeHtml(row.tenure ? row.tenure.bucketLabel : '-')}</div>
              </div>
              <div class="rc-detail-kv">
                <div class="rc-detail-k">Rasio Standar SOP (Target Tenure)</div>
                <div class="rc-detail-v mono">${row.category === 'Indirect' ? 'Indirect (Non-Target)' : `${row.ratioPct}%`}</div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;">Join Date: ${C.escapeHtml(row.joinDate || 'Belum tercatat')}</div>
              </div>
              <div class="rc-detail-kv">
                <div class="rc-detail-k">Status Presensi</div>
                <div class="rc-detail-v" style="color:${stMeta.color};">${C.escapeHtml(stMeta.label)}</div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;">${C.escapeHtml(row.note || '-')}</div>
              </div>
              <div class="rc-detail-kv">
                <div class="rc-detail-k">Downtime Tercatat</div>
                <div class="rc-detail-v mono" style="color:${row.downtime > 0 ? '#b45309' : '#0f172a'};">${fmtNum(row.downtime)} menit</div>
                <div style="font-size:11px;color:#64748b;margin-top:2px;">${(row.downtime / 60).toFixed(2)} jam kehilangan waktu</div>
              </div>
            </div>

            <div class="rc-panel">
              <div class="rc-panel-head" style="padding:10px 14px;">
                <h4 class="rc-panel-title" style="font-size:12.5px;">Perbandingan Target 100% vs Target Tenure vs Aktual</h4>
              </div>
              <table class="rc-table">
                <thead>
                  <tr>
                    <th>Tipe Output</th>
                    <th class="rc-num">Target 100%</th>
                    <th class="rc-num">Target Tenure</th>
                    <th class="rc-num">Aktual</th>
                    <th class="rc-num">Gap</th>
                    <th class="rc-center">Pencapaian</th>
                  </tr>
                </thead>
                <tbody>
                  <tr>
                    <td><strong>CCT (Output)</strong></td>
                    <td class="rc-num">${fmtNum(row.baseCct)}</td>
                    <td class="rc-num">${fmtNum(row.effTargetCct)}</td>
                    <td class="rc-num"><strong>${fmtNum(row.actualCct)}</strong></td>
                    <td class="rc-num" style="color:${cctGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(cctGap)}</td>
                    <td class="rc-center"><span class="rc-cell-pct ${getPctBadgeClass(row.cctPct)}">${cctPctStr}</span></td>
                  </tr>
                  <tr>
                    <td><strong>WOS</strong></td>
                    <td class="rc-num">${fmtNum(row.baseWos)}</td>
                    <td class="rc-num">${fmtNum(row.effTargetWos)}</td>
                    <td class="rc-num"><strong>${fmtNum(row.actualWos)}</strong></td>
                    <td class="rc-num" style="color:${wosGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(wosGap)}</td>
                    <td class="rc-center"><span class="rc-cell-pct ${getPctBadgeClass(row.wosPct)}">${wosPctStr}</span></td>
                  </tr>
                </tbody>
              </table>
            </div>
          </div>
          <div class="rc-submodal-foot">
            <button type="button" class="rc-btn rc-btn-primary" id="rcOkOpDetail">Selesai</button>
          </div>
        </div>
      `;

      const close = () => backdrop.remove();
      backdrop.addEventListener('click', (e) => { if (e.target === backdrop) close(); });
      backdrop.querySelector('#rcCloseOpDetail').addEventListener('click', close);
      backdrop.querySelector('#rcOkOpDetail').addEventListener('click', close);
      document.body.appendChild(backdrop);
    }

    /* -----------------------------------------------------------------------
       RENDER TOOLBAR PER ACTIVE TAB
       ----------------------------------------------------------------------- */
    function renderToolbar() {
      const tb = q('#rcToolbar');
      if (!tb) return;

      if (state.activeTab === 'daily') {
        tb.innerHTML = `
          <div class="rc-toolbar-group">
            <button type="button" class="rc-btn rc-btn-sm" id="rcDailyPrev" title="Hari Sebelumnya">‹</button>
            <input type="date" id="rcDailyDateInput" class="rc-input" value="${state.dailyDate}" aria-label="Pilih Tanggal Harian">
            <button type="button" class="rc-btn rc-btn-sm" id="rcDailyNext" title="Hari Berikutnya">›</button>
            <button type="button" class="rc-btn rc-btn-sm" id="rcDailyYesterday">Kemarin</button>
            <button type="button" class="rc-btn rc-btn-sm" id="rcDailyToday">Hari Ini</button>
            <span class="rc-date-label">${C.escapeHtml(formatIndoDate(state.dailyDate))}</span>
          </div>
          <div class="rc-toolbar-group">
            <div class="rc-seg" role="group" aria-label="Mode Output">
              <button type="button" class="rc-seg-btn ${state.dailyOutputType === 'CCT' ? 'active' : ''}" data-daily-out="CCT">CCT</button>
              <button type="button" class="rc-seg-btn ${state.dailyOutputType === 'WOS' ? 'active' : ''}" data-daily-out="WOS">WOS</button>
            </div>
            <select id="rcDailyShift" class="rc-select" aria-label="Filter Shift">
              <option value="ALL" ${state.dailyShift === 'ALL' ? 'selected' : ''}>Semua Shift</option>
              <option value="Shift A" ${state.dailyShift === 'Shift A' ? 'selected' : ''}>Shift A</option>
              <option value="Shift B" ${state.dailyShift === 'Shift B' ? 'selected' : ''}>Shift B</option>
              <option value="Non-shift" ${state.dailyShift === 'Non-shift' ? 'selected' : ''}>Non-Shift (NS)</option>
            </select>
            <select id="rcDailyCategory" class="rc-select" aria-label="Filter Kategori">
              <option value="ALL" ${state.dailyCategory === 'ALL' ? 'selected' : ''}>Semua Kategori</option>
              <option value="Direct" ${state.dailyCategory === 'Direct' ? 'selected' : ''}>Direct</option>
              <option value="Supporting" ${state.dailyCategory === 'Supporting' ? 'selected' : ''}>Supporting</option>
              <option value="Indirect" ${state.dailyCategory === 'Indirect' ? 'selected' : ''}>Indirect</option>
            </select>
            <button type="button" class="rc-btn rc-btn-sm" id="rcBtnSyncCloud" title="Tarik ulang data terbaru dari Supabase">
              ${C.ICONS.refresh}<span>Sync Cloud</span>
            </button>
            <button type="button" class="rc-btn rc-btn-sm rc-btn-emerald" id="rcBtnExportDailyXlsx">
              ${C.ICONS.excel}<span>Export Excel</span>
            </button>
          </div>
        `;

        tb.querySelector('#rcDailyPrev').addEventListener('click', () => {
          const dt = parseIso(state.dailyDate) || new Date();
          state.dailyDate = toIso(addDays(dt, -1));
          state.dailyStationFilter = '';
          renderAll();
        });
        tb.querySelector('#rcDailyNext').addEventListener('click', () => {
          const dt = parseIso(state.dailyDate) || new Date();
          state.dailyDate = toIso(addDays(dt, 1));
          state.dailyStationFilter = '';
          renderAll();
        });
        tb.querySelector('#rcDailyYesterday').addEventListener('click', () => {
          state.dailyDate = toIso(addDays(new Date(), -1));
          state.dailyStationFilter = '';
          renderAll();
        });
        tb.querySelector('#rcDailyToday').addEventListener('click', () => {
          state.dailyDate = toIso(new Date());
          state.dailyStationFilter = '';
          renderAll();
        });
        tb.querySelector('#rcDailyDateInput').addEventListener('change', async (e) => {
          if (!e.target.value) return;
          state.dailyDate = e.target.value;
          state.dailyStationFilter = '';
          const dt = parseIso(state.dailyDate);
          if (dt) await fetchLineMonthFromCloud(state.line, dt.getFullYear(), dt.getMonth() + 1, false);
          renderAll();
        });
        tb.querySelectorAll('[data-daily-out]').forEach(btn => {
          btn.addEventListener('click', () => {
            state.dailyOutputType = btn.dataset.dailyOut;
            renderAll();
          });
        });
        tb.querySelector('#rcDailyShift').addEventListener('change', (e) => {
          state.dailyShift = e.target.value;
          renderAll();
        });
        tb.querySelector('#rcDailyCategory').addEventListener('change', (e) => {
          state.dailyCategory = e.target.value;
          renderAll();
        });
        tb.querySelector('#rcBtnSyncCloud').addEventListener('click', (e) => handleSyncCloud(e.currentTarget));
        tb.querySelector('#rcBtnExportDailyXlsx').addEventListener('click', (e) => {
          if (lastDailyReport) exportDailyExcel(lastDailyReport, e.currentTarget);
        });
        return;
      }

      if (state.activeTab === 'weekly') {
        const mon = getMondayOfWeek(parseIso(state.weekAnchorIso) || new Date());
        const end = addDays(mon, state.weeklySubMode === 'attendance' ? 4 : 6);
        const rangeTxt = `${pad2(mon.getDate())} ${C.MONTH_SHORT[mon.getMonth()]} – ${pad2(end.getDate())} ${C.MONTH_SHORT[end.getMonth()]} ${end.getFullYear()}`;

        tb.innerHTML = `
          <div class="rc-toolbar-group">
            <div class="rc-seg" role="group" aria-label="Mode Laporan Mingguan">
              <button type="button" class="rc-seg-btn ${state.weeklySubMode === 'achievements' ? 'active' : ''}" data-wk-sub="achievements">Report Achievements</button>
              <button type="button" class="rc-seg-btn ${state.weeklySubMode === 'attendance' ? 'active' : ''}" data-wk-sub="attendance">Report Absensi per MP</button>
            </div>
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkPrev" title="Minggu Sebelumnya">‹</button>
            <span class="rc-date-label">${C.escapeHtml(rangeTxt)}</span>
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkNext" title="Minggu Berikutnya">›</button>
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkThis">Minggu Ini</button>
          </div>
          <div class="rc-toolbar-group">
            ${state.weeklySubMode === 'achievements' ? `
              <div class="rc-seg" role="group" aria-label="Output Type">
                <button type="button" class="rc-seg-btn ${state.weeklyOutputType === 'CCT' ? 'active' : ''}" data-wk-out="CCT">CCT</button>
                <button type="button" class="rc-seg-btn ${state.weeklyOutputType === 'WOS' ? 'active' : ''}" data-wk-out="WOS">WOS</button>
              </div>
            ` : ''}
            <select id="rcWkCat" class="rc-select" aria-label="Kategori MP">
              <option value="ALL" ${state.weeklyCategory === 'ALL' ? 'selected' : ''}>Semua Kategori</option>
              <option value="Direct" ${state.weeklyCategory === 'Direct' ? 'selected' : ''}>Direct</option>
              <option value="Supporting" ${state.weeklyCategory === 'Supporting' ? 'selected' : ''}>Supporting</option>
              <option value="Indirect" ${state.weeklyCategory === 'Indirect' ? 'selected' : ''}>Indirect</option>
            </select>
            <select id="rcWkShift" class="rc-select" aria-label="Filter Shift">
              <option value="ALL" ${state.weeklyShift === 'ALL' ? 'selected' : ''}>Semua Shift</option>
              <option value="A_NS" ${state.weeklyShift === 'A_NS' ? 'selected' : ''}>Shift A + NS</option>
              <option value="B_NS" ${state.weeklyShift === 'B_NS' ? 'selected' : ''}>Shift B + NS</option>
              <option value="NS" ${state.weeklyShift === 'NS' ? 'selected' : ''}>Khusus NS</option>
            </select>
            <input type="text" id="rcWkSearch" class="rc-input" style="width:155px;" placeholder="Cari NIK / Nama / Proses..." value="${C.escapeHtml(state.weeklySearch)}">
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkToggleDetail">
              ${state.weeklyHideDetail ? 'Tampilkan Detail Tanggal' : 'Sembunyikan Detail Tanggal'}
            </button>
            <button type="button" class="rc-btn rc-btn-sm rc-btn-emerald" id="rcBtnExportWkXlsx">
              ${C.ICONS.excel}<span>Export Excel</span>
            </button>
          </div>
        `;

        tb.querySelectorAll('[data-wk-sub]').forEach(btn => {
          btn.addEventListener('click', () => { state.weeklySubMode = btn.dataset.wkSub; renderAll(); });
        });
        tb.querySelectorAll('[data-wk-out]').forEach(btn => {
          btn.addEventListener('click', () => { state.weeklyOutputType = btn.dataset.wkOut; renderAll(); });
        });
        tb.querySelector('#rcWkPrev').addEventListener('click', async () => {
          const nextMon = addDays(mon, -7);
          state.weekAnchorIso = toIso(nextMon);
          await fetchLineMonthFromCloud(state.line, nextMon.getFullYear(), nextMon.getMonth() + 1, false);
          renderAll();
        });
        tb.querySelector('#rcWkNext').addEventListener('click', async () => {
          const nextMon = addDays(mon, 7);
          state.weekAnchorIso = toIso(nextMon);
          await fetchLineMonthFromCloud(state.line, nextMon.getFullYear(), nextMon.getMonth() + 1, false);
          renderAll();
        });
        tb.querySelector('#rcWkThis').addEventListener('click', () => {
          state.weekAnchorIso = toIso(getMondayOfWeek(new Date()));
          renderAll();
        });
        tb.querySelector('#rcWkCat').addEventListener('change', (e) => { state.weeklyCategory = e.target.value; renderAll(); });
        tb.querySelector('#rcWkShift').addEventListener('change', (e) => { state.weeklyShift = e.target.value; renderAll(); });
        tb.querySelector('#rcWkSearch').addEventListener('input', (e) => { state.weeklySearch = e.target.value; renderBodyOnly(); });
        tb.querySelector('#rcWkToggleDetail').addEventListener('click', () => {
          state.weeklyHideDetail = !state.weeklyHideDetail;
          renderAll();
        });
        tb.querySelector('#rcBtnExportWkXlsx').addEventListener('click', (e) => {
          if (!lastWeeklyReport) return;
          const shiftLabels = { ALL: 'Semua Shift', A_NS: 'Shift A + NS', B_NS: 'Shift B + NS', NS: 'Khusus NS' };
          const lineSlug = state.line.replace(/[^a-zA-Z0-9]+/g, '_');
          const modeSlug = state.weeklySubMode === 'attendance' ? 'Absensi' : `Achievements_${state.weeklyOutputType}`;
          exportSpreadsheetExcel(
            'Weekly',
            lastWeeklyReport.rangeLabel,
            `Weekly_${modeSlug}_${lineSlug}_${lastWeeklyReport.monIso}`,
            state.weeklySubMode,
            state.weeklyOutputType,
            shiftLabels[state.weeklyShift] || state.weeklyShift,
            state.weeklyCategory === 'ALL' ? 'Semua' : state.weeklyCategory,
            lastWeeklyReport.dates,
            lastWeeklyReport.sheet,
            e.currentTarget
          );
        });
        return;
      }

      // Monthly Toolbar
      const nowYear = new Date().getFullYear();
      const years = [nowYear - 1, nowYear, nowYear + 1];
      if (!years.includes(state.monthlyYear)) years.push(state.monthlyYear);
      years.sort((a, b) => b - a);

      tb.innerHTML = `
        <div class="rc-toolbar-group">
          <div class="rc-seg" role="group" aria-label="Mode Laporan Bulanan">
            <button type="button" class="rc-seg-btn ${state.monthlySubMode === 'achievements' ? 'active' : ''}" data-mo-sub="achievements">Report Achievements</button>
            <button type="button" class="rc-seg-btn ${state.monthlySubMode === 'attendance' ? 'active' : ''}" data-mo-sub="attendance">Report Absensi per MP</button>
          </div>
          <select id="rcMoMonth" class="rc-select" aria-label="Pilih Bulan">
            ${C.MONTH_LABELS.map((lbl, idx) => `<option value="${idx + 1}" ${idx + 1 === state.monthlyMonth ? 'selected' : ''}>${lbl}</option>`).join('')}
          </select>
          <select id="rcMoYear" class="rc-select" aria-label="Pilih Tahun">
            ${years.map(yr => `<option value="${yr}" ${yr === state.monthlyYear ? 'selected' : ''}>${yr}</option>`).join('')}
          </select>
        </div>
        <div class="rc-toolbar-group">
          ${state.monthlySubMode === 'achievements' ? `
            <div class="rc-seg" role="group" aria-label="Output Type">
              <button type="button" class="rc-seg-btn ${state.monthlyOutputType === 'CCT' ? 'active' : ''}" data-mo-out="CCT">CCT</button>
              <button type="button" class="rc-seg-btn ${state.monthlyOutputType === 'WOS' ? 'active' : ''}" data-mo-out="WOS">WOS</button>
            </div>
          ` : ''}
          <select id="rcMoCat" class="rc-select" aria-label="Kategori MP">
            <option value="ALL" ${state.monthlyCategory === 'ALL' ? 'selected' : ''}>Semua Kategori</option>
            <option value="Direct" ${state.monthlyCategory === 'Direct' ? 'selected' : ''}>Direct</option>
            <option value="Supporting" ${state.monthlyCategory === 'Supporting' ? 'selected' : ''}>Supporting</option>
            <option value="Indirect" ${state.monthlyCategory === 'Indirect' ? 'selected' : ''}>Indirect</option>
          </select>
          <select id="rcMoShift" class="rc-select" aria-label="Filter Shift">
            <option value="ALL" ${state.monthlyShift === 'ALL' ? 'selected' : ''}>Semua Shift</option>
            <option value="A_NS" ${state.monthlyShift === 'A_NS' ? 'selected' : ''}>Shift A + NS</option>
            <option value="B_NS" ${state.monthlyShift === 'B_NS' ? 'selected' : ''}>Shift B + NS</option>
            <option value="NS" ${state.monthlyShift === 'NS' ? 'selected' : ''}>Khusus NS</option>
          </select>
          <input type="text" id="rcMoSearch" class="rc-input" style="width:155px;" placeholder="Cari NIK / Nama / Proses..." value="${C.escapeHtml(state.monthlySearch)}">
          <button type="button" class="rc-btn rc-btn-sm" id="rcMoToggleDetail">
            ${state.monthlyHideDetail ? 'Tampilkan Detail Tanggal' : 'Sembunyikan Detail Tanggal'}
          </button>
          <button type="button" class="rc-btn rc-btn-sm rc-btn-emerald" id="rcBtnExportMoXlsx">
            ${C.ICONS.excel}<span>Export Excel</span>
          </button>
        </div>
      `;

      tb.querySelectorAll('[data-mo-sub]').forEach(btn => {
        btn.addEventListener('click', () => { state.monthlySubMode = btn.dataset.moSub; renderAll(); });
      });
      tb.querySelectorAll('[data-mo-out]').forEach(btn => {
        btn.addEventListener('click', () => { state.monthlyOutputType = btn.dataset.moOut; renderAll(); });
      });
      tb.querySelector('#rcMoMonth').addEventListener('change', async (e) => {
        state.monthlyMonth = Number(e.target.value);
        setLoading(`Memuat data ${C.MONTH_LABELS[state.monthlyMonth - 1]} ${state.monthlyYear}...`, 50);
        await fetchLineMonthFromCloud(state.line, state.monthlyYear, state.monthlyMonth, false);
        setLoading('', 0);
        renderAll();
      });
      tb.querySelector('#rcMoYear').addEventListener('change', async (e) => {
        state.monthlyYear = Number(e.target.value);
        setLoading(`Memuat data ${C.MONTH_LABELS[state.monthlyMonth - 1]} ${state.monthlyYear}...`, 50);
        await fetchLineMonthFromCloud(state.line, state.monthlyYear, state.monthlyMonth, false);
        setLoading('', 0);
        renderAll();
      });
      tb.querySelector('#rcMoCat').addEventListener('change', (e) => { state.monthlyCategory = e.target.value; renderAll(); });
      tb.querySelector('#rcMoShift').addEventListener('change', (e) => { state.monthlyShift = e.target.value; renderAll(); });
      tb.querySelector('#rcMoSearch').addEventListener('input', (e) => { state.monthlySearch = e.target.value; renderBodyOnly(); });
      tb.querySelector('#rcMoToggleDetail').addEventListener('click', () => {
        state.monthlyHideDetail = !state.monthlyHideDetail;
        renderAll();
      });
      tb.querySelector('#rcBtnExportMoXlsx').addEventListener('click', (e) => {
        if (!lastMonthlyReport) return;
        const shiftLabels = { ALL: 'Semua Shift', A_NS: 'Shift A + NS', B_NS: 'Shift B + NS', NS: 'Khusus NS' };
        const lineSlug = state.line.replace(/[^a-zA-Z0-9]+/g, '_');
        const modeSlug = state.monthlySubMode === 'attendance' ? 'Absensi' : `Achievements_${state.monthlyOutputType}`;
        exportSpreadsheetExcel(
          'Monthly',
          lastMonthlyReport.monthLabel,
          `Monthly_${modeSlug}_${lineSlug}_${lastMonthlyReport.y}_${pad2(lastMonthlyReport.m)}`,
          state.monthlySubMode,
          state.monthlyOutputType,
          shiftLabels[state.monthlyShift] || state.monthlyShift,
          state.monthlyCategory === 'ALL' ? 'Semua' : state.monthlyCategory,
          lastMonthlyReport.dates,
          lastMonthlyReport.sheet,
          e.currentTarget
        );
      });
    }

    /* -----------------------------------------------------------------------
       RENDER DAILY EXECUTIVE VIEW
       ----------------------------------------------------------------------- */
    function renderDailyView(container) {
      const ctx = createLineDataContext(state.line);
      const rep = computeDailyReport(ctx, state);
      lastDailyReport = rep;

      const k = rep.kpi;
      const h = rep.health;
      const ringR = 44;
      const ringC = 2 * Math.PI * ringR;
      const ringOffset = ringC - (Math.min(100, Math.max(0, h.score)) / 100) * ringC;

      // Filtered roster rows for bottom table
      const filteredRoster = rep.rosterRows.filter(r => {
        if (state.dailyStationFilter && r.section !== state.dailyStationFilter) return false;
        if (state.dailyRosterSearch) {
          const s = state.dailyRosterSearch.trim().toLowerCase();
          if (!`${r.nik} ${r.name} ${r.section} ${r.category} ${r.attCode}`.toLowerCase().includes(s)) return false;
        }
        const qf = state.dailyQuickFilter;
        if (qf === 'GTE100') return r.activePct !== null && r.activePct >= 100;
        if (qf === 'MID') return r.activePct !== null && r.activePct >= 85 && r.activePct < 100;
        if (qf === 'LOW') return r.activePct !== null && r.activePct < 85;
        if (qf === 'HADIR') return r.isPresent;
        if (qf === 'ABSEN') return r.isAbsent;
        if (qf === 'DT') return r.downtime > 0;
        return true;
      });

      const directPct = k.totalMp > 0 ? (k.categoryCounts.Direct / k.totalMp) * 100 : 0;
      const supportPct = k.totalMp > 0 ? (k.categoryCounts.Supporting / k.totalMp) * 100 : 0;
      const indirectPct = k.totalMp > 0 ? (k.categoryCounts.Indirect / k.totalMp) * 100 : 0;

      // Podium slots ordered visual: #2 left, #1 center, #3 right (or sequential if fewer)
      const podiumOrder = rep.mvps.length >= 3
        ? [{ r: rep.mvps[1], rank: 2 }, { r: rep.mvps[0], rank: 1 }, { r: rep.mvps[2], rank: 3 }]
        : rep.mvps.map((r, i) => ({ r, rank: i + 1 }));

      const statusCardDefs = [
        { code: 'H', title: 'Hadir', color: '#15803d', list: rep.statusBuckets.H },
        { code: 'S', title: 'Sakit / SKD', color: '#b45309', list: rep.statusBuckets.S },
        { code: 'I', title: 'Izin Resmi', color: '#1d4ed8', list: rep.statusBuckets.I },
        { code: 'A', title: 'Alpa', color: '#b91c1c', list: rep.statusBuckets.A },
        { code: 'C', title: 'Cuti', color: '#7e22ce', list: rep.statusBuckets.C },
        { code: 'GH', title: 'Ganti Hari (GH)', color: '#0f766e', list: rep.statusBuckets.GH }
      ];

      container.innerHTML = `
        <div id="rcLoadingBanner" class="rc-loading-bar ${state.loadingText ? '' : 'hidden'}">
          <span class="rc-loading-text">${C.escapeHtml(state.loadingText)}</span>
          <div style="width:180px;"><div class="rc-progress-track"><div class="rc-progress-fill" style="width:${state.loadingPct}%;"></div></div></div>
        </div>

        <!-- 1. HERO ROW: LINE HEALTH SCORE + TOP 3 MVP PODIUM -->
        <div class="rc-hero-grid">
          <section class="rc-panel">
            <div class="rc-health-wrap">
              <div class="rc-gauge-box">
                <svg width="108" height="108" viewBox="0 0 108 108" aria-label="Line Health Score ${h.score}">
                  <circle cx="54" cy="54" r="${ringR}" fill="none" stroke="#f1f5f9" stroke-width="9"></circle>
                  <circle cx="54" cy="54" r="${ringR}" fill="none" stroke="${h.color}" stroke-width="9" stroke-linecap="round"
                    stroke-dasharray="${ringC.toFixed(1)}" stroke-dashoffset="${ringOffset.toFixed(1)}"
                    transform="rotate(-90 54 54)"></circle>
                </svg>
                <div class="rc-gauge-center">
                  <span class="rc-gauge-score">${h.score}</span>
                  <span class="rc-gauge-sub">dari 100</span>
                </div>
              </div>
              <div class="rc-health-info">
                <div class="rc-health-grade-row">
                  <span class="rc-health-grade ${h.cls}">${C.escapeHtml(h.label)}</span>
                  <span style="font-size:11.5px;color:#64748b;">Line Health Score · ${C.escapeHtml(rep.outType)}</span>
                </div>
                <p class="rc-health-summary">
                  Gap output <strong style="color:${k.outputGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(k.outputGap)} Pcs</strong> (${k.outputPct.toFixed(1)}%),
                  kehadiran <strong>${k.attendancePct.toFixed(1)}%</strong> (${k.eligibleHadir}/${k.eligibleAttTotal} eligible),
                  dan downtime <strong>${fmtNum(k.totalDowntime)} mnt</strong> (${k.dtStatus}).
                </p>
                <div class="rc-health-weights">
                  <div class="rc-weight-item"><span class="rc-weight-label">Output (40%)</span><span class="rc-weight-val">${h.weights.output}%</span></div>
                  <div class="rc-weight-item"><span class="rc-weight-label">Kehadiran (30%)</span><span class="rc-weight-val">${h.weights.attendance}%</span></div>
                  <div class="rc-weight-item"><span class="rc-weight-label">Kontrol DT (15%)</span><span class="rc-weight-val">${h.weights.downtime}%</span></div>
                  <div class="rc-weight-item"><span class="rc-weight-label">Tanpa Alpa (15%)</span><span class="rc-weight-val">${h.weights.noAlpa}%</span></div>
                </div>
              </div>
            </div>
          </section>

          <section class="rc-panel rc-podium-panel">
            <div class="rc-panel-head" style="padding:12px 18px;">
              <div>
                <h2 class="rc-panel-title">Top 3 MVP Operator Harian (${C.escapeHtml(rep.outType)})</h2>
                <p class="rc-panel-meta">Klik kartu operator untuk membuka profil detail &amp; rasio tenure</p>
              </div>
            </div>
            ${podiumOrder.length > 0 ? `
              <div class="rc-podium-grid">
                ${podiumOrder.map(({ r, rank }) => `
                  <button type="button" class="rc-mvp-slot rank-${rank}" data-mvp-nik="${C.escapeHtml(r.nik)}">
                    <div>
                      <div class="rc-mvp-rank">#${rank} ${rank === 1 ? 'MVP' : 'TOP'}</div>
                      <div class="rc-mvp-name">${C.escapeHtml(r.name)}</div>
                      <div class="rc-mvp-sub">${C.escapeHtml(r.section)} · ${C.escapeHtml(r.shift)}</div>
                    </div>
                    <div class="rc-mvp-metric">
                      <span class="rc-mvp-pct">${r.activePct !== null ? `${r.activePct.toFixed(1)}%` : '-'}</span>
                      <span class="rc-mvp-out">${fmtNum(r.activeActual)} Pcs</span>
                    </div>
                  </button>
                `).join('')}
              </div>
            ` : `<div class="rc-empty-box" style="padding:28px;">Belum ada realisasi output operator pada tanggal ini.</div>`}
          </section>
        </div>

        <!-- 2. 4 KARTU KPI UTAMA -->
        <section class="rc-kpi-grid">
          <div class="rc-kpi-card">
            <div class="rc-kpi-label">
              <span>Pencapaian Output (${C.escapeHtml(rep.outType)})</span>
              <span class="rc-kpi-delta ${getPctClass(k.outputPct)}">${k.outputPct.toFixed(1)}%</span>
            </div>
            <div class="rc-kpi-val-row">
              <span class="rc-kpi-val">${fmtNum(k.activeActualTotal)}</span>
              <span class="rc-kpi-delta" style="color:${k.outputGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(k.outputGap)} Pcs</span>
            </div>
            <div class="rc-progress-track">
              <div class="rc-progress-fill" style="width:${Math.min(100, Math.max(0, k.outputPct))}%;background:${getBarColor(k.outputPct)};"></div>
            </div>
            <div class="rc-kpi-note">Target efektif: <strong class="mono">${fmtNum(k.activeTargetTotal)}</strong> Pcs</div>
          </div>

          <div class="rc-kpi-card">
            <div class="rc-kpi-label">
              <span>Tingkat Kehadiran</span>
              <span class="rc-kpi-delta" style="color:${k.attendancePct >= 95 ? '#15803d' : (k.attendancePct >= 85 ? '#d97706' : '#dc2626')};">${k.eligibleHadir}/${k.eligibleAttTotal}</span>
            </div>
            <div class="rc-kpi-val-row">
              <span class="rc-kpi-val">${k.attendancePct.toFixed(1)}%</span>
              <span style="font-size:11.5px;color:#64748b;">${k.eligibleAbsent} Absen</span>
            </div>
            <div class="rc-kpi-sub">Sakit ${rep.statusBuckets.S.length} · Izin ${rep.statusBuckets.I.length} · Alpa ${rep.statusBuckets.A.length} · Cuti ${rep.statusBuckets.C.length} · GH ${rep.statusBuckets.GH.length}</div>
            <div class="rc-kpi-note">${k.nsExcludedCount > 0 ? `${k.nsExcludedCount} MP Non-Shift (NS) dikecualikan dari %` : 'Seluruh MP masuk perhitungan % kehadiran'}</div>
          </div>

          <div class="rc-kpi-card">
            <div class="rc-kpi-label">
              <span>Total Downtime</span>
              <span class="rc-cell-pct ${k.dtTone}">${C.escapeHtml(k.dtStatus)}</span>
            </div>
            <div class="rc-kpi-val-row">
              <span class="rc-kpi-val">${fmtNum(k.totalDowntime)}<span style="font-size:13px;font-weight:600;color:#64748b;margin-left:3px;">mnt</span></span>
              <span style="font-size:11.5px;color:#64748b;">${k.lostHours.toFixed(2)} jam</span>
            </div>
            <div class="rc-progress-track">
              <div class="rc-progress-fill" style="width:${k.remainingCapPct.toFixed(1)}%;background:${k.dtTone === 'high' ? '#16a34a' : (k.dtTone === 'mid' ? '#d97706' : '#dc2626')};"></div>
            </div>
            <div class="rc-kpi-note">Estimasi sisa kapasitas kerja: <strong class="mono">${k.remainingCapPct.toFixed(1)}%</strong></div>
          </div>

          <div class="rc-kpi-card">
            <div class="rc-kpi-label">
              <span>Alokasi Manpower</span>
              <span style="font-size:11.5px;color:#64748b;">${C.escapeHtml(rep.shiftLabel)}</span>
            </div>
            <div class="rc-kpi-val-row">
              <span class="rc-kpi-val">${k.totalMp}<span style="font-size:13px;font-weight:600;color:#64748b;margin-left:4px;">MP</span></span>
            </div>
            <div class="rc-seg-bar" aria-label="Rasio Direct Supporting Indirect">
              ${directPct > 0 ? `<div class="rc-seg-direct" style="width:${directPct}%;"></div>` : ''}
              ${supportPct > 0 ? `<div class="rc-seg-supporting" style="width:${supportPct}%;"></div>` : ''}
              ${indirectPct > 0 ? `<div class="rc-seg-indirect" style="width:${indirectPct}%;"></div>` : ''}
            </div>
            <div class="rc-legend-inline">
              <span><span class="rc-swatch rc-seg-direct"></span>Direct ${k.categoryCounts.Direct}</span>
              <span><span class="rc-swatch rc-seg-supporting"></span>Support ${k.categoryCounts.Supporting}</span>
              <span><span class="rc-swatch rc-seg-indirect"></span>Indirect ${k.categoryCounts.Indirect}</span>
            </div>
          </div>
        </section>

        <!-- 3. ANALITIK VISUAL 2 KOLOM -->
        <div class="rc-two-col">
          <section class="rc-panel">
            <div class="rc-panel-head">
              <div>
                <h3 class="rc-panel-title">Performa per Stasiun / Proses (${C.escapeHtml(rep.outType)})</h3>
                <p class="rc-panel-meta">Klik stasiun untuk memfilter tabel roster di bawah</p>
              </div>
              ${state.dailyStationFilter ? `<button type="button" class="rc-btn rc-btn-sm rc-btn-accent" id="rcResetStationBtn">Reset Filter: ${C.escapeHtml(state.dailyStationFilter)}</button>` : ''}
            </div>
            <div class="rc-panel-body custom-scroll" style="max-height:360px;overflow-y:auto;">
              ${rep.stations.length > 0 ? `
                <div class="rc-station-list">
                  ${rep.stations.map(st => `
                    <button type="button" class="rc-station-row ${state.dailyStationFilter === st.station ? 'active' : ''}" data-station="${C.escapeHtml(st.station)}">
                      <div class="rc-station-top">
                        <span class="rc-station-name">${C.escapeHtml(st.station)} <span style="font-weight:500;color:#64748b;font-size:11px;">(${st.mpCount} MP)</span></span>
                        <span class="rc-station-nums">
                          <span>${fmtNum(st.actual)} / ${fmtNum(st.target)}</span>
                          <strong class="${getPctClass(st.pct)}">${st.pct.toFixed(1)}%</strong>
                        </span>
                      </div>
                      <div class="rc-station-bar-track">
                        <div class="rc-station-bar-fill" style="width:${Math.min(100, Math.max(0, st.pct))}%;background:${getBarColor(st.pct)};"></div>
                      </div>
                    </button>
                  `).join('')}
                </div>
              ` : `<div class="rc-empty-box">Belum ada data stasiun pada tanggal &amp; filter ini.</div>`}
            </div>
          </section>

          <section class="rc-panel">
            <div class="rc-panel-head">
              <div>
                <h3 class="rc-panel-title">Status Presensi &amp; Ketidakhadiran</h3>
                <p class="rc-panel-meta">Arahkan kursor ke kartu status untuk melihat daftar nama &amp; keterangan</p>
              </div>
            </div>
            <div class="rc-panel-body">
              <div class="rc-status-grid">
                ${statusCardDefs.map(sc => `
                  <div class="rc-status-card" data-status-hover="${sc.code}">
                    <span class="rc-status-card-label">${C.escapeHtml(sc.title)}</span>
                    <span class="rc-status-card-count" style="color:${sc.color};">${sc.list.length}</span>
                    <span class="rc-status-card-hint">${sc.list.length > 0 ? 'Hover lihat detail' : 'Nihil'}</span>
                  </div>
                `).join('')}
              </div>

              ${rep.absentList.length === 0
                ? `<div class="rc-all-present">100% Hadir — Nihil ketidakhadiran pada tanggal ${C.escapeHtml(formatShortDate(rep.dateIso))}.</div>`
                : `
                  <div class="rc-absent-list custom-scroll">
                    ${rep.absentList.map(ab => {
                      const sm = STATUS_META[ab.status] || { color: '#b91c1c', label: ab.status };
                      return `
                        <div class="rc-absent-row">
                          <div>
                            <strong>${C.escapeHtml(ab.name)}</strong>${ab.isNs ? '<span class="rc-ns-mark">NS</span>' : ''}
                            <div style="font-size:11px;color:#64748b;">${C.escapeHtml(ab.section)} · ${C.escapeHtml(ab.note)}</div>
                          </div>
                          <span style="font-weight:700;font-size:11.5px;color:${sm.color};white-space:nowrap;">${C.escapeHtml(sm.label)}</span>
                        </div>
                      `;
                    }).join('')}
                  </div>
                `
              }
            </div>
          </section>
        </div>

        <!-- 4. KARTU KONFIRMASI ABSENSI WHATSAPP -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">Konfirmasi Absensi &amp; Output WhatsApp</h3>
              <p class="rc-panel-meta">Format teks rekap harian otomatis sesuai lini, shift, dan tanggal aktif</p>
            </div>
            <button type="button" class="rc-btn rc-btn-sm rc-btn-emerald" id="rcCopyWaBtn">Salin Teks WA</button>
          </div>
          <div class="rc-panel-body">
            <pre class="rc-wa-pre" id="rcWaTextPre">${C.escapeHtml(rep.waText)}</pre>
          </div>
        </section>

        <!-- 5. TABEL REKAP HARIAN CCT VS WOS (1 BULAN BERJALAN) -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">Rekap Harian CCT vs WOS — ${C.escapeHtml(C.MONTH_LABELS[rep.m - 1])} ${rep.y}</h3>
              <p class="rc-panel-meta">Klik salah satu baris tanggal untuk berpindah ke tanggal tersebut</p>
            </div>
          </div>
          <div class="rc-table-wrap rc-table-wrap-compact custom-scroll">
            <table class="rc-table">
              <thead>
                <tr class="rc-head-row-1">
                  <th rowspan="2">Tanggal</th>
                  <th colspan="4" class="rc-center rc-col-sep">CCT (Output)</th>
                  <th colspan="4" class="rc-center rc-col-sep">WOS</th>
                </tr>
                <tr class="rc-head-row-2">
                  <th class="rc-num rc-col-sep">Target</th>
                  <th class="rc-num">Actual</th>
                  <th class="rc-num">Gap</th>
                  <th class="rc-center">Rasio %</th>
                  <th class="rc-num rc-col-sep">Target</th>
                  <th class="rc-num">Actual</th>
                  <th class="rc-num">Gap</th>
                  <th class="rc-center">Rasio %</th>
                </tr>
              </thead>
              <tbody>
                ${rep.dailyRecapMonth.map(dr => `
                  <tr class="rc-row-clickable ${dr.isActive ? 'rc-row-active' : ''}" data-jump-date="${dr.iso}">
                    <td>${C.escapeHtml(dr.label)}</td>
                    <td class="rc-num rc-col-sep">${fmtNum(dr.cctTarget)}</td>
                    <td class="rc-num"><strong>${fmtNum(dr.cctActual)}</strong></td>
                    <td class="rc-num" style="color:${dr.cctGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(dr.cctGap)}</td>
                    <td class="rc-center">${dr.cctPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(dr.cctPct)}">${dr.cctPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                    <td class="rc-num rc-col-sep">${fmtNum(dr.wosTarget)}</td>
                    <td class="rc-num"><strong>${fmtNum(dr.wosActual)}</strong></td>
                    <td class="rc-num" style="color:${dr.wosGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(dr.wosGap)}</td>
                    <td class="rc-center">${dr.wosPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(dr.wosPct)}">${dr.wosPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr class="rc-total-row">
                  <td>TOTAL BULAN</td>
                  <td class="rc-num rc-col-sep">${fmtNum(rep.dailyRecapTotal.cctTarget)}</td>
                  <td class="rc-num">${fmtNum(rep.dailyRecapTotal.cctActual)}</td>
                  <td class="rc-num" style="color:${rep.dailyRecapTotal.cctGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(rep.dailyRecapTotal.cctGap)}</td>
                  <td class="rc-center">${rep.dailyRecapTotal.cctPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(rep.dailyRecapTotal.cctPct)}">${rep.dailyRecapTotal.cctPct.toFixed(1)}%</span>` : '-'}</td>
                  <td class="rc-num rc-col-sep">${fmtNum(rep.dailyRecapTotal.wosTarget)}</td>
                  <td class="rc-num">${fmtNum(rep.dailyRecapTotal.wosActual)}</td>
                  <td class="rc-num" style="color:${rep.dailyRecapTotal.wosGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(rep.dailyRecapTotal.wosGap)}</td>
                  <td class="rc-center">${rep.dailyRecapTotal.wosPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(rep.dailyRecapTotal.wosPct)}">${rep.dailyRecapTotal.wosPct.toFixed(1)}%</span>` : '-'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <!-- 6. TABEL ROSTER & REALISASI OUTPUT PER MANPOWER -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">Roster &amp; Realisasi Output per Manpower (${filteredRoster.length} MP)</h3>
              <p class="rc-panel-meta">Klik baris karyawan untuk membuka Modal Detail Profil Operator</p>
            </div>
            <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
              <input type="text" id="rcDailyRosterSearch" class="rc-input" style="width:190px;" placeholder="Cari NIK / Nama / Stasiun..." value="${C.escapeHtml(state.dailyRosterSearch)}">
            </div>
          </div>
          <div style="padding:10px 18px;border-bottom:1px solid #f1f5f9;background:#f8fafc;">
            <div class="rc-quick-filters">
              ${[
                { k: 'ALL', l: 'Semua' },
                { k: 'GTE100', l: '≥100% Target' },
                { k: 'MID', l: '85–99% On Track' },
                { k: 'LOW', l: '<85% Under' },
                { k: 'HADIR', l: 'Hadir' },
                { k: 'ABSEN', l: 'Absen' },
                { k: 'DT', l: 'Ada Downtime' }
              ].map(f => `<button type="button" class="rc-qf-btn ${state.dailyQuickFilter === f.k ? 'active' : ''}" data-qf="${f.k}">${f.l}</button>`).join('')}
            </div>
          </div>
          <div class="rc-table-wrap custom-scroll">
            <table class="rc-table">
              <thead>
                <tr>
                  <th>NIK</th>
                  <th>Nama Manpower</th>
                  <th>Kategori</th>
                  <th>Stasiun</th>
                  <th>Masa Kerja</th>
                  <th class="rc-num">Target 100%</th>
                  <th class="rc-num">Target Tenure</th>
                  <th class="rc-num">Aktual (${C.escapeHtml(rep.outType)})</th>
                  <th class="rc-center">Pencapaian %</th>
                  <th class="rc-num">Downtime</th>
                  <th class="rc-center">Status</th>
                </tr>
              </thead>
              <tbody>
                ${filteredRoster.length === 0 ? `
                  <tr><td colspan="11" class="rc-empty-box">Tidak ada manpower yang cocok dengan filter aktif.</td></tr>
                ` : filteredRoster.map(r => {
                  const catCls = r.category === 'Direct' ? 'is-direct' : (r.category === 'Supporting' ? 'is-supporting' : 'is-indirect');
                  const stMeta = STATUS_META[r.attCode];
                  return `
                    <tr class="rc-row-clickable" data-open-mp="${C.escapeHtml(r.nik)}">
                      <td class="mono" style="color:#64748b;">${C.escapeHtml(r.nik)}</td>
                      <td><strong>${C.escapeHtml(r.name)}</strong>${r.isNs ? '<span class="rc-ns-mark">NS</span>' : ''}</td>
                      <td><span class="rc-cat-text ${catCls}">${C.escapeHtml(r.category)}</span></td>
                      <td>${C.escapeHtml(r.section)}</td>
                      <td style="color:#475569;">${C.escapeHtml(r.tenure ? r.tenure.bucketLabel : '-')}</td>
                      <td class="rc-num" style="color:#64748b;">${r.activeBase > 0 ? fmtNum(r.activeBase) : '-'}</td>
                      <td class="rc-num">${r.activeTarget > 0 ? fmtNum(r.activeTarget) : '-'}</td>
                      <td class="rc-num"><strong>${fmtNum(r.activeActual)}</strong></td>
                      <td class="rc-center">${r.activePct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(r.activePct)}">${r.activePct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                      <td class="rc-num" style="color:${r.downtime > 0 ? '#b45309' : '#94a3b8'};">${r.downtime > 0 ? `${fmtNum(r.downtime)} mnt` : '-'}</td>
                      <td class="rc-center rc-att-cell ${stMeta ? stMeta.cls : ''}">${C.escapeHtml(r.attCode)}</td>
                    </tr>
                  `;
                }).join('')}
              </tbody>
            </table>
          </div>
        </section>
      `;

      // Bind Daily interactions
      const rowByNik = new Map();
      rep.rosterRows.forEach(r => rowByNik.set(r.nik, r));

      container.querySelectorAll('[data-mvp-nik]').forEach(el => {
        el.addEventListener('click', () => {
          const found = rowByNik.get(el.dataset.mvpNik);
          if (found) openOperatorDetailModal(found);
        });
      });

      container.querySelectorAll('[data-open-mp]').forEach(el => {
        el.addEventListener('click', () => {
          const found = rowByNik.get(el.dataset.openMp);
          if (found) openOperatorDetailModal(found);
        });
      });

      container.querySelectorAll('[data-station]').forEach(el => {
        el.addEventListener('click', () => {
          const st = el.dataset.station;
          state.dailyStationFilter = state.dailyStationFilter === st ? '' : st;
          renderBodyOnly();
        });
      });

      const resetStBtn = container.querySelector('#rcResetStationBtn');
      if (resetStBtn) {
        resetStBtn.addEventListener('click', () => {
          state.dailyStationFilter = '';
          renderBodyOnly();
        });
      }

      container.querySelectorAll('[data-status-hover]').forEach(card => {
        const code = card.dataset.statusHover;
        const list = rep.statusBuckets[code] || [];
        const meta = STATUS_META[code] || { longLabel: code, color: '#0f172a' };
        const show = () => {
          const bodyHtml = list.length === 0
            ? `<div style="color:#64748b;">Tidak ada manpower dengan status ${C.escapeHtml(meta.longLabel)}.</div>`
            : `<div class="rc-hover-list custom-scroll">${list.map(item => `
                <div class="rc-hover-item">
                  <div style="font-weight:700;color:#0f172a;">${C.escapeHtml(item.name)}${item.isNs ? '<span class="rc-ns-mark">NS</span>' : ''}</div>
                  <div style="font-size:11px;color:#64748b;">${C.escapeHtml(item.section)} · ${C.escapeHtml(item.shift)}</div>
                  <div style="font-size:11px;color:#334155;">${C.escapeHtml(item.note)}</div>
                </div>
              `).join('')}</div>`;
          showHoverCard(card, `
            <div class="rc-hover-head">
              <span style="color:${meta.color};">${C.escapeHtml(meta.longLabel)}</span>
              <span class="mono">${list.length} MP</span>
            </div>
            ${bodyHtml}
          `);
        };
        card.addEventListener('mouseenter', show);
        card.addEventListener('click', show);
        card.addEventListener('mouseleave', () => hideHoverCard(false));
      });

      const copyWaBtn = container.querySelector('#rcCopyWaBtn');
      if (copyWaBtn) {
        copyWaBtn.addEventListener('click', async () => {
          try {
            if (navigator.clipboard && navigator.clipboard.writeText) {
              await navigator.clipboard.writeText(rep.waText);
            } else {
              const ta = document.createElement('textarea');
              ta.value = rep.waText;
              document.body.appendChild(ta);
              ta.select();
              document.execCommand('copy');
              ta.remove();
            }
            C.showToast('Teks konfirmasi WhatsApp disalin ke clipboard.');
          } catch (_err) {
            C.showToast('Gagal menyalin otomatis. Silakan blok & salin manual.');
          }
        });
      }

      container.querySelectorAll('[data-jump-date]').forEach(tr => {
        tr.addEventListener('click', () => {
          state.dailyDate = tr.dataset.jumpDate;
          state.dailyStationFilter = '';
          renderAll();
        });
      });

      const searchInp = container.querySelector('#rcDailyRosterSearch');
      if (searchInp) {
        searchInp.addEventListener('input', (e) => {
          const pos = e.target.selectionStart;
          state.dailyRosterSearch = e.target.value;
          renderBodyOnly();
          const nextInp = q('#rcDailyRosterSearch');
          if (nextInp) { nextInp.focus(); try { nextInp.setSelectionRange(pos, pos); } catch (_e) {} }
        });
      }

      container.querySelectorAll('[data-qf]').forEach(btn => {
        btn.addEventListener('click', () => {
          state.dailyQuickFilter = btn.dataset.qf;
          renderBodyOnly();
        });
      });
    }

    /* -----------------------------------------------------------------------
       SHARED SPREADSHEET RENDERER (WEEKLY & MONTHLY)
       ----------------------------------------------------------------------- */
    function renderSpreadsheetTableHtml(dates, sheet, subMode, outType, hideDetail, periodWord) {
      const { col1W, col2W, col3W } = sheet.stickyWidths;
      const left2 = col1W;
      const left3 = col1W + col2W;
      const st1 = `left:0;min-width:${col1W}px;width:${col1W}px;`;
      const st2 = `left:${left2}px;min-width:${col2W}px;width:${col2W}px;`;
      const st3 = `left:${left3}px;min-width:${col3W}px;width:${col3W}px;`;

      if (subMode === 'attendance') {
        const t = sheet.totals;
        return `
          <div class="rc-table-wrap custom-scroll">
            <table class="rc-table">
              <thead>
                <tr class="rc-head-row-1">
                  <th class="rc-sticky-c1 rc-center" style="${st1}">No</th>
                  <th class="rc-sticky-c2" style="${st2}">Nama Manpower</th>
                  <th class="rc-sticky-c3" style="${st3}">Stasiun / Proses</th>
                  ${!hideDetail ? dates.map(dt => `<th class="rc-center" style="min-width:44px;">${pad2(dt.getDate())}<div style="font-size:9.5px;font-weight:500;color:#64748b;">${DAY_NAMES_SHORT[dt.getDay()]}</div></th>`).join('') : ''}
                  <th class="rc-center rc-col-sep">H</th>
                  <th class="rc-center">S</th>
                  <th class="rc-center">I</th>
                  <th class="rc-center">A</th>
                  <th class="rc-center">C</th>
                  <th class="rc-center">GH</th>
                  <th class="rc-num">Target Hr</th>
                  <th class="rc-num">Act Hadir</th>
                  <th class="rc-center">Rate (%)</th>
                </tr>
              </thead>
              <tbody>
                ${sheet.mpRows.length === 0 ? `
                  <tr><td colspan="${(hideDetail ? 0 : dates.length) + 12}" class="rc-empty-box">Tidak ada data manpower untuk filter ini.</td></tr>
                ` : sheet.mpRows.map((r, idx) => `
                  <tr>
                    <td class="rc-sticky-c1 rc-center mono" style="${st1}color:#64748b;">${idx + 1}</td>
                    <td class="rc-sticky-c2" style="${st2}"><strong>${C.escapeHtml(r.name)}</strong>${r.isNs ? '<span class="rc-ns-mark">NS</span>' : ''}</td>
                    <td class="rc-sticky-c3" style="${st3}color:#475569;">${C.escapeHtml(r.section)}</td>
                    ${!hideDetail ? r.days.map(dc => {
                      const sm = STATUS_META[dc.attCode];
                      return `<td class="rc-att-cell ${sm ? sm.cls : ''} ${dc.attCode ? 'has-hover' : ''}"
                        data-att-hover="1"
                        data-mp-name="${C.escapeHtml(r.name)}"
                        data-mp-ns="${r.isNs ? '1' : '0'}"
                        data-date-lbl="${C.escapeHtml(dc.label)} (${dc.dayName})"
                        data-code="${C.escapeHtml(dc.attCode || '-')}"
                        data-note="${C.escapeHtml(dc.note)}">${C.escapeHtml(dc.attCode || '-')}</td>`;
                    }).join('') : ''}
                    <td class="rc-center mono rc-col-sep" style="color:#15803d;font-weight:700;">${r.h}</td>
                    <td class="rc-center mono" style="color:${r.s > 0 ? '#b45309' : '#94a3b8'};">${r.s}</td>
                    <td class="rc-center mono" style="color:${r.i > 0 ? '#1d4ed8' : '#94a3b8'};">${r.i}</td>
                    <td class="rc-center mono" style="color:${r.a > 0 ? '#b91c1c' : '#94a3b8'};">${r.a}</td>
                    <td class="rc-center mono" style="color:${r.c > 0 ? '#7e22ce' : '#94a3b8'};">${r.c}</td>
                    <td class="rc-center mono" style="color:${r.gh > 0 ? '#0f766e' : '#94a3b8'};">${r.gh}</td>
                    <td class="rc-num">${r.targetDays}</td>
                    <td class="rc-num"><strong>${r.actualHadir}</strong></td>
                    <td class="rc-center">${r.isNs ? '<span class="rc-pct-muted" title="Non-Shift dikecualikan dari % agregat lini">NS</span>' : (r.attRate !== null ? `<span class="rc-cell-pct ${r.attRate >= 95 ? 'high' : (r.attRate >= 85 ? 'mid' : 'low')}">${r.attRate.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>')}</td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr class="rc-total-row">
                  <td class="rc-sticky-c1" style="${st1}"></td>
                  <td class="rc-sticky-c2" style="${st2}">TOTAL LINE</td>
                  <td class="rc-sticky-c3" style="${st3}">${sheet.mpRows.length} MP${t.nsCount > 0 ? ` (${t.nsCount} NS excl.)` : ''}</td>
                  ${!hideDetail ? sheet.dayTotals.map(dt => `<td class="rc-center mono" style="font-size:11px;">${dt.h}</td>`).join('') : ''}
                  <td class="rc-center mono rc-col-sep">${t.h}</td>
                  <td class="rc-center mono">${t.s}</td>
                  <td class="rc-center mono">${t.i}</td>
                  <td class="rc-center mono">${t.a}</td>
                  <td class="rc-center mono">${t.c}</td>
                  <td class="rc-center mono">${t.gh}</td>
                  <td class="rc-num">${t.eligibleTargetDays}</td>
                  <td class="rc-num">${t.eligibleHadir}</td>
                  <td class="rc-center">${t.attRate !== null ? `<span class="rc-cell-pct ${t.attRate >= 95 ? 'high' : (t.attRate >= 85 ? 'mid' : 'low')}">${t.attRate.toFixed(1)}%</span>` : '-'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        `;
      }

      // Achievements Mode
      const t = sheet.totals;
      return `
        <div class="rc-table-wrap custom-scroll">
          <table class="rc-table">
            <thead>
              <tr class="rc-head-row-1">
                <th rowspan="2" class="rc-sticky-c1 rc-center" style="${st1}">No</th>
                <th rowspan="2" class="rc-sticky-c2" style="${st2}">Nama Manpower</th>
                <th rowspan="2" class="rc-sticky-c3" style="${st3}">Stasiun / Proses</th>
                ${!hideDetail ? dates.map(dt => `<th colspan="3" class="rc-center rc-col-sep">${pad2(dt.getDate())} ${C.MONTH_SHORT[dt.getMonth()]} (${DAY_NAMES_SHORT[dt.getDay()]})</th>`).join('') : ''}
                <th colspan="3" class="rc-center rc-col-sep">Total ${C.escapeHtml(periodWord)} (${C.escapeHtml(outType)})</th>
              </tr>
              <tr class="rc-head-row-2">
                ${!hideDetail ? dates.map(() => `<th class="rc-num rc-col-sep">Tgt</th><th class="rc-num">Act</th><th class="rc-center">%</th>`).join('') : ''}
                <th class="rc-num rc-col-sep">Target</th>
                <th class="rc-num">Actual</th>
                <th class="rc-center">%</th>
              </tr>
            </thead>
            <tbody>
              ${sheet.mpRows.length === 0 ? `
                <tr><td colspan="${(hideDetail ? 0 : dates.length * 3) + 6}" class="rc-empty-box">Tidak ada data manpower untuk filter ini.</td></tr>
              ` : sheet.mpRows.map((r, idx) => `
                <tr>
                  <td class="rc-sticky-c1 rc-center mono" style="${st1}color:#64748b;">${idx + 1}</td>
                  <td class="rc-sticky-c2" style="${st2}"><strong>${C.escapeHtml(r.name)}</strong>${r.isNs ? '<span class="rc-ns-mark">NS</span>' : ''}</td>
                  <td class="rc-sticky-c3" style="${st3}color:#475569;">${C.escapeHtml(r.section)}</td>
                  ${!hideDetail ? r.days.map(dc => `
                    <td class="rc-num rc-col-sep" style="color:#64748b;">${dc.target > 0 ? fmtNum(dc.target) : '-'}</td>
                    <td class="rc-num"><strong>${dc.actual > 0 || dc.target > 0 ? fmtNum(dc.actual) : '-'}</strong></td>
                    <td class="rc-center">${dc.pct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(dc.pct)}">${dc.pct.toFixed(0)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                  `).join('') : ''}
                  <td class="rc-num rc-col-sep">${fmtNum(r.totalTarget)}</td>
                  <td class="rc-num"><strong>${fmtNum(r.totalActual)}</strong></td>
                  <td class="rc-center">${r.totalPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(r.totalPct)}">${r.totalPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                </tr>
              `).join('')}
            </tbody>
            <tfoot>
              <tr class="rc-total-row">
                <td class="rc-sticky-c1" style="${st1}"></td>
                <td class="rc-sticky-c2" style="${st2}">TOTAL LINE</td>
                <td class="rc-sticky-c3" style="${st3}">${sheet.mpRows.length} MP</td>
                ${!hideDetail ? sheet.dayTotals.map(dt => {
                  const p = dt.target > 0 ? (dt.actual / dt.target) * 100 : null;
                  return `
                    <td class="rc-num rc-col-sep">${fmtNum(dt.target)}</td>
                    <td class="rc-num">${fmtNum(dt.actual)}</td>
                    <td class="rc-center">${p !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(p)}">${p.toFixed(0)}%</span>` : '-'}</td>
                  `;
                }).join('') : ''}
                <td class="rc-num rc-col-sep">${fmtNum(t.target)}</td>
                <td class="rc-num">${fmtNum(t.actual)}</td>
                <td class="rc-center">${t.pct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(t.pct)}">${t.pct.toFixed(1)}%</span>` : '-'}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      `;
    }

    function bindAttendanceCellHovers(container) {
      container.querySelectorAll('[data-att-hover="1"]').forEach(cell => {
        const show = () => {
          const code = cell.dataset.code || '-';
          const meta = STATUS_META[code] || { longLabel: code, color: '#475569' };
          showHoverCard(cell, `
            <div class="rc-hover-head">
              <span>${C.escapeHtml(cell.dataset.mpName)}${cell.dataset.mpNs === '1' ? '<span class="rc-ns-mark">NS</span>' : ''}</span>
              <span style="color:${meta.color};">${C.escapeHtml(code)}</span>
            </div>
            <div style="font-size:11.5px;color:#475569;margin-bottom:4px;">Tanggal: <strong>${C.escapeHtml(cell.dataset.dateLbl)}</strong></div>
            <div style="font-size:11.5px;color:#0f172a;">${C.escapeHtml(cell.dataset.note || meta.longLabel)}</div>
          `);
        };
        cell.addEventListener('mouseenter', show);
        cell.addEventListener('click', show);
        cell.addEventListener('mouseleave', () => hideHoverCard(false));
      });
    }

    /* -----------------------------------------------------------------------
       RENDER WEEKLY VIEW
       ----------------------------------------------------------------------- */
    function renderWeeklyView(container) {
      const ctx = createLineDataContext(state.line);
      const rep = computeWeeklyReport(ctx, state);
      lastWeeklyReport = rep;

      container.innerHTML = `
        <div id="rcLoadingBanner" class="rc-loading-bar ${state.loadingText ? '' : 'hidden'}">
          <span class="rc-loading-text">${C.escapeHtml(state.loadingText)}</span>
          <div style="width:180px;"><div class="rc-progress-track"><div class="rc-progress-fill" style="width:${state.loadingPct}%;"></div></div></div>
        </div>

        <!-- 1. REKAP MINGGUAN CCT VS WOS (W1–W5) -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">Rekap Mingguan CCT vs WOS — ${C.escapeHtml(rep.refMonthLabel)}</h3>
              <p class="rc-panel-meta">Klik baris minggu (W1–W5) untuk berpindah ke siklus minggu tersebut</p>
            </div>
          </div>
          <div class="rc-table-wrap custom-scroll">
            <table class="rc-table">
              <thead>
                <tr class="rc-head-row-1">
                  <th rowspan="2">Minggu</th>
                  <th rowspan="2">Rentang Tanggal</th>
                  <th colspan="4" class="rc-center rc-col-sep">CCT (Output)</th>
                  <th colspan="4" class="rc-center rc-col-sep">WOS</th>
                </tr>
                <tr class="rc-head-row-2">
                  <th class="rc-num rc-col-sep">Target</th>
                  <th class="rc-num">Actual</th>
                  <th class="rc-num">Gap</th>
                  <th class="rc-center">Rasio %</th>
                  <th class="rc-num rc-col-sep">Target</th>
                  <th class="rc-num">Actual</th>
                  <th class="rc-num">Gap</th>
                  <th class="rc-center">Rasio %</th>
                </tr>
              </thead>
              <tbody>
                ${rep.weeklyRecap.map(w => `
                  <tr class="rc-row-clickable ${w.isActive ? 'rc-row-active' : ''}" data-jump-week="${w.monIso}">
                    <td><strong>${w.weekLabel}</strong></td>
                    <td>${C.escapeHtml(w.rangeText)}</td>
                    <td class="rc-num rc-col-sep">${fmtNum(w.cctTarget)}</td>
                    <td class="rc-num"><strong>${fmtNum(w.cctActual)}</strong></td>
                    <td class="rc-num" style="color:${w.cctGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(w.cctGap)}</td>
                    <td class="rc-center">${w.cctPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(w.cctPct)}">${w.cctPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                    <td class="rc-num rc-col-sep">${fmtNum(w.wosTarget)}</td>
                    <td class="rc-num"><strong>${fmtNum(w.wosActual)}</strong></td>
                    <td class="rc-num" style="color:${w.wosGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(w.wosGap)}</td>
                    <td class="rc-center">${w.wosPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(w.wosPct)}">${w.wosPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
            </table>
          </div>
        </section>

        <!-- 2. SPREADSHEET MINGGUAN DENGAN STICKY COLUMNS -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">${rep.subMode === 'attendance' ? 'Spreadsheet Absensi Mingguan (Senin–Jumat)' : `Spreadsheet Achievements Mingguan — ${C.escapeHtml(state.weeklyOutputType)} (Senin–Minggu)`}</h3>
              <p class="rc-panel-meta">Periode ${C.escapeHtml(rep.rangeLabel)} · ${rep.sheet.mpRows.length} MP${rep.sheet.totals.nsCount > 0 ? ` · ${rep.sheet.totals.nsCount} MP NS dikecualikan dari % kehadiran lini` : ''}</p>
            </div>
          </div>
          ${renderSpreadsheetTableHtml(rep.dates, rep.sheet, rep.subMode, state.weeklyOutputType, state.weeklyHideDetail, 'Mingguan')}
        </section>
      `;

      container.querySelectorAll('[data-jump-week]').forEach(tr => {
        tr.addEventListener('click', () => {
          state.weekAnchorIso = tr.dataset.jumpWeek;
          renderAll();
        });
      });

      if (rep.subMode === 'attendance') bindAttendanceCellHovers(container);
    }

    /* -----------------------------------------------------------------------
       RENDER MONTHLY & YEARLY VIEW
       ----------------------------------------------------------------------- */
    function renderMonthlyView(container) {
      const ctx = createLineDataContext(state.line);
      const rep = computeMonthlyReport(ctx, state);
      lastMonthlyReport = rep;

      const yrLoaded = state.yearlyLoadedYears.has(`${state.line}|${rep.y}`);
      const yt = rep.yearlyTotal;

      container.innerHTML = `
        <div id="rcLoadingBanner" class="rc-loading-bar ${state.loadingText ? '' : 'hidden'}">
          <span class="rc-loading-text">${C.escapeHtml(state.loadingText)}</span>
          <div style="width:180px;"><div class="rc-progress-track"><div class="rc-progress-fill" style="width:${state.loadingPct}%;"></div></div></div>
        </div>

        <!-- 1. ON-DEMAND YEARLY DATA LOADER BANNER -->
        <div class="rc-year-banner">
          <div>
            <strong style="font-size:13px;color:#0f172a;">Konsolidasi Data 1 Tahun Berjalan (${rep.y})</strong>
            <div style="font-size:12px;color:#64748b;margin-top:2px;">
              ${yrLoaded
                ? `Seluruh bulan tahun ${rep.y} sudah dimuat ke cache lokal untuk perbandingan tahunan.`
                : `Muat data Januari–Desember ${rep.y} secara on-demand agar muat awal tetap cepat dan hemat kuota Supabase.`}
            </div>
          </div>
          <button type="button" class="rc-btn rc-btn-accent" id="rcBtnLoadYear">
            ${C.ICONS.refresh}<span>Display Data 1 Tahun Berjalan dari Januari</span>
          </button>
        </div>

        <!-- 2. REKAP BULANAN CCT VS WOS (12 BULAN / TAHUNAN) -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">Rekap Bulanan CCT vs WOS — Tahun ${rep.y}</h3>
              <p class="rc-panel-meta">Klik baris bulan untuk langsung berpindah ke bulan tersebut</p>
            </div>
          </div>
          <div class="rc-table-wrap rc-table-wrap-compact custom-scroll">
            <table class="rc-table">
              <thead>
                <tr class="rc-head-row-1">
                  <th rowspan="2">Bulan</th>
                  <th colspan="4" class="rc-center rc-col-sep">CCT (Output)</th>
                  <th colspan="4" class="rc-center rc-col-sep">WOS</th>
                </tr>
                <tr class="rc-head-row-2">
                  <th class="rc-num rc-col-sep">Target</th>
                  <th class="rc-num">Actual</th>
                  <th class="rc-num">Gap</th>
                  <th class="rc-center">Rasio %</th>
                  <th class="rc-num rc-col-sep">Target</th>
                  <th class="rc-num">Actual</th>
                  <th class="rc-num">Gap</th>
                  <th class="rc-center">Rasio %</th>
                </tr>
              </thead>
              <tbody>
                ${rep.yearlyRecap.map(mr => `
                  <tr class="rc-row-clickable ${mr.isActive ? 'rc-row-active' : ''}" data-jump-month="${mr.month}">
                    <td><strong>${C.escapeHtml(mr.label)}</strong>${!mr.hasData ? ' <span style="font-size:10.5px;color:#94a3b8;font-weight:500;">(belum dimuat)</span>' : ''}</td>
                    <td class="rc-num rc-col-sep">${fmtNum(mr.cctTarget)}</td>
                    <td class="rc-num"><strong>${fmtNum(mr.cctActual)}</strong></td>
                    <td class="rc-num" style="color:${mr.cctGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(mr.cctGap)}</td>
                    <td class="rc-center">${mr.cctPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(mr.cctPct)}">${mr.cctPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                    <td class="rc-num rc-col-sep">${fmtNum(mr.wosTarget)}</td>
                    <td class="rc-num"><strong>${fmtNum(mr.wosActual)}</strong></td>
                    <td class="rc-num" style="color:${mr.wosGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(mr.wosGap)}</td>
                    <td class="rc-center">${mr.wosPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(mr.wosPct)}">${mr.wosPct.toFixed(1)}%</span>` : '<span class="rc-pct-muted">-</span>'}</td>
                  </tr>
                `).join('')}
              </tbody>
              <tfoot>
                <tr class="rc-total-row">
                  <td>TOTAL TAHUN ${rep.y}</td>
                  <td class="rc-num rc-col-sep">${fmtNum(yt.cctTarget)}</td>
                  <td class="rc-num">${fmtNum(yt.cctActual)}</td>
                  <td class="rc-num" style="color:${yt.cctGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(yt.cctGap)}</td>
                  <td class="rc-center">${yt.cctPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(yt.cctPct)}">${yt.cctPct.toFixed(1)}%</span>` : '-'}</td>
                  <td class="rc-num rc-col-sep">${fmtNum(yt.wosTarget)}</td>
                  <td class="rc-num">${fmtNum(yt.wosActual)}</td>
                  <td class="rc-num" style="color:${yt.wosGap >= 0 ? '#15803d' : '#b91c1c'};">${fmtGap(yt.wosGap)}</td>
                  <td class="rc-center">${yt.wosPct !== null ? `<span class="rc-cell-pct ${getPctBadgeClass(yt.wosPct)}">${yt.wosPct.toFixed(1)}%</span>` : '-'}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        </section>

        <!-- 3. SPREADSHEET 1 BULAN PENUH (TGL 1 S/D AKHIR BULAN) -->
        <section class="rc-panel">
          <div class="rc-panel-head">
            <div>
              <h3 class="rc-panel-title">${rep.subMode === 'attendance' ? `Matriks Absensi Harian — ${C.escapeHtml(rep.monthLabel)}` : `Spreadsheet Achievements Bulanan (${C.escapeHtml(state.monthlyOutputType)}) — ${C.escapeHtml(rep.monthLabel)}`}</h3>
              <p class="rc-panel-meta">Tgl 1 s/d ${rep.dates.length} ${C.escapeHtml(rep.monthLabel)} · ${rep.sheet.mpRows.length} MP${rep.sheet.totals.nsCount > 0 ? ` · ${rep.sheet.totals.nsCount} MP NS dikecualikan dari % kehadiran lini` : ''}</p>
            </div>
          </div>
          ${renderSpreadsheetTableHtml(rep.dates, rep.sheet, rep.subMode, state.monthlyOutputType, state.monthlyHideDetail, 'Bulanan')}
        </section>
      `;

      const loadYrBtn = container.querySelector('#rcBtnLoadYear');
      if (loadYrBtn) loadYrBtn.addEventListener('click', handleLoadFullYear);

      container.querySelectorAll('[data-jump-month]').forEach(tr => {
        tr.addEventListener('click', async () => {
          state.monthlyMonth = Number(tr.dataset.jumpMonth);
          setLoading(`Memuat data ${C.MONTH_LABELS[state.monthlyMonth - 1]} ${state.monthlyYear}...`, 50);
          await fetchLineMonthFromCloud(state.line, state.monthlyYear, state.monthlyMonth, false);
          setLoading('', 0);
          renderAll();
        });
      });

      if (rep.subMode === 'attendance') bindAttendanceCellHovers(container);
    }

    /* -----------------------------------------------------------------------
       MAIN RENDER ORCHESTRATION
       ----------------------------------------------------------------------- */
    function renderBodyOnly() {
      if (destroyed) return;
      hideHoverCard(true);
      const container = q('#rcContent');
      if (!container) return;
      if (state.activeTab === 'daily') renderDailyView(container);
      else if (state.activeTab === 'weekly') renderWeeklyView(container);
      else renderMonthlyView(container);
    }

    function renderAll() {
      if (destroyed) return;
      rootEl.querySelectorAll('.rc-main-tab').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.tab === state.activeTab);
      });
      renderToolbar();
      renderBodyOnly();
    }

    // Bind Topbar events
    rootEl.querySelectorAll('.rc-main-tab').forEach(btn => {
      btn.addEventListener('click', () => {
        state.activeTab = btn.dataset.tab;
        renderAll();
      });
    });

    const lineSelEl = q('#rcLineSelect');
    if (lineSelEl) {
      lineSelEl.addEventListener('change', (e) => {
        state.line = e.target.value;
        state.dailyStationFilter = '';
        renderAll();
      });
    }

    const closeBtn = q('#rcBtnClose');
    if (closeBtn && typeof opts.onClose === 'function') {
      closeBtn.addEventListener('click', () => {
        hideHoverCard(true);
        opts.onClose();
      });
    }

    // Initial render
    renderAll();

    return {
      refresh: () => renderAll(),
      cancel: () => {
        destroyed = true;
        hideHoverCard(true);
      }
    };
  }

  /* =========================================================================
     MODAL HOST & PUBLIC API (BACKWARD COMPATIBLE WITH line-app.js & adm/resume.html)
     ========================================================================= */
  let activeModalHandle = null;

  function openModal(options) {
    let backdrop = document.getElementById('resumeReportModalBackdrop');
    if (!backdrop) {
      backdrop = document.createElement('div');
      backdrop.id = 'resumeReportModalBackdrop';
      backdrop.className = 'modal-backdrop';
      backdrop.innerHTML = `<div class="modal-card resume-modal-card" id="resumeReportModalHost"></div>`;
      document.body.appendChild(backdrop);
      backdrop.addEventListener('click', (e) => {
        if (e.target === backdrop) {
          if (activeModalHandle && typeof activeModalHandle.cancel === 'function') {
            activeModalHandle.cancel();
            activeModalHandle = null;
          }
          hideHoverCard(true);
          backdrop.classList.add('hidden');
        }
      });
    }
    if (activeModalHandle && typeof activeModalHandle.cancel === 'function') {
      activeModalHandle.cancel();
      activeModalHandle = null;
    }
    backdrop.classList.remove('hidden');
    const host = document.getElementById('resumeReportModalHost');
    activeModalHandle = createResumeWorkspace(host, {
      isModal: true,
      lockedLine: options && options.line ? options.line : null,
      onClose: () => {
        if (activeModalHandle && typeof activeModalHandle.cancel === 'function') {
          activeModalHandle.cancel();
          activeModalHandle = null;
        }
        hideHoverCard(true);
        backdrop.classList.add('hidden');
      }
    });
  }

  window.ResumeReportModule = {
    openModal,
    mountPage: (el, opts) => createResumeWorkspace(el, opts),
    computeResumeReport: (st) => {
      const ctx = createLineDataContext((st && st.line) || 'ALL');
      return computeDailyReport(ctx, {
        dailyDate: (st && st.dailyDate) || toIso(new Date()),
        dailyOutputType: 'CCT',
        dailyShift: (st && st.shift) || 'ALL',
        dailyCategory: 'ALL'
      });
    }
  };

  if (window.RESUME_PAGE_MODE) {
    const boot = () => {
      const mount = document.createElement('div');
      mount.style.height = '100%';
      mount.style.display = 'flex';
      mount.style.flexDirection = 'column';
      document.body.innerHTML = '';
      document.body.appendChild(mount);
      const pageHandle = createResumeWorkspace(mount, { isModal: false });
      if (typeof C.mountSyncBanner === 'function') {
        C.mountSyncBanner('', () => {
          if (pageHandle && typeof pageHandle.refresh === 'function') {
            pageHandle.refresh();
          }
        });
      }
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
