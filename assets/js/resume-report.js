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

  const IMAGE_ICON_SVG = '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect width="18" height="18" x="3" y="3" rx="2"/><circle cx="9" cy="9" r="2"/><path d="m21 15-3.086-3.086a2 2 0 0 0-2.828 0L6 21"/></svg>';
  const FONT_SANS = '"Inter", "Plus Jakarta Sans", -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
  const FONT_MONO = '"JetBrains Mono", "Fira Code", ui-monospace, SFMono-Regular, monospace';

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
    if (canon === 'WIRE COLLECT' && typeof C.loadWireCollectSectionRoster === 'function') {
      const secPool = C.loadWireCollectSectionRoster() || [];
      const seen = new Set();
      const merged = [];
      [...(Array.isArray(direct) ? direct : []), ...secPool].forEach(mp => {
        if (!mp) return;
        const k = String(mp.nik || '').trim().toUpperCase();
        if (!k || seen.has(k)) return;
        seen.add(k);
        merged.push(mp);
      });
      return merged;
    }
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
      // Aturan Achievements: Indirect dan Supporting otomatis dianulir (non-target)
      if (cat === 'Indirect' || cat === 'Supporting') {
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
      const base = (typeof C.resolveSectionTargetForDate === 'function')
        ? C.resolveSectionTargetForDate(cfg, sec, dateObj)
        : ((cfg.main && cfg.main[sec]) || { output: 0, wos: 0 });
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
      if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, y, m, d)) {
        const tgt = getTargetForMpOnDate(line, mp, dateObj);
        return {
          isPreJoin: true,
          attCode: '',
          isPresent: false,
          isAbsent: false,
          isLibur: false,
          hasCct: false,
          hasWos: false,
          hasDt: false,
          hasOutputRecord: false,
          actualCct: 0,
          actualWos: 0,
          downtime: 0,
          baseCct: 0,
          baseWos: 0,
          ratioPct: 0,
          tenure: tgt.tenure,
          effTargetCct: 0,
          effTargetWos: 0,
          cctPct: null,
          wosPct: null,
          note: `Belum bergabung (Join: ${mp.joinDate || '-'})`
        };
      }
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
      // Hanya MP Direct yang dihitung target & realisasi Achievements
      const isEligibleOutput = !isLibur && (isPresent || hasOutputRecord) && mp.category === 'Direct';

      const effTargetCct = isEligibleOutput ? tgt.tenureCct : 0;
      const effTargetWos = isEligibleOutput ? tgt.tenureWos : 0;

      const cctPct = effTargetCct > 0 ? (actualCct / effTargetCct) * 100 : (isEligibleOutput && hasCct && actualCct > 0 ? 100 : null);
      const wosPct = effTargetWos > 0 ? (actualWos / effTargetWos) * 100 : (isEligibleOutput && hasWos && actualWos > 0 ? 100 : null);
      const note = getAttendanceNote(line, mp, y, m, d, attCode);

      return {
        isPreJoin: false,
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

    function getMpPositiveOutputInDates(line, mp, dates, metricMode) {
      if (!mp || mp.category !== 'Direct') return 0;
      const mode = metricMode || 'ANY';
      let sum = 0;
      for (let i = 0; i < dates.length; i++) {
        const dt = dates[i];
        const y = dt.getFullYear();
        const m = dt.getMonth() + 1;
        const d = dt.getDate();
        if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, y, m, d)) continue;
        const attMap = getAttStore(line, y, m);
        const ach = getAchStore(line, y, m);
        const attCode = normalizeAttCode(resolveDayVal(attMap, mp.primaryNik, mp.altNiks, d));
        const achStatus = resolveDayVal(ach.STATUS, mp.primaryNik, mp.altNiks, d) || '';
        if (achStatus === 'LIBUR' || attCode === 'LIBUR' || attCode === 'OFF' || attCode === 'L') continue;
        if (mode === 'CCT' || mode === 'ANY') {
          const rc = resolveDayVal(ach.OUTPUT, mp.primaryNik, mp.altNiks, d);
          if (rc !== undefined && rc !== '' && Number.isFinite(Number(rc)) && Number(rc) > 0) sum += Number(rc);
        }
        if (mode === 'WOS' || mode === 'ANY') {
          const rw = resolveDayVal(ach.WOS, mp.primaryNik, mp.altNiks, d);
          if (rw !== undefined && rw !== '' && Number.isFinite(Number(rw)) && Number(rw) > 0) sum += Number(rw);
        }
      }
      return sum;
    }

    function getMpPositiveOutputInMonth(line, mp, y, m, metricMode) {
      if (!mp || mp.category !== 'Direct') return 0;
      const mode = metricMode || 'ANY';
      const attMap = getAttStore(line, y, m);
      const ach = getAchStore(line, y, m);
      const daysInMonth = new Date(y, m, 0).getDate();
      let sum = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, y, m, d)) continue;
        const attCode = normalizeAttCode(resolveDayVal(attMap, mp.primaryNik, mp.altNiks, d));
        const achStatus = resolveDayVal(ach.STATUS, mp.primaryNik, mp.altNiks, d) || '';
        if (achStatus === 'LIBUR' || attCode === 'LIBUR' || attCode === 'OFF' || attCode === 'L') continue;
        if (mode === 'CCT' || mode === 'ANY') {
          const rc = resolveDayVal(ach.OUTPUT, mp.primaryNik, mp.altNiks, d);
          if (rc !== undefined && rc !== '' && Number.isFinite(Number(rc)) && Number(rc) > 0) sum += Number(rc);
        }
        if (mode === 'WOS' || mode === 'ANY') {
          const rw = resolveDayVal(ach.WOS, mp.primaryNik, mp.altNiks, d);
          if (rw !== undefined && rw !== '' && Number.isFinite(Number(rw)) && Number(rw) > 0) sum += Number(rw);
        }
      }
      return sum;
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

    function getWcShiftUnitTargetForDay(y, m, d, shKey) {
      const ach = getAchStore('WIRE COLLECT', y, m);
      const meta = C.loadMonthStore('wc_pp_meta', 'WIRE COLLECT', y, m, () => ({ A: {}, B: {}, SUMMARY: {} }));
      const unitNik = shKey === 'A' ? 'WC_SHIFT_A' : 'WC_SHIFT_B';
      const rec = meta && meta[shKey] && (meta[shKey][d] || meta[shKey][String(d)]);
      const manualVal = rec && (rec.target !== undefined ? rec.target : rec.TARGET);
      if (manualVal !== undefined && manualVal !== '' && Number.isFinite(Number(manualVal)) && Number(manualVal) > 0) {
        return Number(manualVal);
      }
      const rawOut = resolveDayVal(ach.OUTPUT, unitNik, null, d);
      const hasOut = rawOut !== undefined && rawOut !== '' && Number.isFinite(Number(rawOut)) && Number(rawOut) > 0;
      const hasRecOut = rec && ((Number(rec.output || 0) > 0) || (Number(rec.hkw || 0) > 0) || (Number(rec.cc || 0) > 0));
      if (!hasOut && !hasRecOut) return 0;

      const cfg = targetCache.get('WIRE COLLECT') || C.loadLineTargetConfig('WIRE COLLECT');
      const iso = `${y}-${pad2(m)}-${pad2(d)}`;
      const resolved = typeof C.resolveWcTargetForDate === 'function'
        ? C.resolveWcTargetForDate(cfg, iso)
        : null;
      if (!resolved) return 0;
      if (rec && rec.mode === 'CC') {
        const ccTotal = Number(resolved.targetCc || 0);
        if (ccTotal <= 0) return 0;
        const halfCc = Math.round(ccTotal / 2);
        return shKey === 'A' ? halfCc : Math.max(0, ccTotal - halfCc);
      }
      const dt = new Date(y, m - 1, d);
      const isWeekend = dt.getDay() === 0 || dt.getDay() === 6;
      if (isWeekend && Number(resolved.weekendGroupTarget || 0) > 0) {
        return Number(resolved.weekendGroupTarget);
      }
      const gA = Number(resolved.groupTarget || 0);
      const tot = Number(resolved.targetWireCollect || (gA * 2));
      return shKey === 'A' ? gA : Math.max(0, tot - gA);
    }

    function getWcShiftTargetForDay(y, m, d, shiftFilter) {
      if (!targetLines.includes('WIRE COLLECT')) return 0;
      let sum = 0;
      if (!shiftFilter || shiftFilter === 'ALL') {
        sum += getWcShiftUnitTargetForDay(y, m, d, 'A');
        sum += getWcShiftUnitTargetForDay(y, m, d, 'B');
      } else if (shiftFilter === 'A_NS' || shiftFilter === 'Shift A') {
        sum += getWcShiftUnitTargetForDay(y, m, d, 'A');
      } else if (shiftFilter === 'B_NS' || shiftFilter === 'Shift B') {
        sum += getWcShiftUnitTargetForDay(y, m, d, 'B');
      }
      return sum;
    }

    return {
      targetLines,
      rosterByLine,
      getAttStore,
      getAchStore,
      getTargetForMpOnDate,
      getMpDaySnapshot,
      getMpPositiveOutputInDates,
      getMpPositiveOutputInMonth,
      getFilteredEntries,
      getWcShiftActualForDay,
      getWcShiftUnitTargetForDay,
      getWcShiftTargetForDay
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
    // Absensi & dasar roster mengambil seluruh MP sesuai filter (Direct, Supporting, Indirect)
    const entries = ctx.getFilteredEntries(state.dailyShift, state.dailyCategory || 'ALL', 'daily');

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

    const excludedAchStats = { indirect: 0, supporting: 0, zeroDirect: 0, total: 0 };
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

    // Pre-evaluasi keaktifan output bulan berjalan per MP (untuk anulir Direct yg outputnya 0 terus)
    const monthActiveAnyMap = new Map();
    const monthActiveTypeMap = new Map();
    entries.forEach(({ line, isWC, mp }) => {
      const k = `${line}|${mp.primaryNik}`;
      if (isWC || mp.category !== 'Direct') {
        monthActiveAnyMap.set(k, false);
        monthActiveTypeMap.set(k, false);
      } else {
        const posAny = ctx.getMpPositiveOutputInMonth(line, mp, y, m, 'ANY') > 0;
        const posActive = ctx.getMpPositiveOutputInMonth(line, mp, y, m, outType) > 0;
        monthActiveAnyMap.set(k, posAny);
        monthActiveTypeMap.set(k, posActive);
      }
    });

    entries.forEach(({ line, isWC, mp }) => {
      if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, y, m, d)) return;
      totalMp++;
      categoryCounts[mp.category] = (categoryCounts[mp.category] || 0) + 1;
      if (mp.isNs) nsExcludedCount++;

      const snap = ctx.getMpDaySnapshot(line, mp, y, m, d, dt);
      const st = snap.attCode;
      const mpKey = `${line}|${mp.primaryNik}`;

      // 1. ABSENSI — Selalu mencatat SEMUA MP (Direct, Supporting, Indirect, termasuk 0 output)
      if (statusBuckets[st]) {
        statusBuckets[st].push({
          nik: mp.nik,
          name: mp.name,
          line,
          category: mp.category,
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

      if (st === 'H' && mp.category === 'Direct') {
        presentForCapacity++;
      }

      if (snap.isAbsent) {
        absentList.push({
          nik: mp.nik,
          name: mp.name,
          line,
          category: mp.category,
          section: mp.section || '-',
          shift: mp.shiftBucket,
          isNs: mp.isNs,
          status: st,
          statusLabel: (STATUS_META[st] && STATUS_META[st].label) || st,
          note: snap.note
        });
      }

      // 2. ACHIEVEMENTS — Otomatis anulir Indirect, Supporting, & Direct yg outputnya 0 terus
      let achExcludeReason = '';
      if (!isWC) {
        if (mp.category === 'Indirect') {
          achExcludeReason = 'indirect';
          excludedAchStats.indirect++;
          excludedAchStats.total++;
        } else if (mp.category === 'Supporting') {
          achExcludeReason = 'supporting';
          excludedAchStats.supporting++;
          excludedAchStats.total++;
        } else if (!monthActiveTypeMap.get(mpKey) && !monthActiveAnyMap.get(mpKey)) {
          achExcludeReason = 'direct_zero';
          excludedAchStats.zeroDirect++;
          excludedAchStats.total++;
        }
      } else {
        achExcludeReason = 'wc_summary_unit';
      }

      const isAchIncluded = !isWC && achExcludeReason === '';
      const rowEffCctTgt = isAchIncluded ? snap.effTargetCct : 0;
      const rowEffCctAct = isAchIncluded ? snap.actualCct : 0;
      const rowEffWosTgt = isAchIncluded ? snap.effTargetWos : 0;
      const rowEffWosAct = isAchIncluded ? snap.actualWos : 0;
      const rowBaseCct = isAchIncluded ? snap.baseCct : 0;
      const rowBaseWos = isAchIncluded ? snap.baseWos : 0;
      const rowCctPct = isAchIncluded ? snap.cctPct : null;
      const rowWosPct = isAchIncluded ? snap.wosPct : null;

      if (isAchIncluded) {
        totalTargetCct += rowEffCctTgt;
        totalActualCct += rowEffCctAct;
        totalTargetWos += rowEffWosTgt;
        totalActualWos += rowEffWosAct;
        totalDowntime += snap.downtime;
      }

      const activeTarget = outType === 'WOS' ? rowEffWosTgt : rowEffCctTgt;
      const activeBase = outType === 'WOS' ? rowBaseWos : rowBaseCct;
      const activeActual = outType === 'WOS' ? rowEffWosAct : rowEffCctAct;
      const activePct = outType === 'WOS' ? rowWosPct : rowCctPct;

      if (isAchIncluded && (activeTarget > 0 || activeActual > 0)) {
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
        isAchIncluded,
        achExcludeReason,
        nik: mp.nik || '-',
        name: mp.name || '-',
        category: mp.category,
        section: mp.section || '-',
        shift: mp.shiftBucket,
        isNs: mp.isNs,
        joinDate: mp.joinDate || '',
        tenure: snap.tenure,
        ratioPct: isAchIncluded ? snap.ratioPct : 0,
        baseCct: rowBaseCct,
        baseWos: rowBaseWos,
        effTargetCct: rowEffCctTgt,
        effTargetWos: rowEffWosTgt,
        actualCct: rowEffCctAct,
        actualWos: rowEffWosAct,
        cctPct: rowCctPct,
        wosPct: rowWosPct,
        activeBase,
        activeTarget,
        activeActual,
        activePct,
        downtime: isAchIncluded ? snap.downtime : 0,
        attCode: st || '-',
        isPresent: snap.isPresent,
        isAbsent: snap.isAbsent,
        note: snap.note
      });
    });

    // Include Wire Collect per-shift output & target if applicable
    if (ctx.targetLines.includes('WIRE COLLECT')) {
      const wcOut = ctx.getWcShiftActualForDay(y, m, d, state.dailyShift);
      const wcTgt = ctx.getWcShiftTargetForDay(y, m, d, state.dailyShift);
      totalActualCct += wcOut;
      totalTargetCct += wcTgt;
      if (outType === 'CCT') {
        const achWc = ctx.getAchStore('WIRE COLLECT', y, m);
        WC_SHIFT_UNITS.forEach(u => {
          if (!matchesDailyShift({ shift: u.shift }, state.dailyShift)) return;
          const shKey = u.nik === 'WC_SHIFT_A' ? 'A' : 'B';
          const uOut = Number(resolveDayVal(achWc.OUTPUT, u.nik, null, d) || 0);
          const uTgt = ctx.getWcShiftUnitTargetForDay(y, m, d, shKey);
          if (uOut > 0 || uTgt > 0) {
            const stKey = u.name;
            if (!stationMap.has(stKey)) {
              stationMap.set(stKey, { station: stKey, target: 0, actual: 0, mpCount: 0, downtime: 0 });
            }
            const sObj = stationMap.get(stKey);
            sObj.target += uTgt;
            sObj.actual += uOut;
            sObj.mpCount += 1;
          }
        });
      }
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

    // Top 3 MVP Operators (Direct aktif saja dengan actual > 0)
    const mvps = rosterRows
      .filter(r => r.isAchIncluded && r.activeActual > 0)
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

    // Monthly Daily Recap Table (Day 1 to end of active month): CCT vs WOS side-by-side (Direct aktif only)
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
        if (isWC || mp.category !== 'Direct') return;
        const mpKey = `${line}|${mp.primaryNik}`;
        if (!monthActiveAnyMap.get(mpKey)) return;
        const snap = ctx.getMpDaySnapshot(line, mp, y, m, day, dayDt);
        dCctTgt += snap.effTargetCct;
        dCctAct += snap.actualCct;
        dWosTgt += snap.effTargetWos;
        dWosAct += snap.actualWos;
      });
      if (ctx.targetLines.includes('WIRE COLLECT')) {
        dCctAct += ctx.getWcShiftActualForDay(y, m, day, state.dailyShift);
        dCctTgt += ctx.getWcShiftTargetForDay(y, m, day, state.dailyShift);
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
      const aInc = a.isAchIncluded ? 1 : 0;
      const bInc = b.isAchIncluded ? 1 : 0;
      if (bInc !== aInc) return bInc - aInc;
      const aAct = a.activeActual > 0 ? 1 : 0;
      const bAct = b.activeActual > 0 ? 1 : 0;
      if (bAct !== aAct) return bAct - aAct;
      const pa = a.activePct !== null ? a.activePct : -1;
      const pb = b.activePct !== null ? b.activePct : -1;
      if (pb !== pa) return pb - pa;
      if (b.activeActual !== a.activeActual) return b.activeActual - a.activeActual;
      return a.name.localeCompare(b.name);
    });

    // Absensi rows (seluruh MP, urut abjad/stasiun agar rapi)
    const attendanceRows = rosterRows.slice().sort((a, b) => {
      const catRank = { Direct: 1, Supporting: 2, Indirect: 3 };
      const ra = catRank[a.category] || 9;
      const rb = catRank[b.category] || 9;
      if (ra !== rb) return ra - rb;
      return a.name.localeCompare(b.name);
    });

    const achievementRows = rosterRows.filter(r => r.isAchIncluded);

    // WhatsApp Confirmation Text
    const lineLabel = ctx.targetLines.length === 1 ? `Line ${ctx.targetLines[0]}` : `Semua Line (${ctx.targetLines.length} Line)`;
    const shiftLabel = state.dailyShift === 'ALL' ? 'Semua Shift' : state.dailyShift;
    const waLines = [
      `*LAPORAN HARIAN PRODUKSI & ABSENSI*`,
      `Lini : ${lineLabel}`,
      `Tanggal : ${formatIndoDate(state.dailyDate)}`,
      `Shift : ${shiftLabel}`,
      ``,
      `*1. KONFIRMASI ABSENSI (SEMUA MP)*`,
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
      `*2. REALISASI PRODUKSI (${outType} · Direct Aktif ${achievementRows.length} MP)*`,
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
        achActiveMpCount: achievementRows.length,
        categoryCounts,
        totalDowntime,
        dtStatus,
        dtTone,
        lostHours,
        remainingCapPct
      },
      excludedAchStats,
      statusBuckets,
      absentList,
      stations,
      rosterRows,
      attendanceRows,
      achievementRows,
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

  function computeSpreadsheetRows(ctx, dates, shiftFilter, catFilter, searchQuery, outType, subMode) {
    const mode = subMode || 'achievements';
    const isAchMode = mode === 'achievements';
    const q = String(searchQuery || '').trim().toLowerCase();
    // Pada Achievements, abaikan dropdown kategori non-Direct dan ambil semua untuk disaring & dihitung anulirnya
    const effectiveCat = isAchMode ? 'ALL' : (catFilter || 'ALL');

    const entries = ctx.getFilteredEntries(shiftFilter, effectiveCat, 'spreadsheet').filter(({ mp }) => {
      if (!q) return true;
      return `${mp.nik || ''} ${mp.name || ''} ${mp.section || ''} ${mp.category || ''}`.toLowerCase().includes(q);
    });

    const mpRows = [];
    const dayTotals = dates.map(() => ({
      target: 0,
      actual: 0,
      h: 0, s: 0, i: 0, a: 0, c: 0, gh: 0
    }));

    const excludedCounts = { indirect: 0, supporting: 0, zeroDirect: 0, total: 0 };

    let lineTargetSum = 0;
    let lineActualSum = 0;
    let lineH = 0, lineS = 0, lineI = 0, lineA = 0, lineC = 0, lineGH = 0;
    let lineEligibleTargetDays = 0;
    let lineEligibleHadir = 0;
    let nsCount = 0;

    entries.forEach(({ line, isWC, mp }) => {
      if (isAchMode) {
        if (isWC) return;
        if (mp.category === 'Indirect') {
          excludedCounts.indirect++;
          excludedCounts.total++;
          return;
        }
        if (mp.category === 'Supporting') {
          excludedCounts.supporting++;
          excludedCounts.total++;
          return;
        }
      }

      const dayCells = [];
      let rowTarget = 0;
      let rowActual = 0;
      let rH = 0, rS = 0, rI = 0, rA = 0, rC = 0, rGH = 0;
      let rTargetDays = 0;
      let joinedDaysCount = 0;

      dates.forEach((dt) => {
        const y = dt.getFullYear();
        const m = dt.getMonth() + 1;
        const d = dt.getDate();
        const isJoined = typeof C.isMpActiveOnDate !== 'function' || C.isMpActiveOnDate(mp, y, m, d);
        if (!isJoined) {
          dayCells.push({
            iso: toIso(dt),
            label: `${pad2(d)} ${C.MONTH_SHORT[m - 1]}`,
            dayName: DAY_NAMES_SHORT[dt.getDay()],
            target: 0,
            actual: 0,
            pct: null,
            attCode: '',
            note: `Belum bergabung (Join: ${mp.joinDate || '-'})`,
            isPresent: false,
            isPreJoin: true
          });
          return;
        }
        joinedDaysCount++;
        const snap = ctx.getMpDaySnapshot(line, mp, y, m, d, dt);

        const tgt = isWC ? 0 : (outType === 'WOS' ? snap.effTargetWos : snap.effTargetCct);
        const act = isWC ? 0 : (outType === 'WOS' ? snap.actualWos : snap.actualCct);
        const pct = tgt > 0 ? (act / tgt) * 100 : (act > 0 ? 100 : null);

        rowTarget += tgt;
        rowActual += act;

        const st = snap.attCode;
        if (st === 'H') { rH++; rTargetDays++; }
        else if (st === 'S') { rS++; rTargetDays++; }
        else if (st === 'I') { rI++; rTargetDays++; }
        else if (st === 'A') { rA++; rTargetDays++; }
        else if (st === 'C') { rC++; rTargetDays++; }
        else if (st === 'GH') { rGH++; rTargetDays++; }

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

      if (!isAchMode && joinedDaysCount === 0) return;

      // Anulir MP Direct yang outputnya 0 terus selama rentang tanggal Achievements
      if (isAchMode && !isWC && rowActual <= 0) {
        excludedCounts.zeroDirect++;
        excludedCounts.total++;
        return;
      }

      if (mp.isNs) nsCount++;
      dayCells.forEach((dc, idx) => {
        dayTotals[idx].target += dc.target;
        dayTotals[idx].actual += dc.actual;
        if (dc.attCode === 'H') dayTotals[idx].h++;
        else if (dc.attCode === 'S') dayTotals[idx].s++;
        else if (dc.attCode === 'I') dayTotals[idx].i++;
        else if (dc.attCode === 'A') dayTotals[idx].a++;
        else if (dc.attCode === 'C') dayTotals[idx].c++;
        else if (dc.attCode === 'GH') dayTotals[idx].gh++;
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

    // Include Wire Collect per-shift CCT totals + group summary rows if applicable
    if (outType === 'CCT' && ctx.targetLines.includes('WIRE COLLECT')) {
      WC_SHIFT_UNITS.forEach(u => {
        if (!matchesSpreadsheetShift({ shift: u.shift }, shiftFilter)) return;
        if (q && !`${u.nik} ${u.name} ${u.section} ${u.shift}`.toLowerCase().includes(q)) return;
        const shKey = u.nik === 'WC_SHIFT_A' ? 'A' : 'B';
        const unitDayCells = [];
        let uTgtSum = 0;
        let uActSum = 0;
        dates.forEach((dt, idx) => {
          const uy = dt.getFullYear();
          const um = dt.getMonth() + 1;
          const ud = dt.getDate();
          const achWc = ctx.getAchStore('WIRE COLLECT', uy, um);
          const rawV = resolveDayVal(achWc.OUTPUT, u.nik, null, ud);
          const uAct = (rawV !== undefined && rawV !== '' && Number.isFinite(Number(rawV))) ? Number(rawV) : 0;
          const uTgt = ctx.getWcShiftUnitTargetForDay(uy, um, ud, shKey);
          const uPct = uTgt > 0 ? (uAct / uTgt) * 100 : (uAct > 0 ? 100 : null);
          uActSum += uAct;
          uTgtSum += uTgt;
          dayTotals[idx].actual += uAct;
          dayTotals[idx].target += uTgt;
          lineActualSum += uAct;
          lineTargetSum += uTgt;
          unitDayCells.push({
            iso: toIso(dt),
            label: `${pad2(ud)} ${C.MONTH_SHORT[um - 1]}`,
            dayName: DAY_NAMES_SHORT[dt.getDay()],
            target: uTgt,
            actual: uAct,
            pct: uPct,
            attCode: '',
            note: '',
            isPresent: uAct > 0
          });
        });
        if (isAchMode && (uActSum > 0 || uTgtSum > 0)) {
          mpRows.push({
            line: 'WIRE COLLECT',
            nik: u.nik,
            name: u.name,
            section: 'WIRE COLLECT (GLOBAL)',
            category: 'Direct',
            shift: u.shift,
            isNs: false,
            days: unitDayCells,
            totalTarget: uTgtSum,
            totalActual: uActSum,
            totalPct: uTgtSum > 0 ? (uActSum / uTgtSum) * 100 : (uActSum > 0 ? 100 : null),
            h: 0, s: 0, i: 0, a: 0, c: 0, gh: 0,
            targetDays: 0,
            actualHadir: 0,
            attRate: null
          });
        }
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
      excludedCounts,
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

    // Weekly Recap CCT vs WOS (otomatis Direct aktif saja, anulir Indirect/Supporting/Direct 0-terus)
    const midWeek = addDays(monDate, 2);
    const refY = midWeek.getFullYear();
    const refM = midWeek.getMonth() + 1;
    const weeksInMonth = buildMonthWeeks(refY, refM);
    const directEntries = ctx.getFilteredEntries(state.weeklyShift, 'Direct', 'spreadsheet');

    const monthActiveCache = new Map();
    const isDirectActiveInMonth = (line, mp, yr, mo) => {
      const k = `${line}|${mp.primaryNik}|${yr}|${mo}`;
      if (!monthActiveCache.has(k)) {
        monthActiveCache.set(k, ctx.getMpPositiveOutputInMonth(line, mp, yr, mo, 'ANY') > 0);
      }
      return monthActiveCache.get(k);
    };

    const weeklyRecap = weeksInMonth.map(w => {
      let cctT = 0, cctA = 0, wosT = 0, wosA = 0;
      const cur = new Date(w.startDate);
      while (cur <= w.endDate) {
        const cy = cur.getFullYear();
        const cm = cur.getMonth() + 1;
        const cd = cur.getDate();
        directEntries.forEach(({ line, isWC, mp }) => {
          if (isWC || !isDirectActiveInMonth(line, mp, cy, cm)) return;
          const snap = ctx.getMpDaySnapshot(line, mp, cy, cm, cd, cur);
          cctT += snap.effTargetCct;
          cctA += snap.actualCct;
          wosT += snap.effTargetWos;
          wosA += snap.actualWos;
        });
        if (ctx.targetLines.includes('WIRE COLLECT')) {
          cctA += ctx.getWcShiftActualForDay(cy, cm, cd, state.weeklyShift);
          cctT += ctx.getWcShiftTargetForDay(cy, cm, cd, state.weeklyShift);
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
      state.weeklyOutputType,
      subMode
    );

    const lineLabel = ctx.targetLines.length === 1 ? `Line ${ctx.targetLines[0]}` : `Semua Line (${ctx.targetLines.length} Line)`;
    return {
      monIso: toIso(monDate),
      rangeLabel,
      refMonthLabel: `${C.MONTH_LABELS[refM - 1]} ${refY}`,
      lineLabel,
      shiftFilter: state.weeklyShift,
      catFilter: subMode === 'achievements' ? 'Direct Aktif' : (state.weeklyCategory || 'ALL'),
      outType: state.weeklyOutputType || 'CCT',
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
    const subMode = state.monthlySubMode || 'achievements';
    const daysInMonth = new Date(y, m, 0).getDate();
    const dates = [];
    for (let d = 1; d <= daysInMonth; d++) {
      dates.push(new Date(y, m - 1, d));
    }

    // Rekap tahunan CCT vs WOS hanya menghitung Direct aktif (Indirect, Supporting, & Direct 0-terus dianulir)
    const directEntries = ctx.getFilteredEntries(state.monthlyShift, 'Direct', 'spreadsheet');
    const yearlyRecap = [];
    let yrCctT = 0, yrCctA = 0, yrWosT = 0, yrWosA = 0;

    for (let mo = 1; mo <= 12; mo++) {
      const mDays = new Date(y, mo, 0).getDate();
      let cctT = 0, cctA = 0, wosT = 0, wosA = 0;

      let hasStoredAny = false;
      for (const line of ctx.targetLines) {
        const ach = ctx.getAchStore(line, y, mo);
        const att = ctx.getAttStore(line, y, mo);
        const wcMeta = line === 'WIRE COLLECT' ? C.loadMonthStore('wc_pp_meta', 'WIRE COLLECT', y, mo, () => ({ A: {}, B: {} })) : null;
        const hasWcMeta = Boolean(wcMeta && (Object.keys(wcMeta.A || {}).length > 0 || Object.keys(wcMeta.B || {}).length > 0));
        if (Object.keys(ach.OUTPUT || {}).length > 0 || Object.keys(ach.WOS || {}).length > 0 || Object.keys(att || {}).length > 0 || hasWcMeta) {
          hasStoredAny = true;
          break;
        }
      }

      if (hasStoredAny) {
        const activeDirectMonth = new Set();
        directEntries.forEach(({ line, isWC, mp }) => {
          if (!isWC && ctx.getMpPositiveOutputInMonth(line, mp, y, mo, 'ANY') > 0) {
            activeDirectMonth.add(`${line}|${mp.primaryNik}`);
          }
        });
        for (let d = 1; d <= mDays; d++) {
          const dayDt = new Date(y, mo - 1, d);
          directEntries.forEach(({ line, isWC, mp }) => {
            if (isWC || !activeDirectMonth.has(`${line}|${mp.primaryNik}`)) return;
            const snap = ctx.getMpDaySnapshot(line, mp, y, mo, d, dayDt);
            cctT += snap.effTargetCct;
            cctA += snap.actualCct;
            wosT += snap.effTargetWos;
            wosA += snap.actualWos;
          });
          if (ctx.targetLines.includes('WIRE COLLECT')) {
            cctA += ctx.getWcShiftActualForDay(y, mo, d, state.monthlyShift);
            cctT += ctx.getWcShiftTargetForDay(y, mo, d, state.monthlyShift);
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
      state.monthlyOutputType,
      subMode
    );

    const lineLabel = ctx.targetLines.length === 1 ? `Line ${ctx.targetLines[0]}` : `Semua Line (${ctx.targetLines.length} Line)`;
    return {
      y,
      m,
      monthLabel: `${C.MONTH_LABELS[m - 1]} ${y}`,
      lineLabel,
      shiftFilter: state.monthlyShift,
      catFilter: subMode === 'achievements' ? 'Direct Aktif' : (state.monthlyCategory || 'ALL'),
      outType: state.monthlyOutputType || 'CCT',
      dates,
      subMode,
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
     CLIENT-SIDE MULTI-PAGE CANVAS IMAGE REPORT RENDERER (NO ZIP, ONE BY ONE PNG)
     ========================================================================= */
  function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal membuat file gambar PNG.'));
      }, 'image/png', 1.0);
    });
  }

  function roundRectPath(ctx, x, y, w, h, r) {
    const rad = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + rad, y);
    ctx.lineTo(x + w - rad, y);
    ctx.quadraticCurveTo(x + w, y, x + w, y + rad);
    ctx.lineTo(x + w, y + h - rad);
    ctx.quadraticCurveTo(x + w, y + h, x + w - rad, y + h);
    ctx.lineTo(x + rad, y + h);
    ctx.quadraticCurveTo(x, y + h, x, y + h - rad);
    ctx.lineTo(x, y + rad);
    ctx.quadraticCurveTo(x, y, x + rad, y);
    ctx.closePath();
  }

  function fitCanvasText(ctx, text, maxW) {
    const s = String(text === undefined || text === null ? '' : text);
    if (ctx.measureText(s).width <= maxW) return s;
    let lo = 0;
    let hi = s.length;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ctx.measureText(`${s.slice(0, mid)}…`).width <= maxW) lo = mid;
      else hi = mid - 1;
    }
    return lo > 0 ? `${s.slice(0, lo)}…` : '';
  }

  function initCanvasSurface(canvas, w, h) {
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(0, 0, w, h);
    return ctx;
  }

  function drawHeaderBand(ctx, W, opts) {
    const H = 86;
    ctx.fillStyle = '#0f172a';
    ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = opts.accent || '#2563eb';
    ctx.fillRect(0, 0, 7, H);

    ctx.fillStyle = '#93c5fd';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillText(String(opts.kicker || 'REPORT CENTER').toUpperCase(), 28, 16);

    ctx.fillStyle = '#ffffff';
    ctx.font = `800 23px ${FONT_SANS}`;
    ctx.fillText(fitCanvasText(ctx, opts.title || '', W - 460), 28, 34);

    ctx.fillStyle = '#cbd5e1';
    ctx.font = `500 12.5px ${FONT_SANS}`;
    ctx.fillText(fitCanvasText(ctx, opts.subtitle || '', W - 460), 28, 63);

    if (opts.rightTitle || opts.rightSub) {
      ctx.textAlign = 'right';
      ctx.fillStyle = '#ffffff';
      ctx.font = `700 15px ${FONT_SANS}`;
      ctx.fillText(String(opts.rightTitle || ''), W - 28, 24);
      ctx.fillStyle = '#94a3b8';
      ctx.font = `500 12px ${FONT_MONO}`;
      ctx.fillText(String(opts.rightSub || ''), W - 28, 48);
      ctx.textAlign = 'left';
    }
    return H;
  }

  function drawFooterBand(ctx, W, H, pageNum, totalPages, noteText) {
    const fy = H - 36;
    ctx.fillStyle = '#e2e8f0';
    ctx.fillRect(0, fy, W, 1);
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, fy + 1, W, 35);

    ctx.fillStyle = '#64748b';
    ctx.font = `500 11px ${FONT_SANS}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const stamp = new Date().toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' });
    ctx.fillText(fitCanvasText(ctx, noteText || `Dicetak ${stamp}`, W - 240), 28, fy + 18);

    ctx.textAlign = 'right';
    ctx.fillStyle = '#0f172a';
    ctx.font = `700 11.5px ${FONT_MONO}`;
    ctx.fillText(`Halaman ${pageNum} / ${totalPages}`, W - 28, fy + 18);
    ctx.textAlign = 'left';
  }

  function drawCardBox(ctx, x, y, w, h, title, subtitle) {
    roundRectPath(ctx, x, y, w, h, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    if (title) {
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 14px ${FONT_SANS}`;
      ctx.textBaseline = 'top';
      ctx.textAlign = 'left';
      ctx.fillText(fitCanvasText(ctx, title, w - 32), x + 16, y + 14);
      if (subtitle) {
        ctx.fillStyle = '#64748b';
        ctx.font = `500 11.5px ${FONT_SANS}`;
        ctx.fillText(fitCanvasText(ctx, subtitle, w - 32), x + 16, y + 33);
      }
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(x, y + (subtitle ? 54 : 42), w, 1);
      return y + (subtitle ? 55 : 43);
    }
    return y + 14;
  }

  function drawKpiCardCanvas(ctx, x, y, w, h, kpi) {
    roundRectPath(ctx, x, y, w, h, 10);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    ctx.textBaseline = 'top';
    ctx.textAlign = 'left';
    ctx.fillStyle = '#475569';
    ctx.font = `700 12px ${FONT_SANS}`;
    ctx.fillText(fitCanvasText(ctx, kpi.label || '', w - 110), x + 16, y + 14);

    if (kpi.badgeText) {
      ctx.textAlign = 'right';
      ctx.fillStyle = kpi.badgeColor || '#0f172a';
      ctx.font = `800 13px ${FONT_MONO}`;
      ctx.fillText(kpi.badgeText, x + w - 16, y + 13);
      ctx.textAlign = 'left';
    }

    ctx.fillStyle = '#0f172a';
    ctx.font = `800 28px ${FONT_MONO}`;
    ctx.fillText(fitCanvasText(ctx, kpi.value || '0', w - 32), x + 16, y + 38);

    if (kpi.subValue) {
      ctx.textAlign = 'right';
      ctx.fillStyle = kpi.subColor || '#475569';
      ctx.font = `700 13px ${FONT_MONO}`;
      ctx.fillText(kpi.subValue, x + w - 16, y + 48);
      ctx.textAlign = 'left';
    }

    if (kpi.progress !== undefined && kpi.progress !== null) {
      const py = y + 76;
      const pw = w - 32;
      roundRectPath(ctx, x + 16, py, pw, 7, 4);
      ctx.fillStyle = '#e2e8f0';
      ctx.fill();
      const fillW = Math.max(0, Math.min(1, kpi.progress / 100)) * pw;
      if (fillW > 0) {
        roundRectPath(ctx, x + 16, py, fillW, 7, 4);
        ctx.fillStyle = kpi.progressColor || '#16a34a';
        ctx.fill();
      }
    }

    ctx.fillStyle = '#64748b';
    ctx.font = `500 11.5px ${FONT_SANS}`;
    ctx.fillText(fitCanvasText(ctx, kpi.note || '', w - 32), x + 16, y + h - 24);
  }

  function drawHealthGaugeCanvas(ctx, cx, cy, r, score, color) {
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.strokeStyle = '#e2e8f0';
    ctx.lineWidth = 12;
    ctx.stroke();

    const pct = Math.max(0, Math.min(100, Number(score || 0))) / 100;
    if (pct > 0) {
      ctx.beginPath();
      ctx.arc(cx, cy, r, -Math.PI / 2, -Math.PI / 2 + pct * Math.PI * 2);
      ctx.strokeStyle = color || '#16a34a';
      ctx.lineWidth = 12;
      ctx.lineCap = 'round';
      ctx.stroke();
      ctx.lineCap = 'butt';
    }

    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#0f172a';
    ctx.font = `800 30px ${FONT_MONO}`;
    ctx.fillText(String(score || 0), cx, cy - 6);
    ctx.fillStyle = '#64748b';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.fillText('dari 100', cx, cy + 16);
    ctx.textAlign = 'left';
  }

  function drawHorizontalBarChart(ctx, x, y, w, h, title, subtitle, items) {
    const bodyY = drawCardBox(ctx, x, y, w, h, title, subtitle);
    const padX = 18;
    const list = (items || []).slice(0, 9);
    if (list.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `600 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Belum ada data stasiun Direct aktif pada tanggal ini.', x + w / 2, bodyY + (h - (bodyY - y)) / 2);
      ctx.textAlign = 'left';
      return;
    }

    const areaH = h - (bodyY - y) - 22;
    const rowH = Math.min(36, Math.floor(areaH / list.length));
    const labelW = 185;
    const valW = 140;
    const barMaxW = Math.max(120, w - padX * 2 - labelW - valW - 18);

    // Draw 100% reference dashed line across chart area
    const refX = x + padX + labelW + Math.round(barMaxW * (100 / 120));
    ctx.save();
    ctx.setLineDash([4, 4]);
    ctx.strokeStyle = '#94a3b8';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(refX, bodyY + 10);
    ctx.lineTo(refX, bodyY + 10 + list.length * rowH);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = '#64748b';
    ctx.font = `600 10px ${FONT_MONO}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'bottom';
    ctx.fillText('100%', refX, bodyY + 9);

    list.forEach((st, idx) => {
      const ry = bodyY + 12 + idx * rowH;
      const barY = ry + Math.round((rowH - 12) / 2);
      const bx = x + padX + labelW;
      const pctVal = Number(st.pct || 0);
      const fillFrac = Math.max(0, Math.min(1, pctVal / 120));

      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = '#0f172a';
      ctx.font = `700 12px ${FONT_SANS}`;
      ctx.fillText(fitCanvasText(ctx, `${st.station} (${st.mpCount})`, labelW - 10), x + padX, ry + rowH / 2);

      roundRectPath(ctx, bx, barY, barMaxW, 12, 5);
      ctx.fillStyle = '#f1f5f9';
      ctx.fill();

      if (fillFrac > 0) {
        roundRectPath(ctx, bx, barY, Math.max(6, Math.round(barMaxW * fillFrac)), 12, 5);
        ctx.fillStyle = getBarColor(pctVal);
        ctx.fill();
      }

      ctx.textAlign = 'right';
      ctx.fillStyle = '#475569';
      ctx.font = `600 11.5px ${FONT_MONO}`;
      ctx.fillText(`${fmtNum(st.actual)}/${fmtNum(st.target)}`, x + w - padX - 54, ry + rowH / 2);

      ctx.fillStyle = getBarColor(pctVal);
      ctx.font = `800 12px ${FONT_MONO}`;
      ctx.fillText(`${pctVal.toFixed(0)}%`, x + w - padX, ry + rowH / 2);
    });
    ctx.textAlign = 'left';
  }

  function drawTrendBarChart(ctx, x, y, w, h, title, subtitle, points, opts) {
    const bodyY = drawCardBox(ctx, x, y, w, h, title, subtitle);
    const o = opts || {};
    const list = points || [];
    if (list.length === 0) {
      ctx.fillStyle = '#94a3b8';
      ctx.font = `600 13px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('Belum ada data grafik untuk periode ini.', x + w / 2, bodyY + (h - (bodyY - y)) / 2);
      ctx.textAlign = 'left';
      return;
    }

    // Legend top right
    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.fillStyle = '#0f172a';
    ctx.fillText('Garis = Target', x + w - 18, y + 16);
    ctx.fillStyle = '#16a34a';
    ctx.fillText('Batang = Actual (≥100% / 85% / <85%)', x + w - 115, y + 16);
    ctx.textAlign = 'left';

    const padL = 64;
    const padR = 20;
    const padT = 20;
    const padB = 42;
    const gx = x + padL;
    const gy = bodyY + padT;
    const gw = w - padL - padR;
    const gh = Math.max(80, h - (bodyY - y) - padT - padB);

    let maxVal = 0;
    list.forEach(p => {
      if (Number(p.target || 0) > maxVal) maxVal = Number(p.target || 0);
      if (Number(p.actual || 0) > maxVal) maxVal = Number(p.actual || 0);
    });
    if (maxVal <= 0) maxVal = 100;
    maxVal = maxVal * 1.15;

    // Grid lines
    ctx.font = `600 10.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const val = (maxVal / 4) * i;
      const ly = gy + gh - (gh * i) / 4;
      ctx.strokeStyle = i === 0 ? '#94a3b8' : '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, ly);
      ctx.lineTo(gx + gw, ly);
      ctx.stroke();

      ctx.fillStyle = '#64748b';
      const lbl = val >= 1000 ? `${(val / 1000).toFixed(1)}k` : String(Math.round(val));
      ctx.fillText(lbl, gx - 8, ly);
    }

    const slotW = gw / list.length;
    const barW = Math.max(6, Math.min(34, slotW * 0.56));
    const showValLabels = list.length <= 14;
    const showStepX = list.length > 18 ? 2 : 1;

    // Draw actual bars
    list.forEach((p, i) => {
      const act = Number(p.actual || 0);
      const tgt = Number(p.target || 0);
      const pct = tgt > 0 ? (act / tgt) * 100 : (act > 0 ? 100 : null);
      const barH = Math.max(0, (act / maxVal) * gh);
      const cx = gx + slotW * (i + 0.5);
      const bx = cx - barW / 2;
      const by = gy + gh - barH;

      if (p.isActive) {
        ctx.fillStyle = 'rgba(37, 99, 235, 0.08)';
        ctx.fillRect(gx + slotW * i, gy, slotW, gh);
      }

      if (barH > 0) {
        roundRectPath(ctx, bx, by, barW, barH, 3);
        ctx.fillStyle = pct !== null ? getBarColor(pct) : '#3b82f6';
        ctx.fill();
      }

      if (showValLabels && (act > 0 || tgt > 0)) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 10px ${FONT_MONO}`;
        const txt = pct !== null ? `${pct.toFixed(0)}%` : fmtNum(act);
        ctx.fillText(txt, cx, Math.max(gy + 10, by - 3));
      }

      if (i % showStepX === 0 || i === list.length - 1 || p.isActive) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = p.isActive ? '#1d4ed8' : '#475569';
        ctx.font = p.isActive ? `800 10.5px ${FONT_SANS}` : `600 10px ${FONT_SANS}`;
        ctx.fillText(fitCanvasText(ctx, p.label || '', slotW * showStepX + 8), cx, gy + gh + 8);
      }
    });

    // Draw target line overlay
    const tgtPoints = list.map((p, i) => ({
      cx: gx + slotW * (i + 0.5),
      ty: gy + gh - (Number(p.target || 0) / maxVal) * gh,
      hasTgt: Number(p.target || 0) > 0
    }));
    if (tgtPoints.some(pt => pt.hasTgt)) {
      ctx.save();
      ctx.strokeStyle = '#0f172a';
      ctx.lineWidth = 2;
      ctx.setLineDash([5, 4]);
      ctx.beginPath();
      tgtPoints.forEach((pt, idx) => {
        if (idx === 0) ctx.moveTo(pt.cx, pt.ty);
        else ctx.lineTo(pt.cx, pt.ty);
      });
      ctx.stroke();
      ctx.restore();

      tgtPoints.forEach(pt => {
        if (!pt.hasTgt) return;
        ctx.beginPath();
        ctx.arc(pt.cx, pt.ty, 3.2, 0, Math.PI * 2);
        ctx.fillStyle = '#0f172a';
        ctx.fill();
        ctx.strokeStyle = '#ffffff';
        ctx.lineWidth = 1.2;
        ctx.stroke();
      });
    }
    ctx.textAlign = 'left';
  }

  function drawAttendanceBarChart(ctx, x, y, w, h, title, subtitle, points) {
    const bodyY = drawCardBox(ctx, x, y, w, h, title, subtitle);
    const list = points || [];
    if (list.length === 0) return;

    ctx.textBaseline = 'top';
    ctx.textAlign = 'right';
    ctx.font = `600 11px ${FONT_SANS}`;
    ctx.fillStyle = '#dc2626';
    ctx.fillText('Merah = Absen (S/I/A/C/GH)', x + w - 18, y + 16);
    ctx.fillStyle = '#16a34a';
    ctx.fillText('Hijau = Hadir', x + w - 195, y + 16);
    ctx.textAlign = 'left';

    const padL = 48;
    const padR = 20;
    const padT = 20;
    const padB = 42;
    const gx = x + padL;
    const gy = bodyY + padT;
    const gw = w - padL - padR;
    const gh = Math.max(80, h - (bodyY - y) - padT - padB);

    let maxVal = 0;
    list.forEach(p => {
      const tot = Number(p.h || 0) + Number(p.absent || 0);
      if (tot > maxVal) maxVal = tot;
    });
    if (maxVal <= 0) maxVal = 10;
    maxVal = Math.ceil(maxVal * 1.15);

    ctx.font = `600 10.5px ${FONT_MONO}`;
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    for (let i = 0; i <= 4; i++) {
      const val = Math.round((maxVal / 4) * i);
      const ly = gy + gh - (gh * i) / 4;
      ctx.strokeStyle = i === 0 ? '#94a3b8' : '#e2e8f0';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(gx, ly);
      ctx.lineTo(gx + gw, ly);
      ctx.stroke();
      ctx.fillStyle = '#64748b';
      ctx.fillText(String(val), gx - 8, ly);
    }

    const slotW = gw / list.length;
    const barW = Math.max(7, Math.min(36, slotW * 0.56));
    const showStepX = list.length > 18 ? 2 : 1;

    list.forEach((p, i) => {
      const hCnt = Number(p.h || 0);
      const abCnt = Number(p.absent || 0);
      const tot = hCnt + abCnt;
      const cx = gx + slotW * (i + 0.5);
      const bx = cx - barW / 2;

      const hH = (hCnt / maxVal) * gh;
      const abH = (abCnt / maxVal) * gh;

      if (hH > 0) {
        ctx.fillStyle = '#16a34a';
        ctx.fillRect(bx, gy + gh - hH, barW, hH);
      }
      if (abH > 0) {
        ctx.fillStyle = '#dc2626';
        ctx.fillRect(bx, gy + gh - hH - abH, barW, abH);
      }

      if (list.length <= 12 && tot > 0) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'bottom';
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 10.5px ${FONT_MONO}`;
        ctx.fillText(abCnt > 0 ? `${hCnt}/${tot}` : String(hCnt), cx, gy + gh - hH - abH - 3);
      }

      if (i % showStepX === 0 || i === list.length - 1) {
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillStyle = '#475569';
        ctx.font = `600 10px ${FONT_SANS}`;
        ctx.fillText(fitCanvasText(ctx, p.label || '', slotW * showStepX + 6), cx, gy + gh + 8);
      }
    });
    ctx.textAlign = 'left';
  }

  function drawCanvasTable(ctx, x, y, w, spec) {
    const padX = 8;
    const cols = spec.columns || [];
    const totalColW = cols.reduce((acc, c) => acc + c.w, 0);
    const scale = totalColW > 0 ? w / totalColW : 1;
    const scaledCols = cols.map(c => ({ ...c, sw: c.w * scale }));

    const hasSuper = Array.isArray(spec.superHeaders) && spec.superHeaders.length > 0;
    const head1H = hasSuper ? 26 : 30;
    const head2H = hasSuper ? 24 : 0;
    const rowH = spec.rowHeight || 26;
    const footH = spec.totalRow ? 29 : 0;
    const rows = spec.rows || [];

    const totalH = head1H + head2H + (rows.length > 0 ? rows.length * rowH : 44) + footH;

    roundRectPath(ctx, x, y, w, totalH, 8);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 1;
    ctx.stroke();

    // Super Header row (optional)
    let curY = y;
    if (hasSuper) {
      ctx.fillStyle = '#0f172a';
      ctx.fillRect(x, curY, w, head1H);
      let sx = x;
      spec.superHeaders.forEach(sg => {
        const spanW = scaledCols.slice(sg.start, sg.start + sg.span).reduce((s, c) => s + c.sw, 0);
        if (sg.start > 0) {
          ctx.fillStyle = '#334155';
          ctx.fillRect(sx, curY, 1, head1H);
        }
        ctx.fillStyle = '#ffffff';
        ctx.font = `700 11px ${FONT_SANS}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(fitCanvasText(ctx, sg.label || '', spanW - 8), sx + spanW / 2, curY + head1H / 2);
        sx += spanW;
      });
      curY += head1H;
    }

    // Header row
    const hH = hasSuper ? head2H : head1H;
    ctx.fillStyle = hasSuper ? '#1e293b' : '#0f172a';
    ctx.fillRect(x, curY, w, hH);

    let hx = x;
    scaledCols.forEach((c, ci) => {
      if (ci > 0) {
        ctx.fillStyle = c.colSep ? '#475569' : '#334155';
        ctx.fillRect(hx, curY, c.colSep ? 1.5 : 1, hH);
      }
      ctx.fillStyle = '#f8fafc';
      ctx.font = `700 ${spec.headFontSize || 11}px ${FONT_SANS}`;
      ctx.textBaseline = 'middle';
      if (c.align === 'right') {
        ctx.textAlign = 'right';
        ctx.fillText(fitCanvasText(ctx, c.label || '', c.sw - padX), hx + c.sw - padX / 2, curY + hH / 2);
      } else if (c.align === 'center') {
        ctx.textAlign = 'center';
        ctx.fillText(fitCanvasText(ctx, c.label || '', c.sw - 4), hx + c.sw / 2, curY + hH / 2);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(fitCanvasText(ctx, c.label || '', c.sw - padX), hx + padX / 2, curY + hH / 2);
      }
      hx += c.sw;
    });
    curY += hH;

    // Empty rows state
    if (rows.length === 0) {
      ctx.fillStyle = '#64748b';
      ctx.font = `600 12px ${FONT_SANS}`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(spec.emptyText || 'Tidak ada data pada filter ini.', x + w / 2, curY + 22);
      curY += 44;
    } else {
      const bodyFontSize = spec.bodyFontSize || 11.5;
      rows.forEach((rowCells, rIdx) => {
        const isActiveRow = rowCells && rowCells.__isActive;
        const cells = Array.isArray(rowCells) ? rowCells : (rowCells.cells || []);
        ctx.fillStyle = isActiveRow ? '#eff6ff' : (rIdx % 2 === 1 ? '#f8fafc' : '#ffffff');
        ctx.fillRect(x, curY, w, rowH);

        let rx = x;
        scaledCols.forEach((c, ci) => {
          const val = cells[ci];
          const isObj = val && typeof val === 'object' && !Array.isArray(val);
          const textVal = isObj ? val.text : (val === undefined || val === null ? '-' : String(val));
          const cellKind = (isObj && val.kind) || c.kind || 'text';

          if (cellKind === 'pct' && isObj && Number.isFinite(val.pct)) {
            const p = val.pct;
            const bg = p >= 100 ? '#dcfce7' : (p >= 85 ? '#fef3c7' : '#fee2e2');
            const fg = p >= 100 ? '#15803d' : (p >= 85 ? '#b45309' : '#b91c1c');
            roundRectPath(ctx, rx + 3, curY + 4, Math.max(20, c.sw - 6), rowH - 8, 4);
            ctx.fillStyle = bg;
            ctx.fill();
            ctx.fillStyle = fg;
            ctx.font = `700 ${Math.max(9.5, bodyFontSize - 0.5)}px ${FONT_MONO}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(textVal, rx + c.sw / 2, curY + rowH / 2);
          } else if (cellKind === 'att') {
            const code = String(textVal || '-').trim().toUpperCase();
            const sm = STATUS_META[code];
            if (sm) {
              ctx.fillStyle = sm.bg;
              ctx.fillRect(rx + 1, curY + 1, c.sw - 2, rowH - 2);
            }
            ctx.fillStyle = sm ? sm.color : '#94a3b8';
            ctx.font = `700 ${Math.max(9.5, bodyFontSize - 0.5)}px ${FONT_MONO}`;
            ctx.textAlign = 'center';
            ctx.textBaseline = 'middle';
            ctx.fillText(textVal, rx + c.sw / 2, curY + rowH / 2);
          } else {
            const fg = (isObj && val.color)
              ? val.color
              : (cellKind === 'gap'
                  ? (String(textVal).startsWith('+') ? '#15803d' : (String(textVal) === '0' ? '#475569' : '#b91c1c'))
                  : (cellKind === 'idx' ? '#64748b' : '#0f172a'));
            ctx.fillStyle = fg;
            const isMono = cellKind === 'num' || cellKind === 'gap' || cellKind === 'idx';
            const weight = (isObj && val.bold) ? '700' : (isMono ? '600' : '500');
            ctx.font = `${weight} ${bodyFontSize}px ${isMono ? FONT_MONO : FONT_SANS}`;
            ctx.textBaseline = 'middle';
            if (c.align === 'right') {
              ctx.textAlign = 'right';
              ctx.fillText(fitCanvasText(ctx, textVal, c.sw - padX), rx + c.sw - padX / 2, curY + rowH / 2);
            } else if (c.align === 'center') {
              ctx.textAlign = 'center';
              ctx.fillText(fitCanvasText(ctx, textVal, c.sw - 4), rx + c.sw / 2, curY + rowH / 2);
            } else {
              ctx.textAlign = 'left';
              ctx.fillText(fitCanvasText(ctx, textVal, c.sw - padX), rx + padX / 2, curY + rowH / 2);
            }
          }

          if (ci > 0) {
            ctx.fillStyle = c.colSep ? '#cbd5e1' : '#f1f5f9';
            ctx.fillRect(rx, curY, c.colSep ? 1.5 : 1, rowH);
          }
          rx += c.sw;
        });

        ctx.fillStyle = '#f1f5f9';
        ctx.fillRect(x, curY + rowH - 1, w, 1);
        curY += rowH;
      });
    }

    // Total Row
    if (spec.totalRow) {
      ctx.fillStyle = '#f1f5f9';
      ctx.fillRect(x, curY, w, footH);
      ctx.fillStyle = '#94a3b8';
      ctx.fillRect(x, curY, w, 1.5);

      let tx = x;
      const totCells = spec.totalRow;
      scaledCols.forEach((c, ci) => {
        const val = totCells[ci];
        const isObj = val && typeof val === 'object' && !Array.isArray(val);
        const textVal = isObj ? val.text : (val === undefined || val === null ? '' : String(val));
        const cellKind = (isObj && val.kind) || c.kind || 'text';

        if (cellKind === 'pct' && isObj && Number.isFinite(val.pct)) {
          const p = val.pct;
          roundRectPath(ctx, tx + 3, curY + 4, Math.max(20, c.sw - 6), footH - 8, 4);
          ctx.fillStyle = p >= 100 ? '#dcfce7' : (p >= 85 ? '#fef3c7' : '#fee2e2');
          ctx.fill();
          ctx.fillStyle = p >= 100 ? '#15803d' : (p >= 85 ? '#b45309' : '#b91c1c');
          ctx.font = `800 10.5px ${FONT_MONO}`;
          ctx.textAlign = 'center';
          ctx.textBaseline = 'middle';
          ctx.fillText(textVal, tx + c.sw / 2, curY + footH / 2);
        } else {
          ctx.fillStyle = (isObj && val.color) || '#0f172a';
          const isMono = cellKind === 'num' || cellKind === 'gap';
          ctx.font = `800 ${spec.bodyFontSize || 11.5}px ${isMono ? FONT_MONO : FONT_SANS}`;
          ctx.textBaseline = 'middle';
          if (c.align === 'right') {
            ctx.textAlign = 'right';
            ctx.fillText(fitCanvasText(ctx, textVal, c.sw - padX), tx + c.sw - padX / 2, curY + footH / 2);
          } else if (c.align === 'center') {
            ctx.textAlign = 'center';
            ctx.fillText(fitCanvasText(ctx, textVal, c.sw - 4), tx + c.sw / 2, curY + footH / 2);
          } else {
            ctx.textAlign = 'left';
            ctx.fillText(fitCanvasText(ctx, textVal, c.sw - padX), tx + padX / 2, curY + footH / 2);
          }
        }
        if (ci > 0) {
          ctx.fillStyle = c.colSep ? '#cbd5e1' : '#e2e8f0';
          ctx.fillRect(tx, curY, c.colSep ? 1.5 : 1, footH);
        }
        tx += c.sw;
      });
    }

    ctx.textAlign = 'left';
    return totalH;
  }

  function chunkArray(arr, size) {
    const out = [];
    for (let i = 0; i < arr.length; i += size) {
      out.push(arr.slice(i, i + size));
    }
    return out;
  }

  function sanitizeSlug(s) {
    return String(s || 'Report').replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  }

  function buildDailyExportPages(rep) {
    const pages = [];
    const lineSlug = sanitizeSlug(rep.lineLabel);
    const dateTag = String(rep.dateIso || '').replace(/-/g, '');
    const k = rep.kpi;
    const h = rep.health;
    const ex = rep.excludedAchStats || { indirect: 0, supporting: 0, zeroDirect: 0, total: 0 };

    // PAGE 1: Ringkasan Eksekutif + KPI + Top MVP + Grafik Stasiun & Grafik Tren Bulan
    pages.push({
      id: 'daily_summary_charts',
      label: '1. Ringkasan & Grafik',
      filename: `01_Daily_Ringkasan_Grafik_${lineSlug}_${dateTag}.png`,
      width: 1480,
      height: 1120,
      render(canvas, pageIdx, totalPages) {
        const W = this.width;
        const H = this.height;
        const ctx = initCanvasSurface(canvas, W, H);
        drawHeaderBand(ctx, W, {
          accent: '#2563eb',
          kicker: 'DAILY EXECUTIVE REPORT · RINGKASAN & GRAFIK',
          title: `${rep.lineLabel} — ${rep.dateLabel}`,
          subtitle: `Shift: ${rep.shiftLabel} · Output: ${rep.outType} · Absensi: ${k.totalMp} MP (Semua Kategori) · Achievements: ${k.achActiveMpCount} MP Direct Aktif`,
          rightTitle: `${h.label}`,
          rightSub: `Score ${h.score}/100`
        });

        const pad = 28;
        // Row 1: Health Score Card + MVP Card
        const row1Y = 104;
        const row1H = 186;
        const healthW = 690;
        const mvpW = W - pad * 2 - healthW - 18;

        drawCardBox(ctx, pad, row1Y, healthW, row1H, `Line Health Score (${rep.outType})`, `Bobot: Output 40% · Kehadiran 30% · Downtime 15% · Tanpa Alpa 15%`);
        drawHealthGaugeCanvas(ctx, pad + 78, row1Y + 120, 44, h.score, h.color);
        ctx.textAlign = 'left';
        ctx.textBaseline = 'top';
        ctx.fillStyle = h.color;
        ctx.font = `800 16px ${FONT_SANS}`;
        ctx.fillText(h.label, pad + 144, row1Y + 72);
        ctx.fillStyle = '#334155';
        ctx.font = `500 12.5px ${FONT_SANS}`;
        ctx.fillText(`Output ${k.outputPct.toFixed(1)}% (${fmtGap(k.outputGap)} Pcs) · Kehadiran ${k.attendancePct.toFixed(1)}% (${k.eligibleHadir}/${k.eligibleAttTotal})`, pad + 144, row1Y + 98);
        ctx.fillText(`Downtime ${fmtNum(k.totalDowntime)} mnt (${k.dtStatus})`, pad + 144, row1Y + 118);

        const weightItems = [
          { l: 'Output', v: `${h.weights.output}%` },
          { l: 'Hadir', v: `${h.weights.attendance}%` },
          { l: 'Ctrl DT', v: `${h.weights.downtime}%` },
          { l: 'No Alpa', v: `${h.weights.noAlpa}%` }
        ];
        weightItems.forEach((wi, wiIdx) => {
          const bx = pad + 144 + wiIdx * 132;
          roundRectPath(ctx, bx, row1Y + 142, 122, 30, 6);
          ctx.fillStyle = '#f8fafc';
          ctx.fill();
          ctx.strokeStyle = '#e2e8f0';
          ctx.stroke();
          ctx.fillStyle = '#64748b';
          ctx.font = `600 10.5px ${FONT_SANS}`;
          ctx.fillText(wi.l, bx + 10, row1Y + 150);
          ctx.textAlign = 'right';
          ctx.fillStyle = '#0f172a';
          ctx.font = `800 12px ${FONT_MONO}`;
          ctx.fillText(wi.v, bx + 112, row1Y + 149);
          ctx.textAlign = 'left';
        });

        const mvpX = pad + healthW + 18;
        const mvpBodyY = drawCardBox(ctx, mvpX, row1Y, mvpW, row1H, `Top 3 MVP Operator (${rep.outType})`, 'Hanya MP Direct aktif (Non-Supporting/Indirect/0-Output)');
        if (rep.mvps.length === 0) {
          ctx.fillStyle = '#94a3b8';
          ctx.font = `600 12.5px ${FONT_SANS}`;
          ctx.textAlign = 'center';
          ctx.fillText('Belum ada realisasi output operator Direct pada tanggal ini.', mvpX + mvpW / 2, mvpBodyY + 56);
          ctx.textAlign = 'left';
        } else {
          const cardGap = 12;
          const slotW = (mvpW - 32 - cardGap * 2) / 3;
          rep.mvps.forEach((mp, idx) => {
            const sx = mvpX + 16 + idx * (slotW + cardGap);
            const sy = mvpBodyY + 12;
            const sh = 104;
            roundRectPath(ctx, sx, sy, slotW, sh, 8);
            ctx.fillStyle = idx === 0 ? '#fefce8' : '#f8fafc';
            ctx.fill();
            ctx.strokeStyle = idx === 0 ? '#facc15' : '#cbd5e1';
            ctx.stroke();

            ctx.fillStyle = idx === 0 ? '#b45309' : '#475569';
            ctx.font = `800 11px ${FONT_MONO}`;
            ctx.fillText(`#${idx + 1} ${idx === 0 ? 'MVP' : 'TOP'}`, sx + 12, sy + 10);

            ctx.fillStyle = '#0f172a';
            ctx.font = `700 13px ${FONT_SANS}`;
            ctx.fillText(fitCanvasText(ctx, mp.name, slotW - 24), sx + 12, sy + 28);

            ctx.fillStyle = '#64748b';
            ctx.font = `500 10.5px ${FONT_SANS}`;
            ctx.fillText(fitCanvasText(ctx, `${mp.section} · ${mp.shift}`, slotW - 24), sx + 12, sy + 46);

            ctx.fillStyle = '#15803d';
            ctx.font = `800 18px ${FONT_MONO}`;
            ctx.fillText(mp.activePct !== null ? `${mp.activePct.toFixed(1)}%` : '-', sx + 12, sy + 72);
            ctx.textAlign = 'right';
            ctx.fillStyle = '#334155';
            ctx.font = `700 12px ${FONT_MONO}`;
            ctx.fillText(`${fmtNum(mp.activeActual)} Pcs`, sx + slotW - 12, sy + 77);
            ctx.textAlign = 'left';
          });
        }

        // Row 2: 4 KPI Cards
        const row2Y = row1Y + row1H + 16;
        const row2H = 122;
        const kpiGap = 16;
        const kpiW = (W - pad * 2 - kpiGap * 3) / 4;
        drawKpiCardCanvas(ctx, pad, row2Y, kpiW, row2H, {
          label: `Output (${rep.outType})`,
          badgeText: `${k.outputPct.toFixed(1)}%`,
          badgeColor: getBarColor(k.outputPct),
          value: fmtNum(k.activeActualTotal),
          subValue: `${fmtGap(k.outputGap)} Pcs`,
          subColor: k.outputGap >= 0 ? '#15803d' : '#b91c1c',
          progress: k.outputPct,
          progressColor: getBarColor(k.outputPct),
          note: `Target ${fmtNum(k.activeTargetTotal)} (${k.achActiveMpCount} MP Direct Aktif)`
        });
        drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap), row2Y, kpiW, row2H, {
          label: 'Kehadiran (Semua MP)',
          badgeText: `${k.eligibleHadir}/${k.eligibleAttTotal}`,
          badgeColor: k.attendancePct >= 95 ? '#15803d' : (k.attendancePct >= 85 ? '#d97706' : '#dc2626'),
          value: `${k.attendancePct.toFixed(1)}%`,
          subValue: `${k.eligibleAbsent} Absen`,
          subColor: k.eligibleAbsent > 0 ? '#b91c1c' : '#15803d',
          progress: k.attendancePct,
          progressColor: k.attendancePct >= 95 ? '#16a34a' : '#d97706',
          note: `S:${rep.statusBuckets.S.length} I:${rep.statusBuckets.I.length} A:${rep.statusBuckets.A.length} C:${rep.statusBuckets.C.length} GH:${rep.statusBuckets.GH.length}`
        });
        drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 2, row2Y, kpiW, row2H, {
          label: 'Total Downtime',
          badgeText: k.dtTone === 'high' ? 'Optimal' : (k.dtTone === 'mid' ? 'Toleransi' : 'Investigasi'),
          badgeColor: k.dtTone === 'high' ? '#15803d' : (k.dtTone === 'mid' ? '#b45309' : '#b91c1c'),
          value: `${fmtNum(k.totalDowntime)} mnt`,
          subValue: `${k.lostHours.toFixed(2)} jam`,
          progress: k.remainingCapPct,
          progressColor: k.dtTone === 'high' ? '#16a34a' : '#d97706',
          note: `Estimasi sisa kapasitas kerja: ${k.remainingCapPct.toFixed(1)}%`
        });
        drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 3, row2Y, kpiW, row2H, {
          label: 'Alokasi Manpower',
          badgeText: rep.shiftLabel,
          value: `${k.totalMp} MP`,
          subValue: `${ex.total} Anulir Ach`,
          subColor: '#64748b',
          progress: k.totalMp > 0 ? (k.categoryCounts.Direct / k.totalMp) * 100 : 0,
          progressColor: '#2563eb',
          note: `Direct ${k.categoryCounts.Direct} · Support ${k.categoryCounts.Supporting} · Indirect ${k.categoryCounts.Indirect}`
        });

        // Row 3: 2 Visual Charts
        const row3Y = row2Y + row2H + 16;
        const row3H = H - row3Y - 52;
        const chW = (W - pad * 2 - 18) / 2;

        drawHorizontalBarChart(
          ctx, pad, row3Y, chW, row3H,
          `Grafik Performa per Stasiun (${rep.outType})`,
          'Direct aktif saja (Indirect, Supporting & Direct 0-terus dianulir)',
          rep.stations
        );

        const monthTrendPts = (rep.dailyRecapMonth || []).map(dr => ({
          label: String(dr.day),
          target: rep.outType === 'WOS' ? dr.wosTarget : dr.cctTarget,
          actual: rep.outType === 'WOS' ? dr.wosActual : dr.cctActual,
          isActive: dr.isActive
        }));
        drawTrendBarChart(
          ctx, pad + chW + 18, row3Y, chW, row3H,
          `Grafik Tren Output Harian — ${C.MONTH_LABELS[rep.m - 1]} ${rep.y} (${rep.outType})`,
          'Batang hijau ≥100%, kuning 85–99%, merah <85% terhadap garis target',
          monthTrendPts
        );

        drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Achievements otomatis anulir Indirect (${ex.indirect}), Supporting (${ex.supporting}), & Direct 0-output (${ex.zeroDirect})`);
      }
    });

    // PAGE 2: Rekap Harian CCT vs WOS 1 Bulan + Ringkasan Status Ketidakhadiran
    const drRows = rep.dailyRecapMonth || [];
    const page2H = Math.max(820, 210 + drRows.length * 24 + 54);
    pages.push({
      id: 'daily_monthly_recap',
      label: '2. Rekap Harian Bulan',
      filename: `02_Daily_Rekap_Harian_${lineSlug}_${dateTag}.png`,
      width: 1480,
      height: page2H,
      render(canvas, pageIdx, totalPages) {
        const W = this.width;
        const H = this.height;
        const ctx = initCanvasSurface(canvas, W, H);
        drawHeaderBand(ctx, W, {
          accent: '#059669',
          kicker: 'DAILY EXECUTIVE REPORT · REKAP BULAN & ABSENSI',
          title: `Rekap Harian CCT vs WOS — ${C.MONTH_LABELS[rep.m - 1]} ${rep.y}`,
          subtitle: `${rep.lineLabel} · Shift: ${rep.shiftLabel} · Direct Aktif: ${k.achActiveMpCount} MP`,
          rightTitle: `Absen ${rep.dateLabel}`,
          rightSub: `H:${rep.statusBuckets.H.length} S:${rep.statusBuckets.S.length} I:${rep.statusBuckets.I.length} A:${rep.statusBuckets.A.length} C:${rep.statusBuckets.C.length} GH:${rep.statusBuckets.GH.length}`
        });

        const pad = 28;
        const leftW = 940;
        const rightW = W - pad * 2 - leftW - 18;
        const drT = rep.dailyRecapTotal;

        drawCanvasTable(ctx, pad, 104, leftW, {
          rowHeight: 24,
          bodyFontSize: 11,
          superHeaders: [
            { label: 'Tanggal', start: 0, span: 1 },
            { label: 'CCT (Output)', start: 1, span: 4 },
            { label: 'WOS', start: 5, span: 4 }
          ],
          columns: [
            { label: 'Hari / Tgl', w: 140, align: 'left' },
            { label: 'Target', w: 96, align: 'right', kind: 'num', colSep: true },
            { label: 'Actual', w: 96, align: 'right', kind: 'num' },
            { label: 'Gap', w: 90, align: 'right', kind: 'gap' },
            { label: 'Rasio %', w: 78, align: 'center', kind: 'pct' },
            { label: 'Target', w: 96, align: 'right', kind: 'num', colSep: true },
            { label: 'Actual', w: 96, align: 'right', kind: 'num' },
            { label: 'Gap', w: 90, align: 'right', kind: 'gap' },
            { label: 'Rasio %', w: 78, align: 'center', kind: 'pct' }
          ],
          rows: drRows.map(dr => ({
            __isActive: dr.isActive,
            cells: [
              { text: dr.label, bold: dr.isActive },
              fmtNum(dr.cctTarget),
              { text: fmtNum(dr.cctActual), bold: true },
              fmtGap(dr.cctGap),
              dr.cctPct !== null ? { text: `${dr.cctPct.toFixed(1)}%`, pct: dr.cctPct, kind: 'pct' } : '-',
              fmtNum(dr.wosTarget),
              { text: fmtNum(dr.wosActual), bold: true },
              fmtGap(dr.wosGap),
              dr.wosPct !== null ? { text: `${dr.wosPct.toFixed(1)}%`, pct: dr.wosPct, kind: 'pct' } : '-'
            ]
          })),
          totalRow: [
            'TOTAL BULAN',
            fmtNum(drT.cctTarget),
            fmtNum(drT.cctActual),
            fmtGap(drT.cctGap),
            drT.cctPct !== null ? { text: `${drT.cctPct.toFixed(1)}%`, pct: drT.cctPct, kind: 'pct' } : '-',
            fmtNum(drT.wosTarget),
            fmtNum(drT.wosActual),
            fmtGap(drT.wosGap),
            drT.wosPct !== null ? { text: `${drT.wosPct.toFixed(1)}%`, pct: drT.wosPct, kind: 'pct' } : '-'
          ]
        });

        // Right card: Status Presensi & Daftar Tidak Hadir
        const rx = pad + leftW + 18;
        const rH = H - 104 - 52;
        const bodyY = drawCardBox(ctx, rx, 104, rightW, rH, 'Ringkasan Ketidakhadiran', `Semua MP (${k.totalMp} orang) · Tanggal ${formatShortDate(rep.dateIso)}`);

        const stBoxes = [
          { code: 'H', lbl: 'Hadir', cnt: rep.statusBuckets.H.length, color: '#15803d', bg: '#f0fdf4' },
          { code: 'S', lbl: 'Sakit', cnt: rep.statusBuckets.S.length, color: '#b45309', bg: '#fffbeb' },
          { code: 'I', lbl: 'Izin', cnt: rep.statusBuckets.I.length, color: '#1d4ed8', bg: '#eff6ff' },
          { code: 'A', lbl: 'Alpa', cnt: rep.statusBuckets.A.length, color: '#b91c1c', bg: '#fef2f2' },
          { code: 'C', lbl: 'Cuti', cnt: rep.statusBuckets.C.length, color: '#7e22ce', bg: '#faf5ff' },
          { code: 'GH', lbl: 'Ganti Hari', cnt: rep.statusBuckets.GH.length, color: '#0f766e', bg: '#f0fdfa' }
        ];
        const sbW = (rightW - 32 - 16) / 3;
        stBoxes.forEach((sb, idx) => {
          const col = idx % 3;
          const row = Math.floor(idx / 3);
          const bx = rx + 16 + col * (sbW + 8);
          const by = bodyY + 12 + row * 68;
          roundRectPath(ctx, bx, by, sbW, 60, 8);
          ctx.fillStyle = sb.bg;
          ctx.fill();
          ctx.strokeStyle = '#e2e8f0';
          ctx.stroke();

          ctx.fillStyle = '#475569';
          ctx.font = `700 11px ${FONT_SANS}`;
          ctx.fillText(sb.lbl, bx + 10, by + 10);
          ctx.fillStyle = sb.color;
          ctx.font = `800 22px ${FONT_MONO}`;
          ctx.fillText(String(sb.cnt), bx + 10, by + 28);
        });

        const listY = bodyY + 158;
        ctx.fillStyle = '#0f172a';
        ctx.font = `700 12.5px ${FONT_SANS}`;
        ctx.fillText(`Daftar Tidak Hadir (${rep.absentList.length} MP)`, rx + 16, listY);

        if (rep.absentList.length === 0) {
          roundRectPath(ctx, rx + 16, listY + 24, rightW - 32, 48, 8);
          ctx.fillStyle = '#f0fdf4';
          ctx.fill();
          ctx.strokeStyle = '#bbf7d0';
          ctx.stroke();
          ctx.fillStyle = '#15803d';
          ctx.font = `700 12px ${FONT_SANS}`;
          ctx.fillText('100% Hadir — Nihil ketidakhadiran pada tanggal ini.', rx + 28, listY + 42);
        } else {
          const maxRows = Math.floor((rH - (listY - 104) - 36) / 38);
          rep.absentList.slice(0, maxRows).forEach((ab, idx) => {
            const iy = listY + 24 + idx * 38;
            roundRectPath(ctx, rx + 16, iy, rightW - 32, 34, 6);
            ctx.fillStyle = '#f8fafc';
            ctx.fill();
            ctx.strokeStyle = '#e2e8f0';
            ctx.stroke();

            ctx.fillStyle = '#0f172a';
            ctx.font = `700 11.5px ${FONT_SANS}`;
            ctx.fillText(fitCanvasText(ctx, `${idx + 1}. ${ab.name} (${ab.category})`, rightW - 140), rx + 24, iy + 6);
            ctx.fillStyle = '#64748b';
            ctx.font = `500 10px ${FONT_SANS}`;
            ctx.fillText(fitCanvasText(ctx, `${ab.section} · ${ab.note}`, rightW - 140), rx + 24, iy + 20);

            const sm = STATUS_META[ab.status] || { color: '#b91c1c', label: ab.status };
            ctx.textAlign = 'right';
            ctx.fillStyle = sm.color;
            ctx.font = `800 11px ${FONT_MONO}`;
            ctx.fillText(ab.status, rx + rightW - 26, iy + 11);
            ctx.textAlign = 'left';
          });
        }

        drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Rekap Harian CCT vs WOS (${C.MONTH_LABELS[rep.m - 1]} ${rep.y}) — hanya Direct aktif`);
      }
    });

    // PAGE 3+: Absensi Harian Semua MP (Direct, Supporting, Indirect, termasuk 0 output)
    const attChunks = chunkArray(rep.attendanceRows || [], 28);
    if (attChunks.length === 0) attChunks.push([]);
    attChunks.forEach((chunk, ci) => {
      const pNo = ci + 1;
      const startNo = ci * 28;
      const suffix = attChunks.length > 1 ? ` (Hal ${pNo})` : '';
      const fSuffix = attChunks.length > 1 ? `_Hal${pNo}` : '';
      const pH = Math.max(540, 195 + Math.max(2, chunk.length) * 26 + 56);
      pages.push({
        id: `daily_att_${pNo}`,
        label: `3. Absensi Semua MP${suffix}`,
        filename: `03_Daily_Absensi_SemuaMP${fSuffix}_${lineSlug}_${dateTag}.png`,
        width: 1480,
        height: pH,
        render(canvas, pageIdx, totalPages) {
          const W = this.width;
          const H = this.height;
          const ctx = initCanvasSurface(canvas, W, H);
          drawHeaderBand(ctx, W, {
            accent: '#0f766e',
            kicker: 'DAILY ATTENDANCE REPORT · SEMUA KATEGORI MANPOWER',
            title: `Absensi Harian Semua MP${suffix} — ${rep.lineLabel}`,
            subtitle: `${rep.dateLabel} · Shift: ${rep.shiftLabel} · Mencakup seluruh Direct, Supporting, & Indirect (${k.totalMp} MP)`,
            rightTitle: `Kehadiran ${k.attendancePct.toFixed(1)}%`,
            rightSub: `Hadir ${k.eligibleHadir}/${k.eligibleAttTotal} eligible`
          });

          drawCanvasTable(ctx, 28, 104, W - 56, {
            rowHeight: 26,
            columns: [
              { label: 'No', w: 46, align: 'center', kind: 'idx' },
              { label: 'NIK', w: 120, align: 'left', kind: 'num' },
              { label: 'Nama Manpower', w: 260, align: 'left' },
              { label: 'Kategori', w: 110, align: 'center' },
              { label: 'Shift', w: 100, align: 'center' },
              { label: 'Stasiun / Proses', w: 210, align: 'left' },
              { label: 'Status', w: 80, align: 'center', kind: 'att' },
              { label: 'Keterangan Presensi', w: 498, align: 'left' }
            ],
            rows: chunk.map((r, rIdx) => [
              String(startNo + rIdx + 1),
              r.nik,
              { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
              r.category,
              r.shift,
              r.section,
              r.attCode || '-',
              r.note || '-'
            ]),
            totalRow: [
              '',
              `${rep.attendanceRows.length} MP`,
              'RINGKASAN ABSENSI TOTAL',
              `D:${k.categoryCounts.Direct} S:${k.categoryCounts.Supporting} I:${k.categoryCounts.Indirect}`,
              '',
              `Hadir: ${rep.statusBuckets.H.length} · Absen: ${rep.absentList.length}`,
              `${k.attendancePct.toFixed(1)}%`,
              `S:${rep.statusBuckets.S.length} · I:${rep.statusBuckets.I.length} · A:${rep.statusBuckets.A.length} · C:${rep.statusBuckets.C.length} · GH:${rep.statusBuckets.GH.length}`
            ]
          });

          drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Absensi mencakup seluruh MP tanpa pengecualian kategori (${k.nsExcludedCount} NS dikecualikan dari % lini)`);
        }
      });
    });

    // PAGE 4+: Achievements Harian Direct Aktif (otomatis anulir Indirect, Supporting, Direct 0-output terus)
    const achChunks = chunkArray(rep.achievementRows || [], 28);
    if (achChunks.length === 0) achChunks.push([]);
    achChunks.forEach((chunk, ci) => {
      const pNo = ci + 1;
      const startNo = ci * 28;
      const suffix = achChunks.length > 1 ? ` (Hal ${pNo})` : '';
      const fSuffix = achChunks.length > 1 ? `_Hal${pNo}` : '';
      const pH = Math.max(540, 195 + Math.max(2, chunk.length) * 26 + 56);
      pages.push({
        id: `daily_ach_${pNo}`,
        label: `4. Achievements Direct${suffix}`,
        filename: `04_Daily_Achievements_Direct${fSuffix}_${lineSlug}_${dateTag}.png`,
        width: 1480,
        height: pH,
        render(canvas, pageIdx, totalPages) {
          const W = this.width;
          const H = this.height;
          const ctx = initCanvasSurface(canvas, W, H);
          drawHeaderBand(ctx, W, {
            accent: '#15803d',
            kicker: `DAILY ACHIEVEMENTS REPORT (${rep.outType}) · DIRECT AKTIF`,
            title: `Achievements Harian${suffix} — ${rep.lineLabel}`,
            subtitle: `${rep.dateLabel} · Shift: ${rep.shiftLabel} · Otomatis Anulir: Support (${ex.supporting}), Indirect (${ex.indirect}), Direct 0-Output Terus (${ex.zeroDirect})`,
            rightTitle: `${k.outputPct.toFixed(1)}% Target`,
            rightSub: `${fmtNum(k.activeActualTotal)} / ${fmtNum(k.activeTargetTotal)} Pcs`
          });

          drawCanvasTable(ctx, 28, 104, W - 56, {
            rowHeight: 26,
            emptyText: `Belum ada MP Direct aktif (output > 0) pada bulan ini (${ex.total} MP dianulir otomatis).`,
            columns: [
              { label: 'No', w: 44, align: 'center', kind: 'idx' },
              { label: 'NIK', w: 112, align: 'left', kind: 'num' },
              { label: 'Nama Manpower', w: 250, align: 'left' },
              { label: 'Stasiun / Proses', w: 200, align: 'left' },
              { label: 'Masa Kerja', w: 130, align: 'left' },
              { label: 'Tgt 100%', w: 100, align: 'right', kind: 'num', colSep: true },
              { label: 'Tgt Tenure', w: 105, align: 'right', kind: 'num' },
              { label: `Aktual (${rep.outType})`, w: 115, align: 'right', kind: 'num' },
              { label: 'Gap', w: 95, align: 'right', kind: 'gap' },
              { label: 'Pencapaian', w: 95, align: 'center', kind: 'pct' },
              { label: 'DT (Mnt)', w: 80, align: 'right', kind: 'num', colSep: true },
              { label: 'Absen', w: 68, align: 'center', kind: 'att' }
            ],
            rows: chunk.map((r, rIdx) => [
              String(startNo + rIdx + 1),
              r.nik,
              { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
              r.section,
              r.tenure ? r.tenure.bucketLabel : '-',
              r.activeBase > 0 ? fmtNum(r.activeBase) : '-',
              r.activeTarget > 0 ? fmtNum(r.activeTarget) : '-',
              { text: fmtNum(r.activeActual), bold: true },
              fmtGap(r.activeActual - r.activeTarget),
              r.activePct !== null ? { text: `${r.activePct.toFixed(1)}%`, pct: r.activePct, kind: 'pct' } : '-',
              r.downtime > 0 ? fmtNum(r.downtime) : '-',
              r.attCode || '-'
            ]),
            totalRow: [
              '',
              `${rep.achievementRows.length} MP`,
              'TOTAL DIRECT AKTIF',
              `${ex.total} MP dianulir`,
              '',
              '',
              fmtNum(k.activeTargetTotal),
              fmtNum(k.activeActualTotal),
              fmtGap(k.outputGap),
              { text: `${k.outputPct.toFixed(1)}%`, pct: k.outputPct, kind: 'pct' },
              fmtNum(k.totalDowntime),
              `${k.attendancePct.toFixed(0)}%`
            ]
          });

          drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Achievements Direct Aktif (${rep.achievementRows.length} MP) · Anulir: ${ex.supporting} Support, ${ex.indirect} Indirect, ${ex.zeroDirect} Direct 0-output`);
        }
      });
    });

    return pages;
  }

  function buildWeeklyExportPages(rep, state) {
    const pages = [];
    const lineSlug = sanitizeSlug(rep.lineLabel);
    const modeSlug = rep.subMode === 'attendance' ? 'Absensi' : `Achievements_${rep.outType}`;
    const isAtt = rep.subMode === 'attendance';
    const t = rep.sheet.totals;
    const ex = rep.sheet.excludedCounts || { indirect: 0, supporting: 0, zeroDirect: 0, total: 0 };
    const shiftLabels = { ALL: 'Semua Shift', A_NS: 'Shift A + NS', B_NS: 'Shift B + NS', NS: 'Khusus NS' };
    const shiftTxt = shiftLabels[rep.shiftFilter] || rep.shiftFilter || 'Semua Shift';

    // PAGE 1: Grafik + KPI + Tabel Rekap W1–W5
    pages.push({
      id: 'weekly_summary_charts',
      label: '1. Grafik & Rekap W1–W5',
      filename: `01_Weekly_Grafik_Rekap_${modeSlug}_${lineSlug}_${rep.monIso}.png`,
      width: 1480,
      height: 1120,
      render(canvas, pageIdx, totalPages) {
        const W = this.width;
        const H = this.height;
        const ctx = initCanvasSurface(canvas, W, H);
        drawHeaderBand(ctx, W, {
          accent: isAtt ? '#0f766e' : '#2563eb',
          kicker: `WEEKLY ${isAtt ? 'ATTENDANCE' : `ACHIEVEMENTS (${rep.outType})`} REPORT · GRAFIK & REKAP`,
          title: `${rep.lineLabel} — ${rep.rangeLabel}`,
          subtitle: isAtt
            ? `Mode: Absensi Semua MP (${rep.sheet.mpRows.length} MP) · Shift: ${shiftTxt}`
            : `Mode: Achievements Direct Aktif (${rep.sheet.mpRows.length} MP) · Shift: ${shiftTxt} · Anulir ${ex.total} MP`,
          rightTitle: isAtt ? `Rate ${t.attRate !== null ? t.attRate.toFixed(1) : '0.0'}%` : `${t.pct !== null ? t.pct.toFixed(1) : '0.0'}% Target`,
          rightSub: rep.refMonthLabel
        });

        const pad = 28;
        const row1Y = 104;
        const row1H = 122;
        const kpiGap = 16;
        const kpiW = (W - pad * 2 - kpiGap * 3) / 4;

        if (isAtt) {
          drawKpiCardCanvas(ctx, pad, row1Y, kpiW, row1H, {
            label: 'Rate Kehadiran Mingguan',
            badgeText: `${t.eligibleHadir}/${t.eligibleTargetDays}`,
            badgeColor: (t.attRate || 0) >= 95 ? '#15803d' : '#d97706',
            value: t.attRate !== null ? `${t.attRate.toFixed(1)}%` : '-',
            progress: t.attRate || 0,
            progressColor: (t.attRate || 0) >= 95 ? '#16a34a' : '#d97706',
            note: 'Senin–Jumat (MP NS dikecualikan dari %)'
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap), row1Y, kpiW, row1H, {
            label: 'Total Kehadiran (H)',
            value: `${fmtNum(t.h)} Hr`,
            subValue: `${rep.sheet.mpRows.length} MP`,
            note: `Dari total ${t.eligibleTargetDays} hari kerja eligible`
          });
          const totAbs = t.s + t.i + t.a + t.c + t.gh;
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 2, row1Y, kpiW, row1H, {
            label: 'Total Ketidakhadiran',
            badgeText: `Alpa ${t.a}`,
            badgeColor: t.a > 0 ? '#b91c1c' : '#15803d',
            value: `${fmtNum(totAbs)} Hr`,
            note: `S:${t.s} · I:${t.i} · A:${t.a} · C:${t.c} · GH:${t.gh}`
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 3, row1Y, kpiW, row1H, {
            label: 'Cakupan Manpower',
            value: `${rep.sheet.mpRows.length} MP`,
            subValue: `${t.nsCount} NS`,
            note: 'Semua kategori (Direct, Support, Indirect)'
          });
        } else {
          const gap = t.actual - t.target;
          drawKpiCardCanvas(ctx, pad, row1Y, kpiW, row1H, {
            label: `Pencapaian Minggu (${rep.outType})`,
            badgeText: t.pct !== null ? `${t.pct.toFixed(1)}%` : '-',
            badgeColor: getBarColor(t.pct),
            value: fmtNum(t.actual),
            subValue: fmtGap(gap),
            subColor: gap >= 0 ? '#15803d' : '#b91c1c',
            progress: t.pct || 0,
            progressColor: getBarColor(t.pct),
            note: `Target Mingguan: ${fmtNum(t.target)} Pcs`
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap), row1Y, kpiW, row1H, {
            label: 'MP Direct Aktif',
            value: `${rep.sheet.mpRows.length} MP`,
            subValue: shiftTxt,
            note: 'Otomatis hanya menghitung MP beroutput > 0'
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 2, row1Y, kpiW, row1H, {
            label: 'Otomatis Dianulir',
            value: `${ex.total} MP`,
            note: `Support ${ex.supporting} · Indirect ${ex.indirect} · Direct 0-Output ${ex.zeroDirect}`
          });
          const activeWk = (rep.weeklyRecap || []).find(w => w.isActive);
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 3, row1Y, kpiW, row1H, {
            label: `Siklus Aktif (${activeWk ? activeWk.weekLabel : 'Minggu'})`,
            value: activeWk && activeWk.cctPct !== null ? `${activeWk.cctPct.toFixed(1)}%` : '-',
            note: `CCT ${fmtNum(activeWk ? activeWk.cctActual : 0)} · WOS ${fmtNum(activeWk ? activeWk.wosActual : 0)}`
          });
        }

        // Row 2: 2 Charts Side-by-Side
        const row2Y = row1Y + row1H + 16;
        const row2H = 380;
        const chW = (W - pad * 2 - 18) / 2;

        if (isAtt) {
          const attPts = rep.dates.map((dt, idx) => {
            const dTot = rep.sheet.dayTotals[idx] || { h: 0, s: 0, i: 0, a: 0, c: 0, gh: 0 };
            return {
              label: `${DAY_NAMES_SHORT[dt.getDay()]} ${pad2(dt.getDate())}`,
              h: dTot.h,
              absent: dTot.s + dTot.i + dTot.a + dTot.c + dTot.gh
            };
          });
          drawAttendanceBarChart(
            ctx, pad, row2Y, chW, row2H,
            'Grafik Kehadiran Harian Minggu Aktif (Sen–Jum)',
            'Perbandingan jumlah MP Hadir vs Tidak Hadir setiap hari',
            attPts
          );
        } else {
          const dayPts = rep.dates.map((dt, idx) => {
            const dTot = rep.sheet.dayTotals[idx] || { target: 0, actual: 0 };
            return {
              label: `${DAY_NAMES_SHORT[dt.getDay()]} ${pad2(dt.getDate())}`,
              target: dTot.target,
              actual: dTot.actual
            };
          });
          drawTrendBarChart(
            ctx, pad, row2Y, chW, row2H,
            `Grafik Output Harian Minggu Aktif (${rep.outType})`,
            'Senin–Minggu · Direct aktif saja',
            dayPts
          );
        }

        const wkPts = (rep.weeklyRecap || []).map(w => ({
          label: `${w.weekLabel} (${w.rangeText})`,
          target: rep.outType === 'WOS' ? w.wosTarget : w.cctTarget,
          actual: rep.outType === 'WOS' ? w.wosActual : w.cctActual,
          isActive: w.isActive
        }));
        drawTrendBarChart(
          ctx, pad + chW + 18, row2Y, chW, row2H,
          `Grafik Rekap Mingguan W1–W5 — ${rep.refMonthLabel} (${rep.outType})`,
          'Perbandingan pencapaian antar minggu dalam bulan berjalan',
          wkPts
        );

        // Row 3: Tabel Rekap Mingguan W1–W5
        const row3Y = row2Y + row2H + 16;
        drawCanvasTable(ctx, pad, row3Y, W - pad * 2, {
          rowHeight: 32,
          bodyFontSize: 12,
          superHeaders: [
            { label: 'Periode Minggu', start: 0, span: 2 },
            { label: 'CCT (Output)', start: 2, span: 4 },
            { label: 'WOS', start: 6, span: 4 }
          ],
          columns: [
            { label: 'Minggu', w: 90, align: 'center' },
            { label: 'Rentang Tanggal', w: 190, align: 'left' },
            { label: 'Target', w: 145, align: 'right', kind: 'num', colSep: true },
            { label: 'Actual', w: 145, align: 'right', kind: 'num' },
            { label: 'Gap', w: 130, align: 'right', kind: 'gap' },
            { label: 'Rasio %', w: 110, align: 'center', kind: 'pct' },
            { label: 'Target', w: 145, align: 'right', kind: 'num', colSep: true },
            { label: 'Actual', w: 145, align: 'right', kind: 'num' },
            { label: 'Gap', w: 130, align: 'right', kind: 'gap' },
            { label: 'Rasio %', w: 110, align: 'center', kind: 'pct' }
          ],
          rows: (rep.weeklyRecap || []).map(w => ({
            __isActive: w.isActive,
            cells: [
              { text: w.weekLabel, bold: true },
              w.rangeText,
              fmtNum(w.cctTarget),
              { text: fmtNum(w.cctActual), bold: true },
              fmtGap(w.cctGap),
              w.cctPct !== null ? { text: `${w.cctPct.toFixed(1)}%`, pct: w.cctPct, kind: 'pct' } : '-',
              fmtNum(w.wosTarget),
              { text: fmtNum(w.wosActual), bold: true },
              fmtGap(w.wosGap),
              w.wosPct !== null ? { text: `${w.wosPct.toFixed(1)}%`, pct: w.wosPct, kind: 'pct' } : '-'
            ]
          }))
        });

        drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, isAtt ? `Absensi Mingguan (${rep.sheet.mpRows.length} MP Semua Kategori)` : `Achievements Mingguan Direct Aktif (Anulir ${ex.supporting} Support, ${ex.indirect} Indirect, ${ex.zeroDirect} Direct 0-output)`);
      }
    });

    // PAGE 2+: Detail MP Weekly Spreadsheet
    const perPage = isAtt ? 26 : 22;
    const mpChunks = chunkArray(rep.sheet.mpRows || [], perPage);
    if (mpChunks.length === 0) mpChunks.push([]);
    const hideDetail = Boolean(state && state.weeklyHideDetail);

    mpChunks.forEach((chunk, ci) => {
      const pNo = ci + 1;
      const startNo = ci * perPage;
      const suffix = mpChunks.length > 1 ? ` (Hal ${pNo})` : '';
      const fSuffix = mpChunks.length > 1 ? `_Hal${pNo}` : '';
      const canvasW = isAtt ? 1480 : (hideDetail ? 1480 : 1920);
      const canvasH = Math.max(540, 210 + Math.max(2, chunk.length) * 26 + 58);

      pages.push({
        id: `weekly_detail_${pNo}`,
        label: `2. ${isAtt ? 'Absensi MP' : 'Detail Output MP'}${suffix}`,
        filename: `02_Weekly_Detail_${modeSlug}${fSuffix}_${lineSlug}_${rep.monIso}.png`,
        width: canvasW,
        height: canvasH,
        render(canvas, pageIdx, totalPages) {
          const W = this.width;
          const H = this.height;
          const ctx = initCanvasSurface(canvas, W, H);
          drawHeaderBand(ctx, W, {
            accent: isAtt ? '#0f766e' : '#15803d',
            kicker: `WEEKLY SPREADSHEET · ${isAtt ? 'ABSENSI SEMUA MP' : `ACHIEVEMENTS (${rep.outType}) DIRECT AKTIF`}`,
            title: `${isAtt ? 'Absensi Mingguan per MP' : `Detail Achievements Mingguan (${rep.outType})`}${suffix} — ${rep.lineLabel}`,
            subtitle: `Periode ${rep.rangeLabel} · Shift: ${shiftTxt} · ${rep.sheet.mpRows.length} MP`,
            rightTitle: isAtt ? `Rate ${t.attRate !== null ? t.attRate.toFixed(1) : '0.0'}%` : `${t.pct !== null ? t.pct.toFixed(1) : '0.0'}%`,
            rightSub: `${fmtNum(t.actual)} / ${fmtNum(t.target)}`
          });

          if (isAtt) {
            const cols = [
              { label: 'No', w: 42, align: 'center', kind: 'idx' },
              { label: 'Nama Manpower', w: 230, align: 'left' },
              { label: 'Kategori', w: 96, align: 'center' },
              { label: 'Stasiun / Proses', w: 175, align: 'left' }
            ];
            if (!hideDetail) {
              rep.dates.forEach(dt => {
                cols.push({ label: `${pad2(dt.getDate())} ${DAY_NAMES_SHORT[dt.getDay()]}`, w: 68, align: 'center', kind: 'att' });
              });
            }
            cols.push(
              { label: 'H', w: 46, align: 'center', kind: 'num', colSep: true },
              { label: 'S', w: 42, align: 'center', kind: 'num' },
              { label: 'I', w: 42, align: 'center', kind: 'num' },
              { label: 'A', w: 42, align: 'center', kind: 'num' },
              { label: 'C', w: 42, align: 'center', kind: 'num' },
              { label: 'GH', w: 46, align: 'center', kind: 'num' },
              { label: 'Tgt Hr', w: 68, align: 'right', kind: 'num' },
              { label: 'Act H', w: 68, align: 'right', kind: 'num' },
              { label: 'Rate %', w: 88, align: 'center', kind: 'pct' }
            );

            const rows = chunk.map((r, rIdx) => {
              const cells = [
                String(startNo + rIdx + 1),
                { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
                r.category,
                r.section
              ];
              if (!hideDetail) {
                r.days.forEach(dc => cells.push(dc.attCode || '-'));
              }
              cells.push(
                { text: String(r.h), color: '#15803d', bold: true },
                String(r.s), String(r.i),
                { text: String(r.a), color: r.a > 0 ? '#b91c1c' : '#64748b' },
                String(r.c), String(r.gh),
                String(r.targetDays),
                { text: String(r.actualHadir), bold: true },
                r.isNs ? 'NS' : (r.attRate !== null ? { text: `${r.attRate.toFixed(1)}%`, pct: r.attRate, kind: 'pct' } : '-')
              );
              return cells;
            });

            const totCells = ['', 'TOTAL LINE', `${rep.sheet.mpRows.length} MP`, `${t.nsCount} NS excl.`];
            if (!hideDetail) rep.sheet.dayTotals.forEach(dt => totCells.push(String(dt.h)));
            totCells.push(String(t.h), String(t.s), String(t.i), String(t.a), String(t.c), String(t.gh), String(t.eligibleTargetDays), String(t.eligibleHadir), t.attRate !== null ? { text: `${t.attRate.toFixed(1)}%`, pct: t.attRate, kind: 'pct' } : '-');

            drawCanvasTable(ctx, 28, 104, W - 56, { rowHeight: 26, columns: cols, rows, totalRow: totCells });
          } else {
            const cols = [
              { label: 'No', w: 42, align: 'center', kind: 'idx' },
              { label: 'Nama Manpower', w: 225, align: 'left' },
              { label: 'Stasiun / Proses', w: 165, align: 'left' }
            ];
            const superHeaders = [{ label: 'Manpower', start: 0, span: 3 }];
            let cPtr = 3;

            if (!hideDetail) {
              rep.dates.forEach(dt => {
                superHeaders.push({ label: `${pad2(dt.getDate())} ${C.MONTH_SHORT[dt.getMonth()]} (${DAY_NAMES_SHORT[dt.getDay()]})`, start: cPtr, span: 3 });
                cols.push(
                  { label: 'Tgt', w: 60, align: 'right', kind: 'num', colSep: true },
                  { label: 'Act', w: 60, align: 'right', kind: 'num' },
                  { label: '%', w: 54, align: 'center', kind: 'pct' }
                );
                cPtr += 3;
              });
            }
            superHeaders.push({ label: `Total Mingguan (${rep.outType})`, start: cPtr, span: 3 });
            cols.push(
              { label: 'Target', w: 80, align: 'right', kind: 'num', colSep: true },
              { label: 'Actual', w: 80, align: 'right', kind: 'num' },
              { label: '%', w: 72, align: 'center', kind: 'pct' }
            );

            const rows = chunk.map((r, rIdx) => {
              const cells = [
                String(startNo + rIdx + 1),
                { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
                r.section
              ];
              if (!hideDetail) {
                r.days.forEach(dc => {
                  cells.push(
                    dc.target > 0 ? fmtNum(dc.target) : '-',
                    { text: (dc.actual > 0 || dc.target > 0) ? fmtNum(dc.actual) : '-', bold: dc.actual > 0 },
                    dc.pct !== null ? { text: `${dc.pct.toFixed(0)}%`, pct: dc.pct, kind: 'pct' } : '-'
                  );
                });
              }
              cells.push(
                fmtNum(r.totalTarget),
                { text: fmtNum(r.totalActual), bold: true },
                r.totalPct !== null ? { text: `${r.totalPct.toFixed(1)}%`, pct: r.totalPct, kind: 'pct' } : '-'
              );
              return cells;
            });

            const totCells = ['', 'TOTAL DIRECT AKTIF', `${rep.sheet.mpRows.length} MP`];
            if (!hideDetail) {
              rep.sheet.dayTotals.forEach(dt => {
                const p = dt.target > 0 ? (dt.actual / dt.target) * 100 : null;
                totCells.push(fmtNum(dt.target), fmtNum(dt.actual), p !== null ? { text: `${p.toFixed(0)}%`, pct: p, kind: 'pct' } : '-');
              });
            }
            totCells.push(fmtNum(t.target), fmtNum(t.actual), t.pct !== null ? { text: `${t.pct.toFixed(1)}%`, pct: t.pct, kind: 'pct' } : '-');

            drawCanvasTable(ctx, 28, 104, W - 56, {
              rowHeight: 26,
              bodyFontSize: 10.5,
              headFontSize: 10.5,
              superHeaders,
              columns: cols,
              rows,
              totalRow: totCells,
              emptyText: `Tidak ada MP Direct aktif beroutput > 0 pada minggu ini (${ex.total} MP dianulir).`
            });
          }

          drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, isAtt ? `Absensi Mingguan Semua MP (${rep.rangeLabel})` : `Achievements Mingguan Direct Aktif (Anulir ${ex.supporting} Support, ${ex.indirect} Indirect, ${ex.zeroDirect} Direct 0-output)`);
        }
      });
    });

    return pages;
  }

  function buildMonthlyExportPages(rep, state) {
    const pages = [];
    const lineSlug = sanitizeSlug(rep.lineLabel);
    const modeSlug = rep.subMode === 'attendance' ? 'Absensi' : `Achievements_${rep.outType}`;
    const ymTag = `${rep.y}_${pad2(rep.m)}`;
    const isAtt = rep.subMode === 'attendance';
    const t = rep.sheet.totals;
    const yt = rep.yearlyTotal;
    const ex = rep.sheet.excludedCounts || { indirect: 0, supporting: 0, zeroDirect: 0, total: 0 };
    const shiftLabels = { ALL: 'Semua Shift', A_NS: 'Shift A + NS', B_NS: 'Shift B + NS', NS: 'Khusus NS' };
    const shiftTxt = shiftLabels[rep.shiftFilter] || rep.shiftFilter || 'Semua Shift';

    // PAGE 1: Grafik Harian Bulan + Grafik 12 Bulan + Tabel Rekap 12 Bulan CCT vs WOS
    pages.push({
      id: 'monthly_summary_charts',
      label: '1. Grafik & Rekap 12 Bulan',
      filename: `01_Monthly_Grafik_Rekap_${modeSlug}_${lineSlug}_${ymTag}.png`,
      width: 1520,
      height: 1220,
      render(canvas, pageIdx, totalPages) {
        const W = this.width;
        const H = this.height;
        const ctx = initCanvasSurface(canvas, W, H);
        drawHeaderBand(ctx, W, {
          accent: isAtt ? '#0f766e' : '#2563eb',
          kicker: `MONTHLY & YEARLY ${isAtt ? 'ATTENDANCE' : `ACHIEVEMENTS (${rep.outType})`} REPORT`,
          title: `${rep.lineLabel} — ${rep.monthLabel}`,
          subtitle: isAtt
            ? `Mode: Absensi Semua MP (${rep.sheet.mpRows.length} MP) · Shift: ${shiftTxt}`
            : `Mode: Achievements Direct Aktif (${rep.sheet.mpRows.length} MP) · Shift: ${shiftTxt} · Anulir ${ex.total} MP`,
          rightTitle: isAtt ? `Rate ${t.attRate !== null ? t.attRate.toFixed(1) : '0.0'}%` : `${t.pct !== null ? t.pct.toFixed(1) : '0.0'}% Target`,
          rightSub: `Tahun ${rep.y}`
        });

        const pad = 28;
        const row1Y = 104;
        const row1H = 116;
        const kpiGap = 16;
        const kpiW = (W - pad * 2 - kpiGap * 3) / 4;

        if (isAtt) {
          const totAbs = t.s + t.i + t.a + t.c + t.gh;
          drawKpiCardCanvas(ctx, pad, row1Y, kpiW, row1H, {
            label: `Rate Kehadiran (${rep.monthLabel})`,
            badgeText: `${t.eligibleHadir}/${t.eligibleTargetDays}`,
            badgeColor: (t.attRate || 0) >= 95 ? '#15803d' : '#d97706',
            value: t.attRate !== null ? `${t.attRate.toFixed(1)}%` : '-',
            progress: t.attRate || 0,
            progressColor: (t.attRate || 0) >= 95 ? '#16a34a' : '#d97706',
            note: 'Seluruh hari kerja bulan berjalan'
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap), row1Y, kpiW, row1H, {
            label: 'Total Hadir (H)',
            value: `${fmtNum(t.h)} Hr`,
            subValue: `${rep.sheet.mpRows.length} MP`,
            note: `${t.nsCount} MP NS dikecualikan dari %`
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 2, row1Y, kpiW, row1H, {
            label: 'Total Ketidakhadiran',
            badgeText: `Alpa ${t.a}`,
            badgeColor: t.a > 0 ? '#b91c1c' : '#15803d',
            value: `${fmtNum(totAbs)} Hr`,
            note: `S:${t.s} · I:${t.i} · A:${t.a} · C:${t.c} · GH:${t.gh}`
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 3, row1Y, kpiW, row1H, {
            label: `Akumulasi Output ${rep.y}`,
            value: yt.cctPct !== null ? `${yt.cctPct.toFixed(1)}%` : '-',
            note: `CCT ${fmtNum(yt.cctActual)} · WOS ${fmtNum(yt.wosActual)}`
          });
        } else {
          const gap = t.actual - t.target;
          drawKpiCardCanvas(ctx, pad, row1Y, kpiW, row1H, {
            label: `Output ${rep.monthLabel} (${rep.outType})`,
            badgeText: t.pct !== null ? `${t.pct.toFixed(1)}%` : '-',
            badgeColor: getBarColor(t.pct),
            value: fmtNum(t.actual),
            subValue: fmtGap(gap),
            subColor: gap >= 0 ? '#15803d' : '#b91c1c',
            progress: t.pct || 0,
            progressColor: getBarColor(t.pct),
            note: `Target Bulan: ${fmtNum(t.target)} Pcs`
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap), row1Y, kpiW, row1H, {
            label: 'MP Direct Aktif',
            value: `${rep.sheet.mpRows.length} MP`,
            subValue: shiftTxt,
            note: 'Indirect, Supporting & Direct 0-output dianulir'
          });
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 2, row1Y, kpiW, row1H, {
            label: 'Otomatis Dianulir',
            value: `${ex.total} MP`,
            note: `Support ${ex.supporting} · Indirect ${ex.indirect} · Direct 0-Output ${ex.zeroDirect}`
          });
          const yrAct = rep.outType === 'WOS' ? yt.wosActual : yt.cctActual;
          const yrPct = rep.outType === 'WOS' ? yt.wosPct : yt.cctPct;
          drawKpiCardCanvas(ctx, pad + (kpiW + kpiGap) * 3, row1Y, kpiW, row1H, {
            label: `Kumulatif Tahun ${rep.y}`,
            badgeText: yrPct !== null ? `${yrPct.toFixed(1)}%` : '-',
            badgeColor: getBarColor(yrPct),
            value: fmtNum(yrAct),
            note: 'Total Jan–Des dari data bulan yang termuat'
          });
        }

        // Row 2: 2 Charts Side-by-Side
        const row2Y = row1Y + row1H + 14;
        const row2H = 310;
        const chW = (W - pad * 2 - 18) / 2;

        if (isAtt) {
          const attPts = rep.dates.map((dt, idx) => {
            const dTot = rep.sheet.dayTotals[idx] || { h: 0, s: 0, i: 0, a: 0, c: 0, gh: 0 };
            return {
              label: String(dt.getDate()),
              h: dTot.h,
              absent: dTot.s + dTot.i + dTot.a + dTot.c + dTot.gh
            };
          });
          drawAttendanceBarChart(
            ctx, pad, row2Y, chW, row2H,
            `Grafik Kehadiran Harian — ${rep.monthLabel}`,
            'Tren harian jumlah MP Hadir (Hijau) vs Absen (Merah) Tgl 1–Akhir Bulan',
            attPts
          );
        } else {
          const dayPts = rep.dates.map((dt, idx) => {
            const dTot = rep.sheet.dayTotals[idx] || { target: 0, actual: 0 };
            return { label: String(dt.getDate()), target: dTot.target, actual: dTot.actual };
          });
          drawTrendBarChart(
            ctx, pad, row2Y, chW, row2H,
            `Grafik Tren Output Harian — ${rep.monthLabel} (${rep.outType})`,
            'Tgl 1 s/d Akhir Bulan · Direct aktif saja',
            dayPts
          );
        }

        const yrPts = (rep.yearlyRecap || []).map(mr => ({
          label: mr.shortLabel,
          target: rep.outType === 'WOS' ? mr.wosTarget : mr.cctTarget,
          actual: rep.outType === 'WOS' ? mr.wosActual : mr.cctActual,
          isActive: mr.isActive
        }));
        drawTrendBarChart(
          ctx, pad + chW + 18, row2Y, chW, row2H,
          `Grafik Performa Tahunan Jan–Des ${rep.y} (${rep.outType})`,
          'Perbandingan antar bulan tahun berjalan (Direct aktif saja)',
          yrPts
        );

        // Row 3: Tabel Rekap 12 Bulan CCT vs WOS
        const row3Y = row2Y + row2H + 14;
        drawCanvasTable(ctx, pad, row3Y, W - pad * 2, {
          rowHeight: 27,
          bodyFontSize: 11.5,
          superHeaders: [
            { label: `Tahun ${rep.y}`, start: 0, span: 1 },
            { label: 'CCT (Output)', start: 1, span: 4 },
            { label: 'WOS', start: 5, span: 4 }
          ],
          columns: [
            { label: 'Bulan', w: 200, align: 'left' },
            { label: 'Target', w: 165, align: 'right', kind: 'num', colSep: true },
            { label: 'Actual', w: 165, align: 'right', kind: 'num' },
            { label: 'Gap', w: 150, align: 'right', kind: 'gap' },
            { label: 'Rasio %', w: 120, align: 'center', kind: 'pct' },
            { label: 'Target', w: 165, align: 'right', kind: 'num', colSep: true },
            { label: 'Actual', w: 165, align: 'right', kind: 'num' },
            { label: 'Gap', w: 150, align: 'right', kind: 'gap' },
            { label: 'Rasio %', w: 120, align: 'center', kind: 'pct' }
          ],
          rows: (rep.yearlyRecap || []).map(mr => ({
            __isActive: mr.isActive,
            cells: [
              { text: mr.label, bold: mr.isActive || mr.hasData },
              fmtNum(mr.cctTarget),
              { text: fmtNum(mr.cctActual), bold: true },
              fmtGap(mr.cctGap),
              mr.cctPct !== null ? { text: `${mr.cctPct.toFixed(1)}%`, pct: mr.cctPct, kind: 'pct' } : '-',
              fmtNum(mr.wosTarget),
              { text: fmtNum(mr.wosActual), bold: true },
              fmtGap(mr.wosGap),
              mr.wosPct !== null ? { text: `${mr.wosPct.toFixed(1)}%`, pct: mr.wosPct, kind: 'pct' } : '-'
            ]
          })),
          totalRow: [
            `TOTAL TAHUN ${rep.y}`,
            fmtNum(yt.cctTarget),
            fmtNum(yt.cctActual),
            fmtGap(yt.cctGap),
            yt.cctPct !== null ? { text: `${yt.cctPct.toFixed(1)}%`, pct: yt.cctPct, kind: 'pct' } : '-',
            fmtNum(yt.wosTarget),
            fmtNum(yt.wosActual),
            fmtGap(yt.wosGap),
            yt.wosPct !== null ? { text: `${yt.wosPct.toFixed(1)}%`, pct: yt.wosPct, kind: 'pct' } : '-'
          ]
        });

        drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, isAtt ? `Absensi Bulanan (${rep.sheet.mpRows.length} MP Semua Kategori)` : `Achievements Bulanan Direct Aktif (Anulir ${ex.supporting} Support, ${ex.indirect} Indirect, ${ex.zeroDirect} Direct 0-output)`);
      }
    });

    // PAGE 2+: Matriks Bulanan (Attendance Semua MP / Achievements Direct Aktif)
    const hideDetail = Boolean(state && state.monthlyHideDetail);
    const totalDays = rep.dates.length;

    if (isAtt) {
      const perPage = 26;
      const chunks = chunkArray(rep.sheet.mpRows || [], perPage);
      if (chunks.length === 0) chunks.push([]);
      chunks.forEach((chunk, ci) => {
        const pNo = ci + 1;
        const startNo = ci * perPage;
        const suffix = chunks.length > 1 ? ` (Hal ${pNo})` : '';
        const fSuffix = chunks.length > 1 ? `_Hal${pNo}` : '';
        const canvasW = hideDetail ? 1480 : 2160;
        const canvasH = Math.max(540, 210 + Math.max(2, chunk.length) * 26 + 58);

        pages.push({
          id: `monthly_att_${pNo}`,
          label: `2. Matriks Absensi${suffix}`,
          filename: `02_Monthly_Absensi${fSuffix}_${lineSlug}_${ymTag}.png`,
          width: canvasW,
          height: canvasH,
          render(canvas, pageIdx, totalPages) {
            const W = this.width;
            const H = this.height;
            const ctx = initCanvasSurface(canvas, W, H);
            drawHeaderBand(ctx, W, {
              accent: '#0f766e',
              kicker: 'MONTHLY ATTENDANCE MATRIX · SEMUA KATEGORI MP',
              title: `Matriks Absensi ${rep.monthLabel}${suffix} — ${rep.lineLabel}`,
              subtitle: `Shift: ${shiftTxt} · Mencakup seluruh ${rep.sheet.mpRows.length} MP (Direct, Supporting, Indirect)`,
              rightTitle: `Rate ${t.attRate !== null ? t.attRate.toFixed(1) : '0.0'}%`,
              rightSub: `${t.eligibleHadir}/${t.eligibleTargetDays} Hr Eligible`
            });

            const cols = [
              { label: 'No', w: 40, align: 'center', kind: 'idx' },
              { label: 'Nama Manpower', w: 220, align: 'left' },
              { label: 'Kategori', w: 92, align: 'center' },
              { label: 'Stasiun', w: 155, align: 'left' }
            ];
            if (!hideDetail) {
              rep.dates.forEach(dt => cols.push({ label: pad2(dt.getDate()), w: 34, align: 'center', kind: 'att' }));
            }
            cols.push(
              { label: 'H', w: 44, align: 'center', kind: 'num', colSep: true },
              { label: 'S', w: 36, align: 'center', kind: 'num' },
              { label: 'I', w: 36, align: 'center', kind: 'num' },
              { label: 'A', w: 36, align: 'center', kind: 'num' },
              { label: 'C', w: 36, align: 'center', kind: 'num' },
              { label: 'GH', w: 40, align: 'center', kind: 'num' },
              { label: 'Tgt', w: 56, align: 'right', kind: 'num' },
              { label: 'Act', w: 56, align: 'right', kind: 'num' },
              { label: 'Rate', w: 78, align: 'center', kind: 'pct' }
            );

            const rows = chunk.map((r, rIdx) => {
              const cells = [
                String(startNo + rIdx + 1),
                { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
                r.category,
                r.section
              ];
              if (!hideDetail) r.days.forEach(dc => cells.push(dc.attCode || '-'));
              cells.push(
                { text: String(r.h), color: '#15803d', bold: true },
                String(r.s), String(r.i),
                { text: String(r.a), color: r.a > 0 ? '#b91c1c' : '#64748b' },
                String(r.c), String(r.gh),
                String(r.targetDays),
                { text: String(r.actualHadir), bold: true },
                r.isNs ? 'NS' : (r.attRate !== null ? { text: `${r.attRate.toFixed(1)}%`, pct: r.attRate, kind: 'pct' } : '-')
              );
              return cells;
            });

            const totCells = ['', 'TOTAL LINE', `${rep.sheet.mpRows.length} MP`, `${t.nsCount} NS excl.`];
            if (!hideDetail) rep.sheet.dayTotals.forEach(dt => totCells.push(String(dt.h)));
            totCells.push(String(t.h), String(t.s), String(t.i), String(t.a), String(t.c), String(t.gh), String(t.eligibleTargetDays), String(t.eligibleHadir), t.attRate !== null ? { text: `${t.attRate.toFixed(1)}%`, pct: t.attRate, kind: 'pct' } : '-');

            drawCanvasTable(ctx, 28, 104, W - 56, {
              rowHeight: 26,
              bodyFontSize: 10.5,
              headFontSize: 10.5,
              columns: cols,
              rows,
              totalRow: totCells
            });
            drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Matriks Absensi Bulanan Semua MP (${rep.monthLabel})`);
          }
        });
      });
    } else if (hideDetail) {
      const perPage = 28;
      const chunks = chunkArray(rep.sheet.mpRows || [], perPage);
      if (chunks.length === 0) chunks.push([]);
      chunks.forEach((chunk, ci) => {
        const pNo = ci + 1;
        const startNo = ci * perPage;
        const suffix = chunks.length > 1 ? ` (Hal ${pNo})` : '';
        const fSuffix = chunks.length > 1 ? `_Hal${pNo}` : '';
        const pH = Math.max(540, 210 + Math.max(2, chunk.length) * 26 + 58);

        pages.push({
          id: `monthly_ach_sum_${pNo}`,
          label: `2. Ringkasan Output MP${suffix}`,
          filename: `02_Monthly_Achievements_Summary${fSuffix}_${lineSlug}_${ymTag}.png`,
          width: 1480,
          height: pH,
          render(canvas, pageIdx, totalPages) {
            const W = this.width;
            const H = this.height;
            const ctx = initCanvasSurface(canvas, W, H);
            drawHeaderBand(ctx, W, {
              accent: '#15803d',
              kicker: `MONTHLY ACHIEVEMENTS SUMMARY (${rep.outType}) · DIRECT AKTIF`,
              title: `Ringkasan Achievements ${rep.monthLabel}${suffix} — ${rep.lineLabel}`,
              subtitle: `Shift: ${shiftTxt} · Direct Aktif: ${rep.sheet.mpRows.length} MP (Anulir: Support ${ex.supporting}, Indirect ${ex.indirect}, Direct 0-Output ${ex.zeroDirect})`,
              rightTitle: t.pct !== null ? `${t.pct.toFixed(1)}% Target` : '-',
              rightSub: `${fmtNum(t.actual)} / ${fmtNum(t.target)}`
            });

            drawCanvasTable(ctx, 28, 104, W - 56, {
              rowHeight: 26,
              emptyText: `Tidak ada MP Direct aktif beroutput > 0 pada bulan ini (${ex.total} MP dianulir).`,
              columns: [
                { label: 'No', w: 48, align: 'center', kind: 'idx' },
                { label: 'NIK', w: 125, align: 'left', kind: 'num' },
                { label: 'Nama Manpower', w: 300, align: 'left' },
                { label: 'Stasiun / Proses', w: 240, align: 'left' },
                { label: 'Hari Hadir', w: 95, align: 'right', kind: 'num' },
                { label: `Target (${rep.outType})`, w: 155, align: 'right', kind: 'num', colSep: true },
                { label: `Actual (${rep.outType})`, w: 155, align: 'right', kind: 'num' },
                { label: 'Gap', w: 140, align: 'right', kind: 'gap' },
                { label: 'Pencapaian %', w: 125, align: 'center', kind: 'pct' }
              ],
              rows: chunk.map((r, rIdx) => [
                String(startNo + rIdx + 1),
                r.nik,
                { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
                r.section,
                String(r.actualHadir),
                fmtNum(r.totalTarget),
                { text: fmtNum(r.totalActual), bold: true },
                fmtGap(r.totalActual - r.totalTarget),
                r.totalPct !== null ? { text: `${r.totalPct.toFixed(1)}%`, pct: r.totalPct, kind: 'pct' } : '-'
              ]),
              totalRow: [
                '',
                `${rep.sheet.mpRows.length} MP`,
                'TOTAL DIRECT AKTIF',
                `${ex.total} MP dianulir`,
                String(t.h),
                fmtNum(t.target),
                fmtNum(t.actual),
                fmtGap(t.actual - t.target),
                t.pct !== null ? { text: `${t.pct.toFixed(1)}%`, pct: t.pct, kind: 'pct' } : '-'
              ]
            });

            drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Achievements Direct Aktif · Anulir ${ex.supporting} Support, ${ex.indirect} Indirect, ${ex.zeroDirect} Direct 0-output`);
          }
        });
      });
    } else {
      // Split 1-month detail cleanly into Part A (Day 1..16) and Part B (Day 17..End + Total) per 22 MPs
      const splitIdx = Math.min(16, totalDays);
      const daySegments = [
        { key: 'p1', label: `Tgl 1–${splitIdx}`, start: 0, end: splitIdx, includeTotal: splitIdx === totalDays }
      ];
      if (splitIdx < totalDays) {
        daySegments.push({ key: 'p2', label: `Tgl ${splitIdx + 1}–${totalDays} + Total`, start: splitIdx, end: totalDays, includeTotal: true });
      }

      const perPage = 22;
      const chunks = chunkArray(rep.sheet.mpRows || [], perPage);
      if (chunks.length === 0) chunks.push([]);

      let seq = 2;
      chunks.forEach((chunk, ci) => {
        const startNo = ci * perPage;
        const mpBadge = chunks.length > 1 ? `MP ${startNo + 1}–${startNo + chunk.length}` : `${chunk.length} MP`;

        daySegments.forEach(seg => {
          const pIdxLabel = seq++;
          const segDates = rep.dates.slice(seg.start, seg.end);
          const segDayTotals = rep.sheet.dayTotals.slice(seg.start, seg.end);
          const canvasW = 2240;
          const canvasH = Math.max(540, 210 + Math.max(2, chunk.length) * 26 + 58);

          pages.push({
            id: `monthly_ach_${ci}_${seg.key}`,
            label: `${pIdxLabel}. Output ${seg.label}${chunks.length > 1 ? ` (${mpBadge})` : ''}`,
            filename: `${pad2(pIdxLabel)}_Monthly_Achievements_${seg.key}_G${ci + 1}_${lineSlug}_${ymTag}.png`,
            width: canvasW,
            height: canvasH,
            render(canvas, pageIdx, totalPages) {
              const W = this.width;
              const H = this.height;
              const ctx = initCanvasSurface(canvas, W, H);
              drawHeaderBand(ctx, W, {
                accent: '#15803d',
                kicker: `MONTHLY ACHIEVEMENTS MATRIX (${rep.outType}) · ${seg.label.toUpperCase()}`,
                title: `Spreadsheet Achievements ${rep.monthLabel} (${seg.label}) — ${rep.lineLabel}`,
                subtitle: `Shift: ${shiftTxt} · ${mpBadge} Direct Aktif (Anulir: Support ${ex.supporting}, Indirect ${ex.indirect}, Direct 0-Output ${ex.zeroDirect})`,
                rightTitle: t.pct !== null ? `${t.pct.toFixed(1)}% Target` : '-',
                rightSub: `${fmtNum(t.actual)} / ${fmtNum(t.target)}`
              });

              const cols = [
                { label: 'No', w: 40, align: 'center', kind: 'idx' },
                { label: 'Nama Manpower', w: 205, align: 'left' },
                { label: 'Stasiun', w: 145, align: 'left' }
              ];
              const superHeaders = [{ label: 'Manpower', start: 0, span: 3 }];
              let cPtr = 3;

              segDates.forEach(dt => {
                superHeaders.push({ label: `${pad2(dt.getDate())} ${DAY_NAMES_SHORT[dt.getDay()]}`, start: cPtr, span: 3 });
                cols.push(
                  { label: 'T', w: 38, align: 'right', kind: 'num', colSep: true },
                  { label: 'A', w: 38, align: 'right', kind: 'num' },
                  { label: '%', w: 36, align: 'center', kind: 'pct' }
                );
                cPtr += 3;
              });

              if (seg.includeTotal) {
                superHeaders.push({ label: `Total ${rep.monthLabel}`, start: cPtr, span: 3 });
                cols.push(
                  { label: 'Target', w: 62, align: 'right', kind: 'num', colSep: true },
                  { label: 'Actual', w: 62, align: 'right', kind: 'num' },
                  { label: '%', w: 56, align: 'center', kind: 'pct' }
                );
              }

              const rows = chunk.map((r, rIdx) => {
                const cells = [
                  String(startNo + rIdx + 1),
                  { text: r.isNs ? `${r.name} (NS)` : r.name, bold: true },
                  r.section
                ];
                r.days.slice(seg.start, seg.end).forEach(dc => {
                  cells.push(
                    dc.target > 0 ? fmtNum(dc.target) : '-',
                    { text: (dc.actual > 0 || dc.target > 0) ? fmtNum(dc.actual) : '-', bold: dc.actual > 0 },
                    dc.pct !== null ? { text: `${dc.pct.toFixed(0)}%`, pct: dc.pct, kind: 'pct' } : '-'
                  );
                });
                if (seg.includeTotal) {
                  cells.push(
                    fmtNum(r.totalTarget),
                    { text: fmtNum(r.totalActual), bold: true },
                    r.totalPct !== null ? { text: `${r.totalPct.toFixed(1)}%`, pct: r.totalPct, kind: 'pct' } : '-'
                  );
                }
                return cells;
              });

              const totCells = ['', 'TOTAL DIRECT AKTIF', `${rep.sheet.mpRows.length} MP`];
              segDayTotals.forEach(dt => {
                const p = dt.target > 0 ? (dt.actual / dt.target) * 100 : null;
                totCells.push(fmtNum(dt.target), fmtNum(dt.actual), p !== null ? { text: `${p.toFixed(0)}%`, pct: p, kind: 'pct' } : '-');
              });
              if (seg.includeTotal) {
                totCells.push(fmtNum(t.target), fmtNum(t.actual), t.pct !== null ? { text: `${t.pct.toFixed(1)}%`, pct: t.pct, kind: 'pct' } : '-');
              }

              drawCanvasTable(ctx, 28, 104, W - 56, {
                rowHeight: 26,
                bodyFontSize: 10,
                headFontSize: 10,
                superHeaders,
                columns: cols,
                rows,
                totalRow: totCells,
                emptyText: `Tidak ada MP Direct aktif beroutput > 0 pada bulan ini (${ex.total} MP dianulir).`
              });

              drawFooterBand(ctx, W, H, pageIdx + 1, totalPages, `Achievements Direct Aktif (${seg.label}) · Anulir ${ex.supporting} Support, ${ex.indirect} Indirect, ${ex.zeroDirect} Direct 0-output`);
            }
          });
        });
      });
    }

    return pages;
  }

  function buildResumeExportPages(tab, report, state) {
    if (!report) return [];
    if (tab === 'daily') return buildDailyExportPages(report);
    if (tab === 'weekly') return buildWeeklyExportPages(report, state);
    return buildMonthlyExportPages(report, state);
  }

  function openResumeExportImgModal(tab, report, state) {
    const pages = buildResumeExportPages(tab, report, state);
    if (!pages.length) {
      C.showToast('Tidak ada halaman laporan untuk diekspor ke gambar.');
      return;
    }

    const existing = document.getElementById('rcExportImgModal');
    if (existing) existing.remove();

    let activeIdx = 0;
    let isDownloadingAll = false;

    const backdrop = document.createElement('div');
    backdrop.id = 'rcExportImgModal';
    backdrop.className = 'rc-submodal-backdrop';
    backdrop.innerHTML = `
      <div class="rc-submodal-card is-wide" style="width:min(1120px,96vw);max-height:92vh;">
        <div class="rc-submodal-head">
          <div>
            <h3 class="rc-panel-title">Export Gambar Laporan (${pages.length} Halaman PNG)</h3>
            <p class="rc-panel-meta" id="rcExportImgMeta">Memuat pratinjau...</p>
          </div>
          <button type="button" class="rc-btn rc-btn-sm" id="rcCloseExportImg">Tutup</button>
        </div>

        <div class="rc-export-pages-bar" id="rcExportPagesBar">
          ${pages.map((p, idx) => `
            <button type="button" class="rc-export-page-btn ${idx === 0 ? 'active' : ''}" data-page-idx="${idx}">
              ${C.escapeHtml(p.label)}
            </button>
          `).join('')}
        </div>

        <div class="rc-export-preview-stage custom-scroll">
          <canvas id="rcExportImgCanvas" class="rc-export-canvas"></canvas>
        </div>

        <div class="rc-submodal-foot" style="justify-content:space-between;flex-wrap:wrap;">
          <span style="font-size:11.5px;color:#64748b;" id="rcExportFileHint">${C.escapeHtml(pages[0].filename)}</span>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <button type="button" class="rc-btn rc-btn-sm" id="rcBtnCopyPagePng">Salin Halaman Ini</button>
            <button type="button" class="rc-btn rc-btn-sm rc-btn-emerald" id="rcBtnDlOnePng">Unduh Halaman Ini (PNG)</button>
            <button type="button" class="rc-btn rc-btn-sm rc-btn-accent" id="rcBtnDlAllPng">
              Unduh Semua PNG Satu per Satu (${pages.length} File)
            </button>
          </div>
        </div>
      </div>
    `;

    document.body.appendChild(backdrop);

    const canvas = backdrop.querySelector('#rcExportImgCanvas');
    const metaEl = backdrop.querySelector('#rcExportImgMeta');
    const hintEl = backdrop.querySelector('#rcExportFileHint');
    const btnCopy = backdrop.querySelector('#rcBtnCopyPagePng');
    const btnDlOne = backdrop.querySelector('#rcBtnDlOnePng');
    const btnDlAll = backdrop.querySelector('#rcBtnDlAllPng');

    const renderPageIndex = (idx) => {
      activeIdx = Math.max(0, Math.min(pages.length - 1, idx));
      const pg = pages[activeIdx];
      backdrop.querySelectorAll('.rc-export-page-btn').forEach((b, bi) => {
        b.classList.toggle('active', bi === activeIdx);
      });
      pg.render(canvas, activeIdx, pages.length);
      if (metaEl) metaEl.textContent = `Halaman ${activeIdx + 1} dari ${pages.length} · ${pg.width} × ${pg.height} px · Format PNG`;
      if (hintEl) hintEl.textContent = pg.filename;
    };

    renderPageIndex(0);

    const closeModal = () => {
      if (isDownloadingAll) return;
      backdrop.remove();
    };
    backdrop.addEventListener('click', (e) => { if (e.target === backdrop) closeModal(); });
    backdrop.querySelector('#rcCloseExportImg').addEventListener('click', closeModal);

    backdrop.querySelectorAll('.rc-export-page-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        if (isDownloadingAll) return;
        renderPageIndex(Number(btn.dataset.pageIdx || 0));
      });
    });

    btnCopy.addEventListener('click', async () => {
      try {
        const pg = pages[activeIdx];
        pg.render(canvas, activeIdx, pages.length);
        const blob = await canvasToPngBlob(canvas);
        if (navigator.clipboard && typeof window.ClipboardItem === 'function') {
          await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
          C.showToast(`Gambar "${pg.label}" disalin ke clipboard.`);
        } else {
          C.downloadBlob(blob, pg.filename);
          C.showToast('Clipboard gambar tidak didukung browser — file PNG otomatis diunduh.');
        }
      } catch (_err) {
        C.showToast('Gagal menyalin gambar ke clipboard.');
      }
    });

    btnDlOne.addEventListener('click', async () => {
      try {
        const pg = pages[activeIdx];
        pg.render(canvas, activeIdx, pages.length);
        const blob = await canvasToPngBlob(canvas);
        C.downloadBlob(blob, pg.filename);
        C.showToast(`Gambar "${pg.filename}" diunduh.`);
      } catch (err) {
        C.showToast((err && err.message) || 'Gagal mengunduh PNG.');
      }
    });

    btnDlAll.addEventListener('click', async () => {
      if (isDownloadingAll) return;
      isDownloadingAll = true;
      const origTxt = btnDlAll.textContent;
      btnCopy.disabled = true;
      btnDlOne.disabled = true;
      btnDlAll.disabled = true;
      try {
        const offCanvas = document.createElement('canvas');
        for (let i = 0; i < pages.length; i++) {
          const pg = pages[i];
          btnDlAll.textContent = `Mengunduh ${i + 1}/${pages.length}...`;
          pg.render(offCanvas, i, pages.length);
          const blob = await canvasToPngBlob(offCanvas);
          C.downloadBlob(blob, pg.filename);
          if (i < pages.length - 1) {
            await new Promise(resolve => setTimeout(resolve, 340));
          }
        }
        C.showToast(`Semua ${pages.length} gambar laporan PNG berhasil diunduh satu per satu.`);
      } catch (err) {
        C.showToast((err && err.message) || 'Gagal mengunduh seluruh gambar.');
      } finally {
        isDownloadingAll = false;
        btnCopy.disabled = false;
        btnDlOne.disabled = false;
        btnDlAll.disabled = false;
        btnDlAll.textContent = origTxt;
      }
    });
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

    const embeddedInLine = Boolean(opts.embeddedInLine);
    const showHomeBtn = !isModal && !embeddedInLine && !C.isInIframe();

    rootEl.innerHTML = `
      <div class="rc-shell">
        <header class="rc-topbar">
          <div class="rc-brand-zone">
            <h1 class="rc-brand-title">${lockedLine ? `${embeddedInLine ? 'Resume Laporan' : 'Report Center'} — Line ${C.escapeHtml(lockedLine)}` : 'Report Center'}</h1>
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
      const toFetch = [];
      for (let i = 0; i < targetLines.length; i++) {
        const ln = targetLines[i];
        const mk = `${ln}|${year}|${month}`;
        if (!forceRefresh && fetchedMonthKeys.has(mk)) continue;
        if (!forceRefresh) {
          const att = C.loadMonthStore('attendance', ln, year, month, () => ({}));
          const ach = C.loadMonthStore('achievements', ln, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
          const hasAtt = Object.keys(att || {}).length > 0;
          const hasAch = Object.keys(ach.OUTPUT || {}).length > 0 || Object.keys(ach.WOS || {}).length > 0 || Object.keys(ach.STATUS || {}).length > 0;
          if (hasAtt && hasAch) {
            fetchedMonthKeys.add(mk);
            continue;
          }
        }
        toFetch.push({ ln, mk, isFirst: toFetch.length === 0 });
      }

      const results = [];
      const batchSize = 3;
      for (let i = 0; i < toFetch.length; i += batchSize) {
        const batch = toFetch.slice(i, i + batchSize);
        const batchResults = await Promise.all(
          batch.map(({ ln, mk, isFirst }) =>
            C.forceRefreshLineFromGsheets(ln, year, month, {
              module: 'both',
              force: Boolean(forceRefresh),
              includeMaster: forceRefresh && isFirst
            })
              .then((res) => {
                fetchedMonthKeys.add(mk);
                return res;
              })
              .catch((err) => {
                console.error(`[Resume] Gagal mengambil data ${ln} ${year}-${C.pad2(month)}:`, err);
                return null;
              })
          )
        );
        batchResults.forEach((r) => {
          if (r) results.push(r);
        });
      }
      return results;
    }

    async function ensureActivePeriodFetched() {
      const months = [];
      const pushYm = (y, m) => {
        if (!months.some(x => x.y === y && x.m === m)) months.push({ y, m });
      };
      if (state.activeTab === 'daily') {
        const dt = parseIso(state.dailyDate) || new Date();
        pushYm(dt.getFullYear(), dt.getMonth() + 1);
      } else if (state.activeTab === 'weekly') {
        const mon = getMondayOfWeek(parseIso(state.weekAnchorIso) || new Date());
        const end = addDays(mon, state.weeklySubMode === 'attendance' ? 4 : 6);
        pushYm(mon.getFullYear(), mon.getMonth() + 1);
        pushYm(end.getFullYear(), end.getMonth() + 1);
      } else {
        pushYm(Number(state.monthlyYear) || new Date().getFullYear(), Number(state.monthlyMonth) || (new Date().getMonth() + 1));
      }
      let didFetch = false;
      for (const { y, m } of months) {
        const targetLines = state.line === 'ALL' ? (C.ALL_LINES || []) : [C.canonicalLineName(state.line) || state.line];
        const needsAny = targetLines.some(ln => !fetchedMonthKeys.has(`${ln}|${y}|${m}`));
        if (needsAny) {
          await fetchLineMonthFromCloud(state.line, y, m, false);
          didFetch = true;
        }
      }
      if (didFetch && !destroyed) {
        renderAll();
      }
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
            <button type="button" class="rc-btn rc-btn-sm rc-btn-accent" id="rcBtnExportImg">
              ${IMAGE_ICON_SVG}<span>Export Gambar</span>
            </button>
          </div>
        `;

        tb.querySelector('#rcDailyPrev').addEventListener('click', () => {
          const dt = parseIso(state.dailyDate) || new Date();
          state.dailyDate = toIso(addDays(dt, -1));
          state.dailyStationFilter = '';
          renderAll();
          ensureActivePeriodFetched();
        });
        tb.querySelector('#rcDailyNext').addEventListener('click', () => {
          const dt = parseIso(state.dailyDate) || new Date();
          state.dailyDate = toIso(addDays(dt, 1));
          state.dailyStationFilter = '';
          renderAll();
          ensureActivePeriodFetched();
        });
        tb.querySelector('#rcDailyYesterday').addEventListener('click', () => {
          state.dailyDate = toIso(addDays(new Date(), -1));
          state.dailyStationFilter = '';
          renderAll();
          ensureActivePeriodFetched();
        });
        tb.querySelector('#rcDailyToday').addEventListener('click', () => {
          state.dailyDate = toIso(new Date());
          state.dailyStationFilter = '';
          renderAll();
          ensureActivePeriodFetched();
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
        tb.querySelector('#rcBtnExportImg').addEventListener('click', () => {
          if (lastDailyReport) openResumeExportImgModal('daily', lastDailyReport, state);
        });
        return;
      }

      if (state.activeTab === 'weekly') {
        const mon = getMondayOfWeek(parseIso(state.weekAnchorIso) || new Date());
        const end = addDays(mon, state.weeklySubMode === 'attendance' ? 4 : 6);
        const rangeTxt = `${pad2(mon.getDate())} ${C.MONTH_SHORT[mon.getMonth()]} – ${pad2(end.getDate())} ${C.MONTH_SHORT[end.getMonth()]} ${end.getFullYear()}`;
        const isWkAtt = state.weeklySubMode === 'attendance';

        tb.innerHTML = `
          <div class="rc-toolbar-group">
            <div class="rc-seg" role="group" aria-label="Mode Laporan Mingguan">
              <button type="button" class="rc-seg-btn ${!isWkAtt ? 'active' : ''}" data-wk-sub="achievements">Report Achievements</button>
              <button type="button" class="rc-seg-btn ${isWkAtt ? 'active' : ''}" data-wk-sub="attendance">Report Absensi per MP</button>
            </div>
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkPrev" title="Minggu Sebelumnya">‹</button>
            <span class="rc-date-label">${C.escapeHtml(rangeTxt)}</span>
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkNext" title="Minggu Berikutnya">›</button>
            <button type="button" class="rc-btn rc-btn-sm" id="rcWkThis">Minggu Ini</button>
          </div>
          <div class="rc-toolbar-group">
            ${!isWkAtt ? `
              <div class="rc-seg" role="group" aria-label="Output Type">
                <button type="button" class="rc-seg-btn ${state.weeklyOutputType === 'CCT' ? 'active' : ''}" data-wk-out="CCT">CCT</button>
                <button type="button" class="rc-seg-btn ${state.weeklyOutputType === 'WOS' ? 'active' : ''}" data-wk-out="WOS">WOS</button>
              </div>
              <span class="rc-ach-filter-note" title="Indirect, Supporting, dan Direct dengan output 0 terus otomatis dianulir">Auto: Direct Aktif</span>
            ` : `
              <select id="rcWkCat" class="rc-select" aria-label="Kategori MP">
                <option value="ALL" ${state.weeklyCategory === 'ALL' ? 'selected' : ''}>Semua Kategori (Semua MP)</option>
                <option value="Direct" ${state.weeklyCategory === 'Direct' ? 'selected' : ''}>Direct</option>
                <option value="Supporting" ${state.weeklyCategory === 'Supporting' ? 'selected' : ''}>Supporting</option>
                <option value="Indirect" ${state.weeklyCategory === 'Indirect' ? 'selected' : ''}>Indirect</option>
              </select>
            `}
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
            <button type="button" class="rc-btn rc-btn-sm rc-btn-accent" id="rcBtnExportImg">
              ${IMAGE_ICON_SVG}<span>Export Gambar</span>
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
          await ensureActivePeriodFetched();
          renderAll();
        });
        tb.querySelector('#rcWkNext').addEventListener('click', async () => {
          const nextMon = addDays(mon, 7);
          state.weekAnchorIso = toIso(nextMon);
          await ensureActivePeriodFetched();
          renderAll();
        });
        tb.querySelector('#rcWkThis').addEventListener('click', () => {
          state.weekAnchorIso = toIso(getMondayOfWeek(new Date()));
          renderAll();
          ensureActivePeriodFetched();
        });
        const wkCatEl = tb.querySelector('#rcWkCat');
        if (wkCatEl) {
          wkCatEl.addEventListener('change', (e) => { state.weeklyCategory = e.target.value; renderAll(); });
        }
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
            isWkAtt ? (state.weeklyCategory === 'ALL' ? 'Semua' : state.weeklyCategory) : 'Direct Aktif',
            lastWeeklyReport.dates,
            lastWeeklyReport.sheet,
            e.currentTarget
          );
        });
        tb.querySelector('#rcBtnExportImg').addEventListener('click', () => {
          if (lastWeeklyReport) openResumeExportImgModal('weekly', lastWeeklyReport, state);
        });
        return;
      }

      // Monthly Toolbar
      const nowYear = new Date().getFullYear();
      const years = [nowYear - 1, nowYear, nowYear + 1];
      if (!years.includes(state.monthlyYear)) years.push(state.monthlyYear);
      years.sort((a, b) => b - a);
      const isMoAtt = state.monthlySubMode === 'attendance';

      tb.innerHTML = `
        <div class="rc-toolbar-group">
          <div class="rc-seg" role="group" aria-label="Mode Laporan Bulanan">
            <button type="button" class="rc-seg-btn ${!isMoAtt ? 'active' : ''}" data-mo-sub="achievements">Report Achievements</button>
            <button type="button" class="rc-seg-btn ${isMoAtt ? 'active' : ''}" data-mo-sub="attendance">Report Absensi per MP</button>
          </div>
          <select id="rcMoMonth" class="rc-select" aria-label="Pilih Bulan">
            ${C.MONTH_LABELS.map((lbl, idx) => `<option value="${idx + 1}" ${idx + 1 === state.monthlyMonth ? 'selected' : ''}>${lbl}</option>`).join('')}
          </select>
          <select id="rcMoYear" class="rc-select" aria-label="Pilih Tahun">
            ${years.map(yr => `<option value="${yr}" ${yr === state.monthlyYear ? 'selected' : ''}>${yr}</option>`).join('')}
          </select>
        </div>
        <div class="rc-toolbar-group">
          ${!isMoAtt ? `
            <div class="rc-seg" role="group" aria-label="Output Type">
              <button type="button" class="rc-seg-btn ${state.monthlyOutputType === 'CCT' ? 'active' : ''}" data-mo-out="CCT">CCT</button>
              <button type="button" class="rc-seg-btn ${state.monthlyOutputType === 'WOS' ? 'active' : ''}" data-mo-out="WOS">WOS</button>
            </div>
            <span class="rc-ach-filter-note" title="Indirect, Supporting, dan Direct dengan output 0 terus otomatis dianulir">Auto: Direct Aktif</span>
          ` : `
            <select id="rcMoCat" class="rc-select" aria-label="Kategori MP">
              <option value="ALL" ${state.monthlyCategory === 'ALL' ? 'selected' : ''}>Semua Kategori (Semua MP)</option>
              <option value="Direct" ${state.monthlyCategory === 'Direct' ? 'selected' : ''}>Direct</option>
              <option value="Supporting" ${state.monthlyCategory === 'Supporting' ? 'selected' : ''}>Supporting</option>
              <option value="Indirect" ${state.monthlyCategory === 'Indirect' ? 'selected' : ''}>Indirect</option>
            </select>
          `}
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
          <button type="button" class="rc-btn rc-btn-sm rc-btn-accent" id="rcBtnExportImg">
            ${IMAGE_ICON_SVG}<span>Export Gambar</span>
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
      const moCatEl = tb.querySelector('#rcMoCat');
      if (moCatEl) {
        moCatEl.addEventListener('change', (e) => { state.monthlyCategory = e.target.value; renderAll(); });
      }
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
          isMoAtt ? (state.monthlyCategory === 'ALL' ? 'Semua' : state.monthlyCategory) : 'Direct Aktif',
          lastMonthlyReport.dates,
          lastMonthlyReport.sheet,
          e.currentTarget
        );
      });
      tb.querySelector('#rcBtnExportImg').addEventListener('click', () => {
        if (lastMonthlyReport) openResumeExportImgModal('monthly', lastMonthlyReport, state);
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
              <p class="rc-panel-meta">
                Absensi: ${k.totalMp} MP (Semua) · Achievements Direct Aktif: ${k.achActiveMpCount} MP${rep.excludedAchStats && rep.excludedAchStats.total > 0 ? ` · Otomatis dianulir: ${rep.excludedAchStats.total} MP (Support ${rep.excludedAchStats.supporting}, Indirect ${rep.excludedAchStats.indirect}, Direct 0-Output ${rep.excludedAchStats.zeroDirect})` : ''}
              </p>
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
              <p class="rc-panel-meta">Periode ${C.escapeHtml(rep.rangeLabel)} · ${rep.sheet.mpRows.length} MP${rep.sheet.totals.nsCount > 0 ? ` · ${rep.sheet.totals.nsCount} MP NS dikecualikan dari % kehadiran lini` : ''}${rep.subMode === 'achievements' && rep.sheet.excludedCounts && rep.sheet.excludedCounts.total > 0 ? ` · Dianulir: ${rep.sheet.excludedCounts.total} MP (Support ${rep.sheet.excludedCounts.supporting}, Indirect ${rep.sheet.excludedCounts.indirect}, Direct 0-Output ${rep.sheet.excludedCounts.zeroDirect})` : ''}</p>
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
              <p class="rc-panel-meta">Tgl 1 s/d ${rep.dates.length} ${C.escapeHtml(rep.monthLabel)} · ${rep.sheet.mpRows.length} MP${rep.sheet.totals.nsCount > 0 ? ` · ${rep.sheet.totals.nsCount} MP NS dikecualikan dari % kehadiran lini` : ''}${rep.subMode === 'achievements' && rep.sheet.excludedCounts && rep.sheet.excludedCounts.total > 0 ? ` · Dianulir: ${rep.sheet.excludedCounts.total} MP (Support ${rep.sheet.excludedCounts.supporting}, Indirect ${rep.sheet.excludedCounts.indirect}, Direct 0-Output ${rep.sheet.excludedCounts.zeroDirect})` : ''}</p>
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
        ensureActivePeriodFetched();
      });
    });

    const lineSelEl = q('#rcLineSelect');
    if (lineSelEl) {
      lineSelEl.addEventListener('change', (e) => {
        state.line = e.target.value;
        state.dailyStationFilter = '';
        renderAll();
        ensureActivePeriodFetched();
      });
    }

    const closeBtn = q('#rcBtnClose');
    if (closeBtn && typeof opts.onClose === 'function') {
      closeBtn.addEventListener('click', () => {
        hideHoverCard(true);
        opts.onClose();
      });
    }

    // Initial render + auto-fetch active month if needed
    renderAll();
    ensureActivePeriodFetched();

    return {
      refresh: () => {
        renderAll();
        ensureActivePeriodFetched();
      },
      setLine: (nextLine) => {
        const canon = nextLine ? (C.canonicalLineName(nextLine) || nextLine) : 'ALL';
        if (state.line === canon) {
          renderAll();
          ensureActivePeriodFetched();
          return;
        }
        state.line = canon;
        state.dailyStationFilter = '';
        const titleEl = q('.rc-brand-title');
        if (titleEl && lockedLine) {
          titleEl.textContent = `${embeddedInLine ? 'Resume Laporan' : 'Report Center'} — Line ${canon}`;
        }
        renderAll();
        ensureActivePeriodFetched();
      },
      onDeactivated: () => {
        hideHoverCard(true);
      },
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
        dailyOutputType: (st && st.outType) || 'CCT',
        dailyShift: (st && st.shift) || 'ALL',
        dailyCategory: 'ALL'
      });
    },
    __internals: {
      createLineDataContext,
      computeDailyReport,
      computeWeeklyReport,
      computeMonthlyReport,
      buildResumeExportPages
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
