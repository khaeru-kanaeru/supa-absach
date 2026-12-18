(function () {
  'use strict';

  const C = window.MonitoringCommon;
  if (!C) return;

  const WC_SHIFT_UNITS = [
    { nik: 'WC_SHIFT_A', mpId: 'WC_SHIFT_A', name: 'Wire Collect Shift A', section: 'WIRE COLLECT', shift: 'Shift A', line: 'WIRE COLLECT', proses: 'DIRECT', joinDate: '' },
    { nik: 'WC_SHIFT_B', mpId: 'WC_SHIFT_B', name: 'Wire Collect Shift B', section: 'WIRE COLLECT', shift: 'Shift B', line: 'WIRE COLLECT', proses: 'DIRECT', joinDate: '' }
  ];

  const MONTH_UPPER = [
    'JANUARI', 'FEBRUARI', 'MARET', 'APRIL', 'MEI', 'JUNI',
    'JULI', 'AGUSTUS', 'SEPTEMBER', 'OKTOBER', 'NOVEMBER', 'DESEMBER'
  ];

  const DAY_SHORT_ID = ['Min', 'Sen', 'Sel', 'Rab', 'Kam', 'Jum', 'Sab'];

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
        else reject(new Error('ExcelJS gagal dimuat.'));
      };
      script.onerror = () => reject(new Error('Gagal memuat pustaka ExcelJS.'));
      document.head.appendChild(script);
    });
    return excelJsPromise;
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function normShiftBucket(shift) {
    const u = String(shift || '').trim().toUpperCase();
    if (u.includes('SHIFT A') || u === 'A') return 'A';
    if (u.includes('SHIFT B') || u === 'B') return 'B';
    return 'NS';
  }

  function isIndirectMp(mp) {
    const raw = String((mp && (mp.proses || mp.kategori)) || '').trim().toUpperCase();
    if (raw.includes('INDIRECT')) return true;
    const sec = String((mp && mp.section) || '').trim().toUpperCase();
    return sec.includes('INDIRECT');
  }

  function fmtCellNum(val, showDashOnZero) {
    const n = Number(val || 0);
    if (!Number.isFinite(n) || (showDashOnZero !== false && n === 0)) return '–';
    return n.toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  }

  function fmtWholeNum(val) {
    const n = Number(val || 0);
    if (!Number.isFinite(n)) return '0';
    return Math.round(n).toLocaleString('en-US');
  }

  function fmtPct(pct) {
    const n = Number(pct || 0);
    if (!Number.isFinite(n)) return '0.0%';
    return `${n.toFixed(1)}%`;
  }

  function getPctTone(pct, hasActivity) {
    if (!hasActivity || !Number.isFinite(pct) || pct <= 0) return 'is-muted';
    if (pct >= 100) return 'is-high';
    if (pct >= 85) return 'is-mid';
    return 'is-low';
  }

  function normalizeAttCode(val) {
    if (val === undefined || val === null) return '';
    const u = String(val).trim().toUpperCase();
    if (!u || u === '-') return '';
    if (u === 'HADIR') return 'H';
    if (u === 'LIBUR' || u === 'L') return 'LIBUR';
    if (u === 'OFF') return 'OFF';
    return u;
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

  function hasAnyDataInAchStore(store, line, year, month) {
    if (!store || typeof store !== 'object') return false;
    const keys = ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'];
    for (let i = 0; i < keys.length; i++) {
      const m = store[keys[i]];
      if (m && typeof m === 'object' && Object.keys(m).length > 0) {
        const mpKeys = Object.keys(m);
        for (let j = 0; j < mpKeys.length; j++) {
          const row = m[mpKeys[j]];
          if (row && typeof row === 'object' && Object.keys(row).length > 0) return true;
        }
      }
    }
    if (line === 'WIRE COLLECT' && year && month) {
      const wcMeta = C.loadMonthStore('wc_pp_meta', 'WIRE COLLECT', year, month, () => ({ A: {}, B: {} }));
      if (Object.keys(wcMeta.A || {}).length > 0 || Object.keys(wcMeta.B || {}).length > 0) return true;
    }
    return false;
  }

  function computeLineDashboardData(line, year, month, opts) {
    const canonLine = C.canonicalLineName(line) || line;
    const isWC = canonLine === 'WIRE COLLECT';
    const includeNs = Boolean(opts && opts.includeNs);
    const daysInMonth = new Date(year, month, 0).getDate();
    const monthShort = C.MONTH_SHORT[month - 1] || '';

    const rawRoster = isWC
      ? WC_SHIFT_UNITS.slice()
      : (typeof C.loadAchievementLineRoster === 'function'
        ? C.loadAchievementLineRoster(canonLine)
        : C.loadLineRoster(canonLine));

    const fallbackRoster = (!isWC && (!Array.isArray(rawRoster) || rawRoster.length === 0))
      ? C.loadLineRoster(canonLine)
      : rawRoster;

    const roster = (Array.isArray(fallbackRoster) ? fallbackRoster : [])
      .filter(mp => mp && !isIndirectMp(mp))
      .map(mp => {
        const allNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : [mp.nik];
        const primaryNik = String(mp.nik || '');
        const altNiks = allNiks.filter(k => k && k !== primaryNik);
        return {
          ...mp,
          shiftKey: normShiftBucket(mp.shift),
          primaryNik,
          altNiks
        };
      });

    const wcSectionRoster = isWC && typeof C.loadWireCollectSectionRoster === 'function'
      ? (C.loadWireCollectSectionRoster() || []).map(mp => {
        const allNiks = typeof C.getAllNiksForMp === 'function' ? C.getAllNiksForMp(mp) : [mp.nik];
        const primaryNik = String(mp.nik || '');
        return {
          ...mp,
          shiftKey: normShiftBucket(mp.shift),
          primaryNik,
          altNiks: allNiks.filter(k => k && k !== primaryNik)
        };
      })
      : [];

    const attMap = C.loadMonthStore('attendance', canonLine, year, month, () => ({}));
    const ach = C.loadMonthStore('achievements', canonLine, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    const wcMeta = isWC ? C.loadMonthStore('wc_pp_meta', canonLine, year, month, () => ({ A: {}, B: {}, SUMMARY: {} })) : null;
    const targetCfg = C.loadLineTargetConfig(canonLine) || { main: {}, matrix: {} };

    function getEffOutputTarget(mp, dateObj, dayNum) {
      if (isWC) {
        const shKey = mp.shiftKey === 'B' ? 'B' : 'A';
        const rec = wcMeta && wcMeta[shKey] && (wcMeta[shKey][dayNum] || wcMeta[shKey][String(dayNum)]);
        const manualVal = rec && (rec.target !== undefined ? rec.target : rec.TARGET);
        if (manualVal !== undefined && manualVal !== '' && Number.isFinite(Number(manualVal)) && Number(manualVal) > 0) {
          return Math.round(Number(manualVal));
        }
        const iso = `${year}-${pad2(month)}-${pad2(dayNum)}`;
        const resolved = typeof C.resolveWcTargetForDate === 'function'
          ? C.resolveWcTargetForDate(targetCfg, iso)
          : null;
        if (resolved) {
          if (rec && rec.mode === 'CC') {
            const ccTotal = Number(resolved.targetCc || 0);
            if (ccTotal <= 0) return 0;
            const halfCc = Math.round(ccTotal / 2);
            return shKey === 'A' ? halfCc : Math.max(0, ccTotal - halfCc);
          }
          const dow = dateObj.getDay();
          const isWknd = dow === 0 || dow === 6;
          if (isWknd && Number(resolved.weekendGroupTarget || 0) > 0) {
            return Math.round(Number(resolved.weekendGroupTarget));
          }
          const gA = Number(resolved.groupTarget || 0);
          const tot = Number(resolved.targetWireCollect || (gA * 2));
          return Math.round(shKey === 'A' ? gA : Math.max(0, tot - gA));
        }
        return 0;
      }

      const sec = mp.section || '-';
      const base = (typeof C.resolveSectionTargetForDate === 'function')
        ? C.resolveSectionTargetForDate(targetCfg, sec, dateObj)
        : ((targetCfg.main && targetCfg.main[sec]) || { output: 0, wos: 0 });
      const baseOut = Number(base.output || 0);
      if (baseOut <= 0) return 0;
      const tenure = C.calculateTenure(mp.joinDate, dateObj);
      const mat = (targetCfg.matrix && targetCfg.matrix[sec]) || {};
      const bucket = (C.TENURE_BUCKETS || []).find(b => b.key === tenure.bucketKey);
      const ratioPct = mat[tenure.bucketKey] !== undefined && mat[tenure.bucketKey] !== ''
        ? Number(mat[tenure.bucketKey])
        : (bucket ? Number(bucket.defaultPct) : 100);
      return Math.round(baseOut * (ratioPct / 100));
    }

    const dailyRows = [];
    let nsActivityCount = 0;

    const totals = {
      outputA: 0, targetA: 0, downtimeA: 0, wosA: 0,
      outputB: 0, targetB: 0, downtimeB: 0, wosB: 0,
      outputNs: 0, targetNs: 0, downtimeNs: 0, wosNs: 0,
      outputComb: 0, targetComb: 0, downtimeComb: 0, wosComb: 0,
      activeDays: 0,
      activeDaysA: 0,
      activeDaysB: 0
    };

    for (let d = 1; d <= daysInMonth; d++) {
      const dt = new Date(year, month - 1, d);
      const dayOfWeek = dt.getDay();
      const isWeekend = dayOfWeek === 0 || dayOfWeek === 6;

      let outA = 0, tgtA = 0, dtA = 0, wosA = 0, mpCountA = 0;
      let outB = 0, tgtB = 0, dtB = 0, wosB = 0, mpCountB = 0;
      let outNs = 0, tgtNs = 0, dtNs = 0, wosNs = 0, mpCountNs = 0;
      const mpDetails = [];

      if (isWC && wcSectionRoster.length > 0) {
        wcSectionRoster.forEach(wmp => {
          if (typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(wmp, year, month, d)) return;
          const ac = normalizeAttCode(resolveDayVal(attMap, wmp.primaryNik, wmp.altNiks, d));
          if (ac === 'H') {
            if (wmp.shiftKey === 'A') mpCountA++;
            else if (wmp.shiftKey === 'B') mpCountB++;
            else mpCountNs++;
          }
        });
      }

      roster.forEach(mp => {
        if (!isWC && typeof C.isMpActiveOnDate === 'function' && !C.isMpActiveOnDate(mp, year, month, d)) {
          return;
        }
        const rawAtt = isWC ? 'H' : resolveDayVal(attMap, mp.primaryNik, mp.altNiks, d);
        const attCode = normalizeAttCode(rawAtt);
        const achStatus = resolveDayVal(ach.STATUS, mp.primaryNik, mp.altNiks, d) || '';
        const isLibur = !isWC && (achStatus === 'LIBUR' || attCode === 'LIBUR' || attCode === 'OFF' || attCode === 'L');

        const rawOut = resolveDayVal(ach.OUTPUT, mp.primaryNik, mp.altNiks, d);
        const rawWos = resolveDayVal(ach.WOS, mp.primaryNik, mp.altNiks, d);
        const rawDt = resolveDayVal(ach.DOWNTIME, mp.primaryNik, mp.altNiks, d);

        const hasOut = !isLibur && rawOut !== undefined && rawOut !== '' && Number.isFinite(Number(rawOut));
        const hasWos = !isLibur && rawWos !== undefined && rawWos !== '' && Number.isFinite(Number(rawWos));
        const hasDt = !isLibur && rawDt !== undefined && rawDt !== '' && Number.isFinite(Number(rawDt));
        const hasRecord = hasOut || hasWos || hasDt;

        const actualOut = hasOut ? Number(rawOut) : 0;
        const actualWos = hasWos ? Number(rawWos) : 0;
        const actualDt = hasDt ? Number(rawDt) : 0;

        const isActiveMp = isWC ? hasRecord : (!isLibur && (attCode === 'H' || hasRecord));
        const effTgt = isActiveMp ? getEffOutputTarget(mp, dt, d) : 0;

        if (mp.shiftKey === 'NS' && hasRecord) nsActivityCount++;

        if (mp.shiftKey === 'A') {
          outA += actualOut;
          tgtA += effTgt;
          dtA += actualDt;
          wosA += actualWos;
          if (!isWC && isActiveMp) mpCountA++;
        } else if (mp.shiftKey === 'B') {
          outB += actualOut;
          tgtB += effTgt;
          dtB += actualDt;
          wosB += actualWos;
          if (!isWC && isActiveMp) mpCountB++;
        } else {
          outNs += actualOut;
          tgtNs += effTgt;
          dtNs += actualDt;
          wosNs += actualWos;
          if (!isWC && isActiveMp) mpCountNs++;
        }

        if (isActiveMp || hasRecord) {
          mpDetails.push({
            nik: mp.nik,
            name: mp.name,
            section: mp.section || '-',
            shiftKey: mp.shiftKey,
            shiftLabel: mp.shiftKey === 'A' ? 'Shift A' : (mp.shiftKey === 'B' ? 'Shift B' : 'Non-shift'),
            output: actualOut,
            target: effTgt,
            achPct: effTgt > 0 ? (actualOut / effTgt) * 100 : 0,
            downtime: actualDt,
            wos: actualWos
          });
        }
      });

      const addNsOut = includeNs ? outNs : 0;
      const addNsTgt = includeNs ? tgtNs : 0;
      const addNsDt = includeNs ? dtNs : 0;
      const addNsWos = includeNs ? wosNs : 0;

      const outComb = outA + outB + addNsOut;
      const tgtComb = tgtA + tgtB + addNsTgt;
      const dtComb = dtA + dtB + addNsDt;
      const wosComb = wosA + wosB + addNsWos;

      const achA = tgtA > 0 ? (outA / tgtA) * 100 : 0;
      const achB = tgtB > 0 ? (outB / tgtB) * 100 : 0;
      const achComb = tgtComb > 0 ? (outComb / tgtComb) * 100 : 0;

      const hasA = outA > 0 || tgtA > 0 || dtA > 0 || wosA > 0;
      const hasB = outB > 0 || tgtB > 0 || dtB > 0 || wosB > 0;
      const hasComb = outComb > 0 || tgtComb > 0 || dtComb > 0 || wosComb > 0;

      if (hasA) totals.activeDaysA++;
      if (hasB) totals.activeDaysB++;
      if (hasComb) totals.activeDays++;

      totals.outputA += outA;
      totals.targetA += tgtA;
      totals.downtimeA += dtA;
      totals.wosA += wosA;

      totals.outputB += outB;
      totals.targetB += tgtB;
      totals.downtimeB += dtB;
      totals.wosB += wosB;

      totals.outputNs += outNs;
      totals.targetNs += tgtNs;
      totals.downtimeNs += dtNs;
      totals.wosNs += wosNs;

      totals.outputComb += outComb;
      totals.targetComb += tgtComb;
      totals.downtimeComb += dtComb;
      totals.wosComb += wosComb;

      dailyRows.push({
        day: d,
        label: `${d}-${monthShort}`,
        weekday: DAY_SHORT_ID[dayOfWeek],
        isWeekend,
        outputA: outA, targetA: tgtA, achA, downtimeA: dtA, wosA, hasA, mpCountA,
        outputB: outB, targetB: tgtB, achB, downtimeB: dtB, wosB, hasB, mpCountB,
        outputNs: outNs, targetNs: tgtNs, downtimeNs: dtNs, wosNs, mpCountNs,
        outputComb: outComb, targetComb: tgtComb, achComb, downtimeComb: dtComb, wosComb, hasComb,
        mpDetails
      });
    }

    totals.achA = totals.targetA > 0 ? (totals.outputA / totals.targetA) * 100 : 0;
    totals.achB = totals.targetB > 0 ? (totals.outputB / totals.targetB) * 100 : 0;
    totals.achComb = totals.targetComb > 0 ? (totals.outputComb / totals.targetComb) * 100 : 0;
    totals.outputAB = totals.outputA + totals.outputB;

    // Weekly Analysis (fixed calendar buckets: 01-07, 08-14, 15-21, 22-28, 29-end)
    const weekDefs = [
      { idx: 1, name: 'Week 1', start: 1, end: Math.min(7, daysInMonth) },
      { idx: 2, name: 'Week 2', start: 8, end: Math.min(14, daysInMonth) },
      { idx: 3, name: 'Week 3', start: 15, end: Math.min(21, daysInMonth) },
      { idx: 4, name: 'Week 4', start: 22, end: Math.min(28, daysInMonth) }
    ];
    if (daysInMonth >= 29) {
      weekDefs.push({ idx: 5, name: 'Week 5', start: 29, end: daysInMonth });
    }

    function buildWeeklyTable(mode) {
      return weekDefs.map(w => {
        let output = 0, target = 0, downtime = 0, wos = 0;
        for (let d = w.start; d <= w.end; d++) {
          const row = dailyRows[d - 1];
          if (!row) continue;
          if (mode === 'A') {
            output += row.outputA;
            target += row.targetA;
            downtime += row.downtimeA;
            wos += row.wosA;
          } else if (mode === 'B') {
            output += row.outputB;
            target += row.targetB;
            downtime += row.downtimeB;
            wos += row.wosB;
          } else {
            output += row.outputComb;
            target += row.targetComb;
            downtime += row.downtimeComb;
            wos += row.wosComb;
          }
        }
        const achPct = target > 0 ? (output / target) * 100 : 0;
        const hasActivity = output > 0 || target > 0 || downtime > 0 || wos > 0;
        const periodLabel = w.start === w.end
          ? `${pad2(w.start)} ${monthShort}`
          : `${pad2(w.start)}–${pad2(w.end)} ${monthShort}`;
        return {
          idx: w.idx,
          name: w.name,
          start: w.start,
          end: w.end,
          period: periodLabel,
          output,
          target,
          achPct,
          downtime,
          wos,
          hasActivity
        };
      });
    }

    return {
      line: canonLine,
      isWC,
      year,
      month,
      monthLabel: C.MONTH_LABELS[month - 1] || '',
      monthUpper: MONTH_UPPER[month - 1] || '',
      monthShort,
      daysInMonth,
      rosterCount: roster.length,
      hasData: hasAnyDataInAchStore(ach) || totals.activeDays > 0,
      hasNsActivity: nsActivityCount > 0 || totals.outputNs > 0 || totals.targetNs > 0,
      includeNs,
      dailyRows,
      totals,
      weekly: {
        A: buildWeeklyTable('A'),
        B: buildWeeklyTable('B'),
        comb: buildWeeklyTable('comb')
      }
    };
  }

  /* =========================================================================
     EXCEL EXPORT (.xlsx) — EXACT TEMPLATE LAYOUT
     ========================================================================= */
  async function exportDashboardExcel(data) {
    const ExcelJS = await ensureExcelJs();
    const wb = new ExcelJS.Workbook();
    wb.creator = 'Monitoring Produksi';
    wb.created = new Date();

    const wsName = `${data.line} ${data.monthShort} ${data.year}`.slice(0, 31);
    const ws = wb.addWorksheet(wsName, {
      views: [{ state: 'frozen', xSplit: 1, ySplit: 4 }]
    });

    const thinBorder = {
      top: { style: 'thin', color: { argb: 'FFD6DEE8' } },
      left: { style: 'thin', color: { argb: 'FFD6DEE8' } },
      bottom: { style: 'thin', color: { argb: 'FFD6DEE8' } },
      right: { style: 'thin', color: { argb: 'FFD6DEE8' } }
    };

    const numFmt1 = '#,##0.0;-#,##0.0;"–"';
    const numFmtInt = '#,##0;-#,##0;"–"';
    const pctFmt = '0.0"%"';

    // Row 1: Title Banner
    ws.mergeCells('A1:O1');
    const r1 = ws.getCell('A1');
    r1.value = `${data.line} PERFORMANCE DASHBOARD | ${data.monthUpper} ${data.year}`;
    r1.font = { bold: true, size: 14, color: { argb: 'FFFFFFFF' } };
    r1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    r1.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(1).height = 28;

    // Row 2: Subtitle
    ws.mergeCells('A2:O2');
    const r2 = ws.getCell('A2');
    r2.value = `Daily monitoring Shift A, Shift B & Combined • Input data per MP on sheet ${data.line} A / ${data.line} B`;
    r2.font = { italic: true, size: 10, color: { argb: 'FF475569' } };
    r2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    r2.alignment = { vertical: 'middle', horizontal: 'left', indent: 1 };
    ws.getRow(2).height = 20;

    // Row 3: Group Header + Downtime totals (matching reference sheet)
    const r3 = ws.addRow([
      'PERIODE',
      'SHIFT A', '', '', data.totals.downtimeA || null, '',
      'SHIFT B', '', '', data.totals.downtimeB || null, '',
      'GABUNGAN (SHIFT A + B)', '', '', ''
    ]);
    ws.mergeCells('B3:D3');
    ws.mergeCells('G3:I3');
    ws.mergeCells('L3:O3');
    r3.height = 22;
    r3.eachCell((cell, col) => {
      cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
      cell.alignment = { vertical: 'middle', horizontal: 'center' };
      cell.border = thinBorder;
      if (col === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      else if (col >= 2 && col <= 6) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDBEAFE' } };
      else if (col >= 7 && col <= 11) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFFEF3C7' } };
      else cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFDCFCE7' } };
    });
    if (data.totals.downtimeA > 0) ws.getCell('E3').numFmt = numFmtInt;
    if (data.totals.downtimeB > 0) ws.getCell('J3').numFmt = numFmtInt;

    // Row 4: 15 Column Headers
    const headers = [
      'Tanggal',
      'Output Shift A', 'Target Shift A', 'Achievement A %', 'Downtime A (menit)', 'WOS Shift A',
      'Output Shift B', 'Target Shift B', 'Achievement B %', 'Downtime B (menit)', 'WOS Shift B',
      'Output Gabungan', 'Achievement Gabungan %', 'Downtime Gabungan (menit)', 'WOS Gabungan'
    ];
    const r4 = ws.addRow(headers);
    r4.height = 28;
    r4.eachCell((cell, col) => {
      cell.font = { bold: true, size: 9.5, color: { argb: 'FFFFFFFF' } };
      cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : 'right', wrapText: true };
      cell.border = thinBorder;
      if (col === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1E293B' } };
      else if (col <= 6) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1D4ED8' } };
      else if (col <= 11) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFB45309' } };
      else cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF15803D' } };
    });

    // Daily rows (1..daysInMonth)
    data.dailyRows.forEach((row) => {
      const exRow = ws.addRow([
        row.label,
        row.outputA, row.targetA, Number(row.achA.toFixed(1)), row.downtimeA, row.wosA,
        row.outputB, row.targetB, Number(row.achB.toFixed(1)), row.downtimeB, row.wosB,
        row.outputComb, Number(row.achComb.toFixed(1)), row.downtimeComb, row.wosComb
      ]);
      exRow.height = 20;
      exRow.eachCell((cell, col) => {
        cell.border = thinBorder;
        cell.font = { size: 9.5, color: { argb: 'FF0F172A' } };
        if (row.isWeekend) {
          cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF8FAFC' } };
        }
        if (col === 1) {
          cell.alignment = { vertical: 'middle', horizontal: 'center' };
          cell.font = { bold: true, size: 9.5, color: { argb: 'FF334155' } };
        } else if (col === 4 || col === 9 || col === 13) {
          cell.numFmt = pctFmt;
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
          const v = Number(cell.value || 0);
          if (v >= 100) cell.font = { bold: true, size: 9.5, color: { argb: 'FF15803D' } };
          else if (v >= 85) cell.font = { bold: true, size: 9.5, color: { argb: 'FFB45309' } };
          else if (v > 0) cell.font = { bold: true, size: 9.5, color: { argb: 'FFB91C1C' } };
          else cell.font = { size: 9.5, color: { argb: 'FF94A3B8' } };
        } else {
          cell.numFmt = numFmt1;
          cell.alignment = { vertical: 'middle', horizontal: 'right' };
        }
      });
    });

    // Total row at bottom of daily table
    const t = data.totals;
    const totRow = ws.addRow([
      'TOTAL',
      t.outputA, t.targetA, Number(t.achA.toFixed(1)), t.downtimeA, t.wosA,
      t.outputB, t.targetB, Number(t.achB.toFixed(1)), t.downtimeB, t.wosB,
      t.outputComb, Number(t.achComb.toFixed(1)), t.downtimeComb, t.wosComb
    ]);
    totRow.height = 24;
    totRow.eachCell((cell, col) => {
      cell.border = thinBorder;
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
      cell.font = { bold: true, size: 10, color: { argb: 'FF0F172A' } };
      cell.alignment = { vertical: 'middle', horizontal: col === 1 ? 'center' : 'right' };
      if (col === 4 || col === 9 || col === 13) cell.numFmt = pctFmt;
      else if (col > 1) cell.numFmt = numFmt1;
    });

    // Blank separator
    ws.addRow([]);

    // MONTH-TO-DATE SNAPSHOT
    const mtdTitleRow = ws.addRow(['MONTH-TO-DATE SNAPSHOT']);
    ws.mergeCells(`A${mtdTitleRow.number}:O${mtdTitleRow.number}`);
    mtdTitleRow.getCell(1).font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    mtdTitleRow.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    mtdTitleRow.height = 24;

    const mtdLblRow = ws.addRow([
      'OUTPUT GABUNGAN', '', '',
      'ACHIEVEMENT GABUNGAN', '', '',
      'TOTAL DOWNTIME', '', '',
      'TOTAL WOS', '', '',
      'OUTPUT SHIFT A + B', '', ''
    ]);
    const mtdValRow = ws.addRow([
      Math.round(t.outputComb), '', '',
      Number(t.achComb.toFixed(1)), '', '',
      t.downtimeComb, '', '',
      t.wosComb, '', '',
      Math.round(t.outputAB), '', ''
    ]);
    const mtdGroups = [['A', 'C'], ['D', 'F'], ['G', 'I'], ['J', 'L'], ['M', 'O']];
    mtdGroups.forEach(([s, e], i) => {
      ws.mergeCells(`${s}${mtdLblRow.number}:${e}${mtdLblRow.number}`);
      ws.mergeCells(`${s}${mtdValRow.number}:${e}${mtdValRow.number}`);
      const lc = ws.getCell(`${s}${mtdLblRow.number}`);
      const vc = ws.getCell(`${s}${mtdValRow.number}`);
      lc.font = { bold: true, size: 9, color: { argb: 'FF475569' } };
      lc.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
      lc.alignment = { vertical: 'middle', horizontal: 'center' };
      lc.border = thinBorder;
      vc.font = { bold: true, size: 13, color: { argb: 'FF0F172A' } };
      vc.alignment = { vertical: 'middle', horizontal: 'center' };
      vc.border = thinBorder;
      if (i === 0 || i === 4) vc.numFmt = numFmtInt;
      else if (i === 1) vc.numFmt = pctFmt;
      else vc.numFmt = numFmt1;
    });
    mtdLblRow.height = 20;
    mtdValRow.height = 26;

    ws.addRow([]);

    // WEEKLY ANALYSIS | RINGKASAN PER MINGGU
    const wkBanner = ws.addRow(['WEEKLY ANALYSIS | RINGKASAN PER MINGGU']);
    ws.mergeCells(`A${wkBanner.number}:G${wkBanner.number}`);
    wkBanner.getCell(1).font = { bold: true, size: 11, color: { argb: 'FFFFFFFF' } };
    wkBanner.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF0F172A' } };
    wkBanner.height = 24;

    const weeklySections = [
      { title: 'SHIFT A', rows: data.weekly.A, accent: 'FF1D4ED8' },
      { title: 'SHIFT B', rows: data.weekly.B, accent: 'FFB45309' },
      { title: 'GABUNGAN SHIFT A + B', rows: data.weekly.comb, accent: 'FF15803D' }
    ];

    weeklySections.forEach(sec => {
      ws.addRow([]);
      const secTitle = ws.addRow([sec.title]);
      ws.mergeCells(`A${secTitle.number}:G${secTitle.number}`);
      secTitle.getCell(1).font = { bold: true, size: 10.5, color: { argb: 'FFFFFFFF' } };
      secTitle.getCell(1).fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: sec.accent } };
      secTitle.height = 22;

      const secHead = ws.addRow(['Minggu', 'Periode', 'Output', 'Target', 'Achievement', 'Downtime', 'WOS']);
      secHead.height = 22;
      secHead.eachCell((cell, col) => {
        cell.font = { bold: true, size: 9.5, color: { argb: 'FF0F172A' } };
        cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE2E8F0' } };
        cell.alignment = { vertical: 'middle', horizontal: col <= 2 ? 'center' : 'right' };
        cell.border = thinBorder;
      });

      sec.rows.forEach(r => {
        const wr = ws.addRow([
          r.name, r.period, r.output, r.target, Number(r.achPct.toFixed(1)), r.downtime, r.wos
        ]);
        wr.height = 20;
        wr.eachCell((cell, col) => {
          cell.border = thinBorder;
          cell.font = { size: 9.5, color: { argb: 'FF0F172A' } };
          if (col <= 2) {
            cell.alignment = { vertical: 'middle', horizontal: 'center' };
            if (col === 1) cell.font = { bold: true, size: 9.5, color: { argb: 'FF334155' } };
          } else if (col === 5) {
            cell.numFmt = pctFmt;
            cell.alignment = { vertical: 'middle', horizontal: 'right' };
            cell.font = { bold: true, size: 9.5, color: { argb: r.achPct >= 100 ? 'FF15803D' : (r.achPct >= 85 ? 'FFB45309' : (r.achPct > 0 ? 'FFB91C1C' : 'FF94A3B8')) } };
          } else {
            cell.numFmt = numFmt1;
            cell.alignment = { vertical: 'middle', horizontal: 'right' };
          }
        });
      });

      const noteRow = ws.addRow(['Achievement = Total Output ÷ Total Target. Nilai akan terhitung setelah data target per MP diinput.']);
      ws.mergeCells(`A${noteRow.number}:G${noteRow.number}`);
      noteRow.getCell(1).font = { italic: true, size: 9, color: { argb: 'FF64748B' } };
    });

    // Column widths
    const colWidths = [11, 14, 14, 14, 15, 13, 14, 14, 14, 15, 13, 15, 16, 17, 14];
    colWidths.forEach((w, idx) => {
      ws.getColumn(idx + 1).width = w;
    });

    const buf = await wb.xlsx.writeBuffer();
    const blob = new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${data.line.replace(/\s+/g, '_')}_Performance_Dashboard_${data.year}_${pad2(data.month)}.xlsx`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /* =========================================================================
     LIGHTWEIGHT DAILY TREND SVG CHART (Shift A vs Shift B + Target Line)
     ========================================================================= */
  function renderTrendChartHtml(data) {
    const rows = data.dailyRows;
    const maxVal = rows.reduce((mx, r) => Math.max(mx, r.outputComb, r.targetComb, r.outputA, r.outputB), 0);
    if (maxVal <= 0) {
      return `
        <div class="ld-chart-empty">
          Belum ada data output harian untuk bulan ${C.escapeHtml(data.monthLabel)} ${data.year}. Input data di tab <strong>Achievements</strong> atau klik <strong>Sync Cloud</strong>.
        </div>
      `;
    }

    const W = 1120;
    const H = 190;
    const padL = 56;
    const padR = 16;
    const padT = 16;
    const padB = 28;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;
    const niceMax = Math.ceil(maxVal / 1000) * 1000 || maxVal;
    const stepX = plotW / rows.length;
    const barW = Math.max(8, Math.min(22, stepX * 0.64));

    const yFor = (v) => padT + plotH - (Math.max(0, v) / niceMax) * plotH;

    let gridSvg = '';
    for (let i = 0; i <= 4; i++) {
      const val = (niceMax / 4) * i;
      const y = yFor(val);
      const label = val >= 1000 ? `${(val / 1000).toFixed(val % 1000 === 0 ? 0 : 1)}k` : String(Math.round(val));
      gridSvg += `
        <line x1="${padL}" y1="${y.toFixed(1)}" x2="${W - padR}" y2="${y.toFixed(1)}" stroke="#e2e8f0" stroke-dasharray="${i === 0 ? '0' : '3 3'}" />
        <text x="${padL - 8}" y="${(y + 3.5).toFixed(1)}" text-anchor="end" font-size="10" fill="#64748b" font-family="JetBrains Mono, monospace">${label}</text>
      `;
    }

    let barsSvg = '';
    const targetPts = [];
    rows.forEach((r, i) => {
      const cx = padL + stepX * i + stepX / 2;
      const x = cx - barW / 2;
      const hA = (r.outputA / niceMax) * plotH;
      const hB = (r.outputB / niceMax) * plotH;
      const yB = padT + plotH - hB;
      const yA = yB - hA;

      if (r.outputB > 0) {
        barsSvg += `<rect x="${x.toFixed(1)}" y="${yB.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, hB).toFixed(1)}" rx="2" fill="#f59e0b" opacity="0.88" class="ld-chart-bar" data-day="${r.day}"><title>${r.label} · Shift B: ${fmtWholeNum(r.outputB)} | Shift A: ${fmtWholeNum(r.outputA)} | Gabungan: ${fmtWholeNum(r.outputComb)} (${fmtPct(r.achComb)})</title></rect>`;
      }
      if (r.outputA > 0) {
        barsSvg += `<rect x="${x.toFixed(1)}" y="${yA.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(1.5, hA).toFixed(1)}" rx="2" fill="#2563eb" opacity="0.9" class="ld-chart-bar" data-day="${r.day}"><title>${r.label} · Shift A: ${fmtWholeNum(r.outputA)} | Shift B: ${fmtWholeNum(r.outputB)} | Gabungan: ${fmtWholeNum(r.outputComb)} (${fmtPct(r.achComb)})</title></rect>`;
      }
      if (r.targetComb > 0) {
        targetPts.push(`${cx.toFixed(1)},${yFor(r.targetComb).toFixed(1)}`);
      }
      if (r.day === 1 || r.day % 2 === 0 || r.day === rows.length) {
        barsSvg += `<text x="${cx.toFixed(1)}" y="${H - 8}" text-anchor="middle" font-size="9.5" fill="${r.isWeekend ? '#94a3b8' : '#475569'}" font-family="JetBrains Mono, monospace">${r.day}</text>`;
      }
    });

    const targetPath = targetPts.length >= 2
      ? `<polyline fill="none" stroke="#0f172a" stroke-width="1.8" stroke-dasharray="4 3" points="${targetPts.join(' ')}" />`
      : '';

    return `
      <div class="ld-chart-wrap">
        <div class="ld-chart-head">
          <span class="ld-chart-title">Tren Output Harian (Shift A + Shift B vs Target Gabungan)</span>
          <div class="ld-chart-legend">
            <span class="ld-leg-item"><i class="ld-leg-swatch is-a"></i>Shift A</span>
            <span class="ld-leg-item"><i class="ld-leg-swatch is-b"></i>Shift B</span>
            <span class="ld-leg-item"><i class="ld-leg-line"></i>Target Gabungan</span>
          </div>
        </div>
        <div class="ld-chart-svg-box">
          <svg viewBox="0 0 ${W} ${H}" class="ld-chart-svg" role="img" aria-label="Grafik output harian ${C.escapeHtml(data.line)}">
            ${gridSvg}
            ${barsSvg}
            ${targetPath}
          </svg>
        </div>
      </div>
    `;
  }

  /* =========================================================================
     WEEKLY TABLE RENDERER
     ========================================================================= */
  function renderWeeklyCardHtml(title, accentCls, rows, totals) {
    const bodyRows = rows.map(r => {
      const tone = getPctTone(r.achPct, r.hasActivity && r.target > 0);
      return `
        <tr>
          <td class="ld-wk-name">${C.escapeHtml(r.name)}</td>
          <td class="ld-wk-period mono">${C.escapeHtml(r.period)}</td>
          <td class="num mono">${fmtCellNum(r.output)}</td>
          <td class="num mono">${fmtCellNum(r.target)}</td>
          <td class="num mono ld-ach-cell ${tone}">${fmtPct(r.achPct)}</td>
          <td class="num mono">${fmtCellNum(r.downtime)}</td>
          <td class="num mono">${fmtCellNum(r.wos)}</td>
        </tr>
      `;
    }).join('');

    const totTone = getPctTone(totals.achPct, totals.target > 0);
    return `
      <section class="ld-weekly-card ${accentCls}">
        <header class="ld-weekly-card-head">
          <h4>${C.escapeHtml(title)}</h4>
          <span class="ld-weekly-sub mono">Total: ${fmtWholeNum(totals.output)} · ${fmtPct(totals.achPct)}</span>
        </header>
        <div class="ld-table-scroll custom-scroll">
          <table class="ld-table ld-weekly-table">
            <thead>
              <tr>
                <th>Minggu</th>
                <th>Periode</th>
                <th class="num">Output</th>
                <th class="num">Target</th>
                <th class="num">Achievement</th>
                <th class="num">Downtime</th>
                <th class="num">WOS</th>
              </tr>
            </thead>
            <tbody>
              ${bodyRows}
            </tbody>
            <tfoot>
              <tr class="ld-total-row">
                <td colspan="2">TOTAL BULAN</td>
                <td class="num mono">${fmtCellNum(totals.output)}</td>
                <td class="num mono">${fmtCellNum(totals.target)}</td>
                <td class="num mono ld-ach-cell ${totTone}">${fmtPct(totals.achPct)}</td>
                <td class="num mono">${fmtCellNum(totals.downtime)}</td>
                <td class="num mono">${fmtCellNum(totals.wos)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
        <p class="ld-weekly-note">Achievement = Total Output ÷ Total Target. Nilai akan terhitung setelah data target per MP diinput.</p>
      </section>
    `;
  }

  /* =========================================================================
     MOUNT & INTERACTIVE CONTROLLER
     ========================================================================= */
  function createDashboardController(container, options) {
    const canonLine = C.canonicalLineName(options.line) || options.line;
    const initActive = C.getActiveGsheetMonth(canonLine) || {
      year: new Date().getFullYear(),
      month: new Date().getMonth() + 1
    };

    const state = {
      line: canonLine,
      year: Number(options.year || initActive.year),
      month: Number(options.month || initActive.month),
      includeNs: false,
      showChart: true,
      selectedDay: null,
      loading: false,
      loadingPct: 0,
      loadingText: '',
      fetchedMonths: new Set()
    };

    let ldTrickleTimer = null;
    let ldWatchdogTimer = null;

    function syncLdLoadingDom() {
      const pct = Math.max(10, Math.min(100, Math.round(state.loadingPct || 35)));
      const fill = container.querySelector('#ldLoadFill');
      const pctEl = container.querySelector('#ldLoadPct');
      const txtEl = container.querySelector('#ldLoadText');
      if (fill) fill.style.width = `${pct}%`;
      if (pctEl) pctEl.textContent = `${pct}%`;
      if (txtEl && state.loadingText) txtEl.textContent = state.loadingText;
    }

    function startLdLoading(text, pct) {
      state.loading = true;
      state.loadingPct = Math.max(state.loadingPct || 0, Number(pct || 35));
      state.loadingText = text || `Memuat data Manpower & Output ${C.MONTH_LABELS[state.month - 1]} ${state.year}...`;
      if (ldWatchdogTimer) clearTimeout(ldWatchdogTimer);
      ldWatchdogTimer = setTimeout(() => {
        ldWatchdogTimer = null;
        if (!state.loading) return;
        stopLdLoading();
        render();
        C.showToast('Koneksi dashboard timeout — klik Refresh untuk mencoba ulang.');
      }, 32000);
      if (!ldTrickleTimer) {
        ldTrickleTimer = setInterval(() => {
          if (!state.loading) {
            clearInterval(ldTrickleTimer);
            ldTrickleTimer = null;
            return;
          }
          if (state.loadingPct < 92) {
            state.loadingPct = Math.min(92, state.loadingPct + 4);
            syncLdLoadingDom();
          }
        }, 350);
      }
    }

    function stopLdLoading() {
      if (ldWatchdogTimer) {
        clearTimeout(ldWatchdogTimer);
        ldWatchdogTimer = null;
      }
      state.loading = false;
      state.loadingPct = 0;
      state.loadingText = '';
      if (ldTrickleTimer) {
        clearInterval(ldTrickleTimer);
        ldTrickleTimer = null;
      }
    }

    function getMonthKey(y, m) {
      return `${state.line}|${y}|${m}`;
    }

    async function ensureMonthLoadedFromCloud(y, m, force) {
      const mk = getMonthKey(y, m);
      if (!force) {
        const ach = C.loadMonthStore('achievements', state.line, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
        const att = C.loadMonthStore('attendance', state.line, y, m, () => ({}));
        const hasAtt = att && typeof att === 'object' && Object.keys(att).length > 0;
        if ((hasAnyDataInAchStore(ach, state.line, y, m) && hasAtt) || state.fetchedMonths.has(mk)) return;
      }
      state.fetchedMonths.add(mk);
      startLdLoading(`Memuat data Output & Absensi ${C.MONTH_LABELS[m - 1]} ${y}...`, 38);
      render();
      try {
        await C.forceRefreshLineFromGsheets(state.line, y, m, { module: 'both' });
      } catch (_err) {
        state.fetchedMonths.delete(mk);
      } finally {
        stopLdLoading();
        render();
      }
    }

    function openDayDetailModal(dayRow, data) {
      const existing = document.getElementById('ldDayDetailOverlay');
      if (existing) existing.remove();

      const overlay = document.createElement('div');
      overlay.id = 'ldDayDetailOverlay';
      overlay.className = 'ld-modal-overlay';

      const sorted = (dayRow.mpDetails || []).slice().sort((a, b) => {
        if (a.shiftKey !== b.shiftKey) return a.shiftKey.localeCompare(b.shiftKey);
        return b.output - a.output;
      });

      const rowsHtml = sorted.length > 0
        ? sorted.map((m, idx) => `
            <tr>
              <td class="num mono">${idx + 1}</td>
              <td class="mono">${C.escapeHtml(m.nik)}</td>
              <td class="ld-mp-name">${C.escapeHtml(m.name)}</td>
              <td>${C.escapeHtml(m.section)}</td>
              <td>${C.escapeHtml(m.shiftLabel)}</td>
              <td class="num mono">${fmtCellNum(m.output)}</td>
              <td class="num mono">${fmtCellNum(m.target)}</td>
              <td class="num mono ld-ach-cell ${getPctTone(m.achPct, m.target > 0)}">${fmtPct(m.achPct)}</td>
              <td class="num mono">${fmtCellNum(m.downtime)}</td>
              <td class="num mono">${fmtCellNum(m.wos)}</td>
            </tr>
          `).join('')
        : `<tr><td colspan="10" class="ld-empty-cell">Tidak ada data input pada tanggal ${C.escapeHtml(dayRow.label)}.</td></tr>`;

      overlay.innerHTML = `
        <div class="ld-modal-card" role="dialog" aria-modal="true" aria-label="Detail Harian ${C.escapeHtml(dayRow.label)}">
          <div class="ld-modal-head">
            <div>
              <h3>Detail Harian · ${C.escapeHtml(dayRow.weekday)}, ${C.escapeHtml(dayRow.label)} ${data.year}</h3>
              <p>Line ${C.escapeHtml(data.line)} · Shift A: ${fmtWholeNum(dayRow.outputA)} (${fmtPct(dayRow.achA)}) · Shift B: ${fmtWholeNum(dayRow.outputB)} (${fmtPct(dayRow.achB)}) · Gabungan: ${fmtWholeNum(dayRow.outputComb)} (${fmtPct(dayRow.achComb)})</p>
            </div>
            <button type="button" class="ld-btn" id="ldCloseDetailBtn">Tutup</button>
          </div>
          <div class="ld-modal-body custom-scroll">
            <table class="ld-table">
              <thead>
                <tr>
                  <th class="num">No</th>
                  <th>NIK</th>
                  <th>Nama MP</th>
                  <th>Stasiun</th>
                  <th>Shift</th>
                  <th class="num">Output</th>
                  <th class="num">Target</th>
                  <th class="num">Ach %</th>
                  <th class="num">Downtime</th>
                  <th class="num">WOS</th>
                </tr>
              </thead>
              <tbody>${rowsHtml}</tbody>
            </table>
          </div>
        </div>
      `;

      document.body.appendChild(overlay);
      const close = () => overlay.remove();
      overlay.addEventListener('click', (e) => {
        if (e.target === overlay) close();
      });
      const btn = overlay.querySelector('#ldCloseDetailBtn');
      if (btn) btn.addEventListener('click', close);
      const onKey = (e) => {
        if (e.key === 'Escape') {
          close();
          document.removeEventListener('keydown', onKey);
        }
      };
      document.addEventListener('keydown', onKey);
    }

    function render() {
      const data = computeLineDashboardData(state.line, state.year, state.month, {
        includeNs: state.includeNs
      });
      const t = data.totals;
      const shareA = t.outputAB > 0 ? (t.outputA / t.outputAB) * 100 : 0;
      const shareB = t.outputAB > 0 ? (t.outputB / t.outputAB) * 100 : 0;
      const dtHours = (t.downtimeComb / 60).toFixed(1);
      const avgDailyOut = t.activeDays > 0 ? Math.round(t.outputComb / t.activeDays) : 0;
      const avgDailyWos = t.activeDays > 0 ? Math.round(t.wosComb / t.activeDays) : 0;
      const achTone = getPctTone(t.achComb, t.targetComb > 0);
      const achLabel = t.targetComb <= 0
        ? 'Target belum terisi'
        : (t.achComb >= 100 ? 'Tercapai' : (t.achComb >= 85 ? 'On Track' : 'Di Bawah Target'));

      const years = [];
      const curY = new Date().getFullYear();
      for (let y = curY - 2; y <= curY + 1; y++) years.push(y);

      const monthOptions = C.MONTH_LABELS.map((lbl, idx) =>
        `<option value="${idx + 1}" ${idx + 1 === state.month ? 'selected' : ''}>${C.escapeHtml(lbl)}</option>`
      ).join('');
      const yearOptions = years.map(y =>
        `<option value="${y}" ${y === state.year ? 'selected' : ''}>${y}</option>`
      ).join('');

      const dailyBodyHtml = data.dailyRows.map(r => {
        const toneA = getPctTone(r.achA, r.hasA && r.targetA > 0);
        const toneB = getPctTone(r.achB, r.hasB && r.targetB > 0);
        const toneC = getPctTone(r.achComb, r.hasComb && r.targetComb > 0);
        const isSel = state.selectedDay === r.day;
        return `
          <tr class="ld-day-row ${r.isWeekend ? 'is-weekend' : ''} ${!r.hasComb ? 'is-empty-day' : ''} ${isSel ? 'is-selected' : ''}" data-day="${r.day}" title="Klik untuk melihat rincian per MP pada ${C.escapeHtml(r.label)}">
            <td class="ld-col-date sticky-col">
              <span class="ld-date-main mono">${C.escapeHtml(r.label)}</span>
              <span class="ld-date-wk">${C.escapeHtml(r.weekday)}</span>
            </td>
            <td class="num mono ld-grp-a-cell">${fmtCellNum(r.outputA)}</td>
            <td class="num mono">${fmtCellNum(r.targetA)}</td>
            <td class="num mono ld-ach-cell ${toneA}">${fmtPct(r.achA)}</td>
            <td class="num mono ${r.downtimeA > 0 ? 'ld-dt-warn' : ''}">${fmtCellNum(r.downtimeA)}</td>
            <td class="num mono ld-grp-end">${fmtCellNum(r.wosA)}</td>

            <td class="num mono ld-grp-b-cell">${fmtCellNum(r.outputB)}</td>
            <td class="num mono">${fmtCellNum(r.targetB)}</td>
            <td class="num mono ld-ach-cell ${toneB}">${fmtPct(r.achB)}</td>
            <td class="num mono ${r.downtimeB > 0 ? 'ld-dt-warn' : ''}">${fmtCellNum(r.downtimeB)}</td>
            <td class="num mono ld-grp-end">${fmtCellNum(r.wosB)}</td>

            <td class="num mono ld-comb-out">${fmtCellNum(r.outputComb)}</td>
            <td class="num mono ld-ach-cell ${toneC}">${fmtPct(r.achComb)}</td>
            <td class="num mono ${r.downtimeComb > 0 ? 'ld-dt-warn' : ''}">${fmtCellNum(r.downtimeComb)}</td>
            <td class="num mono">${fmtCellNum(r.wosComb)}</td>
          </tr>
        `;
      }).join('');

      container.innerHTML = `
        <div class="ld-shell custom-scroll">
          <div class="ld-container">
            <!-- DASHBOARD HEADER -->
            <header class="ld-hero">
              <div class="ld-hero-left">
                <h2 class="ld-hero-title">${C.escapeHtml(data.line)} PERFORMANCE DASHBOARD <span class="ld-hero-sep">|</span> <span class="ld-hero-period">${C.escapeHtml(data.monthUpper)} ${data.year}</span></h2>
                <p class="ld-hero-sub">Daily monitoring Shift A, Shift B &amp; Combined · Input data per MP on sheet ${C.escapeHtml(data.line)} A / ${C.escapeHtml(data.line)} B${data.rosterCount ? ` · ${data.rosterCount} MP aktif` : ''}</p>
              </div>
              <div class="ld-hero-controls">
                <div class="ld-month-nav" aria-label="Pilih Periode Bulan">
                  <button type="button" class="ld-icon-btn" id="ldPrevMonth" title="Bulan Sebelumnya" aria-label="Bulan Sebelumnya">&#8249;</button>
                  <select id="ldMonthSelect" class="ld-select" aria-label="Pilih Bulan">${monthOptions}</select>
                  <select id="ldYearSelect" class="ld-select ld-select-year" aria-label="Pilih Tahun">${yearOptions}</select>
                  <button type="button" class="ld-icon-btn" id="ldNextMonth" title="Bulan Berikutnya" aria-label="Bulan Berikutnya">&#8250;</button>
                </div>

                ${data.hasNsActivity ? `
                  <label class="ld-toggle-ns" title="Sertakan output Non-shift ke kolom Gabungan">
                    <input type="checkbox" id="ldToggleNs" ${state.includeNs ? 'checked' : ''} />
                    <span>+ Non-Shift</span>
                  </label>
                ` : ''}

                <button type="button" class="ld-btn" id="ldToggleChartBtn" title="Tampilkan atau sembunyikan grafik tren harian">
                  ${state.showChart ? 'Sembunyikan Grafik' : 'Tampilkan Grafik'}
                </button>

                <button type="button" class="ld-btn ${state.loading ? 'is-spinning' : ''}" id="ldSyncCloudBtn" ${state.loading ? 'disabled' : ''} title="Tarik ulang data terbaru bulan ini dari Supabase">
                  ${C.ICONS.refresh}
                  <span>${state.loading ? 'Menarik...' : 'Sync Cloud'}</span>
                </button>

                <button type="button" class="ld-btn ld-btn-primary" id="ldExportExcelBtn" title="Unduh Dashboard dalam format Excel (.xlsx)">
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" y1="15" x2="12" y2="3"/></svg>
                  <span>Export Excel</span>
                </button>
              </div>
            </header>

            ${state.loading ? `
              <div class="ld-loading-banner" role="status" aria-live="polite">
                <div class="grid-sync-left">
                  <span class="grid-load-spinner" aria-hidden="true"></span>
                  <span id="ldLoadText">${C.escapeHtml(state.loadingText || `Memuat data Output & Absensi ${data.monthLabel} ${data.year}...`)}</span>
                </div>
                <div class="grid-sync-right">
                  <div class="grid-sync-mini-track">
                    <div class="grid-sync-mini-fill" id="ldLoadFill" style="width:${Math.max(10, Math.min(99, Math.round(state.loadingPct || 38)))}%;"></div>
                  </div>
                  <span class="grid-sync-pct mono" id="ldLoadPct">${Math.max(10, Math.min(99, Math.round(state.loadingPct || 38)))}%</span>
                </div>
              </div>
            ` : ''}

            ${(state.loading && t.activeDays === 0) ? `
              <section class="ld-loading-panel" aria-hidden="true">
                <div class="ld-skel-kpis">
                  ${Array.from({ length: 5 }).map(() => `
                    <div class="ld-skel-card">
                      <span class="grid-skel-bar" style="width:55%;"></span>
                      <span class="grid-skel-bar" style="width:72%;height:20px;"></span>
                      <span class="grid-skel-bar" style="width:85%;"></span>
                    </div>
                  `).join('')}
                </div>
                <div class="grid-skeleton-wrap">
                  <table class="grid-skeleton-table">
                    <thead>
                      <tr>
                        <th style="width:110px;">Tanggal</th>
                        <th>Shift A Output</th>
                        <th>Shift B Output</th>
                        <th>Gabungan</th>
                        <th>Achievement %</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${Array.from({ length: 6 }).map((_, rIdx) => `
                        <tr>
                          <td><span class="grid-skel-bar" style="width:70%;"></span></td>
                          <td><span class="grid-skel-bar" style="width:${50 + (rIdx % 3) * 12}%;"></span></td>
                          <td><span class="grid-skel-bar" style="width:${58 + (rIdx % 2) * 14}%;"></span></td>
                          <td><span class="grid-skel-bar" style="width:62%;"></span></td>
                          <td><span class="grid-skel-bar" style="width:45%;"></span></td>
                        </tr>
                      `).join('')}
                    </tbody>
                  </table>
                </div>
              </section>
            ` : `
            <!-- MONTH-TO-DATE SNAPSHOT -->
            <section class="ld-section" aria-label="Month-to-Date Snapshot">
              <div class="ld-section-head">
                <h3>MONTH-TO-DATE SNAPSHOT</h3>
                <span class="ld-section-meta mono">${t.activeDays} hari aktif · ${C.escapeHtml(data.monthLabel)} ${data.year}</span>
              </div>
              <div class="ld-kpi-grid">
                <article class="ld-kpi-card">
                  <span class="ld-kpi-label">Output Gabungan</span>
                  <strong class="ld-kpi-val mono">${fmtWholeNum(t.outputComb)}</strong>
                  <span class="ld-kpi-sub mono">Rata-rata ${fmtWholeNum(avgDailyOut)} / hari aktif</span>
                </article>

                <article class="ld-kpi-card">
                  <span class="ld-kpi-label">Achievement Gabungan</span>
                  <strong class="ld-kpi-val mono ld-ach-text ${achTone}">${fmtPct(t.achComb)}</strong>
                  <span class="ld-kpi-sub">${C.escapeHtml(achLabel)} · Target ${fmtWholeNum(t.targetComb)}</span>
                </article>

                <article class="ld-kpi-card">
                  <span class="ld-kpi-label">Total Downtime</span>
                  <strong class="ld-kpi-val mono">${fmtCellNum(t.downtimeComb, false)} <small>mnt</small></strong>
                  <span class="ld-kpi-sub mono">A: ${fmtWholeNum(t.downtimeA)} · B: ${fmtWholeNum(t.downtimeB)} (${dtHours} jam)</span>
                </article>

                <article class="ld-kpi-card">
                  <span class="ld-kpi-label">Total WOS</span>
                  <strong class="ld-kpi-val mono">${fmtCellNum(t.wosComb, false)}</strong>
                  <span class="ld-kpi-sub mono">A: ${fmtWholeNum(t.wosA)} · B: ${fmtWholeNum(t.wosB)} · Ø ${fmtWholeNum(avgDailyWos)}/hr</span>
                </article>

                <article class="ld-kpi-card">
                  <span class="ld-kpi-label">Output Shift A + B</span>
                  <strong class="ld-kpi-val mono">${fmtWholeNum(t.outputAB)}</strong>
                  <div class="ld-split-bar" aria-hidden="true">
                    <span class="ld-split-a" style="width:${shareA.toFixed(1)}%"></span>
                    <span class="ld-split-b" style="width:${shareB.toFixed(1)}%"></span>
                  </div>
                  <span class="ld-kpi-sub mono">A: ${fmtWholeNum(t.outputA)} (${shareA.toFixed(0)}%) · B: ${fmtWholeNum(t.outputB)} (${shareB.toFixed(0)}%)</span>
                </article>
              </div>
            </section>

            <!-- OPTIONAL TREND CHART -->
            ${state.showChart ? renderTrendChartHtml(data) : ''}

            <!-- DAILY MONITORING TABLE (EXACT 15-COLUMN FORMAT) -->
            <section class="ld-section" aria-label="Tabel Monitoring Harian">
              <div class="ld-section-head">
                <h3>DAILY MONITORING · SHIFT A, SHIFT B &amp; GABUNGAN</h3>
                <span class="ld-section-meta">Klik baris tanggal untuk rincian output per MP</span>
              </div>
              <div class="ld-table-card">
                <div class="ld-table-scroll custom-scroll">
                  <table class="ld-table ld-daily-table">
                    <thead>
                      <tr class="ld-group-head">
                        <th rowspan="2" class="sticky-col ld-th-date">Tanggal</th>
                        <th colspan="5" class="ld-th-grp-a">
                          <span>SHIFT A</span>
                          <small class="mono">DT: ${fmtWholeNum(t.downtimeA)} mnt</small>
                        </th>
                        <th colspan="5" class="ld-th-grp-b">
                          <span>SHIFT B</span>
                          <small class="mono">DT: ${fmtWholeNum(t.downtimeB)} mnt</small>
                        </th>
                        <th colspan="4" class="ld-th-grp-c">
                          <span>GABUNGAN (A + B)</span>
                          <small class="mono">DT: ${fmtWholeNum(t.downtimeComb)} mnt</small>
                        </th>
                      </tr>
                      <tr class="ld-sub-head">
                        <th class="num ld-th-a">Output Shift A</th>
                        <th class="num ld-th-a">Target Shift A</th>
                        <th class="num ld-th-a">Achievement A %</th>
                        <th class="num ld-th-a">Downtime A (menit)</th>
                        <th class="num ld-th-a ld-grp-end">WOS Shift A</th>

                        <th class="num ld-th-b">Output Shift B</th>
                        <th class="num ld-th-b">Target Shift B</th>
                        <th class="num ld-th-b">Achievement B %</th>
                        <th class="num ld-th-b">Downtime B (menit)</th>
                        <th class="num ld-th-b ld-grp-end">WOS Shift B</th>

                        <th class="num ld-th-c">Output Gabungan</th>
                        <th class="num ld-th-c">Achievement Gabungan %</th>
                        <th class="num ld-th-c">Downtime Gabungan (menit)</th>
                        <th class="num ld-th-c">WOS Gabungan</th>
                      </tr>
                    </thead>
                    <tbody>
                      ${dailyBodyHtml}
                    </tbody>
                    <tfoot>
                      <tr class="ld-total-row">
                        <td class="sticky-col ld-col-date">TOTAL</td>
                        <td class="num mono">${fmtCellNum(t.outputA)}</td>
                        <td class="num mono">${fmtCellNum(t.targetA)}</td>
                        <td class="num mono ld-ach-cell ${getPctTone(t.achA, t.targetA > 0)}">${fmtPct(t.achA)}</td>
                        <td class="num mono">${fmtCellNum(t.downtimeA)}</td>
                        <td class="num mono ld-grp-end">${fmtCellNum(t.wosA)}</td>

                        <td class="num mono">${fmtCellNum(t.outputB)}</td>
                        <td class="num mono">${fmtCellNum(t.targetB)}</td>
                        <td class="num mono ld-ach-cell ${getPctTone(t.achB, t.targetB > 0)}">${fmtPct(t.achB)}</td>
                        <td class="num mono">${fmtCellNum(t.downtimeB)}</td>
                        <td class="num mono ld-grp-end">${fmtCellNum(t.wosB)}</td>

                        <td class="num mono ld-comb-out">${fmtCellNum(t.outputComb)}</td>
                        <td class="num mono ld-ach-cell ${achTone}">${fmtPct(t.achComb)}</td>
                        <td class="num mono">${fmtCellNum(t.downtimeComb)}</td>
                        <td class="num mono">${fmtCellNum(t.wosComb)}</td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </section>

            <!-- WEEKLY ANALYSIS | RINGKASAN PER MINGGU -->
            <section class="ld-section" aria-label="Weekly Analysis">
              <div class="ld-section-head">
                <h3>WEEKLY ANALYSIS | RINGKASAN PER MINGGU</h3>
                <span class="ld-section-meta">Periode mingguan 01–07 · 08–14 · 15–21 · 22–28${data.daysInMonth >= 29 ? ` · 29–${data.daysInMonth}` : ''} ${C.escapeHtml(data.monthShort)}</span>
              </div>

              <div class="ld-weekly-grid">
                ${renderWeeklyCardHtml('SHIFT A', 'is-shift-a', data.weekly.A, {
                  output: t.outputA, target: t.targetA, achPct: t.achA, downtime: t.downtimeA, wos: t.wosA
                })}
                ${renderWeeklyCardHtml('SHIFT B', 'is-shift-b', data.weekly.B, {
                  output: t.outputB, target: t.targetB, achPct: t.achB, downtime: t.downtimeB, wos: t.wosB
                })}
              </div>

              <div class="ld-weekly-full">
                ${renderWeeklyCardHtml('GABUNGAN SHIFT A + B', 'is-shift-comb', data.weekly.comb, {
                  output: t.outputComb, target: t.targetComb, achPct: t.achComb, downtime: t.downtimeComb, wos: t.wosComb
                })}
              </div>
            </section>
            `}
          </div>
        </div>
      `;

      bindEvents(data);
    }

    function changeMonth(delta) {
      let y = state.year;
      let m = state.month + delta;
      if (m < 1) { m = 12; y--; }
      else if (m > 12) { m = 1; y++; }
      state.year = y;
      state.month = m;
      state.selectedDay = null;
      if (typeof options.onMonthChanged === 'function') {
        options.onMonthChanged(y, m);
      }
      render();
      ensureMonthLoadedFromCloud(y, m, false);
    }

    function bindEvents(data) {
      const prevBtn = container.querySelector('#ldPrevMonth');
      const nextBtn = container.querySelector('#ldNextMonth');
      const mSel = container.querySelector('#ldMonthSelect');
      const ySel = container.querySelector('#ldYearSelect');
      const nsToggle = container.querySelector('#ldToggleNs');
      const chartBtn = container.querySelector('#ldToggleChartBtn');
      const syncBtn = container.querySelector('#ldSyncCloudBtn');
      const exportBtn = container.querySelector('#ldExportExcelBtn');

      if (prevBtn) prevBtn.addEventListener('click', () => changeMonth(-1));
      if (nextBtn) nextBtn.addEventListener('click', () => changeMonth(1));
      if (mSel) {
        mSel.addEventListener('change', () => {
          state.month = Number(mSel.value) || state.month;
          state.selectedDay = null;
          if (typeof options.onMonthChanged === 'function') options.onMonthChanged(state.year, state.month);
          render();
          ensureMonthLoadedFromCloud(state.year, state.month, false);
        });
      }
      if (ySel) {
        ySel.addEventListener('change', () => {
          state.year = Number(ySel.value) || state.year;
          state.selectedDay = null;
          if (typeof options.onMonthChanged === 'function') options.onMonthChanged(state.year, state.month);
          render();
          ensureMonthLoadedFromCloud(state.year, state.month, false);
        });
      }
      if (nsToggle) {
        nsToggle.addEventListener('change', () => {
          state.includeNs = Boolean(nsToggle.checked);
          render();
        });
      }
      if (chartBtn) {
        chartBtn.addEventListener('click', () => {
          state.showChart = !state.showChart;
          render();
        });
      }
      if (syncBtn) {
        syncBtn.addEventListener('click', async () => {
          await ensureMonthLoadedFromCloud(state.year, state.month, true);
          C.showToast(`Dashboard ${state.line} (${C.MONTH_LABELS[state.month - 1]} ${state.year}) diperbarui dari Supabase.`);
        });
      }
      if (exportBtn) {
        exportBtn.addEventListener('click', async () => {
          if (exportBtn.disabled) return;
          exportBtn.disabled = true;
          try {
            await exportDashboardExcel(data);
            C.showToast(`Excel Dashboard ${state.line} (${data.monthLabel} ${data.year}) berhasil diunduh.`);
          } catch (err) {
            C.showToast((err && err.message) || 'Gagal mengekspor Excel Dashboard.');
          } finally {
            exportBtn.disabled = false;
          }
        });
      }

      container.querySelectorAll('.ld-day-row').forEach(tr => {
        tr.addEventListener('click', () => {
          const day = Number(tr.dataset.day);
          const rowObj = data.dailyRows[day - 1];
          if (!rowObj) return;
          state.selectedDay = day;
          openDayDetailModal(rowObj, data);
        });
      });
    }

    render();
    ensureMonthLoadedFromCloud(state.year, state.month, false);

    return {
      refresh(nextOpts) {
        if (nextOpts && nextOpts.year && nextOpts.month) {
          state.year = Number(nextOpts.year);
          state.month = Number(nextOpts.month);
        }
        render();
      },
      setLoading(flag) {
        if (flag) {
          startLdLoading(`Menarik data terbaru ${state.line}...`, 35);
        } else {
          stopLdLoading();
        }
        render();
      },
      onActivated() {
        render();
        ensureMonthLoadedFromCloud(state.year, state.month, false);
      },
      getPeriod() {
        return { year: state.year, month: state.month };
      }
    };
  }

  window.LineDashboardModule = {
    mount: createDashboardController,
    compute: computeLineDashboardData
  };
})();
