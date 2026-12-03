(function () {
  'use strict';

  const C = window.MonitoringCommon;
  if (!C) return;

  const STATUS_META = {
    H: { label: 'Hadir', isAbsent: false, cls: 'st-H' },
    S: { label: 'Sakit', isAbsent: true, cls: 'st-S' },
    I: { label: 'Izin', isAbsent: true, cls: 'st-I' },
    A: { label: 'Alpha', isAbsent: true, cls: 'st-A' },
    GH: { label: 'GH', isAbsent: true, cls: 'st-A' },
    C: { label: 'Cuti', isAbsent: true, cls: 'st-C' },
    L: { label: 'Libur', isAbsent: false, cls: 'st-LIBUR' },
    LIBUR: { label: 'Libur', isAbsent: false, cls: 'st-LIBUR' },
    OFF: { label: 'OFF', isAbsent: false, cls: 'st-OFF' }
  };

  const WC_SHIFT_UNITS = [
    { nik: 'WC_SHIFT_A', mpId: 'WC_SHIFT_A', name: 'Wire Collect Shift A', section: 'WIRE COLLECT', shift: 'Shift A', line: 'WIRE COLLECT' },
    { nik: 'WC_SHIFT_B', mpId: 'WC_SHIFT_B', name: 'Wire Collect Shift B', section: 'WIRE COLLECT', shift: 'Shift B', line: 'WIRE COLLECT' }
  ];

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function toIso(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  }

  function parseIso(str) {
    if (!str) return null;
    const parts = String(str).split('-').map(Number);
    if (parts.length !== 3 || !parts[0] || !parts[1] || !parts[2]) return null;
    return new Date(parts[0], parts[1] - 1, parts[2]);
  }

  function buildDateList(mode, state) {
    const dates = [];
    let startD = null;
    let endD = null;
    let periodLabel = '';
    let periodModeLabel = 'Harian';
    let fileTag = '';

    if (state && state.customRange && state.customRange.startIso && state.customRange.endIso) {
      periodModeLabel = 'Pembanding';
      startD = parseIso(state.customRange.startIso) || new Date();
      endD = parseIso(state.customRange.endIso) || new Date(startD);
      if (endD < startD) {
        const tmp = startD; startD = endD; endD = tmp;
      }
      const diff = Math.floor((endD - startD) / 86400000);
      if (diff > 61) {
        endD = new Date(startD);
        endD.setDate(endD.getDate() + 61);
      }
      if (toIso(startD) === toIso(endD)) {
        periodLabel = `${startD.getDate()} ${C.MONTH_LABELS[startD.getMonth()]} ${startD.getFullYear()}`;
      } else {
        periodLabel = `${startD.getDate()} ${C.MONTH_SHORT[startD.getMonth()]} ${startD.getFullYear()} – ${endD.getDate()} ${C.MONTH_SHORT[endD.getMonth()]} ${endD.getFullYear()}`;
      }
      fileTag = `Pembanding_${toIso(startD)}_sd_${toIso(endD)}`;
    } else if (mode === 'daily') {
      periodModeLabel = 'Harian';
      startD = parseIso(state.dailyDate) || new Date();
      endD = new Date(startD);
      periodLabel = `${startD.getDate()} ${C.MONTH_LABELS[startD.getMonth()]} ${startD.getFullYear()}`;
      fileTag = `Harian_${toIso(startD)}`;
    } else if (mode === 'weekly') {
      periodModeLabel = 'Mingguan';
      startD = parseIso(state.weekStart) || new Date();
      endD = parseIso(state.weekEnd) || new Date(startD);
      if (endD < startD) {
        const tmp = startD; startD = endD; endD = tmp;
      }
      // Cap range at 31 days for fast rendering & clean sheets
      const diff = Math.floor((endD - startD) / 86400000);
      if (diff > 30) {
        endD = new Date(startD);
        endD.setDate(endD.getDate() + 30);
      }
      periodLabel = `${startD.getDate()} ${C.MONTH_SHORT[startD.getMonth()]} ${startD.getFullYear()} – ${endD.getDate()} ${C.MONTH_SHORT[endD.getMonth()]} ${endD.getFullYear()}`;
      fileTag = `Mingguan_${toIso(startD)}_sd_${toIso(endD)}`;
    } else {
      periodModeLabel = 'Bulanan';
      const [y, m] = String(state.monthVal || `${new Date().getFullYear()}-${pad2(new Date().getMonth() + 1)}`).split('-').map(Number);
      const yr = y || new Date().getFullYear();
      const mo = m || (new Date().getMonth() + 1);
      startD = new Date(yr, mo - 1, 1);
      endD = new Date(yr, mo, 0);
      periodLabel = `${C.MONTH_LABELS[mo - 1]} ${yr}`;
      fileTag = `Bulanan_${yr}_${pad2(mo)}`;
    }

    const startIso = toIso(startD);
    const endIso = toIso(endD);

    const cur = new Date(startD);
    while (cur <= endD) {
      const y = cur.getFullYear();
      const m = cur.getMonth() + 1;
      const d = cur.getDate();
      dates.push({
        iso: `${y}-${pad2(m)}-${pad2(d)}`,
        y,
        m,
        d,
        shortLabel: `${d} ${C.MONTH_SHORT[m - 1]}`,
        fullLabel: `${d} ${C.MONTH_SHORT[m - 1]} ${y}`
      });
      cur.setDate(cur.getDate() + 1);
    }

    return { dates, periodLabel, periodModeLabel, fileTag, startIso, endIso };
  }

  function computeCompareRangeFromPrimary(mode, state, preset) {
    const primary = buildDateList(mode, { ...state, customRange: null });
    const pStart = parseIso(primary.startIso) || new Date();
    const pEnd = parseIso(primary.endIso) || new Date(pStart);
    const spanDays = Math.max(1, primary.dates.length);

    if (preset === 'week_ago') {
      const s = new Date(pStart); s.setDate(s.getDate() - 7);
      const e = new Date(pEnd); e.setDate(e.getDate() - 7);
      return { startIso: toIso(s), endIso: toIso(e) };
    }
    if (preset === 'month_ago') {
      if (mode === 'monthly') {
        const s = new Date(pStart.getFullYear(), pStart.getMonth() - 1, 1);
        const e = new Date(pStart.getFullYear(), pStart.getMonth(), 0);
        return { startIso: toIso(s), endIso: toIso(e) };
      }
      const s = new Date(pStart); s.setMonth(s.getMonth() - 1);
      const e = new Date(pEnd); e.setMonth(e.getMonth() - 1);
      return { startIso: toIso(s), endIso: toIso(e) };
    }
    // Default 'prev': immediately preceding period of matching duration
    if (mode === 'monthly') {
      const s = new Date(pStart.getFullYear(), pStart.getMonth() - 1, 1);
      const e = new Date(pStart.getFullYear(), pStart.getMonth(), 0);
      return { startIso: toIso(s), endIso: toIso(e) };
    }
    const e = new Date(pStart); e.setDate(e.getDate() - 1);
    const s = new Date(e); s.setDate(s.getDate() - (spanDays - 1));
    return { startIso: toIso(s), endIso: toIso(e) };
  }

  function calcMetricDelta(currVal, prevVal, opts) {
    const o = opts || {};
    const curr = Number(currVal || 0);
    const prev = Number(prevVal || 0);
    const diff = curr - prev;
    const isRate = Boolean(o.isRate);
    const higherIsBetter = o.higherIsBetter; // true | false | 'neutral'

    let growthPct = null;
    if (prev !== 0) {
      growthPct = Math.round(((curr - prev) / Math.abs(prev)) * 1000) / 10;
    }

    let label = '0.0%';
    if (isRate) {
      const pp = Math.round(diff * 10) / 10;
      const sign = pp > 0 ? '+' : '';
      label = `${sign}${pp.toFixed(1)} pp`;
    } else if (prev === 0) {
      if (curr === 0) label = '0.0%';
      else label = 'Baru';
    } else {
      const sign = growthPct > 0 ? '+' : '';
      label = `${sign}${growthPct.toFixed(1)}%`;
    }

    const absVal = isRate ? diff : (growthPct !== null ? growthPct : diff);
    const arrow = absVal > 0 ? '▲' : (absVal < 0 ? '▼' : '•');

    let tone = 'neutral';
    if (higherIsBetter !== 'neutral' && diff !== 0) {
      const improved = higherIsBetter ? diff > 0 : diff < 0;
      tone = improved ? 'positive' : 'negative';
    }

    return {
      curr,
      prev,
      diff,
      growthPct,
      label,
      arrow,
      tone,
      fullLabel: `${arrow} ${label}`
    };
  }

  function getRosterForLine(line) {
    const canon = C.canonicalLineName(line) || line;
    const direct = C.loadLineRoster(canon);
    if (Array.isArray(direct) && direct.length > 0) return direct;
    const master = C.getMasterPool();
    return master.filter(mp => C.resolveMpCanonicalLine(mp) === canon);
  }

  function normShiftBucket(s) {
    const u = String(s || '').toUpperCase();
    if (u.includes('SHIFT A') || u === 'A') return 'Shift A';
    if (u.includes('SHIFT B') || u === 'B') return 'Shift B';
    return 'Non-shift';
  }

  function fastResolveDayVal(monthMap, primaryNik, altNiks, day) {
    if (!monthMap) return undefined;
    if (C && typeof C.resolveDayFast === 'function') {
      return C.resolveDayFast(monthMap, primaryNik, altNiks || [], day);
    }
    if (primaryNik) {
      const row = monthMap[primaryNik];
      if (row && row[day] !== undefined) return row[day];
    }
    if (altNiks && altNiks.length > 0) {
      for (let i = altNiks.length - 1; i >= 0; i--) {
        const row = monthMap[altNiks[i]];
        if (row && row[day] !== undefined) return row[day];
      }
    }
    return undefined;
  }

  function createResumeStreamSession(state) {
    const { dates, periodLabel, periodModeLabel, fileTag, startIso, endIso } = buildDateList(state.mode, state);
    const targetLines = state.line === 'ALL' ? C.ALL_LINES.slice() : [C.canonicalLineName(state.line) || state.line];
    const isSingleLine = targetLines.length === 1;
    const shiftFilter = state.shift || 'ALL';

    const statusTotals = { H: 0, S: 0, I: 0, A: 0, GH: 0, C: 0, LIBUR: 0, UNMARKED: 0, TOTAL: 0 };
    const absences = [];
    const achievementDetail = [];
    const lineSummaryMap = new Map();
    const shiftAgg = {
      'Shift A': { shift: 'Shift A', mpCount: 0, hadir: 0, absent: 0, output: 0, wos: 0, downtime: 0 },
      'Shift B': { shift: 'Shift B', mpCount: 0, hadir: 0, absent: 0, output: 0, wos: 0, downtime: 0 },
      'Non-shift': { shift: 'Non-shift', mpCount: 0, hadir: 0, absent: 0, output: 0, wos: 0, downtime: 0 }
    };
    const dailyList = dates.map(dt => ({
      iso: dt.iso,
      label: dt.fullLabel,
      shortLabel: dt.shortLabel,
      hadir: 0,
      absent: 0,
      output: 0,
      wos: 0,
      downtime: 0
    }));

    const monthPairs = [];
    const seenYM = new Set();
    dates.forEach(dt => {
      const k = `${dt.y}_${dt.m}`;
      if (!seenYM.has(k)) {
        seenYM.add(k);
        monthPairs.push({ y: dt.y, m: dt.m, key: k });
      }
    });

    let totalMp = 0;
    let totalHadir = 0;
    let totalAbsent = 0;
    let totalOutput = 0;
    let totalWos = 0;
    let totalDowntime = 0;

    function ensureGroupBucket(key, outputOnly) {
      if (!lineSummaryMap.has(key)) {
        lineSummaryMap.set(key, {
          name: key,
          mpCount: 0,
          hadir: 0,
          absent: 0,
          s: 0, i: 0, a: 0, gh: 0, c: 0,
          output: 0,
          wos: 0,
          downtime: 0,
          outputOnly: Boolean(outputOnly),
          note: outputOnly ? 'Per Shift (Output Only)' : ''
        });
      }
      return lineSummaryMap.get(key);
    }

    // Pre-index all line rosters, pre-resolved NIK lists, and month stores once
    const lineContexts = [];
    const mpTrackers = [];

    targetLines.forEach(line => {
      const isWC = C.canonicalLineName(line) === 'WIRE COLLECT';
      const rawRoster = getRosterForLine(line).filter(mp => {
        if (shiftFilter !== 'ALL' && normShiftBucket(mp.shift) !== shiftFilter) return false;
        return true;
      });

      const attStores = {};
      const achStores = {};
      monthPairs.forEach(mpPair => {
        attStores[mpPair.key] = C.loadMonthStore('attendance', line, mpPair.y, mpPair.m, () => ({}));
        achStores[mpPair.key] = C.loadMonthStore('achievements', line, mpPair.y, mpPair.m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
      });

      if (!isSingleLine) {
        ensureGroupBucket(line, isWC);
      }

      const rosterEntries = rawRoster.map(mp => {
        totalMp++;
        const sBucket = normShiftBucket(mp.shift);
        shiftAgg[sBucket].mpCount++;

        const groupKey = isSingleLine ? (mp.section && mp.section !== '-' ? mp.section : line) : line;
        const grp = ensureGroupBucket(groupKey, isWC);
        grp.mpCount++;

        const allNiks = C.getAllNiksForMp(mp);
        const primaryNik = mp.nik || '';
        const altNiks = allNiks.length > 1
          ? allNiks.filter(k => k && k !== primaryNik)
          : (allNiks.length === 1 && allNiks[0] !== primaryNik ? [allNiks[0]] : null);

        const tracker = {
          nik: mp.nik,
          name: mp.name,
          line,
          section: mp.section || '-',
          shift: sBucket,
          days: {},
          hadir: 0,
          absent: 0
        };
        mpTrackers.push(tracker);

        return {
          mp,
          primaryNik,
          altNiks,
          sBucket,
          shiftBucketRef: shiftAgg[sBucket],
          grp,
          tracker
        };
      });

      const wcEntries = isWC
        ? WC_SHIFT_UNITS
            .filter(u => shiftFilter === 'ALL' || u.shift === shiftFilter)
            .map(unit => {
              const groupKey = isSingleLine ? unit.name : line;
              const grp = ensureGroupBucket(groupKey, true);
              return {
                unit,
                primaryNik: unit.nik,
                altNiks: null,
                shiftBucketRef: shiftAgg[unit.shift],
                grp
              };
            })
        : [];

      lineContexts.push({
        line,
        isWC,
        attStores,
        achStores,
        rosterEntries,
        wcEntries
      });
    });

    let processedDays = 0;

    function processDay(dayIdx) {
      if (dayIdx < 0 || dayIdx >= dates.length) return;
      const dt = dates[dayIdx];
      const ymKey = `${dt.y}_${dt.m}`;
      const dayNum = dt.d;
      const iso = dt.iso;
      const fullLabel = dt.fullLabel;
      const dailyRow = dailyList[dayIdx];

      for (let li = 0; li < lineContexts.length; li++) {
        const ctx = lineContexts[li];
        const attMap = ctx.attStores[ymKey] || {};
        const ach = ctx.achStores[ymKey] || {};
        const achStatus = ach.STATUS;
        const achOutput = ach.OUTPUT;
        const achWos = ach.WOS;
        const achDowntime = ach.DOWNTIME;
        const line = ctx.line;
        const isWC = ctx.isWC;
        const entries = ctx.rosterEntries;

        for (let ri = 0; ri < entries.length; ri++) {
          const entry = entries[ri];
          const mp = entry.mp;
          const primaryNik = entry.primaryNik;
          const altNiks = entry.altNiks;
          const grp = entry.grp;
          const shiftRef = entry.shiftBucketRef;
          const tracker = entry.tracker;

          const rawVal = fastResolveDayVal(attMap, primaryNik, altNiks, dayNum);
          const rawSt = rawVal ? String(rawVal).trim().toUpperCase() : '';

          if (!rawSt) {
            statusTotals.UNMARKED++;
            tracker.days[iso] = '-';
          } else {
            tracker.days[iso] = rawSt;
            statusTotals.TOTAL++;
            if (rawSt === 'H') {
              statusTotals.H++;
              tracker.hadir++;
              totalHadir++;
              grp.hadir++;
              shiftRef.hadir++;
              dailyRow.hadir++;
            } else if (rawSt === 'L' || rawSt === 'LIBUR' || rawSt === 'OFF') {
              statusTotals.LIBUR++;
            } else {
              if (statusTotals[rawSt] !== undefined) statusTotals[rawSt]++;
              else statusTotals.A++;
              tracker.absent++;
              totalAbsent++;
              grp.absent++;
              if (rawSt === 'S') grp.s++;
              else if (rawSt === 'I') grp.i++;
              else if (rawSt === 'A') grp.a++;
              else if (rawSt === 'GH') grp.gh++;
              else if (rawSt === 'C') grp.c++;
              shiftRef.absent++;
              dailyRow.absent++;

              const metaInfo = STATUS_META[rawSt] || { label: rawSt };
              absences.push({
                date: iso,
                dateLabel: fullLabel,
                nik: mp.nik,
                name: mp.name,
                line,
                section: mp.section || '-',
                shift: entry.sBucket,
                status: rawSt,
                statusLabel: metaInfo.label
              });
            }
          }

          if (!isWC) {
            const stFlag = fastResolveDayVal(achStatus, primaryNik, altNiks, dayNum);
            if (stFlag !== 'LIBUR') {
              const oVal = fastResolveDayVal(achOutput, primaryNik, altNiks, dayNum);
              const wVal = fastResolveDayVal(achWos, primaryNik, altNiks, dayNum);
              const dtVal = fastResolveDayVal(achDowntime, primaryNik, altNiks, dayNum);
              const hasAny = (oVal !== '' && oVal !== undefined) || (wVal !== '' && wVal !== undefined) || (dtVal !== '' && dtVal !== undefined);
              if (hasAny) {
                const o = Number(oVal) || 0;
                const w = Number(wVal) || 0;
                const dtm = Number(dtVal) || 0;
                totalOutput += o;
                totalWos += w;
                totalDowntime += dtm;
                grp.output += o;
                grp.wos += w;
                grp.downtime += dtm;
                shiftRef.output += o;
                shiftRef.wos += w;
                shiftRef.downtime += dtm;
                dailyRow.output += o;
                dailyRow.wos += w;
                dailyRow.downtime += dtm;

                achievementDetail.push({
                  date: iso,
                  dateLabel: fullLabel,
                  line,
                  nik: mp.nik,
                  name: mp.name,
                  section: mp.section || '-',
                  shift: entry.sBucket,
                  output: o,
                  wos: w,
                  downtime: dtm,
                  outputOnly: false
                });
              }
            }
          }
        }

        if (isWC && ctx.wcEntries.length > 0) {
          for (let wi = 0; wi < ctx.wcEntries.length; wi++) {
            const wce = ctx.wcEntries[wi];
            const oVal = fastResolveDayVal(achOutput, wce.primaryNik, null, dayNum);
            if (oVal !== '' && oVal !== undefined) {
              const o = Number(oVal) || 0;
              totalOutput += o;
              wce.grp.output += o;
              wce.shiftBucketRef.output += o;
              dailyRow.output += o;

              achievementDetail.push({
                date: iso,
                dateLabel: fullLabel,
                line: 'WIRE COLLECT',
                nik: wce.unit.nik,
                name: wce.unit.name,
                section: 'Per Shift (Output Only)',
                shift: wce.unit.shift,
                output: o,
                wos: 0,
                downtime: 0,
                outputOnly: true
              });
            }
          }
        }
      }

      processedDays = Math.max(processedDays, dayIdx + 1);
    }

    const lineLabel = isSingleLine ? `Line ${targetLines[0]}` : `Semua Line (${targetLines.length} Line)`;
    const safeLineSlug = isSingleLine ? targetLines[0].replace(/\s+/g, '_') : 'ALL_LINE';

    function buildReport(isComplete) {
      const attDenom = totalHadir + totalAbsent;
      const attendanceRate = attDenom > 0 ? Math.round((totalHadir / attDenom) * 1000) / 10 : 0;

      const lineSummary = Array.from(lineSummaryMap.values()).map(g => {
        const d = g.hadir + g.absent;
        return {
          ...g,
          attRate: d > 0 ? Math.round((g.hadir / d) * 1000) / 10 : 0
        };
      });

      const shiftSummary = Object.values(shiftAgg)
        .filter(s => s.mpCount > 0 || s.output > 0)
        .map(s => {
          const d = s.hadir + s.absent;
          return {
            ...s,
            attRate: d > 0 ? Math.round((s.hadir / d) * 1000) / 10 : 0
          };
        });

      let finalAbsences = absences;
      let finalAchievements = achievementDetail;
      let attendanceDetail = [];

      if (isComplete) {
        absences.sort((a, b) => b.date.localeCompare(a.date) || a.line.localeCompare(b.line) || a.name.localeCompare(b.name));
        achievementDetail.sort((a, b) => b.date.localeCompare(a.date) || b.output - a.output);
        attendanceDetail = mpTrackers.map(tr => {
          const denom = tr.hadir + tr.absent;
          return {
            ...tr,
            attRate: denom > 0 ? Math.round((tr.hadir / denom) * 1000) / 10 : 0
          };
        });
      } else {
        finalAbsences = absences.slice().reverse();
        finalAchievements = achievementDetail.slice().reverse();
      }

      const generatedAt = new Date().toLocaleString('id-ID', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });

      return {
        meta: {
          periodMode: state.mode,
          periodModeLabel,
          periodLabel,
          startIso,
          endIso,
          line: state.line,
          lineLabel,
          isSingleLine,
          shiftLabel: shiftFilter === 'ALL' ? 'Semua Shift' : shiftFilter,
          generatedAt,
          filename: `Resume_${safeLineSlug}_${fileTag}.xlsx`
        },
        kpi: {
          totalMp,
          attendanceRate,
          totalHadir,
          totalAbsent,
          totalOutput,
          totalWos,
          totalDowntime
        },
        statusTotals: { ...statusTotals },
        lineSummary,
        shiftSummary,
        dailyTrend: isComplete ? dailyList.slice() : dailyList.slice(0, Math.max(1, processedDays)),
        absences: finalAbsences,
        attendanceDetail,
        achievementDetail: finalAchievements,
        dates,
        _streaming: !isComplete,
        _loadedDays: processedDays,
        _totalDays: dates.length
      };
    }

    return {
      dates,
      totalDays: dates.length,
      getProcessedDays: () => processedDays,
      processDay,
      buildReport
    };
  }

  function computeResumeReport(state) {
    const session = createResumeStreamSession(state);
    for (let i = 0; i < session.totalDays; i++) {
      session.processDay(i);
    }
    return session.buildReport(true);
  }

  function scheduleClientTick(fn) {
    let called = false;
    const run = () => {
      if (called) return;
      called = true;
      fn();
    };
    if (typeof window.requestAnimationFrame === 'function') {
      window.requestAnimationFrame(run);
    }
    window.setTimeout(run, 24);
  }

  function exportResumeExcelFallback(report) {
    const lines = report?.lineBreakdown || [];
    const absences = report?.absences || [];
    const summaryRows = lines.map(l => `
      <tr>
        <td>${C.escapeHtml(l.line)}</td>
        <td>${l.mpCount || 0}</td>
        <td>${l.hadir || 0}</td>
        <td>${l.sakit || 0}</td>
        <td>${l.izin || 0}</td>
        <td>${l.cuti || 0}</td>
        <td>${l.alpha || 0}</td>
        <td>${l.gh || 0}</td>
        <td>${l.attPct != null ? l.attPct + '%' : '-'}</td>
        <td>${l.totalOut || 0}</td>
        <td>${l.totalWos || 0}</td>
        <td>${l.totalDt || 0}</td>
      </tr>
    `).join('');
    const absRows = absences.slice(0, 1500).map(a => `
      <tr>
        <td>${C.escapeHtml(a.date || '')}</td>
        <td>${C.escapeHtml(a.line || '')}</td>
        <td>${C.escapeHtml(a.nik || '')}</td>
        <td>${C.escapeHtml(a.name || '')}</td>
        <td>${C.escapeHtml(a.shift || '')}</td>
        <td>${C.escapeHtml(a.status || '')}</td>
      </tr>
    `).join('');
    const bodyHtml = `
      <h4>Ringkasan Per Line (${C.escapeHtml(report?.meta?.periodLabel || '')})</h4>
      <table>
        <thead><tr><th>Line</th><th>MP</th><th>H</th><th>S</th><th>I</th><th>C</th><th>A</th><th>GH</th><th>% Hadir</th><th>Output</th><th>WOS</th><th>Downtime</th></tr></thead>
        <tbody>${summaryRows}</tbody>
      </table>
      <h4>Daftar Ketidakhadiran (${absences.length} catatan)</h4>
      <table>
        <thead><tr><th>Tanggal</th><th>Line</th><th>NIK</th><th>Nama</th><th>Shift</th><th>Status</th></tr></thead>
        <tbody>${absRows}</tbody>
      </table>
    `;
    const fname = (report?.meta?.filename || 'Resume_Laporan_Produksi.xls').replace(/\.xlsx$/i, '.xls');
    C.exportHtmlTableToExcel(`Resume Laporan Produksi — ${report?.meta?.periodLabel || ''}`, bodyHtml, fname);
  }

  /* ================= EXPORT EXCEL (MULTI-SHEET VIA EXCELJS API + STATIC FALLBACK) ================= */
  async function exportResumeExcel(report, triggerBtn) {
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.dataset.origHtml = triggerBtn.innerHTML;
      triggerBtn.innerHTML = `${C.ICONS.refresh}<span>Menyusun Excel...</span>`;
    }
    try {
      if (!C.hasApiBackend()) {
        exportResumeExcelFallback(report);
        C.showToast('File Excel laporan berhasil diunduh.');
        return;
      }
      const res = await fetch(C.appUrl('api/export-resume-excel'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      C.downloadBlob(blob, report.meta.filename || 'Resume_Laporan_Produksi.xlsx');
      C.showToast('File Excel multi-sheet berhasil diunduh.');
    } catch (err) {
      exportResumeExcelFallback(report);
      C.showToast('File Excel laporan berhasil diunduh (mode statis).');
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        if (triggerBtn.dataset.origHtml) triggerBtn.innerHTML = triggerBtn.dataset.origHtml;
      }
    }
  }

  /* ================= EXPORT PDF (SERVER-SIDE JSPDF + PRINT FALLBACK ON STATIC HOSTING) ================= */
  async function exportResumePdf(report, triggerBtn) {
    if (triggerBtn) {
      triggerBtn.disabled = true;
      triggerBtn.dataset.origHtml = triggerBtn.innerHTML;
      triggerBtn.innerHTML = `${C.ICONS.refresh}<span>Menyusun PDF...</span>`;
    }
    try {
      if (!C.hasApiBackend()) {
        window.print();
        C.showToast('Dialog Cetak / Simpan sebagai PDF dibuka.');
        return;
      }
      const res = await fetch(C.appUrl('api/export-resume-pdf'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(report)
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const baseFilename = (report.meta && report.meta.filename)
        ? report.meta.filename.replace(/\.xlsx$/i, '.pdf')
        : 'Resume_Laporan_Produksi.pdf';
      C.downloadBlob(blob, baseFilename);
      C.showToast('Laporan PDF berhasil diunduh.');
    } catch (err) {
      window.print();
      C.showToast('Dialog Cetak / Simpan sebagai PDF dibuka.');
    } finally {
      if (triggerBtn) {
        triggerBtn.disabled = false;
        if (triggerBtn.dataset.origHtml) triggerBtn.innerHTML = triggerBtn.dataset.origHtml;
      }
    }
  }

  /* ================= UI MOUNT (PAGE OR MODAL) ================= */
  function createResumeWorkspace(rootEl, options) {
    const opts = options || {};
    const isModal = Boolean(opts.isModal);
    const lockedLine = opts.lockedLine ? (C.canonicalLineName(opts.lockedLine) || opts.lockedLine) : null;

    const today = new Date();
    const weekAgo = new Date(today);
    weekAgo.setDate(today.getDate() - 6);

    const state = {
      mode: 'daily', // daily | weekly | monthly
      dailyDate: toIso(today),
      weekStart: toIso(weekAgo),
      weekEnd: toIso(today),
      monthVal: `${today.getFullYear()}-${pad2(today.getMonth() + 1)}`,
      line: lockedLine || 'ALL',
      shift: 'ALL',
      subTab: 'summary', // summary | absences | achievements
      absSearch: '',
      compareEnabled: false,
      comparePreset: 'prev', // prev | week_ago | month_ago | custom
      compareStart: '',
      compareEnd: ''
    };

    const initialCompRange = computeCompareRangeFromPrimary(state.mode, state, state.comparePreset);
    state.compareStart = initialCompRange.startIso;
    state.compareEnd = initialCompRange.endIso;

    let currentReport = null;
    let activeRenderToken = 0;
    let activeRenderPromise = Promise.resolve();
    let absVisibleLimit = 150;
    let achVisibleLimit = 150;
    let absTableDirty = false;
    let achTableDirty = false;

    const showHomeBtn = !isModal && !C.isInIframe();

    rootEl.innerHTML = `
      <div class="resume-shell ${isModal ? 'is-modal' : ''}">
        <header class="${isModal ? 'modal-header' : 'app-header'}">
          <div class="header-brand">
            <div class="brand-badge" style="background:linear-gradient(135deg,#0f172a,#1e3a8a);">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
            </div>
            <div class="brand-titles">
              <h1 class="brand-title">${lockedLine ? `Resume Laporan — Line ${C.escapeHtml(lockedLine)}` : 'Resume Laporan Produksi'}</h1>
              <p class="brand-sub" id="resHeaderSub">Rekap Harian, Mingguan &amp; Bulanan · Absensi, Ketidakhadiran &amp; Achievements</p>
            </div>
          </div>

          <div class="header-right">
            <button type="button" class="btn" id="resBtnPdf" title="Unduh Laporan PDF Terstruktur (.pdf)">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/></svg>
              <span>Export PDF</span>
            </button>
            <button type="button" class="btn btn-primary" id="resBtnExcel" title="Unduh Excel Multi-Sheet (Ringkasan Visual + Detail)">
              ${C.ICONS.excel}
              <span>Export Excel (.xlsx)</span>
            </button>
            ${isModal
              ? `<button type="button" class="modal-close" id="resBtnCloseModal" aria-label="Tutup">${C.ICONS.close}</button>`
              : (showHomeBtn ? `<a href="${C.appUrl('index.html')}" class="btn">${C.ICONS.home}<span>Portal</span></a>` : '')
            }
          </div>
        </header>

        <section class="app-toolbar resume-controls-bar">
          <div class="toolbar-group">
            <div class="segmented" id="resModeSeg" role="tablist" aria-label="Periode Laporan">
              <button type="button" class="seg-btn active" data-mode="daily">Harian</button>
              <button type="button" class="seg-btn" data-mode="weekly">Mingguan</button>
              <button type="button" class="seg-btn" data-mode="monthly">Bulanan</button>
            </div>

            <span class="toolbar-divider"></span>

            <!-- Harian Controls -->
            <div class="resume-date-group" id="resCtrlDaily">
              <input type="date" id="resDailyDate" class="ctrl-date" value="${state.dailyDate}" aria-label="Pilih Tanggal">
              <button type="button" class="btn btn-xs" id="resQuickToday">Hari Ini</button>
              <button type="button" class="btn btn-xs" id="resQuickYesterday">Kemarin</button>
            </div>

            <!-- Mingguan Controls -->
            <div class="resume-date-group hidden" id="resCtrlWeekly">
              <input type="date" id="resWeekStart" class="ctrl-date" value="${state.weekStart}" aria-label="Dari Tanggal">
              <span style="font-size:12px;color:#64748b;">s/d</span>
              <input type="date" id="resWeekEnd" class="ctrl-date" value="${state.weekEnd}" aria-label="Sampai Tanggal">
              <button type="button" class="btn btn-xs" id="resQuick7Days">7 Hari</button>
              <button type="button" class="btn btn-xs" id="resQuickThisWeek">Minggu Ini</button>
            </div>

            <!-- Bulanan Controls -->
            <div class="resume-date-group hidden" id="resCtrlMonthly">
              <input type="month" id="resMonthVal" class="ctrl-date" value="${state.monthVal}" aria-label="Pilih Bulan">
            </div>
          </div>

          <div class="toolbar-group">
            ${!lockedLine ? `
              <select id="resLineSelect" class="ctrl-select" aria-label="Pilih Line">
                <option value="ALL">Semua Line (8 Line)</option>
                ${C.ALL_LINES.map(l => `<option value="${l}">Line ${l}</option>`).join('')}
              </select>
            ` : ''}
            <select id="resShiftSelect" class="ctrl-select" aria-label="Filter Shift">
              <option value="ALL">Semua Shift</option>
              <option value="Shift A">Shift A</option>
              <option value="Shift B">Shift B</option>
              <option value="Non-shift">Non-shift</option>
            </select>
            <span class="toolbar-divider"></span>
            <button type="button" class="btn btn-compare-toggle" id="resBtnCompare" aria-pressed="false" title="Bandingkan dengan rentang tanggal pembanding untuk melihat pertumbuhan & delta">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 3h5v5"/><path d="M8 3H3v5"/><path d="M12 22v-8.3a4 4 0 0 0-1.172-2.872L3 3"/><path d="m15 9 6-6"/></svg>
              <span>Bandingkan Periode</span>
            </button>
          </div>
        </section>

        <section class="resume-compare-bar hidden" id="resCompareBar">
          <div class="resume-compare-left">
            <span class="resume-compare-label">Periode Pembanding:</span>
            <select id="resCompPreset" class="ctrl-select" aria-label="Preset Pembanding">
              <option value="prev">Periode Sebelumnya</option>
              <option value="week_ago">Minggu Lalu (-7 Hari)</option>
              <option value="month_ago">Bulan Lalu (-1 Bulan)</option>
              <option value="custom">Rentang Custom</option>
            </select>
            <div class="resume-date-group">
              <input type="date" id="resCompStart" class="ctrl-date" value="${state.compareStart}" aria-label="Tanggal Mulai Pembanding">
              <span style="font-size:12px;color:#64748b;">s/d</span>
              <input type="date" id="resCompEnd" class="ctrl-date" value="${state.compareEnd}" aria-label="Tanggal Akhir Pembanding">
            </div>
            <span class="resume-compare-span" id="resCompSpanLabel"></span>
          </div>
          <button type="button" class="btn btn-xs" id="resBtnCompareClose">Tutup Pembanding</button>
        </section>

        <div class="resume-body custom-scroll">
          <div class="resume-inner">
            <div class="resume-period-headline">
              <div>
                <h2 class="resume-title" id="resPeriodHeading">Ringkasan Harian</h2>
                <div class="resume-meta-line" id="resPeriodMeta">Memuat data...</div>
              </div>
              <div class="segmented" id="resSubTabSeg" role="tablist">
                <button type="button" class="seg-btn active" data-subtab="summary">Ringkasan &amp; Rekap</button>
                <button type="button" class="seg-btn" data-subtab="absences">Daftar Ketidakhadiran <span class="mono" id="resAbsCountBadge" style="margin-left:4px;opacity:0.8;">0</span></button>
                <button type="button" class="seg-btn" data-subtab="achievements">Detail Achievements</button>
              </div>
            </div>

            <div class="resume-stream-bar hidden" id="resStreamBar" role="status" aria-live="polite">
              <div class="resume-stream-head">
                <span id="resStreamText">Memuat data bertahap...</span>
                <span class="resume-stream-pct mono" id="resStreamPct">0%</span>
              </div>
              <div class="resume-stream-track">
                <div class="resume-stream-fill" id="resStreamFill"></div>
              </div>
            </div>

            <section class="resume-kpi-grid" id="resKpiGrid"></section>
            <section class="resume-status-strip" id="resStatusStrip"></section>

            <!-- SUB-VIEW 1: RINGKASAN & REKAP -->
            <div id="resViewSummary" class="resume-section-stack">
              <section class="dist-card" id="resRechartsCard">
                <div id="resRechartsMount" style="min-height:310px;"></div>
              </section>

              <section class="dist-card">
                <div class="dist-card-header">
                  <div>
                    <h3 class="dist-card-title" id="resGroupTableTitle">Rekapitulasi Absensi &amp; Achievements</h3>
                    <p class="dist-card-sub">Perbandingan kehadiran dan hasil produksi pada periode terpilih.</p>
                  </div>
                </div>
                <div class="dist-table-scroll custom-scroll">
                  <table class="chrono-table">
                    <thead>
                      <tr>
                        <th id="resGroupColHead">Line Produksi</th>
                        <th class="text-right">Jumlah MP</th>
                        <th class="text-right">Hadir</th>
                        <th class="text-right">Tidak Hadir</th>
                        <th class="text-right">Kehadiran %</th>
                        <th class="text-right">Output (Pcs)</th>
                        <th class="text-right">WOS</th>
                        <th class="text-right">Downtime (Mnt)</th>
                      </tr>
                    </thead>
                    <tbody id="resGroupTableBody"></tbody>
                  </table>
                </div>
              </section>

              <div class="resume-two-col">
                <section class="dist-card">
                  <div class="dist-card-header">
                    <div>
                      <h3 class="dist-card-title">Ringkasan Per Shift</h3>
                      <p class="dist-card-sub">Kehadiran dan output berdasarkan kelompok shift.</p>
                    </div>
                  </div>
                  <div class="dist-table-scroll custom-scroll">
                    <table class="chrono-table">
                      <thead>
                        <tr>
                          <th>Shift</th>
                          <th class="text-right">MP</th>
                          <th class="text-right">Hadir</th>
                          <th class="text-right">Absen</th>
                          <th class="text-right">Hadir %</th>
                          <th class="text-right">Output</th>
                        </tr>
                      </thead>
                      <tbody id="resShiftTableBody"></tbody>
                    </table>
                  </div>
                </section>

                <section class="dist-card">
                  <div class="dist-card-header">
                    <div>
                      <h3 class="dist-card-title">Tren Harian Periode</h3>
                      <p class="dist-card-sub">Perkembangan kehadiran dan produksi per tanggal.</p>
                    </div>
                  </div>
                  <div class="dist-table-scroll custom-scroll" style="max-height:280px;">
                    <table class="chrono-table">
                      <thead>
                        <tr>
                          <th>Tanggal</th>
                          <th class="text-right">Hadir</th>
                          <th class="text-right">Absen</th>
                          <th class="text-right">Output</th>
                          <th class="text-right">DT (Mnt)</th>
                        </tr>
                      </thead>
                      <tbody id="resDailyTrendBody"></tbody>
                    </table>
                  </div>
                </section>
              </div>
            </div>

            <!-- SUB-VIEW 2: DAFTAR KETIDAKHADIRAN MP -->
            <div id="resViewAbsences" class="resume-section-stack hidden">
              <section class="dist-card">
                <div class="dist-card-header">
                  <div>
                    <h3 class="dist-card-title">Daftar Ketidakhadiran Manpower</h3>
                    <p class="dist-card-sub">Mencakup seluruh catatan Sakit (S), Izin (I), Alpha (A), GH, dan Cuti (C).</p>
                  </div>
                  <div class="search-box" style="min-width:220px;">
                    ${C.ICONS.search}
                    <input type="text" id="resAbsSearch" class="ctrl-input" placeholder="Cari nama / NIK / status...">
                  </div>
                </div>
                <div class="dist-table-scroll custom-scroll" style="max-height:480px;">
                  <table class="chrono-table">
                    <thead>
                      <tr>
                        <th style="width:48px;">No</th>
                        <th>Tanggal</th>
                        <th>NIK</th>
                        <th>Nama Manpower</th>
                        <th>Line</th>
                        <th>Section</th>
                        <th>Shift</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody id="resAbsTableBody"></tbody>
                  </table>
                </div>
              </section>
            </div>

            <!-- SUB-VIEW 3: DETAIL ACHIEVEMENTS -->
            <div id="resViewAchievements" class="resume-section-stack hidden">
              <section class="dist-card">
                <div class="dist-card-header">
                  <div>
                    <h3 class="dist-card-title">Detail Catatan Achievements Produksi</h3>
                    <p class="dist-card-sub">Menampilkan seluruh capaian Output, WOS, dan Downtime (Wire Collect khusus Output per Shift A &amp; Shift B).</p>
                  </div>
                  <div style="font-size:12px;color:#475569;" id="resAchCountLabel">0 catatan</div>
                </div>
                <div class="dist-table-scroll custom-scroll" style="max-height:480px;">
                  <table class="chrono-table">
                    <thead>
                      <tr>
                        <th style="width:48px;">No</th>
                        <th>Tanggal</th>
                        <th>Line</th>
                        <th>Nama / Unit Shift</th>
                        <th>Section</th>
                        <th>Shift</th>
                        <th class="text-right">Output</th>
                        <th class="text-right">WOS</th>
                        <th class="text-right">Downtime</th>
                      </tr>
                    </thead>
                    <tbody id="resAchTableBody"></tbody>
                  </table>
                </div>
              </section>
            </div>
          </div>
        </div>
      </div>
    `;

    const q = (sel) => rootEl.querySelector(sel);

    function syncPeriodControls() {
      q('#resCtrlDaily').classList.toggle('hidden', state.mode !== 'daily');
      q('#resCtrlWeekly').classList.toggle('hidden', state.mode !== 'weekly');
      q('#resCtrlMonthly').classList.toggle('hidden', state.mode !== 'monthly');
      rootEl.querySelectorAll('#resModeSeg .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.mode === state.mode);
      });
      const cmpBtn = q('#resBtnCompare');
      const cmpBar = q('#resCompareBar');
      if (cmpBtn) {
        cmpBtn.classList.toggle('is-active', Boolean(state.compareEnabled));
        cmpBtn.setAttribute('aria-pressed', state.compareEnabled ? 'true' : 'false');
      }
      if (cmpBar) {
        cmpBar.classList.toggle('hidden', !state.compareEnabled);
      }
      if (state.compareEnabled && state.comparePreset !== 'custom') {
        const autoRange = computeCompareRangeFromPrimary(state.mode, state, state.comparePreset);
        state.compareStart = autoRange.startIso;
        state.compareEnd = autoRange.endIso;
        const sEl = q('#resCompStart');
        const eEl = q('#resCompEnd');
        if (sEl) sEl.value = state.compareStart;
        if (eEl) eEl.value = state.compareEnd;
      }
      const presetEl = q('#resCompPreset');
      if (presetEl) presetEl.value = state.comparePreset;
    }

    function syncSubTabs() {
      q('#resViewSummary').classList.toggle('hidden', state.subTab !== 'summary');
      q('#resViewAbsences').classList.toggle('hidden', state.subTab !== 'absences');
      q('#resViewAchievements').classList.toggle('hidden', state.subTab !== 'achievements');
      rootEl.querySelectorAll('#resSubTabSeg .seg-btn').forEach(btn => {
        btn.classList.toggle('active', btn.dataset.subtab === state.subTab);
      });
      if (state.subTab === 'summary' && currentReport && window.ResumeRecharts && typeof window.ResumeRecharts.renderTrendChart === 'function') {
        window.ResumeRecharts.renderTrendChart(q('#resRechartsMount'), currentReport);
      } else if (state.subTab === 'absences' && absTableDirty) {
        renderAbsencesTable();
      } else if (state.subTab === 'achievements' && achTableDirty) {
        renderAchievementsTable();
      }
    }

    function renderAbsencesTable() {
      if (!currentReport) return;
      absTableDirty = false;
      const term = (state.absSearch || '').trim().toLowerCase();
      const rows = term
        ? currentReport.absences.filter(a => `${a.name} ${a.nik} ${a.line} ${a.section} ${a.status} ${a.statusLabel} ${a.dateLabel}`.toLowerCase().includes(term))
        : currentReport.absences;
      const tbody = q('#resAbsTableBody');
      if (rows.length === 0) {
        tbody.innerHTML = `<tr><td colspan="8" style="text-align:center;padding:30px;color:#15803d;font-weight:500;">${currentReport.absences.length === 0 ? 'Nihil — Tidak ada ketidakhadiran MP pada periode ini.' : 'Tidak ada data yang cocok dengan pencarian.'}</td></tr>`;
        return;
      }
      const visible = rows.slice(0, absVisibleLimit);
      const remaining = rows.length - visible.length;
      tbody.innerHTML = visible.map((a, idx) => {
        const stInfo = STATUS_META[a.status] || { cls: 'st-A', label: a.status };
        return `
          <tr>
            <td class="mono" style="color:#64748b;">${idx + 1}</td>
            <td class="mono">${C.escapeHtml(a.dateLabel)}</td>
            <td class="mono" style="font-weight:600;">${C.escapeHtml(a.nik)}</td>
            <td style="font-weight:600;color:#0f172a;">${C.escapeHtml(a.name)}</td>
            <td>${C.escapeHtml(a.line)}</td>
            <td style="color:#475569;">${C.escapeHtml(a.section)}</td>
            <td>${C.escapeHtml(a.shift)}</td>
            <td><span class="resume-st-tag ${stInfo.cls}">${C.escapeHtml(a.status)} · ${C.escapeHtml(stInfo.label)}</span></td>
          </tr>
        `;
      }).join('') + (remaining > 0 ? `
        <tr class="resume-load-more-row">
          <td colspan="8">
            <button type="button" class="btn btn-xs" id="resBtnMoreAbs">Tampilkan ${Math.min(150, remaining)} baris berikutnya (tersisa ${remaining.toLocaleString('id-ID')} catatan)</button>
          </td>
        </tr>
      ` : '');

      const moreBtn = q('#resBtnMoreAbs');
      if (moreBtn) {
        moreBtn.addEventListener('click', () => {
          absVisibleLimit += 150;
          renderAbsencesTable();
        });
      }
    }

    function renderAchievementsTable() {
      if (!currentReport) return;
      achTableDirty = false;
      const list = currentReport.achievementDetail || [];
      q('#resAchCountLabel').textContent = `${list.length.toLocaleString('id-ID')} catatan`;
      const tbody = q('#resAchTableBody');
      if (list.length === 0) {
        tbody.innerHTML = `<tr><td colspan="9" style="text-align:center;padding:30px;color:#64748b;">Belum ada catatan achievement pada periode ini.</td></tr>`;
        return;
      }
      const visible = list.slice(0, achVisibleLimit);
      const remaining = list.length - visible.length;
      tbody.innerHTML = visible.map((item, idx) => `
        <tr>
          <td class="mono" style="color:#64748b;">${idx + 1}</td>
          <td class="mono">${C.escapeHtml(item.dateLabel)}</td>
          <td style="font-weight:600;">${C.escapeHtml(item.line)}</td>
          <td style="font-weight:600;color:#0f172a;">${C.escapeHtml(item.name)}</td>
          <td style="color:#475569;">${C.escapeHtml(item.section)}</td>
          <td>${C.escapeHtml(item.shift)}</td>
          <td class="text-right mono" style="font-weight:700;color:#1d4ed8;">${item.output.toLocaleString('id-ID')}</td>
          <td class="text-right mono" style="color:#4338ca;">${item.outputOnly ? '-' : item.wos.toLocaleString('id-ID')}</td>
          <td class="text-right mono" style="color:${!item.outputOnly && item.downtime > 0 ? '#dc2626' : '#64748b'};">${item.outputOnly ? '-' : item.downtime.toLocaleString('id-ID')}</td>
        </tr>
      `).join('') + (remaining > 0 ? `
        <tr class="resume-load-more-row">
          <td colspan="9">
            <button type="button" class="btn btn-xs" id="resBtnMoreAch">Tampilkan ${Math.min(150, remaining)} baris berikutnya (tersisa ${remaining.toLocaleString('id-ID')} catatan)</button>
          </td>
        </tr>
      ` : '');

      const moreBtn = q('#resBtnMoreAch');
      if (moreBtn) {
        moreBtn.addEventListener('click', () => {
          achVisibleLimit += 150;
          renderAchievementsTable();
        });
      }
    }

    function renderKpiDelta(delta, refLabel) {
      if (!delta) return '';
      return `
        <div class="kpi-delta is-${delta.tone}">
          <span class="kpi-delta-pct">${C.escapeHtml(delta.arrow)} ${C.escapeHtml(delta.label)}</span>
          <span class="kpi-delta-ref">vs ${C.escapeHtml(refLabel)}</span>
        </div>
      `;
    }

    function renderInlineDelta(delta) {
      if (!delta) return '';
      const cls = delta.tone === 'positive' ? 'is-pos' : (delta.tone === 'negative' ? 'is-neg' : 'is-neu');
      return `<span class="delta-inline ${cls}">${C.escapeHtml(delta.arrow)} ${C.escapeHtml(delta.label)}</span>`;
    }

    function updateStreamBar(visible, text, pct) {
      const bar = q('#resStreamBar');
      if (!bar) return;
      bar.classList.toggle('hidden', !visible);
      if (visible) {
        const clamped = Math.max(0, Math.min(100, Math.round(pct || 0)));
        const txtEl = q('#resStreamText');
        const pctEl = q('#resStreamPct');
        const fillEl = q('#resStreamFill');
        if (txtEl) txtEl.textContent = text;
        if (pctEl) pctEl.textContent = `${clamped}%`;
        if (fillEl) fillEl.style.width = `${clamped}%`;
      }
    }

    function paintReportSnapshot(r, options) {
      const paintOpts = options || {};
      const shouldRenderChart = paintOpts.renderChart !== false;
      const isFinal = Boolean(paintOpts.isFinal);

      const k = r.kpi;
      const st = r.statusTotals;
      const cmp = r.comparison || null;

      const spanEl = q('#resCompSpanLabel');
      if (spanEl) {
        spanEl.textContent = cmp ? `(${cmp.datesCount} hari)` : '';
      }

      q('#resPeriodHeading').textContent = `Resume ${r.meta.periodModeLabel} — ${r.meta.periodLabel}`;
      if (r._streaming) {
        q('#resPeriodMeta').textContent = `${r.meta.lineLabel} · ${r.meta.shiftLabel} · Memuat ${r._loadedDays} / ${r._totalDays} hari...`;
      } else {
        q('#resPeriodMeta').textContent = cmp
          ? `${r.meta.lineLabel} · ${r.meta.shiftLabel} · ${r.dates.length} hari · Pembanding: ${cmp.periodLabel} (${cmp.datesCount} hari)`
          : `${r.meta.lineLabel} · ${r.meta.shiftLabel} · ${r.dates.length} hari tercakup`;
      }
      q('#resAbsCountBadge').textContent = String(r.absences.length);

      const attColor = k.attendanceRate >= 95 ? '#15803d' : (k.attendanceRate >= 85 ? '#b45309' : '#b91c1c');
      q('#resKpiGrid').innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Total MP Aktif</div>
          <div class="kpi-value mono">${k.totalMp.toLocaleString('id-ID')}</div>
          <div class="kpi-sub">${C.escapeHtml(r.meta.lineLabel)}</div>
          ${cmp ? renderKpiDelta(cmp.deltas.totalMp, cmp.kpi.totalMp.toLocaleString('id-ID')) : ''}
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Tingkat Kehadiran</div>
          <div class="kpi-value mono" style="color:${attColor};">${k.attendanceRate.toFixed(1)}%</div>
          <div class="kpi-sub">${k.totalHadir.toLocaleString('id-ID')} hadir tercatat</div>
          ${cmp ? renderKpiDelta(cmp.deltas.attendanceRate, `${cmp.kpi.attendanceRate.toFixed(1)}%`) : ''}
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Ketidakhadiran</div>
          <div class="kpi-value mono" style="color:${k.totalAbsent > 0 ? '#dc2626' : '#0f172a'};">${k.totalAbsent.toLocaleString('id-ID')}</div>
          <div class="kpi-sub">S:${st.S} · I:${st.I} · A:${st.A} · GH:${st.GH} · C:${st.C}</div>
          ${cmp ? renderKpiDelta(cmp.deltas.totalAbsent, cmp.kpi.totalAbsent.toLocaleString('id-ID')) : ''}
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Output</div>
          <div class="kpi-value mono" style="color:#1d4ed8;">${k.totalOutput.toLocaleString('id-ID')}</div>
          <div class="kpi-sub">Pcs / Unit tercapai</div>
          ${cmp ? renderKpiDelta(cmp.deltas.totalOutput, cmp.kpi.totalOutput.toLocaleString('id-ID')) : ''}
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total WOS</div>
          <div class="kpi-value mono" style="color:#4338ca;">${k.totalWos.toLocaleString('id-ID')}</div>
          <div class="kpi-sub">Akumulasi WOS</div>
          ${cmp ? renderKpiDelta(cmp.deltas.totalWos, cmp.kpi.totalWos.toLocaleString('id-ID')) : ''}
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Downtime</div>
          <div class="kpi-value mono" style="color:${k.totalDowntime > 0 ? '#b45309' : '#64748b'};">${k.totalDowntime.toLocaleString('id-ID')}</div>
          <div class="kpi-sub">Menit gangguan</div>
          ${cmp ? renderKpiDelta(cmp.deltas.totalDowntime, `${cmp.kpi.totalDowntime.toLocaleString('id-ID')} mnt`) : ''}
        </div>
      `;

      q('#resStatusStrip').innerHTML = `
        <div class="resume-tally-item"><span>Hadir (H)</span><strong class="mono" style="color:#15803d;">${st.H}</strong></div>
        <div class="resume-tally-item"><span>Sakit (S)</span><strong class="mono" style="color:#b45309;">${st.S}</strong></div>
        <div class="resume-tally-item"><span>Izin (I)</span><strong class="mono" style="color:#1d4ed8;">${st.I}</strong></div>
        <div class="resume-tally-item"><span>Alpha (A)</span><strong class="mono" style="color:#dc2626;">${st.A}</strong></div>
        <div class="resume-tally-item"><span>GH</span><strong class="mono" style="color:#dc2626;">${st.GH}</strong></div>
        <div class="resume-tally-item"><span>Cuti (C)</span><strong class="mono" style="color:#7c3aed;">${st.C}</strong></div>
        <div class="resume-tally-item"><span>Libur / OFF</span><strong class="mono" style="color:#475569;">${st.LIBUR}</strong></div>
        <div class="resume-tally-item"><span>Belum Absen</span><strong class="mono" style="color:#94a3b8;">${st.UNMARKED}</strong></div>
      `;

      q('#resGroupTableTitle').textContent = r.meta.isSingleLine
        ? `Rekapitulasi Per Section / Unit — ${r.meta.lineLabel}`
        : 'Rekapitulasi Per Line Produksi (8 Line)';
      q('#resGroupColHead').textContent = r.meta.isSingleLine ? 'Section / Unit' : 'Line Produksi';

      q('#resGroupTableBody').innerHTML = r.lineSummary.map(row => {
        const pctColor = row.attRate >= 95 ? '#15803d' : (row.attRate >= 85 ? '#b45309' : '#dc2626');
        const prevRow = cmp ? (cmp.byLine[row.name] || null) : null;
        const attDelta = prevRow ? calcMetricDelta(row.attRate, prevRow.attRate, { isRate: true, higherIsBetter: true }) : null;
        const outDelta = prevRow ? calcMetricDelta(row.output, prevRow.output, { higherIsBetter: true }) : null;

        return `
          <tr>
            <td style="font-weight:700;color:#0f172a;">
              ${C.escapeHtml(row.name)}
              ${row.outputOnly ? '<span style="font-size:11px;font-weight:500;color:#64748b;margin-left:6px;">· Output Only</span>' : ''}
            </td>
            <td class="text-right mono">${row.mpCount}</td>
            <td class="text-right mono" style="color:#15803d;font-weight:600;">${row.hadir}</td>
            <td class="text-right mono" style="color:${row.absent > 0 ? '#dc2626' : '#64748b'};font-weight:${row.absent > 0 ? '700' : '500'};">${row.absent}</td>
            <td class="text-right mono" style="font-weight:700;color:${pctColor};">
              ${row.attRate.toFixed(1)}%
              ${attDelta ? renderInlineDelta(attDelta) : ''}
            </td>
            <td class="text-right mono" style="font-weight:700;color:#1d4ed8;">
              ${row.output.toLocaleString('id-ID')}
              ${outDelta ? renderInlineDelta(outDelta) : ''}
            </td>
            <td class="text-right mono" style="color:#4338ca;">${row.outputOnly ? '-' : row.wos.toLocaleString('id-ID')}</td>
            <td class="text-right mono" style="color:${!row.outputOnly && row.downtime > 0 ? '#dc2626' : '#64748b'};">${row.outputOnly ? '-' : row.downtime.toLocaleString('id-ID')}</td>
          </tr>
        `;
      }).join('') || `<tr><td colspan="8" style="text-align:center;padding:24px;color:#64748b;">Belum ada data pada periode ini.</td></tr>`;

      q('#resShiftTableBody').innerHTML = r.shiftSummary.map(sh => {
        const prevSh = cmp ? (cmp.byShift[sh.shift] || null) : null;
        const attDelta = prevSh ? calcMetricDelta(sh.attRate, prevSh.attRate, { isRate: true, higherIsBetter: true }) : null;
        const outDelta = prevSh ? calcMetricDelta(sh.output, prevSh.output, { higherIsBetter: true }) : null;
        return `
          <tr>
            <td style="font-weight:600;color:#0f172a;">${C.escapeHtml(sh.shift)}</td>
            <td class="text-right mono">${sh.mpCount}</td>
            <td class="text-right mono" style="color:#15803d;">${sh.hadir}</td>
            <td class="text-right mono" style="color:${sh.absent > 0 ? '#dc2626' : '#64748b'};">${sh.absent}</td>
            <td class="text-right mono" style="font-weight:700;">
              ${sh.attRate.toFixed(1)}%
              ${attDelta ? renderInlineDelta(attDelta) : ''}
            </td>
            <td class="text-right mono" style="font-weight:700;color:#1d4ed8;">
              ${sh.output.toLocaleString('id-ID')}
              ${outDelta ? renderInlineDelta(outDelta) : ''}
            </td>
          </tr>
        `;
      }).join('') || `<tr><td colspan="6" style="text-align:center;padding:20px;color:#64748b;">Belum ada data shift.</td></tr>`;

      q('#resDailyTrendBody').innerHTML = r.dailyTrend.map(d => `
        <tr>
          <td class="mono" style="font-weight:600;color:#334155;">${C.escapeHtml(d.label)}</td>
          <td class="text-right mono" style="color:#15803d;">${d.hadir}</td>
          <td class="text-right mono" style="color:${d.absent > 0 ? '#dc2626' : '#64748b'};">${d.absent}</td>
          <td class="text-right mono" style="font-weight:600;color:#1d4ed8;">${d.output.toLocaleString('id-ID')}</td>
          <td class="text-right mono" style="color:${d.downtime > 0 ? '#b45309' : '#64748b'};">${d.downtime.toLocaleString('id-ID')}</td>
        </tr>
      `).join('');

      if (isFinal || state.subTab === 'absences') {
        renderAbsencesTable();
      } else {
        absTableDirty = true;
      }

      if (isFinal || state.subTab === 'achievements') {
        renderAchievementsTable();
      } else {
        q('#resAchCountLabel').textContent = `${(r.achievementDetail || []).length.toLocaleString('id-ID')} catatan`;
        achTableDirty = true;
      }

      if (shouldRenderChart && state.subTab === 'summary') {
        const chartMount = q('#resRechartsMount');
        if (chartMount && window.ResumeRecharts && typeof window.ResumeRecharts.renderTrendChart === 'function') {
          window.ResumeRecharts.renderTrendChart(chartMount, r);
        }
      }
    }

    function attachComparisonToReport(primaryReport, compRaw) {
      const byLine = {};
      compRaw.lineSummary.forEach(item => { byLine[item.name] = item; });
      const byShift = {};
      compRaw.shiftSummary.forEach(item => { byShift[item.shift] = item; });

      primaryReport.comparison = {
        periodLabel: compRaw.meta.periodLabel,
        startIso: compRaw.meta.startIso,
        endIso: compRaw.meta.endIso,
        datesCount: compRaw.dates.length,
        kpi: compRaw.kpi,
        deltas: {
          totalMp: calcMetricDelta(primaryReport.kpi.totalMp, compRaw.kpi.totalMp, { higherIsBetter: 'neutral' }),
          attendanceRate: calcMetricDelta(primaryReport.kpi.attendanceRate, compRaw.kpi.attendanceRate, { isRate: true, higherIsBetter: true }),
          totalAbsent: calcMetricDelta(primaryReport.kpi.totalAbsent, compRaw.kpi.totalAbsent, { higherIsBetter: false }),
          totalOutput: calcMetricDelta(primaryReport.kpi.totalOutput, compRaw.kpi.totalOutput, { higherIsBetter: true }),
          totalWos: calcMetricDelta(primaryReport.kpi.totalWos, compRaw.kpi.totalWos, { higherIsBetter: true }),
          totalDowntime: calcMetricDelta(primaryReport.kpi.totalDowntime, compRaw.kpi.totalDowntime, { higherIsBetter: false })
        },
        byLine,
        byShift,
        dailyTrend: compRaw.dailyTrend
      };
    }

    function streamSessionAsync(session, token, opts) {
      const daysPerChunk = opts.daysPerChunk || 2;
      const frameBudgetMs = opts.frameBudgetMs || 10;

      return new Promise((resolve) => {
        let dayIdx = 0;

        function step() {
          if (token !== activeRenderToken) {
            resolve(null);
            return;
          }

          const t0 = (typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now();
          let processedInChunk = 0;

          while (dayIdx < session.totalDays && processedInChunk < daysPerChunk) {
            session.processDay(dayIdx);
            dayIdx++;
            processedInChunk++;
            const elapsed = ((typeof performance !== 'undefined' && performance.now) ? performance.now() : Date.now()) - t0;
            if (elapsed >= frameBudgetMs && processedInChunk >= 1) break;
          }

          const isDone = dayIdx >= session.totalDays;
          if (typeof opts.onProgress === 'function') {
            opts.onProgress(dayIdx, session.totalDays, isDone);
          }

          if (isDone) {
            resolve(session.buildReport(true));
          } else {
            scheduleClientTick(step);
          }
        }

        scheduleClientTick(step);
      });
    }

    function renderReport() {
      const token = ++activeRenderToken;
      absVisibleLimit = 150;
      achVisibleLimit = 150;

      const snapshotState = { ...state };
      const hasCompare = Boolean(snapshotState.compareEnabled && snapshotState.compareStart && snapshotState.compareEnd);
      const primarySession = createResumeStreamSession(snapshotState);
      const totalPrimary = primarySession.totalDays;

      // Fast path for single-day without multi-day comparison
      if (totalPrimary <= 1 && !hasCompare) {
        for (let i = 0; i < totalPrimary; i++) primarySession.processDay(i);
        currentReport = primarySession.buildReport(true);
        currentReport.comparison = null;
        updateStreamBar(false);
        paintReportSnapshot(currentReport, { renderChart: true, isFinal: true });
        activeRenderPromise = Promise.resolve(currentReport);
        return activeRenderPromise;
      }

      const compSession = hasCompare
        ? createResumeStreamSession({
            ...snapshotState,
            customRange: { startIso: snapshotState.compareStart, endIso: snapshotState.compareEnd }
          })
        : null;
      const totalSteps = totalPrimary + (compSession ? compSession.totalDays : 0);

      updateStreamBar(true, `Menyiapkan data ${snapshotState.mode === 'monthly' ? 'Bulanan' : 'periode'} (0 / ${totalPrimary} hari)...`, 2);

      let lastChartPaintedAtDay = 0;
      const chartStride = totalPrimary >= 20 ? 5 : 3;

      activeRenderPromise = (async () => {
        const primaryDone = await streamSessionAsync(primarySession, token, {
          daysPerChunk: totalPrimary >= 20 ? 2 : 3,
          frameBudgetMs: 10,
          onProgress: (loaded, total, isDone) => {
            if (token !== activeRenderToken) return;
            const lastDate = primarySession.dates[Math.max(0, loaded - 1)];
            const pct = (loaded / Math.max(1, totalSteps)) * 100;
            const dateNote = lastDate ? ` · s/d ${lastDate.shortLabel}` : '';
            updateStreamBar(
              true,
              `Memuat data bertahap: ${loaded} / ${total} hari${dateNote}`,
              pct
            );

            const snap = primarySession.buildReport(isDone && !hasCompare);
            snap.comparison = null;
            currentReport = snap;

            const shouldPaintChart = isDone || (loaded - lastChartPaintedAtDay >= chartStride) || loaded <= 2;
            if (shouldPaintChart) lastChartPaintedAtDay = loaded;

            paintReportSnapshot(snap, {
              renderChart: shouldPaintChart,
              isFinal: isDone && !hasCompare
            });
          }
        });

        if (!primaryDone || token !== activeRenderToken) return null;

        if (compSession) {
          const compDone = await streamSessionAsync(compSession, token, {
            daysPerChunk: compSession.totalDays >= 20 ? 3 : 4,
            frameBudgetMs: 10,
            onProgress: (loaded, total) => {
              if (token !== activeRenderToken) return;
              const pct = ((totalPrimary + loaded) / Math.max(1, totalSteps)) * 100;
              updateStreamBar(
                true,
                `Memuat periode pembanding: ${loaded} / ${total} hari...`,
                pct
              );
            }
          });

          if (!compDone || token !== activeRenderToken) return null;
          attachComparisonToReport(primaryDone, compDone);
          primaryDone._streaming = false;
          currentReport = primaryDone;
          paintReportSnapshot(primaryDone, { renderChart: true, isFinal: true });
        } else {
          primaryDone.comparison = null;
          primaryDone._streaming = false;
          currentReport = primaryDone;
        }

        if (token === activeRenderToken) {
          updateStreamBar(false);
        }
        return currentReport;
      })();

      return activeRenderPromise;
    }

    // Bind Controls
    rootEl.querySelectorAll('#resModeSeg .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.mode = btn.dataset.mode;
        syncPeriodControls();
        renderReport();
      });
    });

    rootEl.querySelectorAll('#resSubTabSeg .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        state.subTab = btn.dataset.subtab;
        syncSubTabs();
      });
    });

    q('#resDailyDate').addEventListener('change', (e) => { state.dailyDate = e.target.value; syncPeriodControls(); renderReport(); });
    q('#resQuickToday').addEventListener('click', () => {
      state.dailyDate = toIso(new Date());
      q('#resDailyDate').value = state.dailyDate;
      syncPeriodControls();
      renderReport();
    });
    q('#resQuickYesterday').addEventListener('click', () => {
      const y = new Date(); y.setDate(y.getDate() - 1);
      state.dailyDate = toIso(y);
      q('#resDailyDate').value = state.dailyDate;
      syncPeriodControls();
      renderReport();
    });

    q('#resWeekStart').addEventListener('change', (e) => { state.weekStart = e.target.value; syncPeriodControls(); renderReport(); });
    q('#resWeekEnd').addEventListener('change', (e) => { state.weekEnd = e.target.value; syncPeriodControls(); renderReport(); });
    q('#resQuick7Days').addEventListener('click', () => {
      const e = new Date();
      const s = new Date(e); s.setDate(e.getDate() - 6);
      state.weekStart = toIso(s);
      state.weekEnd = toIso(e);
      q('#resWeekStart').value = state.weekStart;
      q('#resWeekEnd').value = state.weekEnd;
      syncPeriodControls();
      renderReport();
    });
    q('#resQuickThisWeek').addEventListener('click', () => {
      const now = new Date();
      const day = now.getDay();
      const diffMon = day === 0 ? -6 : 1 - day;
      const mon = new Date(now); mon.setDate(now.getDate() + diffMon);
      const sun = new Date(mon); sun.setDate(mon.getDate() + 6);
      state.weekStart = toIso(mon);
      state.weekEnd = toIso(sun);
      q('#resWeekStart').value = state.weekStart;
      q('#resWeekEnd').value = state.weekEnd;
      syncPeriodControls();
      renderReport();
    });

    q('#resMonthVal').addEventListener('change', (e) => { state.monthVal = e.target.value; syncPeriodControls(); renderReport(); });

    const lineSel = q('#resLineSelect');
    if (lineSel) {
      lineSel.addEventListener('change', (e) => { state.line = e.target.value; renderReport(); });
    }
    q('#resShiftSelect').addEventListener('change', (e) => { state.shift = e.target.value; renderReport(); });
    q('#resAbsSearch').addEventListener('input', (e) => {
      state.absSearch = e.target.value;
      absVisibleLimit = 150;
      renderAbsencesTable();
    });

    q('#resBtnCompare').addEventListener('click', () => {
      state.compareEnabled = !state.compareEnabled;
      syncPeriodControls();
      renderReport();
    });
    q('#resBtnCompareClose').addEventListener('click', () => {
      state.compareEnabled = false;
      syncPeriodControls();
      renderReport();
    });
    q('#resCompPreset').addEventListener('change', (e) => {
      state.comparePreset = e.target.value || 'prev';
      syncPeriodControls();
      renderReport();
    });
    q('#resCompStart').addEventListener('change', (e) => {
      state.compareStart = e.target.value;
      state.comparePreset = 'custom';
      q('#resCompPreset').value = 'custom';
      renderReport();
    });
    q('#resCompEnd').addEventListener('change', (e) => {
      state.compareEnd = e.target.value;
      state.comparePreset = 'custom';
      q('#resCompPreset').value = 'custom';
      renderReport();
    });

    q('#resBtnPdf').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      await activeRenderPromise;
      if (currentReport) exportResumePdf(currentReport, btn);
    });
    q('#resBtnExcel').addEventListener('click', async (e) => {
      const btn = e.currentTarget;
      await activeRenderPromise;
      if (currentReport) exportResumeExcel(currentReport, btn);
    });

    const closeBtn = q('#resBtnCloseModal');
    if (closeBtn && typeof opts.onClose === 'function') {
      closeBtn.addEventListener('click', () => {
        activeRenderToken++;
        const chartMount = q('#resRechartsMount');
        if (chartMount && window.ResumeRecharts && typeof window.ResumeRecharts.unmountTrendChart === 'function') {
          window.ResumeRecharts.unmountTrendChart(chartMount);
        }
        opts.onClose();
      });
    }

    syncPeriodControls();
    syncSubTabs();
    renderReport();

    return {
      refresh: renderReport,
      cancel: () => { activeRenderToken++; }
    };
  }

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
          const prevChart = backdrop.querySelector('#resRechartsMount');
          if (prevChart && window.ResumeRecharts && typeof window.ResumeRecharts.unmountTrendChart === 'function') {
            window.ResumeRecharts.unmountTrendChart(prevChart);
          }
          backdrop.classList.add('hidden');
        }
      });
    }
    if (activeModalHandle && typeof activeModalHandle.cancel === 'function') {
      activeModalHandle.cancel();
      activeModalHandle = null;
    }
    const existingChart = backdrop.querySelector('#resRechartsMount');
    if (existingChart && window.ResumeRecharts && typeof window.ResumeRecharts.unmountTrendChart === 'function') {
      window.ResumeRecharts.unmountTrendChart(existingChart);
    }
    backdrop.classList.remove('hidden');
    const host = document.getElementById('resumeReportModalHost');
    activeModalHandle = createResumeWorkspace(host, {
      isModal: true,
      lockedLine: options?.line || null,
      onClose: () => {
        if (activeModalHandle && typeof activeModalHandle.cancel === 'function') {
          activeModalHandle.cancel();
          activeModalHandle = null;
        }
        backdrop.classList.add('hidden');
      }
    });
  }

  window.ResumeReportModule = {
    openModal,
    mountPage: (el, opts) => createResumeWorkspace(el, opts),
    computeResumeReport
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
      C.mountSyncBanner('', () => {
        if (pageHandle && typeof pageHandle.refresh === 'function') {
          pageHandle.refresh();
        }
      });
    };
    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot);
    else boot();
  }
})();
