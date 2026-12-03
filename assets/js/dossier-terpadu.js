(function () {
  'use strict';

  const C = window.MonitoringCommon;

  let allMps = [];
  let selectedMpKey = null; // mpId or nik
  let activeSubView = 'chrono'; // 'chrono' | 'abs' | 'ach'
  let chronoSortOrder = 'desc'; // 'desc' | 'asc'
  let chronoStatusFilter = 'ALL'; // 'ALL' | 'H' | 'NON_H' | 'RED' | 'GREEN'

  function getUrlParams() {
    const p = new URLSearchParams(window.location.search);
    return {
      line: p.get('line') ? C.canonicalLineName(p.get('line')) : 'ALL',
      nik: p.get('nik') || ''
    };
  }

  const syncedLineMonths = new Set();
  const inFlightLineMonths = new Map();
  const discoveredLineMonths = new Map(); // canonLine -> { year, month }
  let isSyncingData = false;

  /* ================= CONSOLE DIAGNOSTIC TRACER ================= */
  const TRACER = {
    enabled: true,
    history: [],
    record(entry) {
      this.history.push(entry);
      if (this.history.length > 120) this.history.shift();
    },
    normalizeNikLoose(nik) {
      return C.normalizeNikKey ? C.normalizeNikKey(nik) : String(nik || '').trim().replace(/^0+/, '');
    },
    traceMasterInventory(mps) {
      if (!this.enabled) return;
      const byLine = {};
      const nikCounts = new Map();
      (mps || []).forEach(m => {
        const l = C.resolveMpCanonicalLine(m) || m.line || 'UNKNOWN';
        byLine[l] = (byLine[l] || 0) + 1;
        const k = String(m.nik || '').trim();
        nikCounts.set(k, (nikCounts.get(k) || 0) + 1);
      });
      const dupNiks = Array.from(nikCounts.entries()).filter(([, c]) => c > 1).map(([k]) => k);
      const entry = {
        type: 'MASTER_INVENTORY',
        ts: new Date().toISOString(),
        totalMps: (mps || []).length,
        byLine,
        duplicateNiks: dupNiks
      };
      this.record(entry);
      console.groupCollapsed(`[DossierTracer][Master] ${entry.totalMps} MP dimuat (${Object.keys(byLine).length} Line)`);
      console.log('Distribusi per Line:', byLine);
      if (dupNiks.length > 0) {
        console.warn('[DossierTracer][Master] Duplikat NIK terdeteksi:', dupNiks);
      }
      if ((mps || []).length > 0) {
        console.log('Contoh key MP:', mps.slice(0, 3).map(m => ({
          mpId: m.mpId,
          nik: m.nik,
          allNiks: C.getAllNiksForMp(m),
          line: m.line,
          section: m.section
        })));
      }
      console.groupEnd();
    },
    traceHandshake(info) {
      if (!this.enabled) return null;
      const { line, year, month, absParams, achParams, absRes, achRes, absParsed, achParsed, durationMs } = info;
      const absNiks = Object.keys(absParsed.parsed || {});
      const achNikSet = new Set();
      ['OUTPUT', 'WOS', 'DOWNTIME'].forEach(metric => {
        Object.keys((achParsed.parsed && achParsed.parsed[metric]) || {}).forEach(n => achNikSet.add(n));
      });
      const achNiks = Array.from(achNikSet);
      const absSet = new Set(absNiks);

      const lineMps = allMps.filter(m => (C.resolveMpCanonicalLine(m) || m.line) === line);
      const masterLineNiks = new Set();
      const masterLineLoose = new Map();
      const masterAllNiks = new Map(); // nik -> line
      allMps.forEach(m => {
        const mLine = C.resolveMpCanonicalLine(m) || m.line;
        C.getAllNiksForMp(m).forEach(n => {
          masterAllNiks.set(n, mLine);
          if (mLine === line) {
            masterLineNiks.add(n);
            masterLineLoose.set(this.normalizeNikLoose(n), n);
          }
        });
      });

      const matchedBoth = absNiks.filter(n => achNikSet.has(n));
      const absOnly = absNiks.filter(n => !achNikSet.has(n));
      const achOnly = achNiks.filter(n => !absSet.has(n));

      const classifyUnmatched = (nikList) => nikList.filter(n => !masterLineNiks.has(n)).map(n => {
        const looseHit = masterLineLoose.get(this.normalizeNikLoose(n));
        const otherLine = masterAllNiks.get(n);
        return {
          nik: n,
          reason: looseHit
            ? `FORMAT_MISMATCH (cocok dgn ${looseHit} tanpa nol/spasi)`
            : (otherLine ? `DIFFERENT_LINE (terdaftar di ${otherLine})` : 'NOT_IN_MASTER')
        };
      });

      const absNotInMaster = classifyUnmatched(absNiks);
      const achNotInMaster = classifyUnmatched(achNiks);

      const summary = {
        type: 'FETCH_HANDSHAKE',
        ts: new Date().toISOString(),
        line,
        year,
        month,
        durationMs,
        absParams,
        achParams,
        absRawMeta: absRes ? { status: absRes.status, year: absRes.year, month: absRes.month, keys: Object.keys(absRes) } : null,
        achRawMeta: achRes ? { success: achRes.success, year: achRes.year, month: achRes.month, keys: Object.keys(achRes) } : null,
        absEntryCount: absParsed.totalEntries,
        achEntryCount: achParsed.totalEntries,
        masterLineMpCount: lineMps.length,
        absNikCount: absNiks.length,
        achNikCount: achNiks.length,
        matchedBothCount: matchedBoth.length,
        absOnlyCount: absOnly.length,
        achOnlyCount: achOnly.length,
        absNotInMaster,
        achNotInMaster
      };
      this.record(summary);

      const label = `[DossierTracer][Handshake] ${line} ${year}-${C.pad2(month)} | ABS=${absParsed.totalEntries} (${absNiks.length} NIK) | ACH=${achParsed.totalEntries} (${achNiks.length} NIK) | Match=${matchedBoth.length} (${durationMs}ms)`;
      console.groupCollapsed(label);
      console.log('Query Params:', { absParams, achParams });
      console.log('Raw Response Meta:', { abs: summary.absRawMeta, ach: summary.achRawMeta });
      console.log('MP Key Intersection:', {
        masterLineMps: lineMps.length,
        absNikCount: absNiks.length,
        achNikCount: achNiks.length,
        matchedBoth: matchedBoth.length,
        absOnly: absOnly.slice(0, 10),
        achOnly: achOnly.slice(0, 10)
      });
      if (absParsed.totalEntries === 0 && achParsed.totalEntries === 0) {
        console.warn(`[DossierTracer][Handshake] Kedua sumber (Absensi & Achievement) kosong untuk ${line} pada ${year}-${C.pad2(month)}. Kemungkinan bulan aktif GSheets berbeda.`);
      } else if (absParsed.totalEntries > 0 && achParsed.totalEntries === 0) {
        console.warn(`[DossierTracer][Handshake] Absensi tersedia (${absParsed.totalEntries}) tetapi Achievement kosong untuk ${line} pada ${year}-${C.pad2(month)}.`);
      } else if (absParsed.totalEntries === 0 && achParsed.totalEntries > 0) {
        console.warn(`[DossierTracer][Handshake] Achievement tersedia (${achParsed.totalEntries}) tetapi Absensi kosong untuk ${line} pada ${year}-${C.pad2(month)}.`);
      }
      if (absNotInMaster.length > 0) {
        console.warn(`[DossierTracer][Handshake] ${absNotInMaster.length} NIK Absensi tidak cocok dengan Master Line ${line}:`, absNotInMaster.slice(0, 15));
      }
      if (achNotInMaster.length > 0) {
        console.warn(`[DossierTracer][Handshake] ${achNotInMaster.length} NIK Achievement tidak cocok dengan Master Line ${line}:`, achNotInMaster.slice(0, 15));
      }
      console.groupEnd();
      return summary;
    },
    traceActiveMonthDiscovery(payload) {
      if (!this.enabled) return;
      const entry = { type: 'ACTIVE_MONTH_DISCOVERY', ts: new Date().toISOString(), ...payload };
      this.record(entry);
      console.groupCollapsed(`[DossierTracer][AutoDiscover] ${payload.line} → Bulan Aktif GSheets ${payload.discoveredYear}-${C.pad2(payload.discoveredMonth)}`);
      console.log('Detail penemuan bulan aktif:', entry);
      console.groupEnd();
    },
    traceMpCorrelation({ mp, line, startIso, endIso, rows, summary }) {
      if (!this.enabled || !mp) return;
      const allNiks = C.getAllNiksForMp(mp);
      const storedAttMonths = C.listStoredMonths('attendance', line).map(x => `${x.year}-${C.pad2(x.month)}`);
      const storedAchMonths = C.listStoredMonths('achievements', line).map(x => `${x.year}-${C.pad2(x.month)}`);

      let bothDays = 0;
      let attOnlyDays = 0;
      let achOnlyDays = 0;
      (rows || []).forEach(r => {
        if (r.attStatus && r.hasAch) bothDays++;
        else if (r.attStatus) attOnlyDays++;
        else if (r.hasAch) achOnlyDays++;
      });

      const entry = {
        type: 'MP_CORRELATION',
        ts: new Date().toISOString(),
        mpId: mp.mpId || mp.nik,
        nik: mp.nik,
        name: mp.name,
        allNiks,
        line,
        range: `${startIso}..${endIso}`,
        storedAttMonths,
        storedAchMonths,
        attRecordedDays: summary.attRecordedDays,
        achActiveDays: summary.achActiveDays,
        correlatedBothDays: bothDays,
        attOnlyDays,
        achOnlyDays,
        totalRows: (rows || []).length
      };
      this.record(entry);

      const hdr = `[DossierTracer][Correlation] ${mp.name} (${mp.nik}) @ ${line} [${startIso}..${endIso}] | Both=${bothDays} | AttOnly=${attOnlyDays} | AchOnly=${achOnlyDays}`;
      console.groupCollapsed(hdr);
      console.log('Identitas & Key MP:', { mpId: entry.mpId, nik: mp.nik, allNiks, section: mp.section, shift: mp.shift });
      console.log('Bulan tersimpan lokal:', { attendance: storedAttMonths, achievements: storedAchMonths });
      console.log('Hasil Korelasi:', {
        totalRows: entry.totalRows,
        attRecordedDays: summary.attRecordedDays,
        achActiveDays: summary.achActiveDays,
        correlatedBothDays: bothDays,
        attOnlyDays,
        achOnlyDays,
        attPct: summary.attPct,
        avgOutPerHadir: summary.avgOutPerHadir,
        avgTargetPct: summary.avgTargetPct
      });
      if (entry.totalRows === 0) {
        console.warn(`[DossierTracer][Correlation] 0 baris ditemukan untuk ${mp.nik} di rentang ${startIso}..${endIso}. Bulan tersedia di cache: ATT=[${storedAttMonths.join(', ')}], ACH=[${storedAchMonths.join(', ')}].`);
      } else if (bothDays === 0 && (attOnlyDays > 0 || achOnlyDays > 0)) {
        console.warn(`[DossierTracer][Correlation] Tidak ada irisan hari antara Absensi (${attOnlyDays} hr) dan Achievement (${achOnlyDays} hr) — cek konsistensi NIK atau tanggal input.`);
      }
      console.groupEnd();
    },
    getSummary() {
      return {
        totalEvents: this.history.length,
        handshakes: this.history.filter(h => h.type === 'FETCH_HANDSHAKE'),
        discoveries: this.history.filter(h => h.type === 'ACTIVE_MONTH_DISCOVERY'),
        correlations: this.history.filter(h => h.type === 'MP_CORRELATION').slice(-10)
      };
    },
    dumpLast(n) {
      const items = this.history.slice(-(n || 5));
      console.table(items.map(i => ({
        type: i.type,
        line: i.line || '-',
        period: i.year ? `${i.year}-${C.pad2(i.month)}` : (i.range || '-'),
        abs: i.absEntryCount ?? i.attRecordedDays ?? '-',
        ach: i.achEntryCount ?? i.achActiveDays ?? '-',
        matched: i.matchedBothCount ?? i.correlatedBothDays ?? '-'
      })));
      return items;
    }
  };
  window.DOSSIER_TRACER = TRACER;

  function setSyncNote(text, loading) {
    const el = document.getElementById('dtSyncStatus');
    if (!el) return;
    el.textContent = text || '';
    el.classList.toggle('is-loading', Boolean(loading));
  }

  function loadAllManpower() {
    const mapById = new Map();

    // 1. Load from Master Pool first
    const master = C.getMasterPool();
    const realMaster = C.hasRealManpower(master);
    master.forEach(mp => {
      if (realMaster && C.isDemoNik(mp.nik)) return;
      const info = C.getIdentityInfo(mp);
      const key = info.mpId || mp.nik;
      mapById.set(key, { ...mp, line: C.resolveMpCanonicalLine(mp) || mp.line, mpId: key });
    });

    // 2. Also include any non-demo MP stored in individual line rosters
    C.ALL_LINES.forEach(line => {
      const roster = C.loadLineRoster(line);
      roster.forEach(mp => {
        if (realMaster && C.isDemoNik(mp.nik)) return;
        const info = C.getIdentityInfo(mp);
        const key = info.mpId || mp.nik;
        if (!mapById.has(key)) {
          mapById.set(key, { ...mp, line, mpId: key });
        }
      });
    });

    allMps = Array.from(mapById.values()).sort((a, b) =>
      (a.line || '').localeCompare(b.line || '') ||
      (a.section || '').localeCompare(b.section || '') ||
      (a.name || '').localeCompare(b.name || '')
    );
    TRACER.traceMasterInventory(allMps);
  }

  function enumerateMonthsInRange(startIso, endIso) {
    const start = C.parseFlexibleDate(startIso);
    const end = C.parseFlexibleDate(endIso);
    if (!start || !end || start > end) {
      const now = new Date();
      return [{ year: now.getFullYear(), month: now.getMonth() + 1 }];
    }
    const list = [];
    const cur = new Date(start.getFullYear(), start.getMonth(), 1);
    const limit = new Date(end.getFullYear(), end.getMonth(), 1);
    while (cur <= limit) {
      list.push({ year: cur.getFullYear(), month: cur.getMonth() + 1 });
      cur.setMonth(cur.getMonth() + 1);
    }
    // Cap to most recent 12 months so pulling '1y' or 'all' stays responsive
    return list.slice(-12);
  }

  function replaceAttendanceStore(canon, year, month, parsed) {
    C.replaceAttendanceStoreFromGsheets(canon, year, month, parsed);
  }

  function replaceAchievementStore(canon, year, month, parsed) {
    C.replaceAchievementStoreFromGsheets(canon, year, month, parsed);
  }

  async function pullLineMonthDataFromGsheets(lineName, year, month) {
    const canon = C.canonicalLineName(lineName) || lineName;
    if (!canon) return { absEntries: 0, achEntries: 0 };
    const key = `${canon}_${year}_${month}`;
    if (syncedLineMonths.has(key)) return { absEntries: 0, achEntries: 0, cached: true };
    if (inFlightLineMonths.has(key)) return inFlightLineMonths.get(key);

    const t0 = performance.now();
    const absParams = { action: 'getAttendance', year, month, line: canon };
    const achParams = { action: 'getAchievements', year, month, line: canon };

    const job = Promise.all([
      C.gsheetGet('abs', absParams, C.DEFAULT_GSHEET_ABS_URL).catch(err => (err && err.htmlError ? { htmlError: true, error: err.message } : null)),
      C.gsheetGet('ach', achParams, C.DEFAULT_GSHEET_ACH_URL).catch(err => (err && err.htmlError ? { htmlError: true, error: err.message } : null))
    ]).then(([absRes, achRes]) => {
      if ((absRes && absRes.htmlError) || (achRes && achRes.htmlError)) {
        const msg = (absRes && absRes.error) || (achRes && achRes.error) || 'Akses Web App Google Sheets mengembalikan halaman HTML.';
        C.showToast(`Peringatan Google Sheets (${canon}): ${msg}`);
      }
      const absParsed = C.parseAttendanceResponse(absRes, year, month);
      const achParsed = C.parseAchievementResponse(achRes, year, month);

      if (absRes && !absRes.htmlError && (absRes.status === 'success' || absRes.data || absParsed.totalEntries > 0)) {
        replaceAttendanceStore(canon, year, month, absParsed.parsed);
      }
      if (achRes && !achRes.htmlError && (achRes.success === true || achRes.achievements || achRes.data || achParsed.totalEntries > 0)) {
        replaceAchievementStore(canon, year, month, achParsed.parsed);
      }

      TRACER.traceHandshake({
        line: canon,
        year,
        month,
        absParams,
        achParams,
        absRes,
        achRes,
        absParsed,
        achParsed,
        durationMs: Math.round(performance.now() - t0)
      });

      syncedLineMonths.add(key);
      return { absEntries: absParsed.totalEntries, achEntries: achParsed.totalEntries };
    }).finally(() => {
      inFlightLineMonths.delete(key);
    });

    inFlightLineMonths.set(key, job);
    return job;
  }

  async function discoverActiveGsheetsMonthForLine(canon, currentStartIso, currentEndIso) {
    const t0 = performance.now();
    const absParams = { action: 'getAttendance', line: canon };
    const achParams = { action: 'getAchievements', line: canon };

    const [absRes, achRes] = await Promise.all([
      C.gsheetGet('abs', absParams, C.DEFAULT_GSHEET_ABS_URL).catch(err => (err && err.htmlError ? { htmlError: true, error: err.message } : null)),
      C.gsheetGet('ach', achParams, C.DEFAULT_GSHEET_ACH_URL).catch(err => (err && err.htmlError ? { htmlError: true, error: err.message } : null))
    ]);

    if ((absRes && absRes.htmlError) || (achRes && achRes.htmlError)) {
      const msg = (absRes && absRes.error) || (achRes && achRes.error) || 'Akses Web App Google Sheets mengembalikan halaman HTML.';
      C.showToast(`Peringatan Google Sheets (${canon}): ${msg}`);
    }

    const absParsed = C.parseAttendanceResponse(absRes);
    let achParsed = C.parseAchievementResponse(achRes);
    const targetY = absParsed.year || achParsed.year;
    const targetM = absParsed.month || achParsed.month;

    if (!targetY || !targetM || (absParsed.totalEntries === 0 && achParsed.totalEntries === 0)) {
      return null;
    }

    let finalAchRes = achRes;
    if (achParsed.totalEntries === 0) {
      finalAchRes = await C.gsheetGet('ach', { action: 'getAchievements', year: targetY, month: targetM, line: canon }, C.DEFAULT_GSHEET_ACH_URL).catch(() => null);
      achParsed = C.parseAchievementResponse(finalAchRes, targetY, targetM);
    }

    if (absRes && !absRes.htmlError && (absRes.status === 'success' || absRes.data || absParsed.totalEntries > 0)) {
      replaceAttendanceStore(canon, targetY, targetM, absParsed.parsed);
    }
    if (finalAchRes && !finalAchRes.htmlError && (finalAchRes.success === true || finalAchRes.achievements || finalAchRes.data || achParsed.totalEntries > 0)) {
      replaceAchievementStore(canon, targetY, targetM, achParsed.parsed);
    }
    C.setActiveGsheetMonth(canon, targetY, targetM);

    syncedLineMonths.add(`${canon}_${targetY}_${targetM}`);
    discoveredLineMonths.set(canon, { year: targetY, month: targetM });

    TRACER.traceHandshake({
      line: canon,
      year: targetY,
      month: targetM,
      absParams,
      achParams,
      absRes,
      achRes,
      absParsed,
      achParsed,
      durationMs: Math.round(performance.now() - t0)
    });

    const daysInDisc = new Date(targetY, targetM, 0).getDate();
    const discStart = `${targetY}-${C.pad2(targetM)}-01`;
    const discEnd = `${targetY}-${C.pad2(targetM)}-${C.pad2(daysInDisc)}`;
    const startEl = document.getElementById('dtStartDate');
    const endEl = document.getElementById('dtEndDate');
    const rangeSel = document.getElementById('dtQuickRange');

    let adjusted = false;
    if (startEl && endEl && (discEnd < currentStartIso || discStart > currentEndIso)) {
      startEl.value = discStart;
      endEl.value = discEnd;
      if (rangeSel) rangeSel.value = 'custom';
      adjusted = true;
    }

    TRACER.traceActiveMonthDiscovery({
      line: canon,
      initialRange: `${currentStartIso}..${currentEndIso}`,
      discoveredYear: targetY,
      discoveredMonth: targetM,
      absEntries: absParsed.totalEntries,
      achEntries: achParsed.totalEntries,
      adjustedRange: adjusted ? `${discStart}..${discEnd}` : 'within_existing_range'
    });

    return {
      year: targetY,
      month: targetM,
      absEntries: absParsed.totalEntries,
      achEntries: achParsed.totalEntries,
      adjusted
    };
  }

  async function pullLineRangeDataFromGsheets(lineName, startIso, endIso, allowAutoDiscover) {
    const canon = C.canonicalLineName(lineName) || lineName;
    if (!canon) return;
    const months = enumerateMonthsInRange(startIso, endIso);
    const pending = months.filter(m => !syncedLineMonths.has(`${canon}_${m.year}_${m.month}`));

    let totalFetchedAbs = 0;
    let totalFetchedAch = 0;

    if (pending.length > 0) {
      isSyncingData = true;
      setSyncNote(`Memuat data GSheets Line ${canon} (${pending.length} bln)...`, true);
      try {
        // Fetch up to 3 months concurrently to stay fast without overwhelming GAS
        for (let i = 0; i < pending.length; i += 3) {
          const batch = pending.slice(i, i + 3);
          const results = await Promise.all(batch.map(m => pullLineMonthDataFromGsheets(canon, m.year, m.month)));
          results.forEach(r => {
            if (r) {
              totalFetchedAbs += (r.absEntries || 0);
              totalFetchedAch += (r.achEntries || 0);
            }
          });
        }
      } finally {
        isSyncingData = false;
      }
    }

    // Check if range still has 0 actual local records for this line; if so, auto-discover active GSheets month
    if (allowAutoDiscover && totalFetchedAbs === 0 && totalFetchedAch === 0 && !discoveredLineMonths.has(canon)) {
      const hasLocalInRange = months.some(({ year, month }) =>
        C.hasNonEmptyMonthData('attendance', canon, year, month) ||
        C.hasNonEmptyMonthData('achievements', canon, year, month)
      );
      if (!hasLocalInRange) {
        isSyncingData = true;
        setSyncNote(`Mendeteksi bulan aktif GSheets Line ${canon}...`, true);
        try {
          const disc = await discoverActiveGsheetsMonthForLine(canon, startIso, endIso);
          if (disc) {
            const label = `${C.MONTH_LABELS[disc.month - 1]} ${disc.year}`;
            setSyncNote(`Bulan aktif GSheets ${canon}: ${label} (${disc.absEntries} abs · ${disc.achEntries} ach)`, false);
            if (disc.adjusted) {
              C.showToast(`Rentang disesuaikan ke bulan aktif GSheets Line ${canon}: ${label}.`);
            }
            return;
          }
        } finally {
          isSyncingData = false;
        }
      }
    }

    const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' });
    setSyncNote(`Data GSheets Line ${canon} tersinkron · ${nowStr}`, false);
  }

  async function pullMasterFromGsheets(showToastMsg) {
    setSyncNote('Menarik Master MP dari Google Sheets...', true);
    try {
      const pulled = await C.fetchMasterManpowerFromGsheets();
      if (Array.isArray(pulled) && pulled.length > 0) {
        loadAllManpower();
        const params = getUrlParams();
        if (params.nik) {
          const targetNorm = C.normalizeNikKey(params.nik);
          const found = allMps.find(m =>
            m.nik === params.nik ||
            C.normalizeNikKey(m.nik) === targetNorm ||
            C.getAllNiksForMp(m).some(an => an === params.nik || C.normalizeNikKey(an) === targetNorm)
          );
          if (found) selectedMpKey = found.mpId || found.nik;
        }
        populateSectionDropdown();
        renderDirectory();
        renderDetailPanel();
        const sel = getSelectedMp();
        if (sel && sel.line) {
          const startIso = document.getElementById('dtStartDate').value;
          const endIso = document.getElementById('dtEndDate').value;
          await pullLineRangeDataFromGsheets(sel.line, startIso, endIso, true);
          renderDirectory();
          renderDetailPanel();
        } else {
          setSyncNote(`Master GSheets termuat (${allMps.length} MP)`, false);
        }
        if (showToastMsg) C.showToast(`Database GSheets berhasil dimuat (${allMps.length} MP).`);
      }
    } catch (_e) {
      setSyncNote('Mode lokal (GSheets tidak terjangkau)', false);
      if (showToastMsg) C.showToast('Gagal mengambil database dari Google Sheets.');
    }
  }

  function buildDom() {
    const showHomeBtn = !C.isInIframe();
    document.body.innerHTML = `
      <header class="app-header">
        <div class="header-brand">
          <div class="brand-badge">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>
          </div>
          <div class="brand-titles">
            <h1 class="brand-title">Dossier Terpadu (Kronologis Per MP)</h1>
            <p class="brand-sub">Korelasi Kehadiran &amp; Pencapaian Produksi dalam Satu Entitas Manpower</p>
          </div>
        </div>

        <div class="header-right">
          ${showHomeBtn ? `<a href="${C.appUrl('index.html')}" class="btn">${C.ICONS.home}<span>Portal</span></a>` : ''}
          <button type="button" class="btn" id="btnPullDossierGsheets" title="Tarik ulang data terbaru dari Google Sheets">${C.ICONS.refresh}<span>Sync GSheets</span></button>
          <button type="button" class="btn" id="btnExportAllSummary" title="Export Ringkasan Excel Semua MP">${C.ICONS.excel}<span>Export Semua</span></button>
          <button type="button" class="btn btn-primary" id="btnExportSelectedMp" title="Export Dossier MP Terpilih">${C.ICONS.excel}<span>Export MP</span></button>
        </div>
      </header>

      <div class="app-toolbar">
        <div class="toolbar-group">
          <select id="dtLineFilter" class="ctrl-select">
            <option value="ALL">Semua Line</option>
            ${C.ALL_LINES.map(l => `<option value="${l}">Line ${l}</option>`).join('')}
          </select>
          <select id="dtSectionFilter" class="ctrl-select">
            <option value="ALL">Semua Section</option>
          </select>
          <select id="dtShiftFilter" class="ctrl-select">
            <option value="ALL">Semua Shift</option>
            <option value="Shift A">Shift A</option>
            <option value="Shift B">Shift B</option>
            <option value="Non-shift">Non-shift</option>
          </select>
          <button type="button" class="btn" id="btnResetDossierFilter" title="Reset filter Line, Section, Shift &amp; Pencarian">Reset</button>
        </div>

        <div class="toolbar-group toolbar-actions">
          <select id="dtQuickRange" class="ctrl-select">
            <option value="30d">30 Hari Terakhir</option>
            <option value="3m" selected>3 Bulan Terakhir</option>
            <option value="1y">1 Tahun Terakhir</option>
            <option value="all">Seluruh Data MP</option>
            <option value="custom">Rentang Kustom</option>
          </select>
          <input type="date" id="dtStartDate" class="ctrl-date">
          <span style="font-size:11.5px;color:#64748b;">s/d</span>
          <input type="date" id="dtEndDate" class="ctrl-date">
          <button type="button" class="btn hidden" id="btnSeedDemoDossier" title="Muat data simulasi Absensi &amp; Achievement 45 hari">Data Contoh</button>
        </div>
      </div>

      <div class="unified-shell">
        <!-- Direktori Entitas MP -->
        <aside class="mp-dir-panel">
          <div class="mp-dir-header">
            <div class="search-box" style="width:100%;">
              ${C.ICONS.search}
              <input type="text" id="dtMpSearch" class="ctrl-input" style="width:100%;" placeholder="Cari Nama / NIK / NIK Lama...">
            </div>
            <div class="mp-dir-count">
              <span id="dtDirCount">0 Manpower</span>
              <span class="dossier-sync-note" id="dtSyncStatus">Siap</span>
            </div>
          </div>
          <div class="mp-dir-list custom-scroll" id="dtMpList"></div>
        </aside>

        <!-- Area Analisa Kronologis & Fokus Per MP -->
        <main class="mp-detail-panel custom-scroll" id="dtDetailPanel"></main>
      </div>
    `;
  }

  function applyQuickRange(val) {
    const today = new Date();
    const endEl = document.getElementById('dtEndDate');
    const startEl = document.getElementById('dtStartDate');
    endEl.value = C.toISODate(today);

    if (val === '30d') {
      const s = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 30);
      startEl.value = C.toISODate(s);
    } else if (val === '3m') {
      const s = new Date(today.getFullYear(), today.getMonth() - 3, today.getDate());
      startEl.value = C.toISODate(s);
    } else if (val === '1y') {
      const s = new Date(today.getFullYear() - 1, today.getMonth(), today.getDate());
      startEl.value = C.toISODate(s);
    } else if (val === 'all') {
      const mp = getSelectedMp();
      const line = mp ? mp.line : '';
      const months = line
        ? [...C.listStoredMonths('attendance', line), ...C.listStoredMonths('achievements', line)]
        : [];
      if (months.length > 0) {
        months.sort((a, b) => (a.year - b.year) || (a.month - b.month));
        startEl.value = `${months[0].year}-${C.pad2(months[0].month)}-01`;
      } else {
        const s = new Date(today.getFullYear() - 1, today.getMonth(), 1);
        startEl.value = C.toISODate(s);
      }
    }
  }

  function populateSectionDropdown() {
    const lineF = document.getElementById('dtLineFilter').value;
    const sel = document.getElementById('dtSectionFilter');
    const prev = sel.value || 'ALL';
    const secs = [...new Set(
      allMps
        .filter(m => lineF === 'ALL' || (C.resolveMpCanonicalLine(m) || m.line) === lineF)
        .map(m => m.section || '-')
    )].sort();

    sel.innerHTML = `<option value="ALL">Semua Section</option>` +
      secs.map(s => `<option value="${C.escapeHtml(s)}">${C.escapeHtml(s)}</option>`).join('');
    if (secs.includes(prev)) sel.value = prev;
  }

  function getFilteredMps() {
    const lineF = document.getElementById('dtLineFilter').value;
    const secF = document.getElementById('dtSectionFilter').value;
    const shiftF = document.getElementById('dtShiftFilter').value;
    const q = (document.getElementById('dtMpSearch').value || '').trim().toLowerCase();

    return allMps.filter(mp => {
      const canonLine = C.resolveMpCanonicalLine(mp) || mp.line;
      if (lineF !== 'ALL' && canonLine !== lineF) return false;
      if (secF !== 'ALL' && (mp.section || '-') !== secF) return false;
      if (shiftF !== 'ALL' && (mp.shift || '') !== shiftF) return false;
      if (q) {
        const niks = C.getAllNiksForMp(mp).join(' ').toLowerCase();
        const hay = `${mp.name} ${mp.nik} ${niks} ${mp.line} ${canonLine} ${mp.section}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function getSelectedMp() {
    return allMps.find(m => (m.mpId || m.nik) === selectedMpKey) || null;
  }

  // Fast single-pass attendance % calculator for the sidebar directory (no 410x localStorage re-reads!)
  function computeDirectoryAttMap(filteredMps, startIso, endIso) {
    const result = new Map();
    const start = C.parseFlexibleDate(startIso);
    const end = C.parseFlexibleDate(endIso);
    if (!start || !end || start > end || filteredMps.length === 0) return result;

    const months = enumerateMonthsInRange(startIso, endIso);
    const attStoreCache = new Map();

    const getStore = (line, y, m) => {
      const k = `${line}_${y}_${m}`;
      if (!attStoreCache.has(k)) {
        attStoreCache.set(k, C.loadMonthStore('attendance', line, y, m, () => ({})));
      }
      return attStoreCache.get(k);
    };

    const startTime = new Date(start.getFullYear(), start.getMonth(), start.getDate()).getTime();
    const endTime = new Date(end.getFullYear(), end.getMonth(), end.getDate()).getTime();

    for (const mp of filteredMps) {
      const key = mp.mpId || mp.nik;
      const canonLine = C.resolveMpCanonicalLine(mp) || mp.line;
      const niks = C.getAllNiksForMp(mp);
      let hadir = 0;
      let eff = 0;
      let recorded = 0;

      for (const { year, month } of months) {
        const store = getStore(canonLine, year, month);
        let mpDays = null;
        for (const n of niks) {
          if (store[n]) { mpDays = store[n]; break; }
        }
        if (!mpDays && C.normalizeNikKey) {
          const normSet = new Set(niks.map(n => C.normalizeNikKey(n)).filter(Boolean));
          const storeKeys = Object.keys(store || {});
          for (let si = 0; si < storeKeys.length; si++) {
            if (normSet.has(C.normalizeNikKey(storeKeys[si]))) {
              mpDays = store[storeKeys[si]];
              break;
            }
          }
        }
        if (!mpDays) continue;

        const dayKeys = Object.keys(mpDays);
        for (let i = 0; i < dayKeys.length; i++) {
          const dNum = Number(dayKeys[i]);
          if (!dNum) continue;
          const ts = new Date(year, month - 1, dNum).getTime();
          if (ts < startTime || ts > endTime) continue;
          const st = mpDays[dayKeys[i]];
          if (!st) continue;
          recorded++;
          if (st === 'H') { hadir++; eff++; }
          else if (st === 'I' || st === 'S' || st === 'C' || st === 'A') { eff++; }
        }
      }

      const pct = eff > 0 ? Math.round((hadir / eff) * 1000) / 10 : 0;
      result.set(key, { recorded, pct });
    }
    return result;
  }

  function renderDirectory() {
    const listEl = document.getElementById('dtMpList');
    const filtered = getFilteredMps();
    document.getElementById('dtDirCount').textContent = `${filtered.length} Manpower`;

    if (filtered.length === 0) {
      listEl.innerHTML = `
        <div style="padding:24px 12px;text-align:center;color:#64748b;font-size:12px;">
          ${allMps.length === 0
            ? 'Belum ada data MP. Klik <strong>Tarik GSheets</strong> atau <strong>Muat Data Contoh</strong>.'
            : 'Tidak ada MP sesuai filter.'}
        </div>
      `;
      return;
    }

    if (!selectedMpKey || !filtered.some(m => (m.mpId || m.nik) === selectedMpKey)) {
      selectedMpKey = filtered[0].mpId || filtered[0].nik;
    }

    const startIso = document.getElementById('dtStartDate').value;
    const endIso = document.getElementById('dtEndDate').value;
    const attMap = computeDirectoryAttMap(filtered, startIso, endIso);

    listEl.innerHTML = filtered.map(mp => {
      const key = mp.mpId || mp.nik;
      const isActive = key === selectedMpKey;
      const stat = attMap.get(key) || { recorded: 0, pct: 0 };
      const attColor = stat.pct >= 95 ? '#15803d' : (stat.pct >= 85 ? '#b45309' : '#b91c1c');
      return `
        <button type="button" class="mp-dir-item ${isActive ? 'active' : ''}" data-key="${C.escapeHtml(key)}">
          <div class="mp-dir-name">
            <span>${C.escapeHtml(mp.name)}</span>
            <span class="mono" style="font-size:11px;color:${stat.recorded > 0 ? attColor : '#94a3b8'};">
              ${stat.recorded > 0 ? `${stat.pct}%` : '-'}
            </span>
          </div>
          <div class="mp-dir-meta">
            <span class="mono">${C.escapeHtml(mp.nik)}</span>
            <span>·</span>
            <span>${C.escapeHtml(mp.line || '-')}</span>
            <span>·</span>
            <span>${C.escapeHtml(mp.section || '-')}</span>
          </div>
        </button>
      `;
    }).join('');
  }

  function statusLabelText(st) {
    const map = {
      H: 'Hadir (H)',
      I: 'Izin (I)',
      S: 'Sakit (S)',
      C: 'Cuti (C)',
      A: 'Alpha (A)',
      OFF: 'OFF',
      LIBUR: 'Libur / Non-CC'
    };
    return map[st] || 'Belum Diabsen';
  }

  function statusClass(st) {
    if (!st) return 'status-txt-off';
    return `status-txt-${st.toLowerCase()}`;
  }

  function renderDetailPanel() {
    const panel = document.getElementById('dtDetailPanel');
    const mp = getSelectedMp();

    if (!mp) {
      panel.innerHTML = `
        <div class="empty-state" style="padding:72px 24px;">
          <div class="empty-state-title">Pilih Manpower untuk Melihat Dossier Terpadu</div>
          <div class="empty-state-desc">Dossier Terpadu menyatukan riwayat kehadiran harian dan pencapaian produksi (Output, WOS, Downtime, % Target) secara kronologis di bawah satu entitas MP.</div>
          <button type="button" class="btn btn-primary" id="btnEmptySeedDemo" style="margin-top:14px;">Muat Data Contoh (45 Hari)</button>
        </div>
      `;
      const btn = document.getElementById('btnEmptySeedDemo');
      if (btn) btn.addEventListener('click', () => {
        C.seedUnifiedDemoData(null);
        loadAllManpower();
        populateSectionDropdown();
        renderDirectory();
        renderDetailPanel();
        C.showToast('Data contoh Absensi + Achievement 45 hari berhasil dimuat.');
      });
      return;
    }

    const startIso = document.getElementById('dtStartDate').value;
    const endIso = document.getElementById('dtEndDate').value;
    const { rows, summary } = C.buildUnifiedMpChronology(mp, mp.line, startIso, endIso);
    TRACER.traceMpCorrelation({ mp, line: C.resolveMpCanonicalLine(mp) || mp.line, startIso, endIso, rows, summary });
    const tenure = C.calculateTenure(mp.joinDate);
    const idInfo = C.getIdentityInfo(mp);
    const transfers = C.getMpTransfers(mp);
    const lineCode = C.getLineCode(mp.line);

    const nikHistText = idInfo.history && idInfo.history.length > 0
      ? `Riwayat NIK: ${idInfo.history.map(h => `${h.oldNik}→${h.newNik} (${C.formatDisplayDate(h.changeDate)})`).join(', ')}`
      : 'Belum ada pergantian NIK';

    const transferText = transfers.length > 0
      ? `Mutasi Terakhir: ${transfers[transfers.length - 1].fromLine || transfers[transfers.length - 1].line} → ${transfers[transfers.length - 1].toLine || transfers[transfers.length - 1].toSection}`
      : '';

    panel.innerHTML = `
      <div class="mp-entity-header">
        <div>
          <h2 class="mp-entity-title">${C.escapeHtml(mp.name)}</h2>
          <div class="mp-entity-meta">
            <span class="mono" id="entityNikHover" style="font-weight:700;color:#0f172a;cursor:help;">NIK ${C.escapeHtml(mp.nik)}</span>
            <span>·</span>
            <span>Line <strong>${C.escapeHtml(mp.line || '-')}</strong></span>
            <span>·</span>
            <span>Section <strong>${C.escapeHtml(mp.section || '-')}</strong></span>
            <span>·</span>
            <span>${C.escapeHtml(mp.shift || '-')}</span>
            <span>·</span>
            <span>Masa Kerja: <strong>${C.escapeHtml(tenure.formatted)}</strong> (${C.escapeHtml(tenure.bucketLabel)})</span>
          </div>
          <div style="margin-top:6px;font-size:11.5px;color:#64748b;">
            ${C.escapeHtml(nikHistText)}${transferText ? ` · ${C.escapeHtml(transferText)}` : ''}
          </div>
        </div>

        <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
          <a href="${C.appUrl(`abs/abs-${lineCode}.html`)}" class="btn btn-xs">Buka Absensi ${C.escapeHtml(mp.line)}</a>
          <a href="${C.appUrl(`ach/ach-${lineCode}.html`)}" class="btn btn-xs">Buka Achievements ${C.escapeHtml(mp.line)}</a>
        </div>
      </div>

      <div class="mp-entity-subtabs">
        <div class="segmented" id="dtSubTabBar">
          <button type="button" class="seg-btn ${activeSubView === 'chrono' ? 'active' : ''}" data-sub="chrono">Kronologi Terpadu &amp; Korelasi</button>
          <button type="button" class="seg-btn ${activeSubView === 'abs' ? 'active' : ''}" data-sub="abs">Fokus Dossier Absensi</button>
          <button type="button" class="seg-btn ${activeSubView === 'ach' ? 'active' : ''}" data-sub="ach">Fokus Dossier Achievement</button>
        </div>

        <div style="font-size:12px;color:#64748b;" class="mono">
          Periode: ${C.formatDisplayDate(startIso)} — ${C.formatDisplayDate(endIso)} (${rows.length} hari tercatat)
        </div>
      </div>

      <div id="dtSubContent"></div>
    `;

    // Hover on entity NIK
    const nikHoverEl = document.getElementById('entityNikHover');
    if (nikHoverEl) {
      nikHoverEl.addEventListener('mouseover', (e) => C.showHoverPopover(e, C.buildNikPopoverHtml(mp)));
      nikHoverEl.addEventListener('mouseout', () => C.hideHoverPopover());
    }

    // Sub-tab clicks
    document.querySelectorAll('#dtSubTabBar .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeSubView = btn.dataset.sub;
        renderDetailPanel();
      });
    });

    const subHost = document.getElementById('dtSubContent');
    if (activeSubView === 'chrono') renderChronoView(subHost, mp, rows, summary);
    else if (activeSubView === 'abs') renderAttendanceFocusView(subHost, mp, rows, summary);
    else renderAchievementFocusView(subHost, mp, rows, summary);
  }

  function renderChronoView(host, mp, rows, summary) {
    const filteredRows = rows.filter(r => {
      if (chronoStatusFilter === 'H') return r.attStatus === 'H';
      if (chronoStatusFilter === 'NON_H') return r.attStatus && r.attStatus !== 'H';
      if (chronoStatusFilter === 'GREEN') return r.tier === 'green';
      if (chronoStatusFilter === 'RED') return r.tier === 'red';
      return true;
    });
    const orderedRows = chronoSortOrder === 'desc' ? filteredRows.slice().reverse() : filteredRows.slice();

    host.innerHTML = `
      <div class="kpi-grid" style="margin-bottom:16px;">
        <div class="kpi-card">
          <div class="kpi-label">Rasio Kehadiran</div>
          <div class="kpi-value mono" style="color:${summary.attPct >= 95 ? '#15803d' : (summary.attPct >= 85 ? '#b45309' : '#b91c1c')};">${summary.attPct}%</div>
          <div class="kpi-sub">${summary.hadir} Hadir · ${summary.sakit}S / ${summary.izin}I / ${summary.cuti}C / ${summary.alpha}A</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Rata-rata Output / Hari Hadir</div>
          <div class="kpi-value mono">${summary.avgOutPerHadir.toLocaleString()}</div>
          <div class="kpi-sub">Total ${summary.totalOut.toLocaleString()} (${summary.achActiveDays} hr produksi)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Rata-rata % Pencapaian Target</div>
          <div class="kpi-value mono" style="color:${summary.avgTargetPct !== null ? (summary.avgTargetPct >= 91 ? '#15803d' : (summary.avgTargetPct >= 71 ? '#c2410c' : '#b91c1c')) : '#64748b'};">
            ${summary.avgTargetPct !== null ? `${summary.avgTargetPct}%` : 'Belum ada Target'}
          </div>
          <div class="kpi-sub">Hijau ${summary.greenDays} · Oranye ${summary.orangeDays} · Merah ${summary.redDays}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Konsistensi &amp; Downtime</div>
          <div class="kpi-value mono">${summary.consistencyIdx}% · ${summary.avgDtPerHadir}m</div>
          <div class="kpi-sub">Streak Hadir Max: ${summary.maxStreakHadir} hr · Total DT ${summary.totalDt}m</div>
        </div>
      </div>

      <div class="chart-card" style="margin-bottom:16px;">
        <div class="chart-header">
          <div>
            <h3 class="chart-title">Grafik Korelasi Kronologis: Kehadiran vs Pencapaian Produksi Harian</h3>
            <p class="chart-sub">Batang atas menampilkan % Target (atau Output), pita bawah menampilkan status absensi di tanggal yang sama.</p>
          </div>
        </div>
        <div id="dtCorrelationChart" style="height:260px;"></div>
      </div>

      <div class="chrono-table-wrap">
        <div class="dist-card-header">
          <div>
            <h3 class="dist-card-title">Log Kronologis Harian (${orderedRows.length} Hari)</h3>
            <p class="dist-card-sub">Satu garis waktu terpadu antara status absensi dan performa produksi harian.</p>
          </div>
          <div style="display:flex;align-items:center;gap:8px;flex-wrap:wrap;">
            <select id="chronoFilterSel" class="ctrl-select" style="height:32px;">
              <option value="ALL" ${chronoStatusFilter === 'ALL' ? 'selected' : ''}>Semua Hari</option>
              <option value="H" ${chronoStatusFilter === 'H' ? 'selected' : ''}>Hanya Hadir (H)</option>
              <option value="NON_H" ${chronoStatusFilter === 'NON_H' ? 'selected' : ''}>Tidak Hadir / OFF / Libur</option>
              <option value="GREEN" ${chronoStatusFilter === 'GREEN' ? 'selected' : ''}>Capai Target (≥91%)</option>
              <option value="RED" ${chronoStatusFilter === 'RED' ? 'selected' : ''}>Di Bawah Target (≤70%)</option>
            </select>
            <select id="chronoSortSel" class="ctrl-select" style="height:32px;">
              <option value="desc" ${chronoSortOrder === 'desc' ? 'selected' : ''}>Terbaru ke Terlama</option>
              <option value="asc" ${chronoSortOrder === 'asc' ? 'selected' : ''}>Terlama ke Terbaru</option>
            </select>
          </div>
        </div>
        <div class="chrono-table-scroll custom-scroll">
          <table class="chrono-table">
            <thead>
              <tr>
                <th>Tanggal</th>
                <th>Hari</th>
                <th>Status Absensi</th>
                <th class="num">Output</th>
                <th class="num">WOS</th>
                <th class="num">Downtime (m)</th>
                <th class="num">Target Efektif (Out/WOS)</th>
                <th class="num">% Pencapaian</th>
                <th>Evaluasi</th>
              </tr>
            </thead>
            <tbody>
              ${orderedRows.length === 0
                ? `<tr><td colspan="9" style="text-align:center;padding:28px;color:#64748b;">Tidak ada catatan kronologis pada filter ini.</td></tr>`
                : orderedRows.map(r => {
                    const tierText = r.tier === 'green' ? 'Tercapai (≥91%)' : (r.tier === 'orange' ? 'Mendekati (71-90%)' : (r.tier === 'red' ? 'Di Bawah (≤70%)' : (r.attStatus && r.attStatus !== 'H' ? 'Tidak Produksi' : '-')));
                    const tierColor = r.tier === 'green' ? '#15803d' : (r.tier === 'orange' ? '#c2410c' : (r.tier === 'red' ? '#b91c1c' : '#64748b'));
                    return `
                      <tr>
                        <td class="mono" style="font-weight:600;">${C.escapeHtml(r.displayDate)}</td>
                        <td style="color:#64748b;">${C.escapeHtml(r.dayName)}</td>
                        <td class="${statusClass(r.attStatus)}">${C.escapeHtml(statusLabelText(r.attStatus))}</td>
                        <td class="num">${r.hasAch ? Number(r.out).toLocaleString() : '-'}</td>
                        <td class="num">${r.hasAch ? Number(r.wos).toLocaleString() : '-'}</td>
                        <td class="num" style="color:${r.dt > 20 ? '#b91c1c' : '#475569'};">${r.hasAch ? Number(r.dt).toLocaleString() : '-'}</td>
                        <td class="num" style="color:#64748b;">${r.effOutput > 0 || r.effWos > 0 ? `${r.effOutput.toLocaleString()} / ${r.effWos.toLocaleString()}` : '-'}</td>
                        <td class="num" style="font-weight:700;color:${tierColor};">${r.combinedPct !== null ? `${r.combinedPct}%` : '-'}</td>
                        <td style="font-weight:600;color:${tierColor};">${tierText}</td>
                      </tr>
                    `;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    C.renderCorrelationChart(document.getElementById('dtCorrelationChart'), rows);

    document.getElementById('chronoFilterSel').addEventListener('change', (e) => {
      chronoStatusFilter = e.target.value;
      renderDetailPanel();
    });
    document.getElementById('chronoSortSel').addEventListener('change', (e) => {
      chronoSortOrder = e.target.value;
      renderDetailPanel();
    });
  }

  function renderAttendanceFocusView(host, mp, rows, summary) {
    const attRows = rows.filter(r => r.attStatus);
    const monthlyMap = {};
    attRows.forEach(r => {
      const ym = r.iso.slice(0, 7);
      if (!monthlyMap[ym]) monthlyMap[ym] = { h: 0, eff: 0, s: 0, i: 0, c: 0, a: 0, off: 0, libur: 0 };
      const st = r.attStatus;
      if (st === 'H') { monthlyMap[ym].h++; monthlyMap[ym].eff++; }
      else if (st === 'S') { monthlyMap[ym].s++; monthlyMap[ym].eff++; }
      else if (st === 'I') { monthlyMap[ym].i++; monthlyMap[ym].eff++; }
      else if (st === 'C') { monthlyMap[ym].c++; monthlyMap[ym].eff++; }
      else if (st === 'A') { monthlyMap[ym].a++; monthlyMap[ym].eff++; }
      else if (st === 'OFF') monthlyMap[ym].off++;
      else if (st === 'LIBUR') monthlyMap[ym].libur++;
    });
    const mKeys = Object.keys(monthlyMap).sort();

    host.innerHTML = `
      <div class="kpi-grid" style="margin-bottom:16px;">
        <div class="kpi-card">
          <div class="kpi-label">Persentase Hadir</div>
          <div class="kpi-value mono" style="color:#059669;">${summary.attPct}%</div>
          <div class="kpi-sub">${summary.hadir} hari Hadir tercatat</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Ketidakhadiran (S / I / C / A)</div>
          <div class="kpi-value mono">${summary.sakit + summary.izin + summary.cuti + summary.alpha}</div>
          <div class="kpi-sub">Sakit ${summary.sakit} · Izin ${summary.izin} · Cuti ${summary.cuti} · Alpha ${summary.alpha}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Hari OFF &amp; Libur Non-CC</div>
          <div class="kpi-value mono">${summary.off + summary.libur}</div>
          <div class="kpi-sub">OFF ${summary.off} · Libur ${summary.libur} (tidak potong %)</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Streak Kehadiran</div>
          <div class="kpi-value mono">${summary.maxStreakHadir} Hr</div>
          <div class="kpi-sub">Streak berjalan: ${summary.currentStreakHadir} hari</div>
        </div>
      </div>

      <div class="charts-grid" style="margin-bottom:16px;">
        <div class="chart-card">
          <div class="chart-header">
            <div>
              <h3 class="chart-title">Komposisi Status Kehadiran</h3>
              <p class="chart-sub">Distribusi status absensi pada periode dipilih.</p>
            </div>
          </div>
          <div id="dtAttDonut" style="height:230px;"></div>
        </div>
        <div class="chart-card">
          <div class="chart-header">
            <div>
              <h3 class="chart-title">Tren % Kehadiran Bulanan</h3>
              <p class="chart-sub">Rasio hadir terhadap total hari kerja efektif per bulan.</p>
            </div>
          </div>
          <div id="dtAttTrend" style="height:230px;"></div>
        </div>
      </div>

      <div class="chrono-table-wrap">
        <div class="dist-card-header">
          <h3 class="dist-card-title">Rekap Bulanan Kehadiran</h3>
        </div>
        <div class="chrono-table-scroll">
          <table class="chrono-table">
            <thead>
              <tr>
                <th>Bulan</th>
                <th class="num">Hadir</th>
                <th class="num">Sakit</th>
                <th class="num">Izin</th>
                <th class="num">Cuti</th>
                <th class="num">Alpha</th>
                <th class="num">OFF/Libur</th>
                <th class="num">% Hadir</th>
              </tr>
            </thead>
            <tbody>
              ${mKeys.length === 0
                ? `<tr><td colspan="8" style="text-align:center;padding:24px;color:#64748b;">Belum ada data absensi.</td></tr>`
                : mKeys.map(ym => {
                    const o = monthlyMap[ym];
                    const pct = o.eff > 0 ? Math.round((o.h / o.eff) * 1000) / 10 : 0;
                    return `
                      <tr>
                        <td class="mono" style="font-weight:700;">${ym}</td>
                        <td class="num status-txt-h">${o.h}</td>
                        <td class="num">${o.s}</td>
                        <td class="num">${o.i}</td>
                        <td class="num">${o.c}</td>
                        <td class="num status-txt-a">${o.a}</td>
                        <td class="num">${o.off + o.libur}</td>
                        <td class="num" style="font-weight:700;">${pct}%</td>
                      </tr>
                    `;
                  }).join('')}
            </tbody>
          </table>
        </div>
      </div>
    `;

    C.renderDonutChart(document.getElementById('dtAttDonut'), {
      items: [
        { label: 'Hadir (H)', value: summary.hadir, color: '#059669' },
        { label: 'Izin (I)', value: summary.izin, color: '#2563eb' },
        { label: 'Sakit (S)', value: summary.sakit, color: '#d97706' },
        { label: 'Cuti (C)', value: summary.cuti, color: '#7e22ce' },
        { label: 'Alpha (A)', value: summary.alpha, color: '#dc2626' },
        { label: 'OFF / Libur', value: summary.off + summary.libur, color: '#94a3b8' }
      ]
    });

    C.renderLineChart(document.getElementById('dtAttTrend'), {
      labels: mKeys,
      yMax: 100,
      yUnit: '%',
      targetLine: 95,
      series: [{
        label: '% Hadir',
        color: '#059669',
        fill: '#059669',
        data: mKeys.map(ym => monthlyMap[ym].eff > 0 ? Math.round((monthlyMap[ym].h / monthlyMap[ym].eff) * 100) : 0)
      }]
    });
  }

  function renderAchievementFocusView(host, mp, rows, summary) {
    const achRows = rows.filter(r => r.hasAch);

    host.innerHTML = `
      <div class="kpi-grid" style="margin-bottom:16px;">
        <div class="kpi-card">
          <div class="kpi-label">Total Output</div>
          <div class="kpi-value mono">${summary.totalOut.toLocaleString()}</div>
          <div class="kpi-sub">Rata-rata ${summary.avgOutPerHadir.toLocaleString()} / hari hadir</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total WOS</div>
          <div class="kpi-value mono">${summary.totalWos.toLocaleString()}</div>
          <div class="kpi-sub">Rata-rata ${summary.avgWosPerHadir.toLocaleString()} / hari hadir</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Total Downtime</div>
          <div class="kpi-value mono">${summary.totalDt.toLocaleString()} m</div>
          <div class="kpi-sub">Rata-rata ${summary.avgDtPerHadir} menit / hari</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Kepatuhan Target Proses</div>
          <div class="kpi-value mono">${summary.avgTargetPct !== null ? `${summary.avgTargetPct}%` : '-'}</div>
          <div class="kpi-sub">Hijau ${summary.greenDays} · Oranye ${summary.orangeDays} · Merah ${summary.redDays}</div>
        </div>
      </div>

      <div class="charts-grid" style="margin-bottom:16px;">
        <div class="chart-card">
          <div class="chart-header">
            <div>
              <h3 class="chart-title">Tren Harian Output &amp; WOS</h3>
              <p class="chart-sub">Khusus hari-hari hadir dengan pencatatan produksi.</p>
            </div>
          </div>
          <div id="dtAchOutWosChart" style="height:240px;"></div>
        </div>
        <div class="chart-card">
          <div class="chart-header">
            <div>
              <h3 class="chart-title">Tren Downtime Harian (Menit)</h3>
              <p class="chart-sub">Identifikasi lonjakan kendala mesin atau proses.</p>
            </div>
          </div>
          <div id="dtAchDtChart" style="height:240px;"></div>
        </div>
      </div>
    `;

    C.renderLineChart(document.getElementById('dtAchOutWosChart'), {
      labels: achRows.map(r => r.label),
      series: [
        { label: 'Output', color: '#2563eb', fill: '#2563eb', data: achRows.map(r => r.out || 0) },
        { label: 'WOS', color: '#059669', data: achRows.map(r => r.wos || 0) }
      ]
    });

    C.renderGroupedBarChart(document.getElementById('dtAchDtChart'), {
      labels: achRows.map(r => r.label),
      yUnit: 'm',
      series: [
        { label: 'Downtime', color: '#dc2626', data: achRows.map(r => r.dt || 0) }
      ]
    });
  }

  function exportSelectedMpExcel() {
    const mp = getSelectedMp();
    if (!mp) return C.showToast('Pilih MP terlebih dahulu.');
    const startIso = document.getElementById('dtStartDate').value;
    const endIso = document.getElementById('dtEndDate').value;
    const { rows, summary } = C.buildUnifiedMpChronology(mp, mp.line, startIso, endIso);
    const tenure = C.calculateTenure(mp.joinDate);
    const idInfo = C.getIdentityInfo(mp);

    const histStr = (idInfo.history || []).map(h => `${h.oldNik} -> ${h.newNik} (${h.changeDate})`).join('; ') || '-';

    let html = `
      <table>
        <tr><th>Nama MP</th><td>${C.escapeHtml(mp.name)}</td><th>NIK Aktif</th><td>${C.escapeHtml(mp.nik)}</td></tr>
        <tr><th>Line / Section</th><td>${C.escapeHtml(mp.line)} / ${C.escapeHtml(mp.section)}</td><th>Shift</th><td>${C.escapeHtml(mp.shift)}</td></tr>
        <tr><th>Join Date / Masa Kerja</th><td>${C.escapeHtml(mp.joinDate || '-')} (${C.escapeHtml(tenure.formatted)})</td><th>Riwayat NIK</th><td>${C.escapeHtml(histStr)}</td></tr>
        <tr><th>Kehadiran</th><td>${summary.attPct}% (${summary.hadir}H / ${summary.sakit}S / ${summary.izin}I / ${summary.cuti}C / ${summary.alpha}A)</td><th>Rata-rata Output / WOS / % Target</th><td>${summary.avgOutPerHadir} / ${summary.avgWosPerHadir} / ${summary.avgTargetPct !== null ? summary.avgTargetPct + '%' : '-'}</td></tr>
      </table>
      <br>
      <table>
        <thead>
          <tr><th>Tanggal</th><th>Hari</th><th>Status Absensi</th><th>Output</th><th>WOS</th><th>Downtime (m)</th><th>Target Efektif Out</th><th>Target Efektif WOS</th><th>% Pencapaian</th></tr>
        </thead>
        <tbody>
          ${rows.map(r => `
            <tr>
              <td>${C.escapeHtml(r.iso)}</td>
              <td>${C.escapeHtml(r.dayName)}</td>
              <td>${C.escapeHtml(statusLabelText(r.attStatus))}</td>
              <td>${r.hasAch ? r.out : ''}</td>
              <td>${r.hasAch ? r.wos : ''}</td>
              <td>${r.hasAch ? r.dt : ''}</td>
              <td>${r.effOutput || ''}</td>
              <td>${r.effWos || ''}</td>
              <td>${r.combinedPct !== null ? r.combinedPct + '%' : ''}</td>
            </tr>
          `).join('')}
        </tbody>
      </table>
    `;

    C.exportHtmlTableToExcel(
      `Dossier Terpadu — ${mp.name} (${mp.nik}) [${startIso} s/d ${endIso}]`,
      html,
      `Dossier_Terpadu_${mp.nik}_${startIso}_${endIso}.xls`
    );
  }

  function exportAllSummaryExcel() {
    const mps = getFilteredMps();
    if (mps.length === 0) return C.showToast('Tidak ada data MP untuk diexport.');
    const startIso = document.getElementById('dtStartDate').value;
    const endIso = document.getElementById('dtEndDate').value;

    let html = `<table><thead><tr>
      <th>No</th><th>NIK</th><th>Nama</th><th>Line</th><th>Section</th><th>Shift</th>
      <th>Hadir</th><th>Sakit</th><th>Izin</th><th>Cuti</th><th>Alpha</th><th>% Hadir</th>
      <th>Total Output</th><th>Total WOS</th><th>Total DT (m)</th><th>Avg Output/Hr</th><th>Avg % Target</th>
    </tr></thead><tbody>`;

    mps.forEach((mp, idx) => {
      const { summary } = C.buildUnifiedMpChronology(mp, mp.line, startIso, endIso);
      html += `<tr>
        <td>${idx + 1}</td>
        <td>${C.escapeHtml(mp.nik)}</td>
        <td>${C.escapeHtml(mp.name)}</td>
        <td>${C.escapeHtml(mp.line)}</td>
        <td>${C.escapeHtml(mp.section)}</td>
        <td>${C.escapeHtml(mp.shift)}</td>
        <td>${summary.hadir}</td>
        <td>${summary.sakit}</td>
        <td>${summary.izin}</td>
        <td>${summary.cuti}</td>
        <td>${summary.alpha}</td>
        <td>${summary.attPct}%</td>
        <td>${summary.totalOut}</td>
        <td>${summary.totalWos}</td>
        <td>${summary.totalDt}</td>
        <td>${summary.avgOutPerHadir}</td>
        <td>${summary.avgTargetPct !== null ? summary.avgTargetPct + '%' : '-'}</td>
      </tr>`;
    });

    html += `</tbody></table>`;
    C.exportHtmlTableToExcel(
      `Ringkasan Dossier Terpadu (${startIso} s/d ${endIso})`,
      html,
      `Ringkasan_Dossier_Terpadu_${startIso}_${endIso}.xls`
    );
  }

  function ensureSelectedMpRangeSynced(allowAutoDiscover) {
    const sel = getSelectedMp();
    if (!sel || !sel.line) return;
    const startIso = document.getElementById('dtStartDate').value;
    const endIso = document.getElementById('dtEndDate').value;
    pullLineRangeDataFromGsheets(sel.line, startIso, endIso, Boolean(allowAutoDiscover)).then(() => {
      renderDirectory();
      renderDetailPanel();
    });
  }

  function validateDateRangeInputs(changedEl) {
    const startEl = document.getElementById('dtStartDate');
    const endEl = document.getElementById('dtEndDate');
    if (startEl.value && endEl.value && startEl.value > endEl.value) {
      if (changedEl === startEl) endEl.value = startEl.value;
      else startEl.value = endEl.value;
    }
  }

  function bindEvents() {
    document.getElementById('dtLineFilter').addEventListener('change', () => {
      populateSectionDropdown();
      renderDirectory();
      renderDetailPanel();
      ensureSelectedMpRangeSynced(true);
    });
    document.getElementById('dtSectionFilter').addEventListener('change', () => {
      renderDirectory();
      renderDetailPanel();
      ensureSelectedMpRangeSynced(false);
    });
    document.getElementById('dtShiftFilter').addEventListener('change', () => {
      renderDirectory();
      renderDetailPanel();
      ensureSelectedMpRangeSynced(false);
    });
    document.getElementById('dtMpSearch').addEventListener('input', () => {
      renderDirectory();
      renderDetailPanel();
    });

    document.getElementById('dtQuickRange').addEventListener('change', (e) => {
      if (e.target.value !== 'custom') applyQuickRange(e.target.value);
      renderDirectory();
      renderDetailPanel();
      ensureSelectedMpRangeSynced(false);
    });

    document.getElementById('dtStartDate').addEventListener('change', (e) => {
      document.getElementById('dtQuickRange').value = 'custom';
      validateDateRangeInputs(e.target);
      renderDirectory();
      renderDetailPanel();
      ensureSelectedMpRangeSynced(false);
    });
    document.getElementById('dtEndDate').addEventListener('change', (e) => {
      document.getElementById('dtQuickRange').value = 'custom';
      validateDateRangeInputs(e.target);
      renderDirectory();
      renderDetailPanel();
      ensureSelectedMpRangeSynced(false);
    });

    document.getElementById('dtMpList').addEventListener('click', (e) => {
      const item = e.target.closest('.mp-dir-item');
      if (!item) return;
      const newKey = item.dataset.key;
      if (newKey === selectedMpKey) return;
      selectedMpKey = newKey;

      // Fast active-class toggle instead of re-rendering 410 directory items
      const listEl = document.getElementById('dtMpList');
      listEl.querySelectorAll('.mp-dir-item.active').forEach(el => el.classList.remove('active'));
      item.classList.add('active');

      renderDetailPanel();
      ensureSelectedMpRangeSynced(true);
    });

    document.getElementById('btnPullDossierGsheets').addEventListener('click', async () => {
      const btn = document.getElementById('btnPullDossierGsheets');
      if (btn) btn.disabled = true;
      syncedLineMonths.clear();
      discoveredLineMonths.clear();
      isSyncingData = true;
      setSyncNote('Sync ulang Master MP & 8 Line GSheets...', true);
      try {
        const res = await C.syncAllLinesFromGsheets((p) => {
          if (p && p.message) setSyncNote(p.message, true);
        });
        loadAllManpower();
        populateSectionDropdown();
        const activeM = C.getActiveGsheetMonth();
        if (activeM) {
          const daysInM = new Date(activeM.year, activeM.month, 0).getDate();
          const discStart = `${activeM.year}-${C.pad2(activeM.month)}-01`;
          const discEnd = `${activeM.year}-${C.pad2(activeM.month)}-${C.pad2(daysInM)}`;
          const startEl = document.getElementById('dtStartDate');
          const endEl = document.getElementById('dtEndDate');
          if (startEl && endEl && (discEnd < startEl.value || discStart > endEl.value)) {
            startEl.value = discStart;
            endEl.value = discEnd;
            document.getElementById('dtQuickRange').value = 'custom';
          }
        }
        renderDirectory();
        renderDetailPanel();
        setSyncNote(`Tersinkron: ${res.masterCount} MP · ${res.totalAbsEntries.toLocaleString()} abs · ${res.totalAchEntries.toLocaleString()} ach`, false);
        C.showToast(`Sync ulang selesai: ${res.masterCount} MP · ${res.totalAbsEntries.toLocaleString()} absensi · ${res.totalAchEntries.toLocaleString()} achievement.`);
      } catch (_e) {
        await pullMasterFromGsheets(true);
      } finally {
        isSyncingData = false;
        if (btn) btn.disabled = false;
      }
    });
    document.getElementById('btnExportSelectedMp').addEventListener('click', exportSelectedMpExcel);
    document.getElementById('btnExportAllSummary').addEventListener('click', exportAllSummaryExcel);
    const btnResetDt = document.getElementById('btnResetDossierFilter');
    if (btnResetDt) {
      btnResetDt.addEventListener('click', () => {
        document.getElementById('dtLineFilter').value = 'ALL';
        document.getElementById('dtSectionFilter').value = 'ALL';
        document.getElementById('dtShiftFilter').value = 'ALL';
        const searchEl = document.getElementById('dtMpSearch');
        if (searchEl) searchEl.value = '';
        populateSections();
        renderDirectoryList();
        renderDetailPanel();
      });
    }
    document.getElementById('btnSeedDemoDossier').addEventListener('click', () => {
      C.seedUnifiedDemoData(null);
      loadAllManpower();
      populateSectionDropdown();
      renderDirectory();
      renderDetailPanel();
      C.showToast('Data contoh Absensi & Achievement 45 hari berhasil dimuat.');
    });

    // Debounced chart re-render on viewport resize
    let resizeTimer = null;
    window.addEventListener('resize', () => {
      clearTimeout(resizeTimer);
      resizeTimer = setTimeout(() => {
        if (!isSyncingData && getSelectedMp()) renderDetailPanel();
      }, 180);
    });

    C.mountSyncBanner(null, () => {
      loadAllManpower();
      populateSectionDropdown();
      renderDirectory();
      renderDetailPanel();
      C.showToast('Data Dossier Terpadu telah diperbarui sesuai Distribusi MP terbaru.');
    });
  }

  function init() {
    buildDom();
    loadAllManpower();

    const params = getUrlParams();
    if (params.line && params.line !== 'ALL' && C.ALL_LINES.includes(params.line)) {
      document.getElementById('dtLineFilter').value = params.line;
    }
    populateSectionDropdown();
    applyQuickRange('3m');

    const cachedActive = C.getActiveGsheetMonth(params.line !== 'ALL' ? params.line : null);
    if (cachedActive) {
      const daysInM = new Date(cachedActive.year, cachedActive.month, 0).getDate();
      const discStart = `${cachedActive.year}-${C.pad2(cachedActive.month)}-01`;
      const discEnd = `${cachedActive.year}-${C.pad2(cachedActive.month)}-${C.pad2(daysInM)}`;
      const startEl = document.getElementById('dtStartDate');
      const endEl = document.getElementById('dtEndDate');
      if (startEl && endEl && (discEnd < startEl.value || discStart > endEl.value)) {
        startEl.value = discStart;
        endEl.value = discEnd;
        document.getElementById('dtQuickRange').value = 'custom';
      }
    }

    if (params.nik) {
      const targetNorm = C.normalizeNikKey(params.nik);
      const found = allMps.find(m =>
        m.nik === params.nik ||
        C.normalizeNikKey(m.nik) === targetNorm ||
        C.getAllNiksForMp(m).some(an => an === params.nik || C.normalizeNikKey(an) === targetNorm)
      );
      if (found) selectedMpKey = found.mpId || found.nik;
    }

    bindEvents();
    renderDirectory();
    renderDetailPanel();
    if (typeof C.syncAllLineTargetsFromCloud === 'function') {
      C.syncAllLineTargetsFromCloud((ev) => {
        if (isSyncingData) return;
        const selected = getSelectedMp();
        if (!selected) return;
        const selLine = C.resolveMpCanonicalLine(selected);
        if (ev && (ev.bulkInit || !ev.line || ev.line === selLine)) {
          renderDetailPanel();
        }
      });
    }
    pullMasterFromGsheets(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
