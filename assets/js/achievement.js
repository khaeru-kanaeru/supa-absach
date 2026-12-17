(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const CFG = window.APP_CONFIG || {
    line: 'ACCESSORIES',
    scriptUrl: ''
  };

  const ACTIVE_LINE = CFG.line;
  const SCRIPT_URL = (window.MONITORING_CONFIG && window.MONITORING_CONFIG.supabaseUrl) || CFG.scriptUrl || C.DEFAULT_GSHEET_ACH_URL;
  const STORE_PREFIX = 'achievements';
  const URL_PARAMS = new URLSearchParams(window.location.search);
  const APP_MODE = URL_PARAMS.get('mode') === 'leader' ? 'leader' : 'line';
  const IS_LEADER = APP_MODE === 'leader';
  const IS_EMBEDDED = URL_PARAMS.get('embedded') === '1';
  const IS_WIRE_COLLECT = C.canonicalLineName(ACTIVE_LINE) === 'WIRE COLLECT';
  const WC_SHIFT_ROWS = [
    { nik: 'WC_SHIFT_A', mpId: 'WC_SHIFT_A', name: 'Wire Collect Shift A', section: 'WIRE COLLECT', shift: 'Shift A', line: 'WIRE COLLECT', proses: 'DIRECT', joinDate: '', isVirtualShift: true },
    { nik: 'WC_SHIFT_B', mpId: 'WC_SHIFT_B', name: 'Wire Collect Shift B', section: 'WIRE COLLECT', shift: 'Shift B', line: 'WIRE COLLECT', proses: 'DIRECT', joinDate: '', isVirtualShift: true }
  ];
  const syncedAttMonths = new Set();

  let currentMetric = IS_WIRE_COLLECT ? 'OUTPUT' : 'ALL';
  let currentShift = 'ALL'; // Default All Shift
  let currentYear = new Date().getFullYear();
  let currentMonth = new Date().getMonth() + 1;
  let pickerYear = currentYear;
  let activeView = 'grid';
  let activeTargetSubTab = 'main';

  let masterManpowerPool = [];
  let lineManpowerList = [];
  let monthDataCache = {}; // { 'YYYY_MM': { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} } }
  let pendingDeleteNik = null;

  // Target Proses Config: { main: { [section]: { output: num, wos: num } }, matrix: { [section]: { lt1m, 1_3m, 4_6m, 6_12m, gt1y } } }
  let targetConfig = { main: {}, matrix: {} };

  // Input / CC State
  let inputModeType = 'HKW';
  let ccSelectedNiks = new Set();
  let ccSourceTab = 'line';
  let activeDossierMp = null;
  let pendingGridEntrance = true;
  let lastRenderedMpCount = 0;
  let gridAnimTimer = null;

  let activeInputAnchor = { rowIdx: 0, colIdx: 0 }; // colIdx: 0=out, 1=wos, 2=dt
  let activeBulkAnchor = { rowIdx: 0, slotIdx: 0 };
  let bypassInputGatekeeper = false;
  let bypassBulkGatekeeper = false;
  let currentBulkDates = [];
  let currentBulkMps = [];
  let currentBulkMetrics = [];

  /* ================= STORAGE & HELPERS ================= */
  function emptyMonthObj() {
    return { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} };
  }

  function getMonthKey(y, m) {
    return `${y}_${C.pad2(m)}`;
  }

  function getMonthData(y, m) {
    const mk = getMonthKey(y, m);
    if (!monthDataCache[mk]) {
      const loaded = C.loadMonthStore(STORE_PREFIX, ACTIVE_LINE, y, m, emptyMonthObj);
      monthDataCache[mk] = {
        OUTPUT: loaded.OUTPUT || {},
        WOS: loaded.WOS || {},
        DOWNTIME: loaded.DOWNTIME || {},
        STATUS: loaded.STATUS || {}
      };
    }
    return monthDataCache[mk];
  }

  function notifyParent(payload) {
    if (C && typeof C.isSameOriginParent === 'function' ? C.isSameOriginParent() : (window.parent && window.parent !== window)) {
      try {
        const targetOrigin = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : '*';
        window.parent.postMessage(payload, targetOrigin);
      } catch (_e) { /* ignore */ }
    }
  }

  function findMpByNik(list, nik) {
    if (!nik || !Array.isArray(list)) return null;
    const exact = list.find(m => m && m.nik === nik);
    if (exact) return exact;
    const norm = C.normalizeNikKey(nik);
    if (!norm) return null;
    return list.find(m => m && C.normalizeNikKey(m.nik) === norm) || null;
  }

  function saveMonthData(y, m) {
    const mk = getMonthKey(y, m);
    C.saveMonthStore(STORE_PREFIX, ACTIVE_LINE, y, m, monthDataCache[mk] || emptyMonthObj());
  }

  function getMetricVal(metric, mp, y, m, d) {
    const data = getMonthData(y, m);
    const val = C.resolveMpDayValue(data[metric], mp, d);
    return val === '' ? undefined : val;
  }

  function isDayLibur(mp, y, m, d) {
    const data = getMonthData(y, m);
    return C.resolveMpDayValue(data.STATUS, mp, d) === 'LIBUR';
  }

  function setDayValues(nik, y, m, d, outVal, wosVal, dtVal, liburFlag) {
    const data = getMonthData(y, m);
    ['OUTPUT', 'WOS', 'DOWNTIME', 'STATUS'].forEach(k => {
      if (!data[k][nik]) data[k][nik] = {};
    });

    if (liburFlag) {
      data.STATUS[nik][d] = 'LIBUR';
      delete data.OUTPUT[nik][d];
      delete data.WOS[nik][d];
      delete data.DOWNTIME[nik][d];
      return;
    }

    delete data.STATUS[nik][d];
    if (outVal === '' || outVal === null || outVal === undefined) delete data.OUTPUT[nik][d];
    else data.OUTPUT[nik][d] = Number(outVal);

    if (wosVal === '' || wosVal === null || wosVal === undefined) delete data.WOS[nik][d];
    else data.WOS[nik][d] = Number(wosVal);

    if (dtVal === '' || dtVal === null || dtVal === undefined) delete data.DOWNTIME[nik][d];
    else data.DOWNTIME[nik][d] = Number(dtVal);
  }

  function loadTargetConfig() {
    try {
      const raw = C.safeGetItem(`target_proses_${ACTIVE_LINE}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        targetConfig = { main: parsed.main || {}, matrix: parsed.matrix || {} };
      }
    } catch (e) {
      targetConfig = { main: {}, matrix: {} };
    }
  }

  function saveTargetConfig() {
    try {
      C.safeSetItem(`target_proses_${ACTIVE_LINE}`, JSON.stringify(targetConfig));
    } catch (e) { /* ignore */ }
  }

  function applyCloudTargetConfig(nextCfg, skipParentNotify) {
    if (!nextCfg || typeof nextCfg !== 'object') return;
    targetConfig = {
      main: (nextCfg.main && typeof nextCfg.main === 'object') ? nextCfg.main : {},
      matrix: (nextCfg.matrix && typeof nextCfg.matrix === 'object') ? nextCfg.matrix : {}
    };
    saveTargetConfig();
    if (!skipParentNotify) {
      notifyParent({ type: 'targetConfigUpdated', sourceModule: 'ach', line: ACTIVE_LINE, targetConfig, fromCloud: true });
    }
    if (document.getElementById('targetMainReadonlyBody')) {
      renderTargetViews();
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
      if (activeView === 'dossier') renderDossierTable();
    }
  }

  async function syncTargetConfigToCloud(actionLabel) {
    if (!C || typeof C.saveLineTargetConfig !== 'function') {
      saveTargetConfig();
      return { ok: true, localOnly: true };
    }
    return C.saveLineTargetConfig(ACTIVE_LINE, targetConfig, {
      updatedBy: actionLabel || `Achievement (${ACTIVE_LINE})`
    });
  }

  function getAllSections() {
    const set = new Set();
    lineManpowerList.forEach(mp => { if (mp.section && mp.section !== '-') set.add(mp.section); });
    Object.keys(targetConfig.main || {}).forEach(s => { if (s && s !== '-') set.add(s); });
    Object.keys(targetConfig.matrix || {}).forEach(s => { if (s && s !== '-') set.add(s); });
    return Array.from(set).sort();
  }

  function getSectionMainTarget(section) {
    const t = targetConfig.main[section];
    return {
      output: t && Number(t.output) > 0 ? Number(t.output) : 0,
      wos: t && Number(t.wos) > 0 ? Number(t.wos) : 0
    };
  }

  function getSectionMatrixRow(section) {
    const row = targetConfig.matrix[section] || {};
    const out = {};
    C.TENURE_BUCKETS.forEach(b => {
      out[b.key] = row[b.key] !== undefined && row[b.key] !== '' ? Number(row[b.key]) : b.defaultPct;
    });
    return out;
  }

  function getEffectiveTargetForMp(mp) {
    const sec = mp.section || '-';
    const base = getSectionMainTarget(sec);
    const tenure = C.calculateTenure(mp.joinDate);
    const matrixRow = getSectionMatrixRow(sec);
    const factorPct = matrixRow[tenure.bucketKey] ?? 100;
    const factor = factorPct / 100;

    return {
      section: sec,
      tenure,
      factorPct,
      baseOutput: base.output,
      baseWos: base.wos,
      effOutput: base.output > 0 ? Math.round(base.output * factor) : 0,
      effWos: base.wos > 0 ? Math.round(base.wos * factor) : 0
    };
  }

  function getAttainmentClass(actual, effTarget) {
    if (actual === undefined || actual === '' || !effTarget || effTarget <= 0) return '';
    const pct = (Number(actual) / effTarget) * 100;
    if (pct >= 91) return 'ach-green';
    if (pct >= 71) return 'ach-orange';
    return 'ach-red';
  }

  function getAttainmentColorHex(pct) {
    if (pct === null) return '#64748b';
    if (pct >= 91) return '#15803d';
    if (pct >= 71) return '#c2410c';
    return '#b91c1c';
  }

  function getCcPersistKey(dateVal) {
    return `cc_sel_ach_${ACTIVE_LINE}_${dateVal}`;
  }

  function loadCcSelection(dateVal) {
    try {
      const raw = C.safeGetItem(getCcPersistKey(dateVal));
      if (raw) {
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) return new Set(arr);
      }
    } catch (e) { /* ignore */ }
    return new Set();
  }

  function saveCcSelection(dateVal) {
    try {
      C.safeSetItem(getCcPersistKey(dateVal), JSON.stringify(Array.from(ccSelectedNiks)));
    } catch (e) { /* ignore */ }
  }

  function getActiveManpower() {
    const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
    if (IS_WIRE_COLLECT) {
      return WC_SHIFT_ROWS.filter(row => {
        if (currentShift !== 'ALL' && row.shift !== currentShift) return false;
        if (q && !`${row.name} ${row.shift}`.toLowerCase().includes(q)) return false;
        return true;
      });
    }
    return lineManpowerList.filter(mp => {
      if (!C.matchesShiftFilter(mp.shift, currentShift)) return false;
      if (q && !`${mp.name} ${mp.nik} ${mp.section || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  /* ================= BUILD APP DOM ================= */
  function buildAppDom() {
    document.body.className = 'theme-ach';
    const lineCode = C.getLineCode(ACTIVE_LINE);
    const modeQs = IS_LEADER ? '?mode=leader' : '';

    document.body.innerHTML = `
      ${!IS_EMBEDDED ? `
        <header class="app-header">
          <div class="header-brand">
            <div class="brand-badge" aria-hidden="true">
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>
            </div>
            <div class="brand-titles">
              <h1 class="brand-title">LINE ${C.escapeHtml(ACTIVE_LINE)}</h1>
              <p class="brand-sub" id="lineHeaderBadge">Achievement Monitoring${IS_LEADER ? ' · View Only' : ''}</p>
            </div>
          </div>

          <div class="header-center">
            <div class="module-switch" role="tablist" aria-label="Pilih Modul">
              <a href="${C.appUrl(`line.html?line=${lineCode}&module=abs${IS_LEADER ? '&mode=leader' : ''}`)}" class="module-switch-btn" title="Beralih ke Absensi Line ${C.escapeHtml(ACTIVE_LINE)}">Absensi</a>
              <span class="module-switch-btn active-ach" aria-current="page">Achievements</span>
            </div>
            <nav class="nav-tabs" aria-label="Tampilan">
              <button type="button" class="nav-tab active" data-view="grid" id="tabBtnGrid">Sheet Grid</button>
              <button type="button" class="nav-tab" data-view="charts" id="tabBtnCharts">Insights &amp; Grafik</button>
              <button type="button" class="nav-tab" data-view="dossier" id="tabBtnDossier">Dossier MP</button>
              <button type="button" class="nav-tab" data-view="target" id="tabBtnTarget">Target Proses</button>
            </nav>
          </div>

          <div class="header-right">
            <button type="button" class="btn btn-sm" id="btnForceRefreshLine" title="Force Refresh: Tarik paksa Master MP (GSheets) &amp; data achievement + absensi terbaru dari Supabase (abaikan cache sesi)">
              ${C.ICONS.refresh}
              <span>Force Refresh</span>
            </button>
            ${IS_LEADER
              ? `<span class="badge-viewonly" title="Akses Leader hanya lihat">View Only</span>`
              : `<button type="button" class="btn btn-sm" id="btnOpenMpMgmt">${C.ICONS.users}<span>Manajemen MP</span></button>
                 <button type="button" class="btn btn-sm btn-orange" id="btnOpenBulkEdit" title="Edit Achievement">${C.ICONS.edit}<span>Edit Achievement</span></button>`
            }
            <button type="button" class="btn btn-sm" id="btnExportCsv" title="Export Excel" aria-label="Export Excel">${C.ICONS.excel}<span>Export Excel</span></button>
          </div>
        </header>
      ` : ''}

      <section class="app-toolbar" id="mainToolbar">
        <div class="toolbar-group">
          ${IS_WIRE_COLLECT ? `
            <div class="segmented" id="metricSegmented">
              <button type="button" class="seg-btn active" data-metric="OUTPUT">Output Per Shift</button>
            </div>
          ` : `
            <div class="segmented" id="metricSegmented">
              <button type="button" class="seg-btn active" data-metric="ALL">ALL</button>
              <button type="button" class="seg-btn" data-metric="OUTPUT">Output</button>
              <button type="button" class="seg-btn" data-metric="WOS">WOS</button>
              <button type="button" class="seg-btn" data-metric="DOWNTIME">Downtime</button>
            </div>
          `}

          <span class="toolbar-divider"></span>

          <select id="shiftFilter" class="ctrl-select" aria-label="Filter Shift">
            <option value="ALL" selected>All Shift</option>
            <option value="Shift A">Shift A</option>
            <option value="Shift B">Shift B</option>
            ${IS_WIRE_COLLECT ? '' : '<option value="Non-shift">Non-shift</option>'}
          </select>

          <div class="month-picker-wrap" id="monthPickerWrapper">
            <button type="button" class="btn" id="monthPickerBtn">
              ${C.ICONS.calendar}
              <span id="monthPickerLabel">${C.MONTH_LABELS[currentMonth - 1]} ${currentYear}</span>
            </button>
            <div class="month-popover hidden" id="monthPickerPopover">
              <div class="month-popover-head">
                <button type="button" class="month-year-btn" id="btnPrevYear">${C.ICONS.chevronLeft}</button>
                <span class="month-year-label mono" id="pickerYearDisplay">${currentYear}</span>
                <button type="button" class="month-year-btn" id="btnNextYear">${C.ICONS.chevronRight}</button>
              </div>
              <div class="month-grid" id="monthGridContainer"></div>
            </div>
          </div>

          <div class="search-box">
            ${C.ICONS.search}
            <input type="text" id="searchInput" class="ctrl-input" placeholder="Cari MP..." title="Cari NIK, Nama, atau Section">
          </div>
        </div>

        <div class="toolbar-group toolbar-actions">
          <button type="button" class="btn btn-export-img" id="btnOpenExportImg" title="Export Output Harian ke Gambar (1 Halaman)">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></svg>
            <span>Export Gambar</span>
          </button>
          ${!IS_LEADER ? `
            <span class="toolbar-divider"></span>
            <button type="button" class="btn btn-primary" id="btnOpenInputChoice" title="Input Achievement">${C.ICONS.plus}<span>Input</span></button>
          ` : ''}
        </div>
      </section>

      <!-- VIEW 1: SHEET GRID -->
      <main class="view-pane" id="viewGrid">
        <div class="view-scroll custom-scroll" id="gridScrollContainer">
          <table class="sheet-table" id="achievementTable">
            <thead id="tableHeader"></thead>
            <tbody id="tableBody"></tbody>
            <tfoot id="tableFooter"></tfoot>
          </table>
          <div id="gridEmptyState" class="empty-state hidden">
            <div class="empty-state-title">Belum ada data Manpower DIRECT di Line ${C.escapeHtml(ACTIVE_LINE)}</div>
            <div class="empty-state-desc">${IS_LEADER
              ? 'Belum ada data achievement atau daftar manpower yang tercatat untuk line ini.'
              : 'Data manpower sedang dimuat atau belum tersedia di line ini. Gunakan Manajemen MP untuk menambah operator.'}</div>
          </div>
        </div>

        <button type="button" class="floating-today-btn is-hidden" id="floatingTodayBtn" title="Geser ke tanggal hari ini">
          ${C.ICONS.today}
          <span>Today</span>
        </button>

        <footer class="status-footer">
          <div style="display:flex;align-items:center;gap:14px;flex-wrap:wrap;">
            <span>Total Manpower: <strong class="mono" id="footerTotalMP">0</strong></span>
            <span style="color:#cbd5e1;">|</span>
            <div class="legend-inline">
              <span class="legend-item"><span class="legend-swatch" style="background:#dcfce7;border:1px solid #86efac;"></span>&ge; 91% Target</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#ffedd5;border:1px solid #fdba74;"></span>71–90% Target</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#fee2e2;border:1px solid #fca5a5;"></span>&le; 70% Target</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#f1f5f9;border:1px solid #cbd5e1;"></span>L Libur (Non-CC)</span>
            </div>
          </div>
          <div style="font-size:11px;color:#64748b;">Hover sel nilai / NIK / Nama MP untuk detail</div>
        </footer>
      </main>

      <!-- VIEW 2: INSIGHTS & GRAFIK -->
      <main class="view-pane hidden" id="viewCharts">
        <div class="page-scroll custom-scroll">
          <div class="page-container">
            <div class="kpi-grid">
              <div class="kpi-card">
                <span class="kpi-label">Total Output (Pcs)</span>
                <span class="kpi-value tabular" style="color:#2563eb;" id="kpiTotalOutput">0</span>
                <span class="kpi-sub">Akumulasi produksi fisik bulan ini</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Total WOS (Qty)</span>
                <span class="kpi-value tabular" style="color:#4f46e5;" id="kpiTotalWos">0</span>
                <span class="kpi-sub">Akumulasi standar kuantitas</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Rasio Output vs WOS</span>
                <span class="kpi-value tabular" style="color:#059669;" id="kpiEffRatio">0%</span>
                <span class="kpi-sub">Pencapaian terhadap standar</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Total Downtime (Menit)</span>
                <span class="kpi-value tabular" style="color:#dc2626;" id="kpiTotalDowntime">0</span>
                <span class="kpi-sub">Akumulasi stop line tercatat</span>
              </div>
            </div>

            <div class="charts-row">
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Tren Harian Output vs WOS</h3>
                    <p class="panel-desc">Perbandingan total produksi harian terhadap WOS</p>
                  </div>
                </div>
                <div class="chart-stage" id="chartOutputWos"></div>
              </div>
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Distribusi Pencapaian Target</h3>
                    <p class="panel-desc">Proporsi pencapaian Output (&ge;91%, 71-90%, &le;70%)</p>
                  </div>
                </div>
                <div class="chart-stage" id="chartTargetDist"></div>
              </div>
            </div>

            <div class="charts-row-equal">
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Tren Downtime Harian (Menit)</h3>
                    <p class="panel-desc">Fluktuasi kendala harian sepanjang bulan</p>
                  </div>
                </div>
                <div class="chart-stage-sm" id="chartDowntime"></div>
              </div>
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Top 10 Output Manpower</h3>
                    <p class="panel-desc">Peringkat akumulasi output tertinggi bulan ini</p>
                  </div>
                </div>
                <div class="chart-stage-sm" id="chartTopPerformers"></div>
              </div>
            </div>
          </div>
        </div>
      </main>

      <!-- VIEW 3: DOSSIER MP -->
      <main class="view-pane hidden" id="viewDossier">
        <div class="app-toolbar">
          <div class="toolbar-group">
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="field-label">Dari</span>
              <input type="date" id="dossierStartDate" class="ctrl-date">
            </div>
            <div style="display:flex;align-items:center;gap:6px;">
              <span class="field-label">Sampai</span>
              <input type="date" id="dossierEndDate" class="ctrl-date">
            </div>
            <select id="dossierShiftFilter" class="ctrl-select">
              <option value="ALL">Semua Shift</option>
              <option value="Shift A">Shift A</option>
              <option value="Shift B">Shift B</option>
              <option value="Non-shift">Non-shift</option>
            </select>
            <select id="dossierSectionFilter" class="ctrl-select">
              <option value="ALL">Semua Section</option>
            </select>
            <div class="search-box">
              ${C.ICONS.search}
              <input type="text" id="dossierSearch" class="ctrl-input" placeholder="Cari Manpower...">
            </div>
          </div>
          <div class="toolbar-group">
            <button type="button" class="btn btn-success" id="btnExportDossierExcel">${C.ICONS.excel}<span>Ekspor Dossier Excel (.xls)</span></button>
          </div>
        </div>

        <div class="page-scroll custom-scroll" style="display:flex;flex-direction:column;gap:16px;">
          <div class="kpi-grid">
            <div class="kpi-card">
              <span class="kpi-label">Rata-Rata Output / Hari</span>
              <span class="kpi-value tabular" style="color:#2563eb;font-size:21px;" id="dossierDailyAvgOut">0 Pcs/Hr</span>
              <span class="kpi-sub">Klik 2x pada nama MP untuk grafik detail</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Rata-Rata Output / Minggu</span>
              <span class="kpi-value tabular" style="color:#4f46e5;font-size:21px;" id="dossierWeeklyAvgOut">0 Pcs/Mgg</span>
              <span class="kpi-sub">Total produksi per minggu</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Rasio Out / WOS</span>
              <span class="kpi-value tabular" style="color:#059669;font-size:21px;" id="dossierAchRatio">0%</span>
              <span class="kpi-sub">Efisiensi periode terpilih</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Rata-Rata Downtime / Hari</span>
              <span class="kpi-value tabular" style="color:#dc2626;font-size:21px;" id="dossierDailyAvgDt">0 Mnt/Hr</span>
              <span class="kpi-sub">Rata-rata harian periode</span>
            </div>
          </div>

          <div class="data-table-wrap custom-scroll">
            <table class="data-table" id="dossierTable">
              <thead>
                <tr>
                  <th class="text-center" style="width:46px;">No</th>
                  <th>NIK</th>
                  <th>Nama Manpower <span style="font-weight:500;color:#64748b;">(Klik 2x untuk detail)</span></th>
                  <th>Section</th>
                  <th>Shift</th>
                  <th class="text-center">Hari Kerja</th>
                  <th class="text-right">Total Output</th>
                  <th class="text-right">Total WOS</th>
                  <th class="text-right">Total DT</th>
                  <th class="text-right">Rata2/Hr</th>
                  <th class="text-right">Rata2/Mgg</th>
                  <th class="text-right">Rata2/Bln</th>
                  <th class="text-center">Out/WOS</th>
                  <th class="text-center">% Target</th>
                </tr>
              </thead>
              <tbody id="dossierTableBody" class="tabular"></tbody>
            </table>
          </div>
        </div>
      </main>

      <!-- VIEW 4: TARGET PROSES -->
      <main class="view-pane hidden" id="viewTarget">
        <div class="app-toolbar">
          <div class="toolbar-group">
            <div class="segmented">
              <button type="button" class="seg-btn active" id="subTabTargetMain">Target Utama per Section</button>
              <button type="button" class="seg-btn" id="subTabTargetMatrix">Matrix % Masa Kerja</button>
            </div>
          </div>
          <div class="toolbar-group">
            ${!IS_LEADER ? `
              <button type="button" class="btn btn-primary" id="btnOpenTargetEditModal">${C.ICONS.edit}<span>Edit Target</span></button>
              <button type="button" class="btn btn-primary hidden" id="btnOpenMatrixEditModal">${C.ICONS.edit}<span>Edit Matrix</span></button>
            ` : `<span class="badge-viewonly">View Only</span>`}
          </div>
        </div>

        <div class="page-scroll custom-scroll">
          <div class="page-container">
            <!-- Sub-tab 1: Main Target Read-only -->
            <div id="targetMainPanel" class="panel-card">
              <div class="panel-head">
                <div>
                  <h3 class="panel-title">Target Utama Output &amp; WOS — Line ${C.escapeHtml(ACTIVE_LINE)}</h3>
                  <p class="panel-desc">Tabel bersifat read-only. Klik tombol Edit Target di kanan atas untuk mengubah nilai per section. Warna Sheet Grid otomatis mengikuti ambang &le;70% (Merah), 71-90% (Oranye), dan &ge;91% (Hijau).</p>
                </div>
              </div>
              <div class="data-table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th class="text-center" style="width:52px;">No</th>
                      <th>Section / Proses</th>
                      <th class="text-right">Target Output (Pcs / Hari)</th>
                      <th class="text-right">Target WOS (Qty / Hari)</th>
                      <th class="text-center">Jumlah MP</th>
                    </tr>
                  </thead>
                  <tbody id="targetMainReadonlyBody" class="tabular"></tbody>
                </table>
              </div>
            </div>

            <!-- Sub-tab 2: Matrix % Masa Kerja Read-only -->
            <div id="targetMatrixPanel" class="panel-card hidden">
              <div class="panel-head">
                <div>
                  <h3 class="panel-title">Matrix % Pencapaian Output &amp; WOS Berdasarkan Masa Kerja</h3>
                  <p class="panel-desc">Menyesuaikan target efektif manpower sesuai lama bekerja (dihitung dari Join Date). Tabel read-only — klik Edit Matrix untuk mengubah persentase per section.</p>
                </div>
              </div>
              <div class="data-table-wrap">
                <table class="data-table">
                  <thead>
                    <tr>
                      <th class="text-center" style="width:52px;">No</th>
                      <th>Section / Proses</th>
                      ${C.TENURE_BUCKETS.map(b => `<th class="text-center">${C.escapeHtml(b.label)}</th>`).join('')}
                    </tr>
                  </thead>
                  <tbody id="targetMatrixReadonlyBody" class="tabular"></tbody>
                </table>
              </div>
            </div>
          </div>
        </div>
      </main>

      <!-- MODAL: EDIT TARGET UTAMA (FLOATING MODAL + ENTER FLOW) -->
      <div class="modal-backdrop hidden" id="editTargetModal">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Edit Target Utama per Section</h2>
              <p class="modal-subtitle">Tekan Enter untuk berpindah ke kolom sebelahnya (Output &rarr; WOS &rarr; baris selanjutnya).</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseEditTarget" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-controls" style="justify-content:space-between;">
            <div style="display:flex;gap:8px;align-items:center;flex:1;">
              <input type="text" id="newSectionNameInput" class="ctrl-input" placeholder="Tambah nama section baru (opsional)...">
              <button type="button" class="btn btn-sm" id="btnAddCustomSection">${C.ICONS.plus}<span>Tambah Section</span></button>
            </div>
          </div>
          <div class="modal-body flush custom-scroll" id="editTargetTableWrap" style="max-height:54vh;"></div>
          <div class="modal-footer">
            <span style="font-size:11.5px;color:#64748b;">Tutup lewat tombol × di kanan atas jika tidak jadi menyimpan.</span>
            <button type="button" class="btn btn-primary" id="btnSaveTargetMain">${C.ICONS.save}<span>Simpan Target</span></button>
          </div>
        </div>
      </div>

      <!-- MODAL: EDIT MATRIX MASA KERJA (FLOATING MODAL + ENTER FLOW) -->
      <div class="modal-backdrop hidden" id="editMatrixModal">
        <div class="modal-card modal-lg">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Edit Matrix % Masa Kerja per Section</h2>
              <p class="modal-subtitle">Isi persentase target (0–200%). Tekan Enter untuk berpindah sel ke kanan lalu baris berikutnya.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseEditMatrix" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-body flush custom-scroll" id="editMatrixTableWrap" style="max-height:58vh;"></div>
          <div class="modal-footer">
            <span style="font-size:11.5px;color:#64748b;">Contoh: 80 berarti target efektif = 80% dari Target Utama section.</span>
            <button type="button" class="btn btn-primary" id="btnSaveTargetMatrix">${C.ICONS.save}<span>Simpan Matrix</span></button>
          </div>
        </div>
      </div>

      <!-- MODAL: PILIHAN MODE INPUT (HKW vs CC) -->
      <div class="modal-backdrop hidden" id="modeChoiceModal">
        <div class="modal-card modal-sm">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Pilih Jenis Input Achievement</h2>
              <p class="modal-subtitle">Tentukan apakah input untuk Hari Kerja Wajib atau Lembur (CC)</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseModeChoice" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-body">
            <div class="mode-choice-grid">
              <button type="button" class="mode-choice-card" id="btnChooseHkw">
                <span class="mode-choice-title">HKW</span>
                <span class="mode-choice-desc">Hari Kerja Wajib normal sesuai shift penempatan manpower pada line ini.</span>
              </button>
              <button type="button" class="mode-choice-card" id="btnChooseCc">
                <span class="mode-choice-title">CC (Cash Carry)</span>
                <span class="mode-choice-desc">Lembur khusus. Pilih peserta CC terlebih dahulu; sisa MP di line berstatus Libur.</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- MODAL: PILIH PESERTA CC -->
      <div class="modal-backdrop hidden" id="ccSelectModal">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Pilih Peserta CC (Cash Carry / Lembur)</h2>
              <p class="modal-subtitle">Pilih manpower yang masuk lembur. Sisa MP di line otomatis berstatus Libur.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseCcSelect" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="modal-controls">
            <div class="field-col">
              <label class="field-label" for="ccDateInput">Tanggal CC</label>
              <input type="date" id="ccDateInput" class="ctrl-date">
            </div>
            <div class="field-col">
              <label class="field-label">Sumber MP</label>
              <div class="segmented">
                <button type="button" class="seg-btn active" id="ccTabLine">Line Ini</button>
                <button type="button" class="seg-btn" id="ccTabDb">Dari Database MP</button>
              </div>
            </div>
            <div class="field-col">
              <label class="field-label" for="ccShiftFilter">Shift</label>
              <select id="ccShiftFilter" class="ctrl-select">
                <option value="ALL">Semua Shift</option>
                <option value="Shift A">Shift A</option>
                <option value="Shift B">Shift B</option>
                <option value="Non-shift">Non-shift</option>
              </select>
            </div>
            <div class="field-col">
              <label class="field-label" for="ccSectionFilter">Section / Proses</label>
              <select id="ccSectionFilter" class="ctrl-select">
                <option value="ALL">Semua Section</option>
              </select>
            </div>
            <div class="field-col" style="flex:1;min-width:170px;">
              <label class="field-label" for="ccSearchInput">Cari Nama / NIK</label>
              <input type="text" id="ccSearchInput" class="ctrl-input" style="min-width:0;width:100%;" placeholder="Ketik nama / NIK...">
            </div>
          </div>

          <div style="padding:10px 20px;background:#f8fafc;border-bottom:1px solid var(--border-hairline);display:flex;align-items:center;justify-content:space-between;">
            <label class="check-label">
              <input type="checkbox" id="ccSelectAllCheckbox">
              <span>Pilih Semua (Daftar Tampil)</span>
            </label>
            <span style="font-size:12px;color:#475569;">Terpilih: <strong class="mono" id="ccSelectedCount">0</strong> MP</span>
          </div>

          <div class="modal-body flush custom-scroll" id="ccListContainer" style="max-height:46vh;"></div>

          <div class="modal-footer">
            <span style="font-size:11.5px;color:#64748b;">Pilihan tersimpan otomatis jika modal tertutup.</span>
            <button type="button" class="btn btn-primary" id="btnConfirmCcSelection">Konfirmasi Peserta CC &rarr;</button>
          </div>
        </div>
      </div>

      <!-- MODAL: INPUT ACHIEVEMENT (CLEAN EXCEL CELLS + LEAN ENTER FLOW) -->
      <div class="modal-backdrop hidden" id="inputModal">
        <div class="modal-card modal-lg">
          <div class="modal-header">
            <div>
              <h2 class="modal-title" id="achievementModalTitle">Input Achievement Produksi</h2>
              <p class="modal-subtitle" id="achievementModalSubtitle">Tekan Enter untuk pindah cepat, atau klik sel &amp; langsung Ctrl+V cell dari Excel.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseInputModal" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="modal-controls">
            <div class="field-col">
              <label class="field-label" for="modalDate">Tanggal Kerja</label>
              <input type="date" id="modalDate" class="ctrl-date">
            </div>
            <div class="field-col" id="modalShiftWrap">
              <label class="field-label" for="modalShift">Shift Penempatan</label>
              <select id="modalShift" class="ctrl-select">
                <option value="">-- Pilih Shift --</option>
                <option value="Shift A">Shift A</option>
                <option value="Shift B">Shift B</option>
                <option value="Non-shift">Non-shift</option>
              </select>
            </div>
            <div class="field-col" style="flex:1;min-width:170px;">
              <label class="field-label" for="modalSearch">Cari Manpower</label>
              <input type="text" id="modalSearch" class="ctrl-input" style="min-width:0;width:100%;" placeholder="Ketik nama / NIK...">
            </div>
            <div class="field-col hidden" id="btnEditCcWrap">
              <label class="field-label">&nbsp;</label>
              <button type="button" class="btn btn-secondary" id="btnBackToEditCc">${C.ICONS.users}<span>Edit Peserta CC</span></button>
            </div>
            ${IS_WIRE_COLLECT ? '' : `<label class="check-label" style="padding-bottom:6px;" title="Buka semua MP untuk input/paste Achievement meski absensi belum diisi">
              <input type="checkbox" id="inputBypassGatekeeper">
              <span>Bypass Absensi</span>
            </label>`}
            <div class="field-col">
              <label class="field-label">&nbsp;</label>
              <button type="button" class="btn btn-secondary" id="btnToggleInputPaste" title="Tempel raw cell dari Excel (atau klik sel &amp; Ctrl+V)">${C.ICONS.excel}<span>Tempel Excel</span></button>
            </div>
          </div>

          <div class="excel-paste-drawer hidden" id="inputPasteDrawer">
            <div class="excel-paste-head">
              <span class="excel-paste-title">Tempel Raw Cell Excel (Auto-Parse &amp; Auto-Arah)</span>
              <span class="excel-paste-hint">Baris baru (↓) isi ke bawah antar MP di tanggal sama · Tab/spasi lebar (→) isi ke kanan (Out/WOS/DT atau otomatis buka Multi-Hari antar tanggal)</span>
            </div>
            <textarea id="inputPasteTextarea" class="excel-paste-textarea" rows="3" placeholder="Klik di sini lalu tekan Ctrl+V dari Excel..."></textarea>
            <div class="excel-paste-foot">
              <span class="excel-paste-meta" id="inputPastePreview">Atau klik salah satu sel di tabel lalu langsung tekan Ctrl+V.</span>
              <div class="excel-paste-actions">
                <button type="button" class="btn btn-sm" id="btnCloseInputPaste">Tutup</button>
                <button type="button" class="btn btn-sm btn-primary" id="btnApplyInputPaste">Terapkan</button>
              </div>
            </div>
          </div>

          <div class="gatekeeper-summary-bar hidden" id="achGatekeeperBar"></div>

          <div class="modal-body flush custom-scroll" id="modalMpContainer" style="max-height:54vh;"></div>

          <div class="modal-footer">
            <span class="paste-anchor-status" id="achDailyAnchorLabel">Klik sel/kolom awal lalu tekan Ctrl+V langsung di kolomnya.</span>
            <button type="button" class="btn btn-primary" id="btnSaveAchievements">${C.ICONS.save}<span>Simpan Nilai</span></button>
          </div>
        </div>
      </div>

      <!-- MODAL: ISI ABSENSI CEPAT (GATEKEEPER INLINE) -->
      <div class="modal-backdrop hidden" id="quickAttGateModal">
        <div class="modal-card modal-lg">
          <div class="modal-header">
            <div>
              <h2 class="modal-title" id="quickAttTitle">Isi Absensi (Gatekeeper Achievement)</h2>
              <p class="modal-subtitle" id="quickAttSub">Validasi kehadiran terlebih dahulu agar MP Hadir (H) terbuka untuk input Achievement.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseQuickAtt" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div style="padding:10px 20px;background:#f8fafc;border-bottom:1px solid var(--border-hairline);display:flex;align-items:center;justify-content:space-between;gap:12px;">
            <label class="check-label">
              <input type="checkbox" id="quickAttAllHadir">
              <span>Hadir Semua (H)</span>
            </label>
            <span class="mono" style="font-size:11.5px;color:#475569;" id="quickAttInfoLabel"></span>
          </div>
          <div class="modal-body flush custom-scroll" id="quickAttTableWrap" style="max-height:52vh;"></div>
          <div class="modal-footer">
            <span style="font-size:11.5px;color:#64748b;">Tutup dengan × di kanan atas untuk membatalkan.</span>
            <button type="button" class="btn btn-success" id="btnSaveQuickAtt">${C.ICONS.save}<span>Simpan Absensi &amp; Buka Achievement</span></button>
          </div>
        </div>
      </div>

      <!-- MODAL: EDIT MULTI-HARI ACHIEVEMENTS (EXCEL STYLE) -->
      <div class="modal-backdrop hidden" id="bulkEditModal">
        <div class="modal-card modal-xl">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Edit Achievement Multi-Hari (Tampilan Spreadsheet)</h2>
              <p class="modal-subtitle">Klik sel lalu Ctrl+V langsung dari Excel (auto-parse kolom NIK, Nama, Tanggal &amp; Out/WOS/DT), atau Enter untuk sel berikutnya.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseBulkEdit" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="modal-controls">
            <div class="field-col">
              <label class="field-label" for="bulkStartDate">Dari Tanggal</label>
              <input type="date" id="bulkStartDate" class="ctrl-date">
            </div>
            <div class="field-col">
              <label class="field-label" for="bulkEndDate">Sampai Tanggal</label>
              <input type="date" id="bulkEndDate" class="ctrl-date">
            </div>
            <div class="field-col ${IS_WIRE_COLLECT ? 'hidden' : ''}">
              <label class="field-label" for="bulkMetricFilter">Metrik</label>
              <select id="bulkMetricFilter" class="ctrl-select">
                ${IS_WIRE_COLLECT
                  ? '<option value="OUTPUT" selected>Output Only</option>'
                  : '<option value="ALL">ALL (Out / WOS / DT)</option><option value="OUTPUT">Output</option><option value="WOS">WOS</option><option value="DOWNTIME">Downtime</option>'}
              </select>
            </div>
            <div class="field-col">
              <label class="field-label" for="bulkShiftFilter">Shift</label>
              <select id="bulkShiftFilter" class="ctrl-select">
                ${IS_WIRE_COLLECT ? '' : '<option value="">-- Pilih Shift --</option>'}
                <option value="Shift A">Shift A</option>
                <option value="Shift B">Shift B</option>
                ${IS_WIRE_COLLECT ? '' : '<option value="Non-shift">Non-shift</option>'}
                <option value="ALL">Semua Shift</option>
              </select>
            </div>
            <div class="field-col">
              <label class="field-label" for="bulkSectionFilter">Section</label>
              <select id="bulkSectionFilter" class="ctrl-select">
                <option value="ALL">Semua Section</option>
              </select>
            </div>
            <div class="field-col" style="flex:1;min-width:140px;">
              <label class="field-label" for="bulkSearch">Cari</label>
              <input type="text" id="bulkSearch" class="ctrl-input" style="min-width:0;width:100%;" placeholder="Nama / NIK...">
            </div>
            ${IS_WIRE_COLLECT ? '' : `<label class="check-label" style="padding-bottom:6px;" title="Buka semua sel untuk input/paste Achievement meski absensi belum diisi">
              <input type="checkbox" id="bulkBypassGatekeeper">
              <span>Bypass Absensi</span>
            </label>`}
            <div class="field-col">
              <label class="field-label">&nbsp;</label>
              <button type="button" class="btn btn-secondary" id="btnToggleBulkPaste" title="Tempel raw cell dari Excel (atau klik sel &amp; Ctrl+V)">${C.ICONS.excel}<span>Tempel Excel</span></button>
            </div>
          </div>

          <div class="excel-paste-drawer hidden" id="bulkPasteDrawer">
            <div class="excel-paste-head">
              <span class="excel-paste-title">Tempel Raw Cell Excel ke Spreadsheet (Auto-Parse &amp; Auto-Arah)</span>
              <span class="excel-paste-hint">Baris baru (↓) isi ke bawah antar MP di tanggal sama · Tab/spasi lebar (→) isi ke kanan antar tanggal di MP sama</span>
            </div>
            <textarea id="bulkPasteTextarea" class="excel-paste-textarea" rows="3" placeholder="Klik di sini lalu tekan Ctrl+V dari Excel..."></textarea>
            <div class="excel-paste-foot">
              <span class="excel-paste-meta" id="bulkPastePreview">Atau klik salah satu sel di tabel lalu tekan Ctrl+V langsung.</span>
              <div class="excel-paste-actions">
                <button type="button" class="btn btn-sm" id="btnCloseBulkPaste">Tutup</button>
                <button type="button" class="btn btn-sm btn-primary" id="btnApplyBulkPaste">Terapkan</button>
              </div>
            </div>
          </div>

          <div class="modal-body flush custom-scroll" id="bulkEditTableWrap" style="max-height:58vh;"></div>

          <div class="modal-footer">
            <span class="paste-anchor-status" id="achBulkAnchorLabel">Klik sel/kolom awal lalu tekan Ctrl+V langsung di sel tersebut.</span>
            <button type="button" class="btn btn-primary" id="btnSaveBulkEdit">${C.ICONS.save}<span>Simpan Perubahan</span></button>
          </div>
        </div>
      </div>

      <!-- MODAL: INDIVIDUAL MP DOSSIER (DOUBLE CLICK) -->
      <div class="modal-backdrop hidden" id="mpDossierModal">
        <div class="modal-card modal-lg">
          <div class="modal-header">
            <div>
              <h2 class="modal-title" id="mpDossierTitle">Dossier Personal Achievement</h2>
              <p class="modal-subtitle" id="mpDossierSub"></p>
            </div>
            <button type="button" class="modal-close" id="btnCloseMpDossier" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="modal-controls">
            <div class="field-col">
              <label class="field-label" for="mpDossierPreset">Rentang Cepat</label>
              <select id="mpDossierPreset" class="ctrl-select">
                <option value="3m">3 Bulan Terakhir</option>
                <option value="1y">1 Tahun Terakhir</option>
                <option value="all">Seluruh Data MP</option>
                <option value="custom">Rentang Kustom</option>
              </select>
            </div>
            <div class="field-col">
              <label class="field-label" for="mpDossierStart">Dari Tanggal</label>
              <input type="date" id="mpDossierStart" class="ctrl-date">
            </div>
            <div class="field-col">
              <label class="field-label" for="mpDossierEnd">Sampai Tanggal</label>
              <input type="date" id="mpDossierEnd" class="ctrl-date">
            </div>
            <div style="margin-left:auto;display:flex;align-items:center;gap:8px;">
              <button type="button" class="btn btn-success" id="btnExportIndividualExcel">${C.ICONS.excel}<span>Ekspor Excel MP</span></button>
            </div>
          </div>

          <div class="modal-body custom-scroll" style="display:flex;flex-direction:column;gap:16px;">
            <div class="kpi-grid" id="mpDossierKpis"></div>

            <div class="panel-card" style="padding:16px;">
              <div class="panel-head">
                <div>
                  <h3 class="panel-title">Grafik Output &amp; WOS Hari Demi Hari</h3>
                  <p class="panel-desc">Pencapaian harian dibanding target efektif manpower</p>
                </div>
              </div>
              <div class="chart-stage-sm" id="mpDossierChart"></div>
            </div>

            <div class="data-table-wrap custom-scroll" style="max-height:240px;">
              <table class="data-table" id="mpDossierDetailTable">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th class="text-right">Output (Pcs)</th>
                    <th class="text-right">WOS (Qty)</th>
                    <th class="text-right">Downtime (Mnt)</th>
                    <th class="text-center">% Target Out</th>
                    <th class="text-center">% Target WOS</th>
                  </tr>
                </thead>
                <tbody id="mpDossierDetailBody" class="tabular"></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <!-- MODAL: MANAJEMEN MANPOWER -->
      <div class="modal-backdrop hidden" id="mpManagementModal">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Manajemen Manpower Line ${C.escapeHtml(ACTIVE_LINE)}</h2>
              <p class="modal-subtitle">Kelola daftar operator DIRECT, tarik dari Database MP, atau tautkan perubahan NIK</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseMpMgmt" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="modal-controls" style="justify-content:space-between;align-items:center;">
            <div class="segmented">
              <button type="button" class="seg-btn active" id="mpTabCurrentBtn">Manpower Line Ini</button>
              <button type="button" class="seg-btn" id="mpTabGdocsBtn">Tarik dari Database MP</button>
              <button type="button" class="seg-btn" id="mpTabNikBtn">Riwayat / Tautkan NIK</button>
            </div>
          </div>

          <div class="confirm-banner hidden" id="deleteConfirmBanner" style="flex-wrap:wrap;">
            <span>Pilih tindakan untuk <strong id="deleteTargetName"></strong> di Line ${C.escapeHtml(ACTIVE_LINE)} (data historis tetap aman):</span>
            <div style="display:flex;gap:6px;flex-wrap:wrap;align-items:center;">
              <button type="button" class="btn btn-sm" id="btnCancelDeleteMp">Batal</button>
              <button type="button" class="btn btn-sm" style="background:#fff;color:#4338ca;border-color:#c7d2fe;" id="btnExecMakeIndirect">Jadikan Indirect (Keluarkan dari achievements saja)</button>
              <button type="button" class="btn btn-sm" style="background:#dc2626;color:#fff;border-color:#dc2626;" id="btnExecRemoveFromLine">Keluarkan dari Line</button>
            </div>
          </div>

          <div class="modal-body custom-scroll" id="mpSubTabCurrent" style="max-height:52vh;">
            <div style="display:flex;gap:8px;margin-bottom:12px;">
              <input type="text" id="currentMpSearch" class="ctrl-input" style="flex:1;" placeholder="Cari nama / NIK...">
              <select id="currentMpShiftFilter" class="ctrl-select">
                <option value="ALL">Semua Shift</option>
                <option value="Shift A">Shift A</option>
                <option value="Shift B">Shift B</option>
                <option value="Non-shift">Non-shift</option>
              </select>
            </div>
            <div id="currentMpContainer"></div>
          </div>

          <div class="modal-body custom-scroll hidden" id="mpSubTabGdocs" style="max-height:52vh;">
            <div style="margin-bottom:12px;">
              <input type="text" id="gdocsMpSearch" class="ctrl-input" style="width:100%;" placeholder="Cari di Database MP...">
            </div>
            <div id="gdocsMpContainer"></div>
          </div>

          <div class="modal-body custom-scroll hidden" id="mpSubTabNik" style="max-height:52vh;">
            <p style="margin:0 0 12px;font-size:12px;color:#475569;">Sistem mendeteksi penggantian NIK otomatis saat sync Google Sheets. Anda juga dapat menautkan NIK lama ke NIK baru secara manual.</p>
            <div style="display:grid;grid-template-columns:1fr 1fr 1fr auto;gap:8px;align-items:end;margin-bottom:16px;">
              <div class="field-col">
                <label class="field-label" for="manualOldNik">NIK Lama</label>
                <input type="text" id="manualOldNik" class="ctrl-input" style="min-width:0;" placeholder="NIK Sebelumnya">
              </div>
              <div class="field-col">
                <label class="field-label" for="manualNewNik">NIK Baru (Aktif)</label>
                <select id="manualNewNik" class="ctrl-select"></select>
              </div>
              <div class="field-col">
                <label class="field-label" for="manualNikDate">Tgl Perubahan</label>
                <input type="date" id="manualNikDate" class="ctrl-date">
              </div>
              <button type="button" class="btn btn-primary" id="btnSaveManualNik">Tautkan</button>
            </div>
            <div id="nikHistoryListContainer"></div>
          </div>
        </div>
      </div>

      <!-- MODAL: EXPORT OUTPUT HARIAN KE GAMBAR -->
      <div class="modal-backdrop hidden" id="exportImgModal">
        <div class="modal-card" style="max-width:880px;">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Export Output Harian ke Gambar</h2>
              <p class="modal-subtitle">Otomatis 1 halaman penuh: Vertikal jika MP ringkas, atau Horizontal 2 kolom (dengan batas tengah) jika MP banyak agar tetap jelas terbaca</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseExportImg" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="modal-controls" style="flex-wrap:wrap;gap:10px;align-items:end;justify-content:space-between;">
            <div style="display:flex;gap:10px;flex-wrap:wrap;align-items:end;">
              <div class="field-col">
                <label class="field-label" for="exportImgDate">Tanggal Output</label>
                <input type="date" id="exportImgDate" class="ctrl-date">
              </div>
              <div class="field-col">
                <label class="field-label" for="exportImgShift">Shift</label>
                <select id="exportImgShift" class="ctrl-select">
                  <option value="ALL">All Shift</option>
                  <option value="Shift A">Shift A</option>
                  <option value="Shift B">Shift B</option>
                  ${IS_WIRE_COLLECT ? '' : '<option value="Non-shift">Non-shift</option>'}
                </select>
              </div>
              <div class="field-col">
                <label class="field-label" for="exportImgLayout">Orientasi</label>
                <select id="exportImgLayout" class="ctrl-select">
                  <option value="auto">Otomatis (1 Foto)</option>
                  <option value="vertical">Vertikal (1 Kolom)</option>
                  <option value="horizontal">Horizontal (2 Kolom)</option>
                </select>
              </div>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#334155;cursor:pointer;padding-bottom:7px;user-select:none;">
                <input type="checkbox" id="exportImgOnlyWithOutput" checked style="width:14px;height:14px;accent-color:#2563eb;">
                <span>Hanya MP Output &gt; 0</span>
              </label>
              <label style="display:inline-flex;align-items:center;gap:6px;font-size:12px;color:#334155;cursor:pointer;padding-bottom:7px;user-select:none;">
                <input type="checkbox" id="exportImgSortByOutput" style="width:14px;height:14px;accent-color:#2563eb;">
                <span>Urutkan by Output</span>
              </label>
            </div>
          </div>

          <div class="modal-body custom-scroll" style="display:flex;flex-direction:column;align-items:center;gap:10px;background:#f1f5f9;padding:16px;max-height:66vh;">
            <div id="exportImgStatusHint" style="font-size:12px;color:#475569;text-align:center;"></div>
            <canvas id="exportImgPreviewCanvas" width="1080" height="1400" style="width:min(100%, 460px);height:auto;border-radius:14px;box-shadow:0 12px 32px rgba(15,23,42,0.18);background:#fff;border:1px solid #cbd5e1;flex-shrink:0;"></canvas>
          </div>

          <div class="modal-footer" style="justify-content:space-between;flex-wrap:wrap;gap:8px;">
            <button type="button" class="btn btn-secondary" id="btnCopyExportImg">Salin Gambar</button>
            <button type="button" class="btn btn-primary" id="btnDownloadExportImg">Unduh PNG</button>
          </div>
        </div>
      </div>
    `;
  }

  /* ================= GOOGLE SHEETS SYNC ================= */
  function filterDirectRoster(list) {
    const direct = (list || []).filter(m => (m.proses || 'DIRECT').toUpperCase().trim() === 'DIRECT');
    return direct.length > 0 ? direct : (list || []);
  }

  function initDefaultLineManpower(extraActiveNiks) {
    lineManpowerList = C.reconcileLineRosterWithMaster(ACTIVE_LINE, masterManpowerPool, extraActiveNiks || [], {
      directOnly: true,
      previousList: lineManpowerList
    });
  }

  function replaceParsedAchievements(y, m, parsed) {
    const mk = getMonthKey(y, m);
    const prev = getMonthData(y, m);
    const cur = { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: (prev && prev.STATUS) || {} };
    if (IS_WIRE_COLLECT) {
      if (parsed && parsed.OUTPUT) {
        const shiftByNik = new Map();
        lineManpowerList.forEach(mp => {
          const u = String(mp.nik || '').toUpperCase().trim();
          shiftByNik.set(u, mp.shift || '');
          const su = C.normalizeNikKey(u).toUpperCase();
          if (su) shiftByNik.set(su, mp.shift || '');
        });
        Object.keys(parsed.OUTPUT).forEach(rawKey => {
          const upper = String(rawKey || '').toUpperCase().trim();
          let targetKey = null;
          if (upper === 'WC_SHIFT_A' || upper.includes('SHIFT A')) targetKey = 'WC_SHIFT_A';
          else if (upper === 'WC_SHIFT_B' || upper.includes('SHIFT B')) targetKey = 'WC_SHIFT_B';
          else {
            const mpShift = (shiftByNik.get(upper) || shiftByNik.get(C.normalizeNikKey(upper).toUpperCase()) || '').toUpperCase();
            if (mpShift.includes('SHIFT A')) targetKey = 'WC_SHIFT_A';
            else if (mpShift.includes('SHIFT B')) targetKey = 'WC_SHIFT_B';
          }
          if (!targetKey) return;
          if (!cur.OUTPUT[targetKey]) cur.OUTPUT[targetKey] = {};
          Object.keys(parsed.OUTPUT[rawKey]).forEach(day => {
            const val = Number(parsed.OUTPUT[rawKey][day]);
            if (Number.isFinite(val)) {
              if (upper === 'WC_SHIFT_A' || upper === 'WC_SHIFT_B' || upper.includes('SHIFT ')) {
                cur.OUTPUT[targetKey][day] = val;
              } else {
                cur.OUTPUT[targetKey][day] = (Number(cur.OUTPUT[targetKey][day]) || 0) + val;
              }
            }
          });
        });
      }
      if (typeof C.applyPendingQueueToAchievementStore === 'function') {
        C.applyPendingQueueToAchievementStore(ACTIVE_LINE, y, m, cur);
      }
      monthDataCache[mk] = cur;
      saveMonthData(y, m);
      return;
    }
    ['OUTPUT', 'WOS', 'DOWNTIME'].forEach(metric => {
      if (!parsed || !parsed[metric]) return;
      Object.keys(parsed[metric]).forEach(rawNik => {
        const nik = String(rawNik).trim();
        if (!nik || !parsed[metric][rawNik]) return;
        cur[metric][nik] = { ...parsed[metric][rawNik] };
      });
    });
    if (typeof C.applyPendingQueueToAchievementStore === 'function') {
      C.applyPendingQueueToAchievementStore(ACTIVE_LINE, y, m, cur);
    }
    monthDataCache[mk] = cur;
    saveMonthData(y, m);
  }

  function replaceParsedGatekeeperAttendance(y, m, parsed) {
    C.replaceAttendanceStoreFromGsheets(ACTIVE_LINE, y, m, parsed || {});
  }

  function syncGatekeeperAttendanceMonth(y, m) {
    const mk = getMonthKey(y, m);
    return C.gsheetGet('abs', { action: 'getAttendance', year: y, month: m, line: ACTIVE_LINE }, C.DEFAULT_GSHEET_ABS_URL)
      .then(attRes => {
        const parsed = C.parseAttendanceResponse(attRes, y, m);
        syncedAttMonths.add(mk);
        const validPayload = Boolean(attRes && (attRes.status === 'success' || attRes.data || attRes.attendance));
        if (parsed.totalEntries > 0 || validPayload) {
          replaceParsedGatekeeperAttendance(y, m, parsed.parsed);
          if (y === currentYear && m === currentMonth) {
            renderTable();
            if (activeView === 'dossier') renderDossierTable();
          }
          const bulkModal = document.getElementById('bulkEditModal');
          if (bulkModal && !bulkModal.classList.contains('hidden')) renderBulkEditTable();
          const inputModal = document.getElementById('inputModal');
          if (inputModal && !inputModal.classList.contains('hidden')) renderModalMpList();
        }
        return parsed;
      })
      .catch(err => {
        if (err && err.htmlError) C.showToast(err.message);
        return { parsed: {}, activeNiks: [], totalEntries: 0, year: null, month: null };
      });
  }

  let _initialSyncInFlight = null;

  function syncFromGoogleSheetsMaster(showFeedback) {
    if (!showFeedback && _initialSyncInFlight) {
      return _initialSyncInFlight;
    }
    const syncBtn = document.getElementById('btnForceRefreshLine') || document.getElementById('btnSyncGsheets');
    const hasCachedMaster = Array.isArray(masterManpowerPool) && masterManpowerPool.length > 0;

    if (syncBtn) syncBtn.disabled = true;

    const flushTask = (typeof C.flushPendingSyncQueue === 'function')
      ? C.flushPendingSyncQueue({ force: true, silent: true }).catch(() => null)
      : Promise.resolve(null);

    const runMonthSync = () => {
      // Single lightweight fetch for active month; max 1 fallback to latest active month if empty
      return fetchAchievementsFromGoogleSheets(currentYear, currentMonth, false, true).then(() => {
        const activeMk = getMonthKey(currentYear, currentMonth);
        if (syncedAttMonths.has(activeMk)) {
          return null;
        }
        return syncGatekeeperAttendanceMonth(currentYear, currentMonth);
      });
    };

    const runSync = flushTask.then(() => {
      const masterTask = (!showFeedback && hasCachedMaster)
        ? Promise.resolve(masterManpowerPool)
        : C.fetchMasterManpowerFromGsheets();

      return masterTask
        .then(pulled => {
          if (Array.isArray(pulled) && pulled.length > 0) {
            masterManpowerPool = pulled;
            initDefaultLineManpower([]);
            populateSectionDropdowns();
            renderTable();
            renderTargetViews();
            if (showFeedback) {
              C.showToast(`Master MP termuat (${lineManpowerList.length} MP Line ${ACTIVE_LINE} / ${masterManpowerPool.length} total). Menarik data achievement dari Supabase...`);
            }
          }
          return runMonthSync();
        })
        .catch(err => {
          if (err && err.htmlError) {
            C.showToast(err.message);
          } else if (showFeedback) {
            C.showToast('Gagal mengambil Master MP dari Supabase. Menggunakan data tersimpan.');
          }
          return runMonthSync();
        });
    }).finally(() => {
      if (syncBtn) syncBtn.disabled = false;
      if (_initialSyncInFlight === runSync) {
        _initialSyncInFlight = null;
      }
    });

    if (!showFeedback) {
      _initialSyncInFlight = runSync;
    }
    return runSync;
  }

  function fetchAchievementsFromGoogleSheets(y, m, silent, autoDetectActiveMonth) {
    return C.gsheetGet('ach', { action: 'getAchievements', year: y, month: m, line: ACTIVE_LINE }, SCRIPT_URL)
      .then(res => {
        const result = C.parseAchievementResponse(res, y, m);
        const validPayload = Boolean(res && (res.success || res.achievements || res.data));
        if (result.totalEntries > 0) {
          replaceParsedAchievements(y, m, result.parsed);
          C.setActiveGsheetMonth(ACTIVE_LINE, y, m);
          if (result.activeNiks && result.activeNiks.length > 0 && masterManpowerPool.length > 0) {
            initDefaultLineManpower(result.activeNiks);
            populateSectionDropdowns();
          }
          notifyParent({
            type: 'achievementUpdated',
            sourceModule: 'ach',
            line: ACTIVE_LINE,
            year: y,
            month: m,
            achievementStore: getMonthData(y, m),
            silentSync: true
          });
          if (!silent && y === currentYear && m === currentMonth) {
            renderTable();
            renderTargetViews();
            if (activeView === 'charts') renderDashboardCharts();
            if (activeView === 'dossier') renderDossierTable();
          }
          return result;
        }

        // If requested month is empty on initial load, perform at most ONE fallback to latest active month in Supabase
        if (autoDetectActiveMonth) {
          const applyDiscovered = (discoveredY, discoveredM, achData, hasAttEntries) => {
            const prevLabel = `${C.MONTH_LABELS[m - 1]} ${y}`;
            if (achData.totalEntries > 0) {
              replaceParsedAchievements(discoveredY, discoveredM, achData.parsed);
            }
            if (discoveredY && discoveredM) {
              C.setActiveGsheetMonth(ACTIVE_LINE, discoveredY, discoveredM);
            }
            if (achData.activeNiks && achData.activeNiks.length > 0 && masterManpowerPool.length > 0) {
              initDefaultLineManpower(achData.activeNiks);
              populateSectionDropdowns();
            }
            if (discoveredY && discoveredM && (discoveredY !== currentYear || discoveredM !== currentMonth)) {
              currentYear = discoveredY;
              currentMonth = discoveredM;
              pickerYear = currentYear;
              updateMonthPickerLabel();
              const daysInFb = new Date(currentYear, currentMonth, 0).getDate();
              const ds = document.getElementById('dossierStartDate');
              const de = document.getElementById('dossierEndDate');
              if (ds) ds.value = `${currentYear}-${C.pad2(currentMonth)}-01`;
              if (de) de.value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(daysInFb)}`;
              notifyParent({ type: 'monthChanged', module: 'ach', year: currentYear, month: currentMonth });
            }
            if (discoveredY && discoveredM && achData.totalEntries > 0) {
              notifyParent({
                type: 'achievementUpdated',
                sourceModule: 'ach',
                line: ACTIVE_LINE,
                year: discoveredY,
                month: discoveredM,
                achievementStore: getMonthData(discoveredY, discoveredM),
                silentSync: true
              });
            }
            if (!silent) {
              pendingGridEntrance = true;
              renderTable();
              renderTargetViews();
              if (activeView === 'charts') renderDashboardCharts();
              if (activeView === 'dossier') renderDossierTable();
              if (achData.totalEntries > 0) {
                C.showToast(`Data ${prevLabel} kosong — menampilkan bulan aktif Supabase (${C.MONTH_LABELS[currentMonth - 1]} ${currentYear}, ${achData.totalEntries} nilai).`);
              } else if (hasAttEntries && discoveredY && discoveredM) {
                C.showToast(`Menampilkan bulan aktif Supabase (${C.MONTH_LABELS[currentMonth - 1]} ${currentYear}) · Data Achievement Line ${ACTIVE_LINE} belum diisi.`);
              }
            }
            return achData;
          };

          return C.gsheetGet('ach', { action: 'getAchievements', line: ACTIVE_LINE }, SCRIPT_URL)
            .then(r => C.parseAchievementResponse(r))
            .catch(() => ({ parsed: { OUTPUT: {}, WOS: {}, DOWNTIME: {} }, activeNiks: [], totalEntries: 0, year: null, month: null }))
            .then(achFb => {
              if (achFb.totalEntries > 0 && achFb.year && achFb.month) {
                return applyDiscovered(achFb.year, achFb.month, achFb, false);
              }
              // Only if achievements table has no active month for this line, check latest attendance month once
              return C.gsheetGet('abs', { action: 'getAttendance', line: ACTIVE_LINE }, C.DEFAULT_GSHEET_ABS_URL)
                .then(r => C.parseAttendanceResponse(r))
                .catch(() => ({ parsed: {}, activeNiks: [], totalEntries: 0, year: null, month: null }))
                .then(absFb => {
                  if (absFb.year && absFb.month) {
                    syncedAttMonths.add(getMonthKey(absFb.year, absFb.month));
                    if (absFb.totalEntries > 0) {
                      replaceParsedGatekeeperAttendance(absFb.year, absFb.month, absFb.parsed);
                      return applyDiscovered(absFb.year, absFb.month, achFb, true);
                    }
                  }
                  if (validPayload) {
                    replaceParsedAchievements(y, m, { OUTPUT: {}, WOS: {}, DOWNTIME: {} });
                    if (!silent && y === currentYear && m === currentMonth) renderTable();
                  }
                  return result;
                });
            });
        } else if (validPayload) {
          replaceParsedAchievements(y, m, { OUTPUT: {}, WOS: {}, DOWNTIME: {} });
          notifyParent({
            type: 'achievementUpdated',
            sourceModule: 'ach',
            line: ACTIVE_LINE,
            year: y,
            month: m,
            achievementStore: getMonthData(y, m),
            silentSync: true
          });
          if (!silent && y === currentYear && m === currentMonth) {
            renderTable();
            renderTargetViews();
            if (activeView === 'charts') renderDashboardCharts();
            if (activeView === 'dossier') renderDossierTable();
          }
        }
        return result;
      })
      .catch(err => {
        if (err && err.htmlError) {
          C.showToast(err.message);
        }
      });
  }

  function postAchievementBatch(y, m, d, _shiftLabel, records) {
    if (records.length === 0) return;
    C.gsheetPost('ach', {
      action: 'saveBatchAchievements',
      altAction: 'saveAchievements',
      line: ACTIVE_LINE,
      year: y,
      month: m,
      day: d,
      records
    }, SCRIPT_URL)
      .then(res => {
        if (res && res.ok === false) {
          if (res.queued) {
            C.showToast('Achievement tersimpan lokal & masuk antrean sinkronisasi — akan dikirim otomatis saat koneksi kembali.');
          } else {
            C.showToast(res.error || 'Gagal menyimpan achievement ke database Supabase.');
          }
        }
      })
      .catch(err => {
        if (err && err.message) {
          C.showToast(`Achievement tersimpan lokal & masuk antrean sinkronisasi (${err.message}).`);
        }
      });
  }

  function loadDemoData() {
    C.seedUnifiedDemoData(ACTIVE_LINE);
    masterManpowerPool = C.getMasterPool();
    lineManpowerList = C.loadAchievementLineRoster(ACTIVE_LINE);
    monthDataCache = {};
    loadTargetConfig();

    populateSectionDropdowns();
    renderTable();
    renderTargetViews();
    C.showToast('Data contoh terpadu (Absensi + Achievement + Target Proses 45 hari) berhasil dimuat.');
  }

  /* ================= MONTH PICKER & DROPDOWNS ================= */
  function updateMonthPickerLabel() {
    const el = document.getElementById('monthPickerLabel');
    if (el) el.textContent = `${C.MONTH_LABELS[currentMonth - 1]} ${currentYear}`;
  }

  function renderMonthPickerGrid() {
    document.getElementById('pickerYearDisplay').textContent = pickerYear;
    const container = document.getElementById('monthGridContainer');
    container.innerHTML = '';
    C.MONTH_SHORT.forEach((name, idx) => {
      const m = idx + 1;
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'month-cell-btn' + (pickerYear === currentYear && m === currentMonth ? ' selected' : '');
      btn.textContent = name;
      btn.addEventListener('click', (e) => {
        e.stopPropagation();
        currentYear = pickerYear;
        currentMonth = m;
        updateMonthPickerLabel();
        document.getElementById('monthPickerPopover').classList.add('hidden');
        notifyParent({ type: 'monthChanged', module: 'ach', year: currentYear, month: currentMonth });
        pendingGridEntrance = true;
        renderTable();
        if (activeView === 'charts') renderDashboardCharts();
        fetchAchievementsFromGoogleSheets(currentYear, currentMonth);
        syncGatekeeperAttendanceMonth(currentYear, currentMonth);
      });
      container.appendChild(btn);
    });
  }

  function populateSectionDropdowns() {
    const secs = getAllSections();
    ['dossierSectionFilter', 'bulkSectionFilter', 'ccSectionFilter'].forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = '<option value="ALL">Semua Section</option>' +
        secs.map(s => `<option value="${C.escapeHtml(s)}">${C.escapeHtml(s)}</option>`).join('');
      if (secs.includes(prev)) sel.value = prev;
    });
  }

  /* ================= SHEET GRID TABLE ================= */
  function getAttendanceBlockMeta(rawAtt, isLibur) {
    const st = C.normalizeAttendanceCode(rawAtt || '');
    if (isLibur || st === 'LIBUR') {
      return { code: 'L', cls: 'st-LIBUR', label: 'Libur' };
    }
    if (!st || st === 'H') return null;
    const clsMap = {
      S: 'st-S',
      I: 'st-I',
      A: 'st-A',
      C: 'st-C',
      GH: 'st-GH',
      OFF: 'st-OFF'
    };
    return { code: st, cls: clsMap[st] || 'st-LIBUR', label: st };
  }

  function renderTable() {
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const today = new Date();
    const isCurrentMonth = today.getFullYear() === currentYear && (today.getMonth() + 1) === currentMonth;
    const todayDate = isCurrentMonth ? today.getDate() : -1;

    const mpList = getActiveManpower();
    document.getElementById('footerTotalMP').textContent = mpList.length;

    const table = document.getElementById('achievementTable');
    const emptyEl = document.getElementById('gridEmptyState');
    const thead = document.getElementById('tableHeader');
    const tbody = document.getElementById('tableBody');
    const tfoot = document.getElementById('tableFooter');

    if (!IS_WIRE_COLLECT && lineManpowerList.length === 0) {
      table.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      return;
    }
    table.classList.remove('hidden');
    emptyEl.classList.add('hidden');

    const mName = C.MONTH_SHORT[currentMonth - 1];
    const effectiveMetric = IS_WIRE_COLLECT ? 'OUTPUT' : currentMetric;
    const shouldAnimate = (pendingGridEntrance || (lastRenderedMpCount === 0 && mpList.length > 0)) && mpList.length > 0;
    pendingGridEntrance = false;
    lastRenderedMpCount = mpList.length;
    const sumDayIdx = daysInMonth + 1;

    if (effectiveMetric === 'ALL') {
      let h1 = `<tr class="top-header-row">
        <th rowspan="2" class="col-no anim-mp-head">NO</th>
        <th rowspan="2" class="col-nik anim-mp-head">NIK</th>
        <th rowspan="2" class="col-name anim-mp-head">NAMA MANPOWER</th>
        <th rowspan="2" class="col-section anim-mp-head">SECTION</th>`;

      for (let d = 1; d <= daysInMonth; d++) {
        const isToday = d === todayDate;
        h1 += `<th colspan="3" data-day="${d}" class="tabular text-center ${isToday ? 'today-head' : ''}" style="--d:${d};width:192px;min-width:192px;max-width:192px;">${d} ${mName}</th>`;
      }
      h1 += `<th colspan="3" class="text-center anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;width:228px;min-width:228px;max-width:228px;">TOTAL BULAN INI</th></tr>`;

      let h2 = `<tr class="sub-header-row">`;
      for (let d = 1; d <= daysInMonth; d++) {
        const isToday = d === todayDate;
        h2 += `<th data-day="${d}" class="col-day-ach-sub ${isToday ? 'today-col-left' : ''}" style="--d:${d};${isToday ? 'background:#eff6ff;color:#1d4ed8;' : ''}">OUT</th>`;
        h2 += `<th data-day="${d}" class="col-day-ach-sub" style="--d:${d};${isToday ? 'background:#eff6ff;color:#1d4ed8;' : ''}">WOS</th>`;
        h2 += `<th data-day="${d}" class="col-day-ach-sub ${isToday ? 'today-col-right' : ''}" style="--d:${d};${isToday ? 'background:#eff6ff;color:#1d4ed8;' : ''}">DT</th>`;
      }
      h2 += `
        <th class="col-sum-ach anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;">OUT</th>
        <th class="col-sum-ach anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;">WOS</th>
        <th class="col-sum-ach anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;">DT</th>
      </tr>`;
      thead.innerHTML = h1 + h2;

      const dOut = {}, dWos = {}, dDt = {};
      for (let d = 1; d <= daysInMonth; d++) { dOut[d] = 0; dWos[d] = 0; dDt[d] = 0; }
      let grandOut = 0, grandWos = 0, grandDt = 0;
      let bodyHtml = '';

      mpList.forEach((mp, idx) => {
        const eff = getEffectiveTargetForMp(mp);
        const idInfo = C.getIdentityInfo(mp);
        const hasNikHist = idInfo.history && idInfo.history.length > 0;
        const rowI = Math.min(idx, 18);
        const rWave = Math.min(idx, 12);

        let row = `<tr style="--row-i:${rowI};--r:${rWave};">
          <td class="col-no mono anim-mp-cell">${idx + 1}</td>
          <td class="col-nik mono mp-nik-cell anim-mp-cell" data-nik="${C.escapeHtml(mp.nik)}">${C.escapeHtml(mp.nik)}${hasNikHist ? '<span class="nik-changed-dot">●</span>' : ''}</td>
          <td class="col-name mp-name-cell anim-mp-cell" data-nik="${C.escapeHtml(mp.nik)}">${C.escapeHtml(mp.name)}</td>
          <td class="col-section anim-mp-cell" title="${C.escapeHtml(mp.section || '-')}">${C.escapeHtml(mp.section || '-')}</td>`;

        let sOut = 0, sWos = 0, sDt = 0;

        for (let d = 1; d <= daysInMonth; d++) {
          const isToday = d === todayDate;
          const libur = isDayLibur(mp, currentYear, currentMonth, d);
          const o = getMetricVal('OUTPUT', mp, currentYear, currentMonth, d);
          const w = getMetricVal('WOS', mp, currentYear, currentMonth, d);
          const dt = getMetricVal('DOWNTIME', mp, currentYear, currentMonth, d);

          if (!libur) {
            if (o !== undefined) { sOut += Number(o); dOut[d] += Number(o); }
            if (w !== undefined) { sWos += Number(w); dWos[d] += Number(w); }
            if (dt !== undefined) { sDt += Number(dt); dDt[d] += Number(dt); }
          }

          const attSt = C.getAttendanceStatusForMp(ACTIVE_LINE, mp, currentYear, currentMonth, d);
          const hasPosAch = (o !== undefined && Number(o) !== 0) || (w !== undefined && Number(w) !== 0) || (dt !== undefined && Number(dt) !== 0);
          const attBlock = getAttendanceBlockMeta(attSt, libur);

          if (attBlock && (!hasPosAch || libur)) {
            const tip = `Absensi: ${C.escapeHtml(attBlock.label)}`;
            row += `<td class="col-day-ach-sub anim-day-cell ach-att-blocked ${attBlock.cls} ${isToday ? 'today-col-left' : ''}" style="--d:${d};border-right-color:transparent;" title="${tip}"></td>`;
            row += `<td class="col-day-ach-sub anim-day-cell ach-att-blocked ${attBlock.cls}" style="--d:${d};border-left-color:transparent;border-right-color:transparent;" title="${tip}">${C.escapeHtml(attBlock.code)}</td>`;
            row += `<td class="col-day-ach-sub anim-day-cell ach-att-blocked ${attBlock.cls} ${isToday ? 'today-col-right' : ''}" style="--d:${d};border-left-color:transparent;" title="${tip}"></td>`;
          } else {
            const outCls = getAttainmentClass(o, eff.effOutput);
            const wosCls = getAttainmentClass(w, eff.effWos);
            const dtCls = (dt !== undefined && Number(dt) > 0) ? 'ach-dt-alert' : '';
            const hoverAttr = `data-ach-nik="${C.escapeHtml(mp.nik)}" data-ach-day="${d}"`;

            row += `<td style="--d:${d};" class="col-day-ach-sub tabular anim-day-cell ach-hoverable ${outCls} ${isToday ? 'today-col-left' : ''}" ${hoverAttr}>${o !== undefined ? Number(o).toLocaleString() : '-'}</td>`;
            row += `<td style="--d:${d};" class="col-day-ach-sub tabular anim-day-cell ach-hoverable ${wosCls}" ${hoverAttr}>${w !== undefined ? Number(w).toLocaleString() : '-'}</td>`;
            row += `<td style="--d:${d};" class="col-day-ach-sub tabular anim-day-cell ach-hoverable ${dtCls} ${isToday ? 'today-col-right' : ''}" ${hoverAttr}>${dt !== undefined ? Number(dt).toLocaleString() : '-'}</td>`;
          }
        }

        grandOut += sOut; grandWos += sWos; grandDt += sDt;
        row += `
          <td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};background:#f8fafc;">${sOut.toLocaleString()}</td>
          <td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};background:#f8fafc;color:#4f46e5;">${sWos.toLocaleString()}</td>
          <td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};background:#f8fafc;color:${sDt > 0 ? '#dc2626' : '#64748b'};">${sDt.toLocaleString()}</td>
        </tr>`;
        bodyHtml += row;
      });

      tbody.innerHTML = bodyHtml || `<tr><td colspan="${daysInMonth * 3 + 7}" style="text-align:center;padding:28px;color:#64748b;">Tidak ada manpower yang cocok dengan filter.</td></tr>`;

      const footR = Math.min(mpList.length, 12);
      let fRow = `<tr style="--row-i:${Math.min(mpList.length, 18)};--r:${footR};"><td colspan="4" class="col-sticky-total">TOTAL PRODUKSI HARIAN</td>`;
      for (let d = 1; d <= daysInMonth; d++) {
        const isToday = d === todayDate;
        fRow += `<td style="--d:${d};" class="col-day-ach-sub tabular anim-day-cell ${isToday ? 'today-col-left today-foot' : ''}">${dOut[d] ? dOut[d].toLocaleString() : '-'}</td>`;
        fRow += `<td style="--d:${d};" class="col-day-ach-sub tabular anim-day-cell ${isToday ? 'today-foot' : ''}">${dWos[d] ? dWos[d].toLocaleString() : '-'}</td>`;
        fRow += `<td style="--d:${d};" class="col-day-ach-sub tabular anim-day-cell ${isToday ? 'today-col-right today-foot' : ''}">${dDt[d] ? dDt[d].toLocaleString() : '-'}</td>`;
      }
      fRow += `
        <td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};">${grandOut.toLocaleString()}</td>
        <td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};color:#4f46e5;">${grandWos.toLocaleString()}</td>
        <td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};color:#dc2626;">${grandDt.toLocaleString()}</td>
      </tr>`;
      tfoot.innerHTML = fRow;

    } else {
      // Single Metric Mode (also used exclusively for Wire Collect Per-Shift Output)
      let hRow = `<tr>
        <th class="col-no anim-mp-head">NO</th>
        <th class="col-nik anim-mp-head">${IS_WIRE_COLLECT ? 'KODE' : 'NIK'}</th>
        <th class="col-name anim-mp-head">${IS_WIRE_COLLECT ? 'UNIT SHIFT WIRE COLLECT' : 'NAMA MANPOWER'}</th>
        <th class="col-section anim-mp-head">${IS_WIRE_COLLECT ? 'SHIFT' : 'SECTION'}</th>`;
      for (let d = 1; d <= daysInMonth; d++) {
        const isToday = d === todayDate;
        hRow += `<th data-day="${d}" style="--d:${d};" class="col-day-ach-single tabular ${isToday ? 'today-head' : ''}">${d} ${mName}</th>`;
      }
      hRow += `<th class="col-sum-ach anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;width:96px;min-width:96px;max-width:96px;">TOTAL OUT</th></tr>`;
      thead.innerHTML = hRow;

      const dTot = {};
      for (let d = 1; d <= daysInMonth; d++) dTot[d] = 0;
      let grand = 0;
      let bodyHtml = '';

      mpList.forEach((mp, idx) => {
        const eff = getEffectiveTargetForMp(mp);
        const idInfo = C.getIdentityInfo(mp);
        const hasNikHist = !IS_WIRE_COLLECT && idInfo.history && idInfo.history.length > 0;
        const rowI = Math.min(idx, 18);
        const rWave = Math.min(idx, 12);

        let row = `<tr style="--row-i:${rowI};--r:${rWave};">
          <td class="col-no mono anim-mp-cell">${idx + 1}</td>
          <td class="col-nik mono mp-nik-cell anim-mp-cell" data-nik="${C.escapeHtml(mp.nik)}">${C.escapeHtml(IS_WIRE_COLLECT ? mp.shift.replace('Shift ', 'SH-') : mp.nik)}${hasNikHist ? '<span class="nik-changed-dot">●</span>' : ''}</td>
          <td class="col-name mp-name-cell anim-mp-cell" data-nik="${C.escapeHtml(mp.nik)}">${C.escapeHtml(mp.name)}</td>
          <td class="col-section anim-mp-cell" title="${C.escapeHtml(IS_WIRE_COLLECT ? mp.shift : (mp.section || '-'))}">${C.escapeHtml(IS_WIRE_COLLECT ? mp.shift : (mp.section || '-'))}</td>`;

        let sumVal = 0;
        for (let d = 1; d <= daysInMonth; d++) {
          const isToday = d === todayDate;
          const libur = !IS_WIRE_COLLECT && isDayLibur(mp, currentYear, currentMonth, d);
          const attSt = IS_WIRE_COLLECT ? 'H' : C.getAttendanceStatusForMp(ACTIVE_LINE, mp, currentYear, currentMonth, d);
          const val = getMetricVal(effectiveMetric, mp, currentYear, currentMonth, d);
          const hasPosVal = val !== undefined && Number(val) !== 0;
          const attBlock = IS_WIRE_COLLECT ? null : getAttendanceBlockMeta(attSt, libur);
          if (attBlock && (!hasPosVal || libur)) {
            row += `<td style="--d:${d};" class="col-day-ach-single anim-day-cell ach-att-blocked ${attBlock.cls} ${isToday ? 'today-col-single' : ''}" title="Absensi: ${C.escapeHtml(attBlock.label)}">${C.escapeHtml(attBlock.code)}</td>`;
            continue;
          }
          if (val !== undefined) {
            sumVal += Number(val);
            dTot[d] += Number(val);
          }
          let cls = '';
          if (effectiveMetric === 'OUTPUT') cls = getAttainmentClass(val, eff.effOutput);
          else if (effectiveMetric === 'WOS') cls = getAttainmentClass(val, eff.effWos);
          else if (effectiveMetric === 'DOWNTIME' && val > 0) cls = 'ach-dt-alert';

          row += `<td style="--d:${d};" class="col-day-ach-single tabular anim-day-cell ach-hoverable ${cls} ${isToday ? 'today-col-single' : ''}" data-ach-nik="${C.escapeHtml(mp.nik)}" data-ach-day="${d}">${val !== undefined ? Number(val).toLocaleString() : '-'}</td>`;
        }
        grand += sumVal;
        row += `<td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};background:#f8fafc;width:96px;min-width:96px;max-width:96px;">${sumVal.toLocaleString()}</td></tr>`;
        bodyHtml += row;
      });

      tbody.innerHTML = bodyHtml || `<tr><td colspan="${daysInMonth + 5}" style="text-align:center;padding:28px;color:#64748b;">Tidak ada data yang cocok dengan filter.</td></tr>`;

      const footR = Math.min(mpList.length, 12);
      let fRow = `<tr style="--row-i:${Math.min(mpList.length, 18)};--r:${footR};"><td colspan="4" class="col-sticky-total">${IS_WIRE_COLLECT ? 'TOTAL OUTPUT WIRE COLLECT' : `TOTAL ${effectiveMetric}`}</td>`;
      for (let d = 1; d <= daysInMonth; d++) {
        const isToday = d === todayDate;
        fRow += `<td style="--d:${d};" class="col-day-ach-single tabular anim-day-cell ${isToday ? 'today-col-single today-foot' : ''}">${dTot[d] ? dTot[d].toLocaleString() : '-'}</td>`;
      }
      fRow += `<td class="col-sum-ach tabular anim-day-cell" style="--d:${sumDayIdx};width:96px;min-width:96px;max-width:96px;">${grand.toLocaleString()}</td></tr>`;
      tfoot.innerHTML = fRow;
    }

    if (shouldAnimate) {
      if (gridAnimTimer) clearTimeout(gridAnimTimer);
      table.classList.remove('is-animating-entrance');
      void table.offsetWidth;
      table.classList.add('is-animating-entrance');
      gridAnimTimer = setTimeout(() => {
        table.classList.remove('is-animating-entrance');
        gridAnimTimer = null;
      }, 1150);
    }

    refreshTodayBtn();
  }

  function refreshTodayBtn() {
    const scrollEl = document.getElementById('gridScrollContainer');
    const btn = document.getElementById('floatingTodayBtn');
    const today = new Date();
    const isCur = today.getFullYear() === currentYear && (today.getMonth() + 1) === currentMonth;
    if (activeView !== 'grid') {
      btn.classList.add('is-hidden');
      return;
    }
    C.updateTodayButtonVisibility(scrollEl, btn, isCur, today.getDate());
  }

  function jumpToToday() {
    const today = new Date();
    const needSwitch = today.getFullYear() !== currentYear || (today.getMonth() + 1) !== currentMonth;
    if (needSwitch) {
      currentYear = today.getFullYear();
      currentMonth = today.getMonth() + 1;
      updateMonthPickerLabel();
      pendingGridEntrance = true;
      renderTable();
      fetchAchievementsFromGoogleSheets(currentYear, currentMonth);
    }
    setTimeout(() => {
      C.scrollToTodayCenter(document.getElementById('gridScrollContainer'), today.getDate());
      setTimeout(refreshTodayBtn, 320);
    }, 30);
  }

  /* ================= HOVER POPOVERS (NIK, NAME, TARGET VS ACTUAL) ================= */
  function buildAchievementTargetPopover(mp, day) {
    const eff = getEffectiveTargetForMp(mp);
    const o = getMetricVal('OUTPUT', mp, currentYear, currentMonth, day);
    const w = getMetricVal('WOS', mp, currentYear, currentMonth, day);
    const dt = getMetricVal('DOWNTIME', mp, currentYear, currentMonth, day);

    const outPct = (o !== undefined && eff.effOutput > 0) ? Math.round((Number(o) / eff.effOutput) * 100) : null;
    const wosPct = (w !== undefined && eff.effWos > 0) ? Math.round((Number(w) / eff.effWos) * 100) : null;

    return `
      <div class="popover-header">
        <div class="popover-title">${C.escapeHtml(mp.name)}</div>
        <div class="popover-sub">${day} ${C.MONTH_LABELS[currentMonth - 1]} ${currentYear} · ${C.escapeHtml(eff.section)}</div>
      </div>
      <div class="popover-kv">
        <span class="popover-k">Masa Kerja (${C.escapeHtml(eff.tenure.bucketLabel)})</span>
        <span class="popover-v mono">Matrix ${eff.factorPct}%</span>
      </div>
      <div style="margin:8px 0 6px;border-top:1px solid #e2e8f0;padding-top:8px;">
        <div class="popover-kv">
          <span class="popover-k">Output Aktual / Target</span>
          <span class="popover-v mono">${o !== undefined ? Number(o).toLocaleString() : '-'} / ${eff.effOutput ? eff.effOutput.toLocaleString() : '-'}</span>
        </div>
        <div class="popover-kv">
          <span class="popover-k">Pencapaian Output</span>
          <span class="popover-v mono" style="color:${getAttainmentColorHex(outPct)};">${outPct !== null ? `${outPct}%` : 'Target belum diisi'}</span>
        </div>
      </div>
      <div style="margin:6px 0;border-top:1px solid #e2e8f0;padding-top:8px;">
        <div class="popover-kv">
          <span class="popover-k">WOS Aktual / Target</span>
          <span class="popover-v mono">${w !== undefined ? Number(w).toLocaleString() : '-'} / ${eff.effWos ? eff.effWos.toLocaleString() : '-'}</span>
        </div>
        <div class="popover-kv">
          <span class="popover-k">Pencapaian WOS</span>
          <span class="popover-v mono" style="color:${getAttainmentColorHex(wosPct)};">${wosPct !== null ? `${wosPct}%` : 'Target belum diisi'}</span>
        </div>
      </div>
      <div style="border-top:1px solid #e2e8f0;padding-top:6px;">
        <div class="popover-kv">
          <span class="popover-k">Downtime</span>
          <span class="popover-v mono" style="color:${dt > 0 ? '#dc2626' : '#475569'};">${dt !== undefined ? `${Number(dt).toLocaleString()} Menit` : '-'}</span>
        </div>
      </div>
    `;
  }

  function bindTableHoverPopovers() {
    const tbody = document.getElementById('tableBody');
    tbody.addEventListener('mousemove', (e) => {
      const nikCell = e.target.closest('.mp-nik-cell');
      if (nikCell) {
        const mp = lineManpowerList.find(m => m.nik === nikCell.dataset.nik);
        if (mp) C.showHoverPopover(e, C.buildNikPopoverHtml(mp));
        return;
      }
      const nameCell = e.target.closest('.mp-name-cell');
      if (nameCell) {
        const mp = lineManpowerList.find(m => m.nik === nameCell.dataset.nik);
        if (mp) C.showHoverPopover(e, C.buildNamePopoverHtml(mp, ACTIVE_LINE));
        return;
      }
      const achCell = e.target.closest('.ach-hoverable');
      if (achCell) {
        const mp = lineManpowerList.find(m => m.nik === achCell.dataset.achNik);
        const day = Number(achCell.dataset.achDay);
        if (mp && day) C.showHoverPopover(e, buildAchievementTargetPopover(mp, day));
        return;
      }
      C.hideHoverPopover();
    });
    tbody.addEventListener('mouseleave', () => C.hideHoverPopover());
  }

  /* ================= TARGET PROSES TAB & MODALS ================= */
  function renderTargetViews() {
    const sections = getAllSections();

    // Read-only Main Target table
    const mainBody = document.getElementById('targetMainReadonlyBody');
    if (sections.length === 0) {
      mainBody.innerHTML = `<tr><td colspan="5" style="text-align:center;padding:24px;color:#64748b;">Belum ada section terdeteksi. Klik Edit Target untuk menambahkan section.</td></tr>`;
    } else {
      mainBody.innerHTML = sections.map((sec, idx) => {
        const t = getSectionMainTarget(sec);
        const mpCount = lineManpowerList.filter(m => (m.section || '-') === sec).length;
        return `
          <tr>
            <td class="text-center mono" style="color:#64748b;">${idx + 1}</td>
            <td style="font-weight:700;">${C.escapeHtml(sec)}</td>
            <td class="text-right mono" style="font-weight:700;color:#2563eb;">${t.output ? t.output.toLocaleString() : '-'}</td>
            <td class="text-right mono" style="font-weight:700;color:#4f46e5;">${t.wos ? t.wos.toLocaleString() : '-'}</td>
            <td class="text-center mono">${mpCount} MP</td>
          </tr>
        `;
      }).join('');
    }

    // Read-only Matrix table
    const matrixBody = document.getElementById('targetMatrixReadonlyBody');
    if (sections.length === 0) {
      matrixBody.innerHTML = `<tr><td colspan="${2 + C.TENURE_BUCKETS.length}" style="text-align:center;padding:24px;color:#64748b;">Belum ada section terdeteksi.</td></tr>`;
    } else {
      matrixBody.innerHTML = sections.map((sec, idx) => {
        const row = getSectionMatrixRow(sec);
        return `
          <tr>
            <td class="text-center mono" style="color:#64748b;">${idx + 1}</td>
            <td style="font-weight:700;">${C.escapeHtml(sec)}</td>
            ${C.TENURE_BUCKETS.map(b => `<td class="text-center mono" style="font-weight:700;">${row[b.key]}%</td>`).join('')}
          </tr>
        `;
      }).join('');
    }
  }

  function switchTargetSubTab(tab) {
    activeTargetSubTab = tab;
    document.getElementById('subTabTargetMain').classList.toggle('active', tab === 'main');
    document.getElementById('subTabTargetMatrix').classList.toggle('active', tab === 'matrix');
    document.getElementById('targetMainPanel').classList.toggle('hidden', tab !== 'main');
    document.getElementById('targetMatrixPanel').classList.toggle('hidden', tab !== 'matrix');
    document.getElementById('btnOpenTargetEditModal').classList.toggle('hidden', tab !== 'main');
    document.getElementById('btnOpenMatrixEditModal').classList.toggle('hidden', tab !== 'matrix');
  }

  function openEditTargetModal() {
    renderEditTargetTable();
    document.getElementById('editTargetModal').classList.remove('hidden');
  }

  function renderEditTargetTable() {
    const sections = getAllSections();
    const wrap = document.getElementById('editTargetTableWrap');
    if (sections.length === 0) {
      wrap.innerHTML = `<div class="empty-state" style="padding:28px;"><div class="empty-state-desc">Tambahkan section menggunakan kolom di atas terlebih dahulu.</div></div>`;
      return;
    }

    const rows = sections.map((sec, idx) => {
      const t = getSectionMainTarget(sec);
      return `
        <tr>
          <td class="excel-meta mono text-center" style="width:44px;color:#64748b;">${idx + 1}</td>
          <td class="excel-meta" style="font-weight:700;">${C.escapeHtml(sec)}</td>
          <td style="width:160px;">
            <input type="number" step="any" class="excel-input excel-nav tgt-out-inp" data-sec="${C.escapeHtml(sec)}" data-col="out" value="${t.output || ''}" placeholder="0">
          </td>
          <td style="width:160px;">
            <input type="number" step="any" class="excel-input excel-nav tgt-wos-inp" data-sec="${C.escapeHtml(sec)}" data-col="wos" value="${t.wos || ''}" placeholder="0">
          </td>
        </tr>
      `;
    }).join('');

    wrap.innerHTML = `
      <table class="excel-table">
        <thead>
          <tr>
            <th style="width:44px;">No</th>
            <th class="text-left">Section</th>
            <th style="width:160px;">Target Output (Pcs)</th>
            <th style="width:160px;">Target WOS (Qty)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;
    C.bindExcelNavigation(wrap);
  }

  async function saveEditTargetMain() {
    const saveBtn = document.getElementById('btnSaveTargetMain');
    const prevLabel = saveBtn ? saveBtn.textContent : '';
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Menyimpan...';
    }

    document.querySelectorAll('#editTargetTableWrap .tgt-out-inp').forEach(inp => {
      const sec = inp.dataset.sec;
      const wosInp = document.querySelector(`#editTargetTableWrap .tgt-wos-inp[data-sec="${CSS.escape(sec)}"]`);
      targetConfig.main[sec] = {
        output: inp.value !== '' ? Number(inp.value) : 0,
        wos: wosInp && wosInp.value !== '' ? Number(wosInp.value) : 0
      };
    });
    saveTargetConfig();
    notifyParent({ type: 'targetConfigUpdated', sourceModule: 'ach', line: ACTIVE_LINE, targetConfig });
    renderTargetViews();
    renderTable();
    if (activeView === 'charts') renderDashboardCharts();
    if (activeView === 'dossier') renderDossierTable();

    try {
      const res = await syncTargetConfigToCloud(`Target Utama (${ACTIVE_LINE})`);
      document.getElementById('editTargetModal').classList.add('hidden');
      if (res && res.queued) {
        C.showToast('Target utama tersimpan lokal & masuk antrean sinkronisasi — akan dikirim otomatis saat online.');
      } else if (res && res.localOnly) {
        C.showToast('Target utama per section berhasil disimpan di cache lokal.');
      } else {
        C.showToast(`Target utama Line ${ACTIVE_LINE} disimpan ke server & aktif di semua perangkat.`);
      }
    } catch (err) {
      document.getElementById('editTargetModal').classList.add('hidden');
      C.showToast(`Target tersimpan lokal, tetapi gagal sinkron ke server: ${(err && err.message) || 'periksa koneksi'}`);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = prevLabel || 'Simpan Target Utama';
      }
    }
  }

  function openEditMatrixModal() {
    const sections = getAllSections();
    const wrap = document.getElementById('editMatrixTableWrap');
    if (sections.length === 0) {
      wrap.innerHTML = `<div class="empty-state" style="padding:28px;"><div class="empty-state-desc">Belum ada section. Tambahkan section di tab Target Utama terlebih dahulu.</div></div>`;
    } else {
      const rows = sections.map((sec, idx) => {
        const mRow = getSectionMatrixRow(sec);
        const cells = C.TENURE_BUCKETS.map(b => `
          <td style="width:110px;">
            <input type="number" step="any" min="0" max="200" class="excel-input excel-nav mtx-inp" data-sec="${C.escapeHtml(sec)}" data-bucket="${b.key}" data-col="${b.key}" value="${mRow[b.key]}">
          </td>
        `).join('');
        return `
          <tr>
            <td class="excel-meta mono text-center" style="width:44px;color:#64748b;">${idx + 1}</td>
            <td class="excel-meta" style="font-weight:700;">${C.escapeHtml(sec)}</td>
            ${cells}
          </tr>
        `;
      }).join('');

      wrap.innerHTML = `
        <table class="excel-table">
          <thead>
            <tr>
              <th style="width:44px;">No</th>
              <th class="text-left">Section</th>
              ${C.TENURE_BUCKETS.map(b => `<th style="width:110px;">${C.escapeHtml(b.label)} (%)</th>`).join('')}
            </tr>
          </thead>
          <tbody>${rows}</tbody>
        </table>
      `;
      C.bindExcelNavigation(wrap);
    }
    document.getElementById('editMatrixModal').classList.remove('hidden');
  }

  async function saveEditTargetMatrix() {
    const saveBtn = document.getElementById('btnSaveTargetMatrix');
    const prevLabel = saveBtn ? saveBtn.textContent : '';
    if (saveBtn) {
      saveBtn.disabled = true;
      saveBtn.textContent = 'Menyimpan...';
    }

    document.querySelectorAll('#editMatrixTableWrap .mtx-inp').forEach(inp => {
      const sec = inp.dataset.sec;
      const bucket = inp.dataset.bucket;
      if (!targetConfig.matrix[sec]) targetConfig.matrix[sec] = {};
      targetConfig.matrix[sec][bucket] = inp.value !== '' ? Number(inp.value) : 100;
    });
    saveTargetConfig();
    notifyParent({ type: 'targetConfigUpdated', sourceModule: 'ach', line: ACTIVE_LINE, targetConfig });
    renderTargetViews();
    renderTable();
    if (activeView === 'charts') renderDashboardCharts();
    if (activeView === 'dossier') renderDossierTable();

    try {
      const res = await syncTargetConfigToCloud(`Matrix Target (${ACTIVE_LINE})`);
      document.getElementById('editMatrixModal').classList.add('hidden');
      if (res && res.queued) {
        C.showToast('Matrix % masa kerja tersimpan lokal & masuk antrean sinkronisasi — akan dikirim otomatis saat online.');
      } else if (res && res.localOnly) {
        C.showToast('Matrix % masa kerja berhasil disimpan di cache lokal.');
      } else {
        C.showToast(`Matrix % masa kerja Line ${ACTIVE_LINE} disimpan ke server & aktif di semua perangkat.`);
      }
    } catch (err) {
      document.getElementById('editMatrixModal').classList.add('hidden');
      C.showToast(`Matrix tersimpan lokal, tetapi gagal sinkron ke server: ${(err && err.message) || 'periksa koneksi'}`);
    } finally {
      if (saveBtn) {
        saveBtn.disabled = false;
        saveBtn.textContent = prevLabel || 'Simpan Matrix';
      }
    }
  }

  /* ================= MODE CHOICE & CC SELECTION ================= */
  function openModeChoiceModal() {
    if (IS_WIRE_COLLECT) {
      openAchievementInputModal('HKW');
      return;
    }
    document.getElementById('modeChoiceModal').classList.remove('hidden');
  }

  function closeModeChoiceModal() {
    document.getElementById('modeChoiceModal').classList.add('hidden');
  }

  function openCcSelectModal(preserveDate) {
    closeModeChoiceModal();
    const dateInput = document.getElementById('ccDateInput');
    if (!preserveDate || !dateInput.value) {
      dateInput.value = document.getElementById('modalDate').value || C.toISODate(new Date());
    }
    ccSelectedNiks = loadCcSelection(dateInput.value);
    ccSourceTab = 'line';
    document.getElementById('ccTabLine').classList.add('active');
    document.getElementById('ccTabDb').classList.remove('active');
    document.getElementById('ccSearchInput').value = '';
    document.getElementById('ccShiftFilter').value = 'ALL';
    document.getElementById('ccSectionFilter').value = 'ALL';
    document.getElementById('ccSelectAllCheckbox').checked = false;
    populateSectionDropdowns();
    renderCcChecklist();
    document.getElementById('ccSelectModal').classList.remove('hidden');
  }

  function closeCcSelectModal() {
    document.getElementById('ccSelectModal').classList.add('hidden');
  }

  function getFilteredCcPool() {
    const source = ccSourceTab === 'line' ? lineManpowerList : masterManpowerPool;
    const shiftVal = document.getElementById('ccShiftFilter').value;
    const secVal = document.getElementById('ccSectionFilter').value;
    const q = (document.getElementById('ccSearchInput').value || '').trim().toLowerCase();

    return source.filter(mp => {
      if (!C.matchesShiftFilter(mp.shift, shiftVal)) return false;
      if (secVal !== 'ALL' && (mp.section || '-') !== secVal) return false;
      if (q && !`${mp.name} ${mp.nik} ${mp.section || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });
  }

  function renderCcChecklist() {
    const list = getFilteredCcPool();
    const container = document.getElementById('ccListContainer');
    document.getElementById('ccSelectedCount').textContent = ccSelectedNiks.size;
    document.getElementById('ccSelectAllCheckbox').checked = list.length > 0 && list.every(mp => ccSelectedNiks.has(mp.nik));

    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:28px;"><div class="empty-state-desc">Tidak ada manpower yang cocok dengan filter.</div></div>`;
      return;
    }

    container.innerHTML = list.map(mp => {
      const checked = ccSelectedNiks.has(mp.nik);
      return `
        <label class="cc-item-row ${checked ? 'selected' : ''}">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <input type="checkbox" class="cc-mp-chk" data-nik="${C.escapeHtml(mp.nik)}" ${checked ? 'checked' : ''} style="width:16px;height:16px;accent-color:#2563eb;">
            <div style="min-width:0;">
              <div style="font-size:12.5px;font-weight:700;color:#0f172a;">${C.escapeHtml(mp.name)}</div>
              <div class="mono" style="font-size:11px;color:#64748b;">${C.escapeHtml(mp.nik)} · ${C.escapeHtml(mp.shift)} · ${C.escapeHtml(mp.section || '-')}${ccSourceTab === 'db' ? ` · ${C.escapeHtml(mp.line || '-')}` : ''}</div>
            </div>
          </div>
          <span style="font-size:11px;font-weight:600;color:${checked ? '#2563eb' : '#94a3b8'};">${checked ? 'Ikut CC' : 'Tidak'}</span>
        </label>
      `;
    }).join('');
  }

  /* ================= INPUT ACHIEVEMENT MODAL (EXCEL CELLS + ENTER FLOW) ================= */
  function openAchievementInputModal(modeType) {
    inputModeType = modeType;
    closeModeChoiceModal();
    closeCcSelectModal();

    const modalDateEl = document.getElementById('modalDate');
    if (IS_WIRE_COLLECT) {
      if (!modalDateEl.value) modalDateEl.value = C.toISODate(new Date());
      document.getElementById('achievementModalTitle').textContent = 'Input Output Wire Collect (Per Shift)';
      document.getElementById('achievementModalSubtitle').textContent = 'Khusus Wire Collect: input Output per shift (Shift A & Shift B) tanpa WOS dan Downtime.';
      document.getElementById('modalShiftWrap').classList.add('hidden');
      document.getElementById('btnEditCcWrap').classList.add('hidden');
    } else if (modeType === 'CC') {
      modalDateEl.value = document.getElementById('ccDateInput').value || C.toISODate(new Date());
      document.getElementById('achievementModalTitle').textContent = 'Input Achievement CC (Cash Carry / Lembur)';
      document.getElementById('achievementModalSubtitle').textContent = 'Peserta CC terpilih. Tekan Enter: Output → WOS → DT → baris berikutnya. Non-CC otomatis Libur.';
      document.getElementById('modalShiftWrap').classList.add('hidden');
      document.getElementById('btnEditCcWrap').classList.remove('hidden');
    } else {
      if (!modalDateEl.value) modalDateEl.value = C.toISODate(new Date());
      document.getElementById('achievementModalTitle').textContent = 'Input Achievement Produksi (HKW)';
      document.getElementById('achievementModalSubtitle').textContent = 'Tekan Enter untuk pindah cepat: Output → WOS → DT → baris MP selanjutnya.';
      document.getElementById('modalShiftWrap').classList.remove('hidden');
      document.getElementById('btnEditCcWrap').classList.add('hidden');
      // Shift pre-check rule
      document.getElementById('modalShift').value = currentShift === 'ALL' ? '' : currentShift;
    }

    document.getElementById('modalSearch').value = '';
    bypassInputGatekeeper = false;
    const bypassChk = document.getElementById('inputBypassGatekeeper');
    if (bypassChk) bypassChk.checked = false;
    activeInputAnchor = { rowIdx: 0, colIdx: 0 };
    renderModalMpList();
    document.getElementById('inputModal').classList.remove('hidden');
  }

  function closeInputModal() {
    document.getElementById('inputModal').classList.add('hidden');
    const drawer = document.getElementById('inputPasteDrawer');
    if (drawer) drawer.classList.add('hidden');
  }

  function getModalTargetMps() {
    if (IS_WIRE_COLLECT) return WC_SHIFT_ROWS.slice();
    if (inputModeType === 'CC') {
      const poolMap = new Map();
      masterManpowerPool.forEach(m => poolMap.set(m.nik, m));
      lineManpowerList.forEach(m => poolMap.set(m.nik, m));
      return Array.from(ccSelectedNiks).map(nik => poolMap.get(nik)).filter(Boolean);
    }
    const shiftVal = document.getElementById('modalShift').value;
    if (!shiftVal) return [];
    return lineManpowerList.filter(mp => C.matchesShiftFilter(mp.shift, shiftVal));
  }

  function openQuickAttendanceGateModal() {
    const dateVal = document.getElementById('modalDate').value;
    if (!dateVal) return C.showToast('Pilih tanggal terlebih dahulu.');
    const rawList = getModalTargetMps();
    if (rawList.length === 0) return C.showToast('Pilih Shift atau Peserta CC terlebih dahulu.');

    const [y, m, d] = dateVal.split('-').map(Number);
    const attMap = C.loadMonthStore('attendance', ACTIVE_LINE, y, m, () => ({}));
    const shiftLabel = inputModeType === 'CC' ? 'CC (Lembur)' : document.getElementById('modalShift').value;

    document.getElementById('quickAttTitle').textContent = `Validasi Absensi — ${C.formatDisplayDate(dateVal)} (${shiftLabel})`;
    document.getElementById('quickAttInfoLabel').textContent = `${rawList.length} Manpower`;

    const allAlreadyH = rawList.length > 0 && rawList.every(mp => (C.resolveMpDayValue(attMap, mp, d) || '') === 'H');
    const allCb = document.getElementById('quickAttAllHadir');
    allCb.checked = allAlreadyH;

    const opts = ['', 'H', 'I', 'S', 'C', 'A', 'OFF', 'LIBUR'];
    const labels = { '': '-- Pilih --', H: 'H (Hadir)', I: 'I (Izin)', S: 'S (Sakit)', C: 'C (Cuti)', A: 'A (Alpha)', OFF: 'OFF', LIBUR: 'LIBUR' };

    const rowsHtml = rawList.map(mp => {
      const curSt = C.resolveMpDayValue(attMap, mp, d) || '';
      return `
        <tr>
          <td class="excel-meta sticky-col-name" title="${C.escapeHtml(mp.name)}">${C.escapeHtml(mp.name)}</td>
          <td style="width:170px;padding:4px 8px;">
            <select class="ctrl-select quick-att-sel" data-nik="${C.escapeHtml(mp.nik)}" style="height:30px;width:100%;">
              ${opts.map(o => `<option value="${o}" ${curSt === o ? 'selected' : ''}>${labels[o]}</option>`).join('')}
            </select>
          </td>
        </tr>
      `;
    }).join('');

    const wrap = document.getElementById('quickAttTableWrap');
    wrap.innerHTML = `
      <table class="excel-table">
        <thead>
          <tr>
            <th class="text-left sticky-col-name">Nama Manpower</th>
            <th style="width:170px;">Status Kehadiran</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;

    wrap.querySelectorAll('.quick-att-sel').forEach(sel => {
      sel.addEventListener('change', () => {
        if (sel.value !== 'H') allCb.checked = false;
      });
    });

    document.getElementById('quickAttGateModal').classList.remove('hidden');
  }

  function saveQuickAttendanceGate() {
    const dateVal = document.getElementById('modalDate').value;
    if (!dateVal) return;
    const [y, m, d] = dateVal.split('-').map(Number);
    const attMap = C.loadMonthStore('attendance', ACTIVE_LINE, y, m, () => ({}));

    let hadirCount = 0;
    const quickAttRecords = [];
    const sels = document.querySelectorAll('#quickAttTableWrap .quick-att-sel');
    sels.forEach(sel => {
      const nik = sel.dataset.nik;
      const val = sel.value;
      const mp = findMpByNik(lineManpowerList, nik) || findMpByNik(masterManpowerPool, nik);
      if (!attMap[nik]) attMap[nik] = {};
      if (!val) delete attMap[nik][d];
      else {
        attMap[nik][d] = val;
        if (val === 'H') hadirCount++;
      }
      quickAttRecords.push({
        nik,
        name: (mp && mp.name) || '',
        shift: (mp && mp.shift) || 'Shift A',
        section: (mp && mp.section) || '-',
        status: val,
        value: val,
        mode: inputModeType
      });
    });

    if (inputModeType === 'CC') {
      const ccSet = new Set(Array.from(sels).map(s => s.dataset.nik));
      lineManpowerList.forEach(mp => {
        if (!ccSet.has(mp.nik)) {
          if (!attMap[mp.nik]) attMap[mp.nik] = {};
          attMap[mp.nik][d] = 'LIBUR';
          quickAttRecords.push({
            nik: mp.nik,
            name: mp.name || '',
            shift: mp.shift || 'CC',
            section: mp.section || '-',
            status: 'LIBUR',
            value: 'LIBUR',
            mode: 'CC'
          });
        }
      });
    }

    C.saveMonthStore('attendance', ACTIVE_LINE, y, m, attMap);
    C.saveAttendanceMeta(ACTIVE_LINE, y, m, d, { mode: inputModeType });
    syncedAttMonths.add(getMonthKey(y, m));
    if (quickAttRecords.length > 0) {
      C.gsheetPost('abs', {
        action: 'saveBatchAttendance',
        altAction: 'saveAttendance',
        line: ACTIVE_LINE,
        year: y,
        month: m,
        day: d,
        entries: quickAttRecords
      }, SCRIPT_URL).catch(() => {});
    }
    notifyParent({
      type: 'attendanceUpdated',
      sourceModule: 'ach',
      line: ACTIVE_LINE,
      year: y,
      month: m,
      attendanceStore: attMap,
      attendanceMeta: C.loadAttendanceMeta(ACTIVE_LINE, y, m)
    });

    document.getElementById('quickAttGateModal').classList.add('hidden');
    renderModalMpList();
    renderTable();
    C.showToast(`Absensi ${C.formatDisplayDate(dateVal)} tersimpan (${hadirCount} MP Hadir terbuka untuk input Achievement).`);
  }

  function renderModalMpList() {
    const dateVal = document.getElementById('modalDate').value;
    const container = document.getElementById('modalMpContainer');
    const gateBar = document.getElementById('achGatekeeperBar');
    const saveBtn = document.getElementById('btnSaveAchievements');

    gateBar.classList.add('hidden');
    saveBtn.disabled = false;

    if (!dateVal) {
      container.innerHTML = `<div class="empty-state" style="padding:28px;"><div class="empty-state-desc">Pilih tanggal terlebih dahulu.</div></div>`;
      return;
    }

    if (!IS_WIRE_COLLECT && inputModeType === 'HKW' && !document.getElementById('modalShift').value) {
      container.innerHTML = `<div class="empty-state" style="padding:36px;"><div class="empty-state-title">Pilih Shift Terlebih Dahulu</div><div class="empty-state-desc">Filter tabel utama masih All Shift. Silakan pilih Shift di atas untuk menampilkan daftar manpower.</div></div>`;
      return;
    }

    const [y, m, d] = dateVal.split('-').map(Number);

    if (IS_WIRE_COLLECT) {
      activeInputAnchor = { rowIdx: 0, colIdx: 0 };
      const wcRows = WC_SHIFT_ROWS.map((row, ri) => {
        const o = getMetricVal('OUTPUT', row, y, m, d);
        return `
          <tr class="mp-modal-row" data-name="${C.escapeHtml(row.name.toLowerCase())}" data-display-name="${C.escapeHtml(row.name)}" data-section="WIRE COLLECT" data-shift="${C.escapeHtml(row.shift)}" data-nik="${C.escapeHtml(row.nik)}" data-row-idx="${ri}">
            <td class="excel-meta sticky-col-name" title="${C.escapeHtml(row.name)}">${C.escapeHtml(row.name)}</td>
            <td class="${ri === 0 ? 'is-paste-anchor' : ''}" style="width:180px;"><input type="number" step="any" class="excel-input excel-nav inp-out" data-col="out" data-col-idx="0" data-row="${ri}" data-nik="${C.escapeHtml(row.nik)}" data-name="${C.escapeHtml(row.name)}" value="${o !== undefined ? o : ''}" placeholder="0"></td>
          </tr>
        `;
      }).join('');

      container.innerHTML = `
        <table class="excel-table">
          <thead>
            <tr>
              <th class="text-left sticky-col-name">Unit Shift Wire Collect</th>
              <th style="width:180px;" data-paste-col="0" title="Klik kolom ini untuk memilih baris pertama sebagai awal paste">Output (Pcs)</th>
            </tr>
          </thead>
          <tbody>${wcRows}</tbody>
        </table>
      `;
      C.bindExcelNavigation(container);
      filterModalMpList();
      updateDailyAchAnchorLabel();
      return;
    }

    if (!syncedAttMonths.has(getMonthKey(y, m))) {
      syncGatekeeperAttendanceMonth(y, m);
    }
    const rawList = getModalTargetMps();
    if (rawList.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:32px;"><div class="empty-state-desc">Tidak ada manpower terdaftar pada pilihan ini.</div></div>`;
      return;
    }

    // GATEKEEPER ABSENSI: Hanya MP berstatus Hadir (H), kecuali jika mode Bypass aktif
    const gate = C.evaluateAttendanceGate(ACTIVE_LINE, rawList, dateVal);
    const presentMps = gate.present.map(x => x.mp);
    const absentSummary = gate.absent.map(x => `${x.mp.name} (${x.status})`);
    const bypassChkEl = document.getElementById('inputBypassGatekeeper');
    if (bypassChkEl) bypassChkEl.checked = bypassInputGatekeeper;

    if (!bypassInputGatekeeper && presentMps.length === 0) {
      saveBtn.disabled = true;
      const reasonMsg = gate.unmarked.length > 0
        ? `Absensi untuk tanggal <strong>${C.formatDisplayDate(dateVal)}</strong> belum diisi (${gate.unmarked.length} MP belum memiliki status kehadiran). Anda dapat mengisi absensi dulu atau klik <strong>Bypass Absensi</strong> untuk langsung mengisi Achievement.`
        : `Tidak ada MP berstatus <strong>Hadir (H)</strong> pada tanggal <strong>${C.formatDisplayDate(dateVal)}</strong> (${gate.absent.length} MP berstatus tidak hadir / OFF / Libur).`;

      container.innerHTML = `
        <div class="gatekeeper-block-box">
          <h3 class="gatekeeper-block-title">Gatekeeper Absensi: Input Achievement Terkunci</h3>
          <p class="gatekeeper-block-desc">${reasonMsg}</p>
          <div class="gatekeeper-block-actions">
            <button type="button" class="btn btn-primary" id="btnBypassInputGatekeeper">Bypass Absensi (Input Langsung)</button>
            <button type="button" class="btn btn-success" id="btnTriggerQuickAtt">${C.ICONS.plus} Isi / Validasi Absensi</button>
            ${IS_EMBEDDED
              ? `<button type="button" class="btn" id="btnSwitchAbsParent">Buka Tab Absensi</button>`
              : `<a href="${C.appUrl(`line.html?line=${C.getLineCode(ACTIVE_LINE)}&module=abs`)}" class="btn">Buka Halaman Absensi</a>`
            }
          </div>
        </div>
      `;
      const btnBypass = document.getElementById('btnBypassInputGatekeeper');
      if (btnBypass) {
        btnBypass.addEventListener('click', () => {
          bypassInputGatekeeper = true;
          if (bypassChkEl) bypassChkEl.checked = true;
          renderModalMpList();
        });
      }
      const btnQuick = document.getElementById('btnTriggerQuickAtt');
      if (btnQuick) btnQuick.addEventListener('click', openQuickAttendanceGateModal);
      const btnSwAbs = document.getElementById('btnSwitchAbsParent');
      if (btnSwAbs) {
        btnSwAbs.addEventListener('click', () => {
          closeInputModal();
          notifyParent({ type: 'switchModule', module: 'abs' });
        });
      }
      return;
    }

    const inputMps = bypassInputGatekeeper ? rawList : presentMps;

    // Gatekeeper summary bar showing present/bypass status
    gateBar.classList.remove('hidden');
    if (bypassInputGatekeeper) {
      gateBar.innerHTML = `
        <div class="gatekeeper-meta-line">
          <strong style="color:#b45309;">Mode Bypass Absensi Aktif</strong>
          <span class="gatekeeper-sep">·</span>
          <span>Semua <strong>${inputMps.length} MP</strong> terbuka untuk input/paste</span>
          ${gate.unmarked.length > 0 ? `<span class="gatekeeper-sep">·</span><span>${gate.unmarked.length} belum diabsen</span>` : ''}
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <button type="button" class="btn btn-xs" id="btnEditAttInline">Isi Absensi Tgl Ini</button>
          <button type="button" class="btn btn-xs" id="btnDisableBypassInline">Aktifkan Gatekeeper</button>
        </div>
      `;
      const btnOff = document.getElementById('btnDisableBypassInline');
      if (btnOff) {
        btnOff.addEventListener('click', () => {
          bypassInputGatekeeper = false;
          if (bypassChkEl) bypassChkEl.checked = false;
          renderModalMpList();
        });
      }
    } else {
      gateBar.innerHTML = `
        <div class="gatekeeper-meta-line">
          <span>Gatekeeper Absensi Aktif</span>
          <span class="gatekeeper-sep">·</span>
          <strong style="color:#15803d;">${presentMps.length} MP Hadir (Siap Input)</strong>
          ${gate.absent.length > 0 ? `<span class="gatekeeper-sep">·</span><span title="${C.escapeHtml(absentSummary.join(', '))}">${gate.absent.length} Tidak Hadir</span>` : ''}
          ${gate.unmarked.length > 0 ? `<span class="gatekeeper-sep">·</span><span style="color:#b45309;">${gate.unmarked.length} Belum Diabsen</span>` : ''}
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          ${presentMps.length < rawList.length ? `<button type="button" class="btn btn-xs" id="btnBypassPartialInline">Bypass (${rawList.length} MP)</button>` : ''}
          <button type="button" class="btn btn-xs" id="btnEditAttInline">Ubah Absensi Tgl Ini</button>
        </div>
      `;
      const btnPartBypass = document.getElementById('btnBypassPartialInline');
      if (btnPartBypass) {
        btnPartBypass.addEventListener('click', () => {
          bypassInputGatekeeper = true;
          if (bypassChkEl) bypassChkEl.checked = true;
          renderModalMpList();
        });
      }
    }
    document.getElementById('btnEditAttInline').addEventListener('click', openQuickAttendanceGateModal);

    activeInputAnchor = { rowIdx: 0, colIdx: 0 };
    const rows = inputMps.map((mp, ri) => {
      const o = getMetricVal('OUTPUT', mp, y, m, d);
      const w = getMetricVal('WOS', mp, y, m, d);
      const dt = getMetricVal('DOWNTIME', mp, y, m, d);
      const attSt = bypassInputGatekeeper ? C.getAttendanceStatusForMp(ACTIVE_LINE, mp, y, m, d) : 'H';
      const attBadge = (bypassInputGatekeeper && attSt !== 'H')
        ? ` <span style="font-size:10px;color:${attSt ? '#dc2626' : '#b45309'};font-weight:600;">(${C.escapeHtml(attSt || 'Belum Absen')})</span>`
        : '';
      return `
        <tr class="mp-modal-row" data-name="${C.escapeHtml(mp.name.toLowerCase())}" data-display-name="${C.escapeHtml(mp.name)}" data-section="${C.escapeHtml(mp.section || '-')}" data-shift="${C.escapeHtml(mp.shift || '')}" data-nik="${C.escapeHtml(mp.nik)}" data-row-idx="${ri}">
          <td class="excel-meta sticky-col-name" title="${C.escapeHtml(mp.name)} (${C.escapeHtml(mp.nik)})">${C.escapeHtml(mp.name)}${attBadge}</td>
          <td class="${ri === 0 ? 'is-paste-anchor' : ''}" style="width:128px;"><input type="number" step="any" class="excel-input excel-nav inp-out" data-col="out" data-col-idx="0" data-row="${ri}" data-nik="${C.escapeHtml(mp.nik)}" data-name="${C.escapeHtml(mp.name)}" value="${o !== undefined ? o : ''}" placeholder="-"></td>
          <td style="width:128px;"><input type="number" step="any" class="excel-input excel-nav inp-wos" data-col="wos" data-col-idx="1" data-row="${ri}" data-nik="${C.escapeHtml(mp.nik)}" value="${w !== undefined ? w : ''}" placeholder="-" style="color:#4338ca;"></td>
          <td style="width:128px;"><input type="number" step="any" class="excel-input excel-nav inp-dt" data-col="dt" data-col-idx="2" data-row="${ri}" data-nik="${C.escapeHtml(mp.nik)}" value="${dt !== undefined ? dt : ''}" placeholder="-" style="color:#dc2626;"></td>
        </tr>
      `;
    }).join('');

    container.innerHTML = `
      <table class="excel-table">
        <thead>
          <tr>
            <th class="text-left sticky-col-name">${bypassInputGatekeeper ? 'Nama Manpower (Bypass Absensi)' : 'Nama Manpower (Hadir)'}</th>
            <th style="width:128px;" data-paste-col="0" title="Klik kolom Output untuk memilih baris pertama sebagai awal paste">Output (Pcs)</th>
            <th style="width:128px;" data-paste-col="1" title="Klik kolom WOS untuk memilih baris pertama sebagai awal paste">WOS (Qty)</th>
            <th style="width:128px;" data-paste-col="2" title="Klik kolom Downtime untuk memilih baris pertama sebagai awal paste">Downtime (Mnt)</th>
          </tr>
        </thead>
        <tbody>${rows}</tbody>
      </table>
    `;

    C.bindExcelNavigation(container);
    filterModalMpList();
    updateDailyAchAnchorLabel();
  }

  function updateDailyAchAnchorLabel() {
    const el = document.getElementById('achDailyAnchorLabel');
    if (!el) return;
    const visibleRows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'))
      .filter(r => r.style.display !== 'none');
    const row = visibleRows[activeInputAnchor.rowIdx] || visibleRows[0];
    if (!row) {
      el.textContent = 'Klik sel/kolom awal lalu tekan Ctrl+V langsung di kolomnya.';
      return;
    }
    const metNames = IS_WIRE_COLLECT ? ['Output'] : ['Output', 'WOS', 'Downtime'];
    const metLabel = metNames[Math.min(metNames.length - 1, Math.max(0, activeInputAnchor.colIdx || 0))] || 'Output';
    const mpName = row.dataset.displayName || row.dataset.nik || '-';
    el.innerHTML = `Sel awal: <strong>${C.escapeHtml(mpName)} · ${C.escapeHtml(metLabel)}</strong> · Tekan Ctrl+V langsung di kolom ini.`;
  }

  function updateBulkAchAnchorLabel() {
    const el = document.getElementById('achBulkAnchorLabel');
    if (!el) return;
    const mp = currentBulkMps[activeBulkAnchor.rowIdx];
    const metLen = Math.max(1, currentBulkMetrics.length);
    const di = Math.floor((activeBulkAnchor.slotIdx || 0) / metLen);
    const mi = (activeBulkAnchor.slotIdx || 0) % metLen;
    const dt = currentBulkDates[di];
    const met = currentBulkMetrics[mi];
    if (!mp || !dt || !met) {
      el.textContent = 'Klik sel/kolom awal lalu tekan Ctrl+V langsung di sel tersebut.';
      return;
    }
    const mShort = { OUTPUT: 'OUT', WOS: 'WOS', DOWNTIME: 'DT' };
    el.innerHTML = `Sel awal: <strong>${C.escapeHtml(mp.name)} · ${C.escapeHtml(dt.label)} (${mShort[met] || met})</strong> · Tekan Ctrl+V langsung di sel ini.`;
  }

  function filterModalMpList() {
    const q = (document.getElementById('modalSearch').value || '').trim().toLowerCase();
    document.querySelectorAll('#modalMpContainer .mp-modal-row').forEach(row => {
      const match = !q || row.dataset.name.includes(q) || row.dataset.nik.toLowerCase().includes(q);
      row.style.display = match ? '' : 'none';
    });
  }

  function saveModalAchievements() {
    const dateVal = document.getElementById('modalDate').value;
    if (!dateVal) return C.showToast('Pilih tanggal terlebih dahulu.');
    const [y, m, d] = dateVal.split('-').map(Number);

    const rows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
    if (rows.length === 0) return C.showToast('Tidak ada manpower untuk disimpan.');

    const records = [];
    const shiftLabel = IS_WIRE_COLLECT ? 'PER_SHIFT' : (inputModeType === 'CC' ? 'CC' : document.getElementById('modalShift').value);

    rows.forEach(row => {
      const outInp = row.querySelector('.inp-out');
      const wosInp = row.querySelector('.inp-wos');
      const dtInp = row.querySelector('.inp-dt');

      const nik = outInp.dataset.nik;
      const name = outInp.dataset.name;
      const out = outInp.value.trim();
      const wos = IS_WIRE_COLLECT ? '' : (wosInp ? wosInp.value.trim() : '');
      const dt = IS_WIRE_COLLECT ? '' : (dtInp ? dtInp.value.trim() : '');

      if (out !== '' || wos !== '' || dt !== '') {
        setDayValues(nik, y, m, d, out, wos, dt, false);
        const mp = findMpByNik(lineManpowerList, nik) || findMpByNik(masterManpowerPool, nik);
        records.push({
          nik,
          name: (mp && mp.name) || name || '',
          shift: IS_WIRE_COLLECT ? (nik === 'WC_SHIFT_A' ? 'Shift A' : 'Shift B') : ((mp && mp.shift) || shiftLabel || ''),
          section: IS_WIRE_COLLECT ? 'WIRE COLLECT' : ((mp && mp.section) || '-'),
          output: out !== '' ? Number(out) : 0,
          wos: IS_WIRE_COLLECT ? 0 : (wos !== '' ? Number(wos) : 0),
          downtime: IS_WIRE_COLLECT ? 0 : (dt !== '' ? Number(dt) : 0)
        });
      }
    });

    if (!IS_WIRE_COLLECT && inputModeType === 'CC') {
      const selectedSet = new Set(rows.map(r => r.dataset.nik));
      lineManpowerList.forEach(mp => {
        if (!selectedSet.has(mp.nik)) {
          setDayValues(mp.nik, y, m, d, '', '', '', true);
        }
      });
    }

    saveMonthData(y, m);
    postAchievementBatch(y, m, d, shiftLabel, records);
    notifyParent({
      type: 'achievementUpdated',
      sourceModule: 'ach',
      line: ACTIVE_LINE,
      year: y,
      month: m,
      achievementStore: getMonthData(y, m)
    });

    if (y === currentYear && m === currentMonth) {
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
    }
    if (activeView === 'dossier') renderDossierTable();

    closeInputModal();
    C.showToast(`Achievement tanggal ${C.formatDisplayDate(dateVal)} berhasil disimpan.`);

    // Buka modal Export Gambar otomatis menggunakan tanggal yang baru disimpan & shift terpilih
    const exportShift = (!IS_WIRE_COLLECT && inputModeType !== 'CC')
      ? ((document.getElementById('modalShift') && document.getElementById('modalShift').value) || currentShift || 'ALL')
      : (currentShift || 'ALL');
    openExportImgModal({ dateStr: dateVal, shift: exportShift });
  }

  /* ================= EXCEL RAW CLIPBOARD & AUTO-PARSE ENGINE ================= */
  function addDaysToIso(isoDate, deltaDays) {
    const dt = C.parseFlexibleDate(isoDate);
    if (!dt) return isoDate;
    dt.setDate(dt.getDate() + Number(deltaDays || 0));
    return C.toISODate(dt);
  }

  function parseExcelRawGrid(rawText) {
    const text = String(rawText == null ? '' : rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!text.trim()) return [];

    let delimiter = '\t';
    if (!text.includes('\t')) {
      const nonEmptyLines = text.split('\n').filter(l => l.trim() !== '');
      // Deteksi gap spasi lebar ke samping kanan (2+ spasi / wide Unicode spaces) di dalam isi baris
      const hasWideGap = nonEmptyLines.some(l => /[ \u00a0]{2,}|[\u2000-\u200a\u3000]/.test(l.trim()));
      if (hasWideGap) {
        const rows = text.split('\n').map(l => {
          const trimmed = l.replace(/^[\u00a0 ]+|[\u00a0 ]+$/g, '');
          if (!trimmed) return [''];
          return trimmed.split(/[ \u00a0]{2,}|[\u2000-\u200a\u3000]+/).map(c => c.replace(/\u00a0/g, ' ').trim());
        });
        while (rows.length > 0 && rows[rows.length - 1].every(c => !c)) rows.pop();
        if (rows.length === 0) return [];
        const maxCols = rows.reduce((mx, r) => Math.max(mx, r.length), 0);
        return rows.map(r => {
          const copy = r.slice();
          while (copy.length < maxCols) copy.push('');
          return copy;
        });
      }
      if (nonEmptyLines.some(l => l.includes(';'))) delimiter = ';';
      else if (nonEmptyLines.some(l => l.includes(','))) {
        // Only split by comma when it looks multi-column (avoid breaking "1,250" or "1,250,000" numbers)
        const looksMultiCol = nonEmptyLines.every(l => {
          const t = l.trim();
          const parts = t.split(',');
          return parts.length >= 2 &&
            !/^\d{1,3}(?:,\d{3})+(?:\.\d+)?$/.test(t) &&
            !/^\d+,\d{1,2}$/.test(t);
        });
        if (looksMultiCol) delimiter = ',';
      } else if (nonEmptyLines.some(l => /\s+/.test(l.trim()))) {
        // Fallback: single-space separated pure numeric tokens (e.g. "1200 1300 1400")
        const allNumericTokens = nonEmptyLines.every(l => {
          const parts = l.trim().split(/\s+/);
          return parts.length >= 2 && parts.every(p => parseAchNumericCell(p).valid);
        });
        if (allNumericTokens) {
          const rows = text.split('\n').map(l => {
            const trimmed = l.trim();
            return trimmed ? trimmed.split(/\s+/) : [''];
          });
          while (rows.length > 0 && rows[rows.length - 1].every(c => !c)) rows.pop();
          if (rows.length === 0) return [];
          const maxCols = rows.reduce((mx, r) => Math.max(mx, r.length), 0);
          return rows.map(r => {
            const copy = r.slice();
            while (copy.length < maxCols) copy.push('');
            return copy;
          });
        }
      }
    }

    const rows = [];
    let row = [];
    let cell = '';
    let inQuotes = false;

    for (let i = 0; i < text.length; i++) {
      const ch = text[i];
      if (inQuotes) {
        if (ch === '"') {
          if (text[i + 1] === '"') {
            cell += '"';
            i++;
          } else {
            inQuotes = false;
          }
        } else {
          cell += ch;
        }
      } else if (ch === '"' && cell === '') {
        inQuotes = true;
      } else if (ch === delimiter) {
        row.push(cell);
        cell = '';
      } else if (ch === '\n') {
        row.push(cell);
        rows.push(row);
        row = [];
        cell = '';
      } else {
        cell += ch;
      }
    }
    if (cell.length > 0 || row.length > 0) {
      row.push(cell);
      rows.push(row);
    }

    while (rows.length > 0 && rows[rows.length - 1].every(c => String(c || '').trim() === '')) {
      rows.pop();
    }
    if (rows.length === 0) return [];

    const maxCols = rows.reduce((mx, r) => Math.max(mx, r.length), 0);
    return rows.map(r => {
      const copy = r.map(c => String(c == null ? '' : c).replace(/\u00a0/g, ' ').trim());
      while (copy.length < maxCols) copy.push('');
      return copy;
    });
  }

  function extractPasteTextFromEvent(e) {
    const cd = e && e.clipboardData;
    if (!cd) return '';
    const plain = cd.getData('text/plain');
    if (plain && plain.trim()) return plain;

    const html = cd.getData('text/html');
    if (html && /<tr[\s>]/i.test(html)) {
      try {
        const parser = new DOMParser();
        const doc = parser.parseFromString(html, 'text/html');
        const trs = Array.from(doc.querySelectorAll('tr'));
        const lines = trs.map(tr =>
          Array.from(tr.querySelectorAll('th,td'))
            .map(td => String(td.textContent || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim())
            .join('\t')
        ).filter(line => line.replace(/\t/g, '').trim() !== '');
        if (lines.length > 0) return lines.join('\n');
      } catch (_e) { /* ignore html fallback failure */ }
    }
    return plain || '';
  }

  function parseAchNumericCell(raw) {
    const clean = String(raw == null ? '' : raw).replace(/\u00a0/g, ' ').trim();
    if (!clean) return { valid: true, value: '', isBlank: true, isExplicitClear: false };
    if (clean === '-' || clean === '—' || clean === '–') {
      return { valid: true, value: '', isBlank: true, isExplicitClear: true };
    }
    if (/%$/.test(clean)) return { valid: false, isPercent: true };

    let numStr = clean.replace(/\s*(?:pcs|mnt|menit|min)$/i, '').trim();
    if (/^\d{1,3}(?:\s\d{3})+$/.test(numStr)) {
      numStr = numStr.replace(/\s+/g, '');
    } else if (/^\d{1,3}(\.\d{3})+$/.test(numStr)) {
      numStr = numStr.replace(/\./g, '');
    } else if (/^\d{1,3}(,\d{3})+$/.test(numStr)) {
      numStr = numStr.replace(/,/g, '');
    } else if (/^\d{1,3}(\.\d{3})+,\d+$/.test(numStr)) {
      numStr = numStr.replace(/\./g, '').replace(',', '.');
    } else if (/^\d{1,3}(,\d{3})+\.\d+$/.test(numStr)) {
      numStr = numStr.replace(/,/g, '');
    } else if (/^\d+,\d+$/.test(numStr)) {
      numStr = numStr.replace(',', '.');
    }

    if (!/^\d+(?:\.\d+)?$/.test(numStr)) return { valid: false };
    const n = Number(numStr);
    if (!Number.isFinite(n) || n < 0) return { valid: false };
    return { valid: true, value: String(n), num: n, isBlank: false };
  }

  function cleanPastedNikToken(raw) {
    return String(raw || '')
      .replace(/\u00a0/g, ' ')
      .trim()
      .replace(/^'+/, '')
      .replace(/\s+/g, '')
      .toUpperCase();
  }

  function normAchPasteName(str) {
    return String(str || '').replace(/\u00a0/g, ' ').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function buildAchMpLookup(mps) {
    const byNik = new Map();
    const byNormNik = new Map();
    const byName = new Map();

    (mps || []).forEach((mp, idx) => {
      if (!mp) return;
      const rawNik = cleanPastedNikToken(mp.nik);
      if (rawNik && !byNik.has(rawNik)) byNik.set(rawNik, idx);
      const normNik = C.normalizeNikKey(rawNik);
      if (normNik && !byNormNik.has(normNik)) byNormNik.set(normNik, idx);

      const nName = normAchPasteName(mp.name);
      if (nName) {
        if (!byName.has(nName)) byName.set(nName, []);
        byName.get(nName).push(idx);
      }
      if (IS_WIRE_COLLECT && mp.shift) {
        const shName = normAchPasteName(mp.shift);
        if (shName) {
          if (!byName.has(shName)) byName.set(shName, []);
          byName.get(shName).push(idx);
        }
      }
    });

    return { mps: mps || [], byNik, byNormNik, byName };
  }

  function resolveAchMpIndex(lookup, rawNik, rawName, allowPartial = true) {
    if (rawNik) {
      const upNik = cleanPastedNikToken(rawNik);
      if (upNik && lookup.byNik.has(upNik)) return lookup.byNik.get(upNik);
      const nNik = C.normalizeNikKey(upNik);
      if (nNik && lookup.byNormNik.has(nNik)) return lookup.byNormNik.get(nNik);
    }
    if (rawName) {
      const nName = normAchPasteName(rawName);
      if (nName && lookup.byName.has(nName)) return lookup.byName.get(nName)[0];
      if (allowPartial && nName.length >= 3) {
        const partialHits = [];
        lookup.mps.forEach((mp, idx) => {
          const cand = normAchPasteName(mp && mp.name);
          const shCand = IS_WIRE_COLLECT ? normAchPasteName(mp && mp.shift) : '';
          if ((cand && (cand.includes(nName) || nName.includes(cand))) ||
              (shCand && (shCand.includes(nName) || nName.includes(shCand)))) {
            partialHits.push(idx);
          }
        });
        if (partialHits.length === 1) return partialHits[0];
      }
    }
    return -1;
  }

  const ACH_PASTE_MONTH_MAP = {
    jan: 1, januari: 1, january: 1,
    feb: 2, februari: 2, february: 2, peb: 2,
    mar: 3, maret: 3, march: 3,
    apr: 4, april: 4,
    mei: 5, may: 5,
    jun: 6, juni: 6, june: 6,
    jul: 7, juli: 7, july: 7,
    agu: 8, agt: 8, aug: 8, agustus: 8, august: 8,
    sep: 9, sept: 9, september: 9,
    okt: 10, oct: 10, oktober: 10, october: 10,
    nov: 11, nop: 11, november: 11,
    des: 12, dec: 12, desember: 12, december: 12
  };

  function matchAchDateHeaderToCol(headerStr, dates) {
    if (!Array.isArray(dates) || dates.length === 0) return -1;
    let raw = String(headerStr || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw) return -1;
    // Strip optional leading Indonesian/English day name like "Sen, 5 Des" or "Mon 05/12"
    raw = raw.replace(/^(?:sen(?:in)?|sel(?:asa)?|rab(?:u)?|kam(?:is)?|jum(?:at)?|sab(?:tu)?|min(?:ggu)?|mon|tue|wed|thu|fri|sat|sun)[,.\s]+/i, '').trim();
    const low = raw.toLowerCase();

    let m = low.match(/^(\d{4})[\/\-.](\d{1,2})[\/\-.](\d{1,2})$/);
    if (m) {
      const iso = `${m[1]}-${C.pad2(Number(m[2]))}-${C.pad2(Number(m[3]))}`;
      return dates.findIndex(dt => dt.iso === iso);
    }

    m = low.match(/^(\d{1,2})[\/\-.](\d{1,2})(?:[\/\-.](\d{2,4}))?$/);
    if (m) {
      const a = Number(m[1]);
      const b = Number(m[2]);
      const yrRaw = m[3] ? Number(m[3]) : null;
      const yr = yrRaw ? (yrRaw < 100 ? 2000 + yrRaw : yrRaw) : null;
      const idx = dates.findIndex(dt =>
        ((dt.d === a && dt.m === b) || (b > 12 && dt.d === b && dt.m === a)) &&
        (!yr || dt.y === yr)
      );
      if (idx !== -1) return idx;
    }

    m = low.match(/^(\d{1,2})[\s\-]+([a-z]+)(?:[\s\-]+(\d{2,4}))?$/);
    if (m && ACH_PASTE_MONTH_MAP[m[2]]) {
      const d = Number(m[1]);
      const mo = ACH_PASTE_MONTH_MAP[m[2]];
      const yrRaw = m[3] ? Number(m[3]) : null;
      const yr = yrRaw ? (yrRaw < 100 ? 2000 + yrRaw : yrRaw) : null;
      const idx = dates.findIndex(dt => dt.d === d && dt.m === mo && (!yr || dt.y === yr));
      if (idx !== -1) return idx;
    }

    m = low.match(/^(?:tgl\.?\s*)?(\d{1,2})$/);
    if (m) {
      const dayNum = Number(m[1]);
      if (dayNum >= 1 && dayNum <= 31) {
        return dates.findIndex(dt => dt.d === dayNum);
      }
    }

    return -1;
  }

  function parseAchMetricToken(headerStr) {
    const up = String(headerStr || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
    if (!up) return null;
    if (/^(OUT|OUTPUT|ACTUAL|AKTUAL|ACT|AKTUAL OUTPUT|ACTUAL OUTPUT|OUTPUT AKTUAL|OUTPUT ACTUAL|OUT \(PCS\)|OUTPUT \(PCS\)|HASIL|HASIL OUTPUT|QTY OUT|QTY OUTPUT|PCS)$/.test(up)) return 'OUTPUT';
    if (/^(WOS|AKTUAL WOS|ACTUAL WOS|WOS AKTUAL|WOS ACTUAL|WOS \(QTY\)|WOS \(PCS\)|QTY WOS)$/.test(up)) return 'WOS';
    if (/^(DT|DOWNTIME|DOWN TIME|DT \(MNT\)|DT \(MENIT\)|DOWNTIME \(MNT\)|DOWNTIME \(MENIT\)|LOSS TIME|LOSS TIME \(MNT\))$/.test(up)) return 'DOWNTIME';
    return null;
  }

  function parseAchDateAndMetricHeader(headerStr, dates) {
    const raw = String(headerStr || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim();
    if (!raw) return null;
    const directMetric = parseAchMetricToken(raw);
    if (directMetric) return { metric: directMetric, dateIdx: -1 };

    const directDate = matchAchDateHeaderToCol(raw, dates);
    if (directDate !== -1) return { metric: null, dateIdx: directDate };

    // Combined label: "5 Des OUT", "05/12 WOS", "5 Des - DT", "5 Des (OUT)", "OUT 5 Des"
    let m = raw.match(/^(.+?)[\s\-]+[\(\[]?(OUT|OUTPUT|WOS|DT|DOWNTIME)[\)\]]?$/i);
    if (m) {
      const dIdx = matchAchDateHeaderToCol(m[1].trim(), dates);
      const met = parseAchMetricToken(m[2]);
      if (dIdx !== -1 && met) return { metric: met, dateIdx: dIdx };
    }
    m = raw.match(/^[\(\[]?(OUT|OUTPUT|WOS|DT|DOWNTIME)[\)\]]?[\s\-]+(.+?)$/i);
    if (m) {
      const met = parseAchMetricToken(m[1]);
      const dIdx = matchAchDateHeaderToCol(m[2].trim(), dates);
      if (dIdx !== -1 && met) return { metric: met, dateIdx: dIdx };
    }
    return null;
  }

  function analyzeExcelAchPaste(rawText, options) {
    const mode = (options && options.mode) || 'bulk';
    const dates = (options && options.dates) || [];
    const mps = (options && options.mps) || [];
    const lookup = buildAchMpLookup(mps);
    const grid = parseExcelRawGrid(rawText);

    if (grid.length === 0) {
      return { grid: [], hasHeader: false, dataRows: [], colSpecs: [], positionalCols: [], orientation: 'single', lookup, hasIdentifierCol: false };
    }

    const numCols = grid[0].length;
    const sectionSet = new Set(getAllSections().map(s => String(s || '').toLowerCase()));
    const shiftTokens = new Set(['shift a', 'shift b', 'non-shift', 'non shift', 'ns']);

    const classifyHeaderCell = (cell) => {
      const up = String(cell || '').replace(/\u00a0/g, ' ').replace(/\s+/g, ' ').trim().toUpperCase();
      if (!up) return null;
      if (/^(NO|NO\.|#|URUT|NO URUT)$/.test(up)) return { role: 'ignore', label: 'No' };
      if (/^(NIK|ID|NPK|BADGE|NO KARYAWAN|ID KARYAWAN|KODE NIK)$/.test(up)) return { role: 'nik', label: 'NIK' };
      if (/^(NAMA|NAME|NAMA LENGKAP|NAMA MP|NAMA OP|NAMA MANPOWER|NAMA KARYAWAN|NAMA OPERATOR|OPERATOR|MANPOWER|KARYAWAN|MP|UNIT SHIFT WIRE COLLECT|UNIT)$/.test(up)) {
        return { role: 'name', label: 'Nama' };
      }
      if (/^(SECTION|PROSES|PROCESS|STASIUN|STATION|BAGIAN|DEPT|DEPARTMENT|LINE|LINI|MASA KERJA|TENURE|JOIN DATE|TGL MASUK|SHIFT|GRUP|GROUP|KATEGORI|CAT|DIRECT\/INDIRECT|TARGET.*|STD.*|PLAN.*|CAPAIAN.*|RASIO.*|ACH.*|PENCAPAIAN.*|PERSEN.*|PERF.*|EFF.*|GAP|SELISIH|DIFF|VARIANCE|%|%.*|STATUS.*|ABSEN.*|KEHADIRAN|KET\.?|KETERANGAN|TOTAL.*)$/.test(up)) {
        return { role: 'ignore', label: up };
      }
      if (mode === 'bulk') {
        const dm = parseAchDateAndMetricHeader(cell, dates);
        if (dm) {
          if (dm.dateIdx !== -1 && dm.metric) {
            return { role: 'dateMetric', dateIdx: dm.dateIdx, metric: dm.metric, label: `${dates[dm.dateIdx].label} ${dm.metric === 'DOWNTIME' ? 'DT' : (dm.metric === 'OUTPUT' ? 'OUT' : 'WOS')}` };
          }
          if (dm.dateIdx !== -1) {
            return { role: 'dateOnly', dateIdx: dm.dateIdx, label: dates[dm.dateIdx].label };
          }
          if (dm.metric) {
            return { role: 'metric', metric: dm.metric, label: dm.metric === 'DOWNTIME' ? 'DT' : (dm.metric === 'OUTPUT' ? 'OUT' : 'WOS') };
          }
        }
      } else {
        const met = parseAchMetricToken(cell);
        if (met) return { role: 'metric', metric: met, label: met === 'DOWNTIME' ? 'DT' : (met === 'OUTPUT' ? 'OUT' : 'WOS') };
      }
      return null;
    };

    const row0Headers = grid[0].map(classifyHeaderCell);
    const row0ExactMp = grid[0].some(cell => resolveAchMpIndex(lookup, cell, cell, false) !== -1);
    const row0Hits = row0Headers.filter(Boolean).length;
    const hasRow0Header = grid.length >= 2 && row0Hits >= 1 && !row0ExactMp;

    // Detect optional Row 1 sub-header (e.g. merged date headers on row 0 + OUT/WOS/DT on row 1)
    let hasRow1SubHeader = false;
    let row1Metrics = null;
    if (hasRow0Header && mode === 'bulk' && grid.length >= 3) {
      const row1ExactMp = grid[1].some(cell => resolveAchMpIndex(lookup, cell, cell, false) !== -1);
      const candRow1 = grid[1].map(cell => parseAchMetricToken(cell));
      const metricHits = candRow1.filter(Boolean).length;
      const row0HasDateOnly = row0Headers.some(h => h && h.role === 'dateOnly');
      if ((metricHits >= 2 || (row0HasDateOnly && metricHits >= 1)) && !row1ExactMp) {
        hasRow1SubHeader = true;
        row1Metrics = candRow1;
      }
    }

    const dataStartRow = hasRow0Header ? (hasRow1SubHeader ? 2 : 1) : 0;
    const dataRows = grid.slice(dataStartRow);

    // Carry forward date index across blank columns when row0 + row1 sub-headers exist
    let carriedDateIdx = -1;
    const colSpecs = [];

    for (let c = 0; c < numCols; c++) {
      if (hasRow0Header) {
        const h0 = row0Headers[c];
        const m1 = hasRow1SubHeader ? row1Metrics[c] : null;
        if (h0 && h0.role === 'dateOnly') carriedDateIdx = h0.dateIdx;
        else if (h0 && (h0.role === 'ignore' || h0.role === 'nik' || h0.role === 'name' || h0.role === 'dateMetric')) {
          carriedDateIdx = -1;
        }

        if (hasRow1SubHeader && m1 && carriedDateIdx !== -1) {
          colSpecs.push({
            col: c,
            role: 'dateMetric',
            dateIdx: carriedDateIdx,
            metric: m1,
            label: `${dates[carriedDateIdx].label} ${m1 === 'DOWNTIME' ? 'DT' : (m1 === 'OUTPUT' ? 'OUT' : 'WOS')}`
          });
          continue;
        }
        if (h0) {
          colSpecs.push({ col: c, ...h0 });
          continue;
        }
        if (m1) {
          colSpecs.push({ col: c, role: 'metric', metric: m1, label: m1 === 'DOWNTIME' ? 'DT' : (m1 === 'OUTPUT' ? 'OUT' : 'WOS') });
          continue;
        }
      }

      // Auto-classify by column values
      const vals = dataRows.map(r => r[c] || '');
      const nonEmptyVals = vals.filter(v => v.trim() !== '');
      if (nonEmptyVals.length === 0) {
        colSpecs.push({ col: c, role: 'blank', label: 'Kosong' });
        continue;
      }

      let nikHits = 0;
      let strongNikHits = 0;
      let exactNameHits = 0;
      let nameHits = 0;
      let numHits = 0;
      let explicitClearHits = 0;
      let pctHits = 0;
      let metaHits = 0;
      const pureInts = [];

      nonEmptyVals.forEach(v => {
        const upNik = cleanPastedNikToken(v);
        const exactNikMatch = upNik && lookup.byNik.has(upNik);
        const normNikMatch = upNik && lookup.byNormNik.has(C.normalizeNikKey(upNik));
        if (exactNikMatch || normNikMatch) {
          nikHits++;
          if (exactNikMatch || /^0\d+/.test(upNik) || /[A-Z]/.test(upNik) || upNik.length >= 6) {
            strongNikHits++;
          }
        } else {
          const lowName = normAchPasteName(v);
          if (lowName && lookup.byName.has(lowName)) {
            exactNameHits++;
            nameHits++;
          } else if (lowName.length >= 3 && !sectionSet.has(lowName) && !shiftTokens.has(lowName) &&
                     resolveAchMpIndex(lookup, '', v, true) !== -1) {
            nameHits++;
          }
        }

        const numRes = parseAchNumericCell(v);
        if (numRes.isPercent) pctHits++;
        else if (numRes.valid && !numRes.isBlank) numHits++;
        else if (numRes.isExplicitClear) explicitClearHits++;

        const low = normAchPasteName(v);
        if (sectionSet.has(low) || shiftTokens.has(low)) metaHits++;
        if (/^\d+$/.test(v.trim())) pureInts.push(Number(v.trim()));
      });

      const isSeqNo = nonEmptyVals.length >= 2 &&
        pureInts.length === nonEmptyVals.length &&
        pureInts[0] >= 1 &&
        pureInts[0] <= 5 &&
        pureInts.every((n, i) => i === 0 || n === pureInts[i - 1] + 1);

      if (numCols === 1 && !hasRow0Header && (numHits > 0 || explicitClearHits > 0)) {
        colSpecs.push({ col: c, role: 'numeric', label: 'Nilai', pureInts });
      } else if (nikHits > 0 && nikHits >= numHits && nikHits >= nameHits && (strongNikHits > 0 || nonEmptyVals.length >= 2)) {
        colSpecs.push({ col: c, role: 'nik', label: 'NIK' });
      } else if ((exactNameHits > 0 || nameHits > 0) && nameHits >= numHits && metaHits < nameHits) {
        colSpecs.push({ col: c, role: 'name', label: 'Nama' });
      } else if (isSeqNo && c === 0 && numCols > 1) {
        colSpecs.push({ col: c, role: 'seqCandidate', label: 'No' });
      } else if (pctHits > numHits) {
        colSpecs.push({ col: c, role: 'ignore', label: '%' });
      } else if (metaHits > numHits && metaHits >= Math.ceil(nonEmptyVals.length * 0.5)) {
        colSpecs.push({ col: c, role: 'ignore', label: 'Info' });
      } else if (numHits > 0 || explicitClearHits > 0) {
        colSpecs.push({ col: c, role: 'numeric', label: 'Nilai', pureInts });
      } else {
        colSpecs.push({ col: c, role: 'unknown', label: 'Lainnya' });
      }
    }

    // Resolve seqCandidate & single-row leading "No" before nik/name
    const firstIdColIdx = colSpecs.findIndex(s => s.role === 'nik' || s.role === 'name');
    const hasValueColBeforeOrOther = colSpecs.some(s =>
      s.role === 'numeric' || s.role === 'metric' || s.role === 'dateMetric' || s.role === 'dateOnly'
    );
    colSpecs.forEach((s, idx) => {
      if (s.role === 'seqCandidate') {
        const beforeId = firstIdColIdx !== -1 && idx < firstIdColIdx;
        const looksLikeRowNumber = beforeId || (colSpecs.length >= 3 && hasValueColBeforeOrOther);
        if (looksLikeRowNumber) {
          s.role = 'ignore';
          s.label = 'No';
        } else {
          s.role = 'numeric';
          s.label = 'Nilai';
        }
      } else if (
        idx === 0 &&
        firstIdColIdx > 0 &&
        s.role === 'numeric' &&
        dataRows.length === 1 &&
        Array.isArray(s.pureInts) &&
        s.pureInts.length === 1 &&
        s.pureInts[0] >= 1 &&
        s.pureInts[0] <= 200
      ) {
        s.role = 'ignore';
        s.label = 'No';
      }
    });

    const hasIdentifierCol = colSpecs.some(s => s.role === 'nik' || s.role === 'name');
    const hasValueCol = colSpecs.some(s => s.role === 'numeric' || s.role === 'metric' || s.role === 'dateMetric' || s.role === 'dateOnly');

    if (!hasIdentifierCol && !hasValueCol) {
      colSpecs.forEach(s => {
        if (s.role === 'ignore' && s.label === 'No') {
          s.role = 'numeric';
          s.label = 'Nilai';
        }
      });
    }

    const firstNumericIdx = colSpecs.findIndex(s => s.role === 'numeric');
    let lastNumericIdx = -1;
    for (let i = colSpecs.length - 1; i >= 0; i--) {
      if (colSpecs[i].role === 'numeric') {
        lastNumericIdx = i;
        break;
      }
    }
    const positionalCols = colSpecs.filter((s, idx) =>
      s.role === 'numeric' ||
      (s.role === 'blank' && lastNumericIdx !== -1 && idx < lastNumericIdx && (!hasIdentifierCol || (firstNumericIdx !== -1 && idx > firstNumericIdx)))
    );

    const explicitValueCount = colSpecs.filter(s => s.role === 'dateMetric' || s.role === 'dateOnly' || s.role === 'metric').length;
    const effectiveValCols = explicitValueCount + positionalCols.length;
    const orientation =
      dataRows.length > 1 && effectiveValCols > 1 ? 'grid' :
      effectiveValCols > 1 ? 'horizontal' :
      dataRows.length > 1 ? 'vertical' : 'single';

    return {
      grid,
      hasHeader: hasRow0Header,
      hasSubHeader: hasRow1SubHeader,
      dataRows,
      colSpecs,
      positionalCols,
      orientation,
      lookup,
      hasIdentifierCol
    };
  }

  function applyPasteToDailyModal(rawText, triggerSource) {
    const previewEl = document.getElementById('inputPastePreview');
    const dateVal = document.getElementById('modalDate').value;
    if (!dateVal) {
      const msg = 'Pilih Tanggal Kerja terlebih dahulu sebelum paste.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    // If shift isn't chosen yet in HKW, auto-detect shift if pasted rows identify MPs
    if (!IS_WIRE_COLLECT && inputModeType === 'HKW' && !document.getElementById('modalShift').value) {
      const probe = analyzeExcelAchPaste(rawText, { mode: 'daily', mps: lineManpowerList });
      if (probe.hasIdentifierCol && probe.dataRows.length > 0) {
        const nikCol = probe.colSpecs.find(s => s.role === 'nik');
        const nameCol = probe.colSpecs.find(s => s.role === 'name');
        const shiftCounts = new Map();
        probe.dataRows.forEach(r => {
          const idx = resolveAchMpIndex(
            probe.lookup,
            nikCol ? r[nikCol.col] : '',
            nameCol ? r[nameCol.col] : ''
          );
          if (idx !== -1 && lineManpowerList[idx] && lineManpowerList[idx].shift) {
            const sh = lineManpowerList[idx].shift;
            shiftCounts.set(sh, (shiftCounts.get(sh) || 0) + 1);
          }
        });
        if (shiftCounts.size >= 1) {
          const bestShift = Array.from(shiftCounts.entries()).sort((a, b) => b[1] - a[1])[0][0];
          const sel = document.getElementById('modalShift');
          if (Array.from(sel.options).some(o => o.value === bestShift)) {
            sel.value = bestShift;
            renderModalMpList();
          }
        }
      }
      if (!document.getElementById('modalShift').value) {
        const msg = 'Pilih Shift Penempatan terlebih dahulu sebelum paste.';
        if (previewEl) previewEl.textContent = msg;
        return C.showToast(msg);
      }
    }

    let allRows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
    let autoBypassed = false;
    if (!IS_WIRE_COLLECT && !bypassInputGatekeeper) {
      const targetMps = getModalTargetMps();
      if (targetMps.length > 0 && allRows.length === 0) {
        bypassInputGatekeeper = true;
        const chk = document.getElementById('inputBypassGatekeeper');
        if (chk) chk.checked = true;
        renderModalMpList();
        allRows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
        autoBypassed = allRows.length > 0;
      }
    }
    if (allRows.length === 0) {
      const msg = 'Belum ada daftar manpower yang terbuka (pilih Shift atau peserta terlebih dahulu).';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const rowMps = allRows.map(r => ({
      nik: r.dataset.nik || '',
      name: r.dataset.displayName || '',
      section: r.dataset.section || '-',
      shift: r.dataset.shift || ''
    }));

    const parsed = analyzeExcelAchPaste(rawText, { mode: 'daily', mps: rowMps });
    if (parsed.dataRows.length === 0) {
      const msg = 'Data clipboard kosong.';
      if (previewEl) previewEl.textContent = msg;
      if (triggerSource === 'manual') C.showToast(msg);
      return;
    }

    const availableMetrics = IS_WIRE_COLLECT ? ['OUTPUT'] : ['OUTPUT', 'WOS', 'DOWNTIME'];
    const metricInputClass = { OUTPUT: '.inp-out', WOS: '.inp-wos', DOWNTIME: '.inp-dt' };
    const startColIdx = parsed.hasIdentifierCol ? 0 : Math.min(availableMetrics.length - 1, Math.max(0, activeInputAnchor.colIdx || 0));

    // Jika paste horizontal ke kanan melebihi sisa kolom metrik harian (mis. beberapa tanggal sekaligus atau Wire Collect >=2 kolom),
    // otomatis pindah ke modal Edit Multi-Hari mulai dari tanggal aktif & MP anchor lalu isi ke kanan sesuai tanggal.
    const remainingMetricCols = Math.max(1, availableMetrics.length - startColIdx);
    const hasExplicitMetricHeaders = parsed.colSpecs.some(s => s.role === 'metric');
    if (!parsed.hasIdentifierCol && !hasExplicitMetricHeaders && parsed.positionalCols.length > remainingMetricCols) {
      const visibleRowsNow = allRows.filter(r => r.style.display !== 'none');
      const anchorRowEl = visibleRowsNow[Math.max(0, activeInputAnchor.rowIdx || 0)] || visibleRowsNow[0] || allRows[0];
      const anchorNik = anchorRowEl ? (anchorRowEl.dataset.nik || '') : '';
      const anchorMetric = availableMetrics[startColIdx] || 'OUTPUT';
      const curShiftVal = (!IS_WIRE_COLLECT && inputModeType !== 'CC')
        ? ((document.getElementById('modalShift') && document.getElementById('modalShift').value) || 'ALL')
        : 'ALL';
      const curBypass = bypassInputGatekeeper;
      const spanDays = Math.min(30, parsed.positionalCols.length - 1);
      const endDateIso = addDaysToIso(dateVal, spanDays);

      closeInputModal();
      document.getElementById('bulkStartDate').value = dateVal;
      document.getElementById('bulkEndDate').value = endDateIso;
      document.getElementById('bulkMetricFilter').value = IS_WIRE_COLLECT ? 'OUTPUT' : anchorMetric;
      const bulkShiftSel = document.getElementById('bulkShiftFilter');
      if (bulkShiftSel && Array.from(bulkShiftSel.options).some(o => o.value === curShiftVal)) {
        bulkShiftSel.value = curShiftVal;
      } else if (bulkShiftSel) {
        bulkShiftSel.value = 'ALL';
      }
      document.getElementById('bulkSectionFilter').value = 'ALL';
      document.getElementById('bulkSearch').value = '';
      bypassBulkGatekeeper = curBypass;
      const bulkBypassChk = document.getElementById('bulkBypassGatekeeper');
      if (bulkBypassChk) bulkBypassChk.checked = curBypass;
      populateSectionDropdowns();
      activeBulkAnchor = { rowIdx: 0, slotIdx: 0 };
      renderBulkEditTable();
      if (anchorNik && currentBulkMps.length > 0) {
        const targetBulkIdx = currentBulkMps.findIndex(mp =>
          mp && (mp.nik === anchorNik || C.normalizeNikKey(mp.nik) === C.normalizeNikKey(anchorNik))
        );
        if (targetBulkIdx !== -1) {
          activeBulkAnchor = { rowIdx: targetBulkIdx, slotIdx: 0 };
          renderBulkEditTable();
        }
      }
      document.getElementById('bulkEditModal').classList.remove('hidden');
      applyPasteToBulkModal(rawText, triggerSource);
      return;
    }

    // Build source -> target metric mappings (preserving blank-cell gaps)
    const colMappings = [];
    const usedMetrics = new Set();
    parsed.colSpecs.forEach(s => {
      if (s.role === 'metric' && availableMetrics.includes(s.metric) && !usedMetrics.has(s.metric)) {
        colMappings.push({ srcCol: s.col, metric: s.metric });
        usedMetrics.add(s.metric);
      }
    });
    let nextMetIdx = startColIdx;
    const seqDailyCols = colMappings.length > 0
      ? parsed.colSpecs.filter(s => s.role === 'numeric')
      : parsed.positionalCols;
    seqDailyCols.forEach(s => {
      while (nextMetIdx < availableMetrics.length && usedMetrics.has(availableMetrics[nextMetIdx])) {
        nextMetIdx++;
      }
      if (nextMetIdx >= availableMetrics.length) return;
      if (s.role === 'blank') {
        nextMetIdx++;
        return;
      }
      const met = availableMetrics[nextMetIdx];
      colMappings.push({ srcCol: s.col, metric: met });
      usedMetrics.add(met);
      nextMetIdx++;
    });

    if (colMappings.length === 0) {
      const msg = 'Kolom nilai Output / WOS / Downtime tidak terdeteksi dari data Excel.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const nikCol = parsed.colSpecs.find(s => s.role === 'nik');
    const nameCol = parsed.colSpecs.find(s => s.role === 'name');
    const visibleRows = allRows.filter(r => r.style.display !== 'none');
    const startRow = parsed.hasIdentifierCol ? 0 : Math.max(0, activeInputAnchor.rowIdx || 0);

    let updatedCells = 0;
    const touchedRows = new Set();
    let unmatchedRows = 0;
    let invalidCells = 0;

    parsed.dataRows.forEach((dataRow, rIdx) => {
      let targetRow = null;
      if (parsed.hasIdentifierCol) {
        const mpIdx = resolveAchMpIndex(
          parsed.lookup,
          nikCol ? dataRow[nikCol.col] : '',
          nameCol ? dataRow[nameCol.col] : ''
        );
        if (mpIdx === -1) {
          unmatchedRows++;
          return;
        }
        targetRow = allRows[mpIdx];
      } else {
        targetRow = visibleRows[startRow + rIdx] || null;
        if (!targetRow) return;
      }

      colMappings.forEach(({ srcCol, metric }) => {
        const inp = targetRow.querySelector(metricInputClass[metric]);
        if (!inp) return;
        const parsedNum = parseAchNumericCell(dataRow[srcCol]);
        if (!parsedNum.valid) {
          invalidCells++;
          return;
        }
        if (parsedNum.isBlank && !parsedNum.isExplicitClear) return;

        inp.value = parsedNum.value;
        const td = inp.parentElement;
        if (td) {
          td.classList.remove('excel-pasted-flash');
          void td.offsetWidth;
          td.classList.add('excel-pasted-flash');
        }
        updatedCells++;
        touchedRows.add(targetRow);
      });
    });

    if (!IS_WIRE_COLLECT && !bypassInputGatekeeper && unmatchedRows > 0) {
      const fullMps = getModalTargetMps();
      if (fullMps.length > allRows.length) {
        const savedAnchor = { ...activeInputAnchor };
        bypassInputGatekeeper = true;
        const chk = document.getElementById('inputBypassGatekeeper');
        if (chk) chk.checked = true;
        renderModalMpList();
        activeInputAnchor = savedAnchor;
        applyPasteToDailyModal(rawText, triggerSource);
        return;
      }
    }

    const mLabel = { OUTPUT: 'Output', WOS: 'WOS', DOWNTIME: 'Downtime' };
    const colInfo = colMappings.map(m => mLabel[m.metric]).join(', ');
    const dirNote = parsed.orientation === 'vertical'
      ? ' · ↓ ke bawah (MP di tgl sama)'
      : (parsed.orientation === 'horizontal'
        ? ' · → ke kanan'
        : (parsed.orientation === 'grid' ? ' · ↘ grid' : ''));
    const warns = [];
    if (unmatchedRows > 0) warns.push(`${unmatchedRows} MP tidak cocok`);
    if (invalidCells > 0) warns.push(`${invalidCells} nilai dilewati`);
    const bypassNote = (autoBypassed || bypassInputGatekeeper) ? ' · Bypass Absensi' : '';
    const summary = `${updatedCells} sel diisi (${touchedRows.size} MP · ${colInfo})${dirNote}${bypassNote}${warns.length ? ` · ${warns.join(', ')}` : ''}`;

    if (previewEl) previewEl.textContent = summary;
    C.showToast(summary);
  }

  function applyPasteToBulkModal(rawText, triggerSource) {
    const previewEl = document.getElementById('bulkPastePreview');
    if (!IS_WIRE_COLLECT && !document.getElementById('bulkShiftFilter').value) {
      const msg = 'Pilih Shift terlebih dahulu sebelum paste.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }
    const wrap = document.getElementById('bulkEditTableWrap');
    const tbodyRows = Array.from(wrap.querySelectorAll('tbody tr'));
    if (tbodyRows.length === 0 || currentBulkDates.length === 0 || currentBulkMps.length === 0 || currentBulkMetrics.length === 0) {
      const msg = 'Tabel Edit Multi-Hari belum memiliki data.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const parsed = analyzeExcelAchPaste(rawText, {
      mode: 'bulk',
      mps: currentBulkMps,
      dates: currentBulkDates
    });

    if (parsed.dataRows.length === 0) {
      const msg = 'Data clipboard kosong.';
      if (previewEl) previewEl.textContent = msg;
      if (triggerSource === 'manual') C.showToast(msg);
      return;
    }

    // Build column mappings: col -> { dateIdx, metric }
    const totalSlots = currentBulkDates.length * currentBulkMetrics.length;
    const slotToPair = (slotIdx) => {
      const di = Math.floor(slotIdx / currentBulkMetrics.length);
      const mi = slotIdx % currentBulkMetrics.length;
      return { di, mi, metric: currentBulkMetrics[mi] };
    };
    const pairToSlot = (di, met) => {
      const mi = currentBulkMetrics.indexOf(met);
      return mi === -1 ? -1 : (di * currentBulkMetrics.length + mi);
    };

    const colMappings = [];
    const usedSlots = new Set();

    // 1. Explicit Date+Metric columns from header
    parsed.colSpecs.forEach(s => {
      if (s.role === 'dateMetric') {
        const slot = pairToSlot(s.dateIdx, s.metric);
        if (slot !== -1 && !usedSlots.has(slot)) {
          colMappings.push({ srcCol: s.col, di: s.dateIdx, metric: s.metric });
          usedSlots.add(slot);
        }
      } else if (s.role === 'dateOnly') {
        // Pick first unused metric for that date
        const mi = currentBulkMetrics.findIndex((_, idx) => !usedSlots.has(s.dateIdx * currentBulkMetrics.length + idx));
        if (mi !== -1) {
          const slot = s.dateIdx * currentBulkMetrics.length + mi;
          colMappings.push({ srcCol: s.col, di: s.dateIdx, metric: currentBulkMetrics[mi] });
          usedSlots.add(slot);
        }
      }
    });

    // 2. Remaining numeric / metric-only columns fill sequentially from anchor slot
    const hasExplicitDateHeader = colMappings.length > 0;
    const rawAnchorSlot = Math.max(0, activeBulkAnchor.slotIdx || 0);
    const hasMetricOnlyHeaders = !hasExplicitDateHeader && parsed.colSpecs.some(s => s.role === 'metric');
    const anchorDayStartSlot = Math.floor(rawAnchorSlot / currentBulkMetrics.length) * currentBulkMetrics.length;
    const startSlot = hasExplicitDateHeader
      ? 0
      : (hasMetricOnlyHeaders ? anchorDayStartSlot : rawAnchorSlot);

    let seqSlot = startSlot;
    let overflowCols = 0;
    const bulkSeqCols = (hasExplicitDateHeader || hasMetricOnlyHeaders)
      ? parsed.colSpecs.filter(s => s.role === 'metric' || s.role === 'numeric')
      : parsed.positionalCols;

    bulkSeqCols.forEach(s => {
      if (s.role === 'blank') {
        while (seqSlot < totalSlots && usedSlots.has(seqSlot)) seqSlot++;
        if (seqSlot < totalSlots) {
          seqSlot++;
        } else {
          overflowCols++;
        }
        return;
      }
      if (s.role === 'metric') {
        if (currentBulkMetrics.includes(s.metric)) {
          let found = -1;
          for (let sl = seqSlot; sl < totalSlots; sl++) {
            const p = slotToPair(sl);
            if (p.metric === s.metric && !usedSlots.has(sl)) {
              found = sl;
              break;
            }
          }
          if (found !== -1) {
            const p = slotToPair(found);
            colMappings.push({ srcCol: s.col, di: p.di, metric: p.metric });
            usedSlots.add(found);
            seqSlot = found + 1;
          } else {
            overflowCols++;
          }
        }
      } else if (s.role === 'numeric') {
        while (seqSlot < totalSlots && usedSlots.has(seqSlot)) seqSlot++;
        if (seqSlot < totalSlots) {
          const p = slotToPair(seqSlot);
          colMappings.push({ srcCol: s.col, di: p.di, metric: p.metric });
          usedSlots.add(seqSlot);
          seqSlot++;
        } else {
          overflowCols++;
        }
      }
    });

    if (colMappings.length === 0) {
      const msg = 'Kolom nilai/tanggal yang cocok tidak ditemukan pada rentang tabel ini.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const nikCol = parsed.colSpecs.find(s => s.role === 'nik');
    const nameCol = parsed.colSpecs.find(s => s.role === 'name');
    const startRow = parsed.hasIdentifierCol ? 0 : Math.max(0, activeBulkAnchor.rowIdx || 0);

    let updatedCells = 0;
    const touchedRows = new Set();
    let unmatchedRows = 0;
    let lockedSkipped = 0;
    let lockedUnmarkedSkipped = 0;
    let invalidCells = 0;

    parsed.dataRows.forEach((dataRow, rIdx) => {
      let targetRowIdx = -1;
      if (parsed.hasIdentifierCol) {
        targetRowIdx = resolveAchMpIndex(
          parsed.lookup,
          nikCol ? dataRow[nikCol.col] : '',
          nameCol ? dataRow[nameCol.col] : ''
        );
        if (targetRowIdx === -1) {
          unmatchedRows++;
          return;
        }
      } else {
        targetRowIdx = startRow + rIdx;
        if (targetRowIdx >= tbodyRows.length) return;
      }

      const tr = tbodyRows[targetRowIdx];
      if (!tr) return;

      colMappings.forEach(({ srcCol, di, metric }) => {
        const dt = currentBulkDates[di];
        if (!dt) return;
        const mi = currentBulkMetrics.indexOf(metric);
        const inp = tr.querySelector(`.bulk-ach-inp[data-col="${di}_${mi}"]`);
        if (!inp) {
          // MP is blocked by Gatekeeper Attendance on this date
          const checkNum = parseAchNumericCell(dataRow[srcCol]);
          if (checkNum.valid && !checkNum.isBlank) {
            lockedSkipped++;
            const mpObj = currentBulkMps[targetRowIdx];
            const attSt = mpObj ? C.getAttendanceStatusForMp(ACTIVE_LINE, mpObj, dt.y, dt.m, dt.d) : '';
            if (!attSt) lockedUnmarkedSkipped++;
          }
          return;
        }
        const parsedNum = parseAchNumericCell(dataRow[srcCol]);
        if (!parsedNum.valid) {
          invalidCells++;
          return;
        }
        if (parsedNum.isBlank && !parsedNum.isExplicitClear) return;

        inp.value = parsedNum.value;
        const td = inp.parentElement;
        if (td) {
          td.classList.remove('excel-pasted-flash');
          void td.offsetWidth;
          td.classList.add('excel-pasted-flash');
        }
        updatedCells++;
        touchedRows.add(targetRowIdx);
      });
    });

    if (!IS_WIRE_COLLECT && !bypassBulkGatekeeper && ((updatedCells === 0 && lockedSkipped > 0) || lockedUnmarkedSkipped > 0)) {
      const savedAnchor = { ...activeBulkAnchor };
      bypassBulkGatekeeper = true;
      const bulkBypassChk = document.getElementById('bulkBypassGatekeeper');
      if (bulkBypassChk) bulkBypassChk.checked = true;
      renderBulkEditTable();
      activeBulkAnchor = savedAnchor;
      applyPasteToBulkModal(rawText, triggerSource);
      return;
    }

    const usedDateIdxs = Array.from(new Set(colMappings.map(m => m.di))).sort((a, b) => a - b);
    const dateRangeNote = usedDateIdxs.length > 1
      ? `${currentBulkDates[usedDateIdxs[0]].label}–${currentBulkDates[usedDateIdxs[usedDateIdxs.length - 1]].label}`
      : (usedDateIdxs.length === 1 ? currentBulkDates[usedDateIdxs[0]].label : '');
    const dirNote = parsed.orientation === 'horizontal'
      ? ` · → ke kanan${dateRangeNote ? ` (${dateRangeNote})` : ''}`
      : (parsed.orientation === 'vertical'
        ? ` · ↓ ke bawah${dateRangeNote ? ` (${dateRangeNote})` : ''}`
        : (parsed.orientation === 'grid'
          ? ` · ↘ grid${dateRangeNote ? ` (${dateRangeNote})` : ''}`
          : ''));

    const warns = [];
    if (unmatchedRows > 0) warns.push(`${unmatchedRows} MP tidak cocok`);
    if (lockedSkipped > 0) warns.push(`${lockedSkipped} sel terkunci absensi`);
    if (invalidCells > 0) warns.push(`${invalidCells} nilai dilewati`);
    if (overflowCols > 0) warns.push(`${overflowCols} kolom melebihi rentang tanggal`);
    const summary = `${updatedCells} sel diisi (${touchedRows.size} MP)${dirNote}${bypassBulkGatekeeper ? ' · Bypass Absensi' : ''}${warns.length ? ` · ${warns.join(', ')}` : ''}`;

    if (previewEl) previewEl.textContent = summary;
    C.showToast(summary);
  }

  /* ================= MULTI-DAY BULK EDIT (EXCEL TABLE) ================= */
  function openBulkEditModal() {
    const today = new Date();
    const maxDay = new Date(currentYear, currentMonth, 0).getDate();
    const endDay = Math.min(maxDay, today.getDate());
    const startDay = Math.max(1, endDay - 3);
    document.getElementById('bulkStartDate').value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(startDay)}`;
    document.getElementById('bulkEndDate').value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(endDay)}`;
    document.getElementById('bulkMetricFilter').value = currentMetric;
    document.getElementById('bulkShiftFilter').value = IS_WIRE_COLLECT ? (currentShift || 'ALL') : (currentShift === 'ALL' ? '' : currentShift);
    document.getElementById('bulkSectionFilter').value = 'ALL';
    document.getElementById('bulkSearch').value = '';
    bypassBulkGatekeeper = false;
    const bulkBypassChk = document.getElementById('bulkBypassGatekeeper');
    if (bulkBypassChk) bulkBypassChk.checked = false;
    activeBulkAnchor = { rowIdx: 0, slotIdx: 0 };
    populateSectionDropdowns();
    renderBulkEditTable();
    document.getElementById('bulkEditModal').classList.remove('hidden');
  }

  function closeBulkEditModal() {
    document.getElementById('bulkEditModal').classList.add('hidden');
    const drawer = document.getElementById('bulkPasteDrawer');
    if (drawer) drawer.classList.add('hidden');
  }

  function getDateListInRange(startStr, endStr) {
    const s = C.parseFlexibleDate(startStr);
    const e = C.parseFlexibleDate(endStr);
    if (!s || !e || e < s) return [];
    const dates = [];
    const cur = new Date(s);
    let safety = 0;
    while (cur <= e && safety < 31) {
      dates.push({
        iso: C.toISODate(cur),
        y: cur.getFullYear(),
        m: cur.getMonth() + 1,
        d: cur.getDate(),
        label: `${cur.getDate()} ${C.MONTH_SHORT[cur.getMonth()]}`
      });
      cur.setDate(cur.getDate() + 1);
      safety++;
    }
    return dates;
  }

  function renderBulkEditTable() {
    const wrap = document.getElementById('bulkEditTableWrap');
    const saveBtn = document.getElementById('btnSaveBulkEdit');
    const startVal = document.getElementById('bulkStartDate').value;
    const endVal = document.getElementById('bulkEndDate').value;
    const metricVal = document.getElementById('bulkMetricFilter').value;
    const shiftVal = document.getElementById('bulkShiftFilter').value;
    const secVal = document.getElementById('bulkSectionFilter').value;
    const q = (document.getElementById('bulkSearch').value || '').trim().toLowerCase();

    if (saveBtn) saveBtn.disabled = false;

    const dates = getDateListInRange(startVal, endVal);
    if (dates.length === 0) {
      currentBulkDates = [];
      currentBulkMps = [];
      currentBulkMetrics = [];
      if (saveBtn) saveBtn.disabled = true;
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-desc">Pilih rentang tanggal yang valid (maks. 31 hari).</div></div>`;
      updateBulkAchAnchorLabel();
      return;
    }

    if (!IS_WIRE_COLLECT && !shiftVal) {
      currentBulkDates = [];
      currentBulkMps = [];
      currentBulkMetrics = [];
      if (saveBtn) saveBtn.disabled = true;
      wrap.innerHTML = `<div class="empty-state" style="padding:36px;"><div class="empty-state-title">Pilih Shift Terlebih Dahulu</div><div class="empty-state-desc">Filter tabel utama masih All Shift. Silakan pilih Shift di atas untuk menampilkan daftar manpower.</div></div>`;
      updateBulkAchAnchorLabel();
      return;
    }

    const mps = IS_WIRE_COLLECT
      ? WC_SHIFT_ROWS.filter(row => {
          if (shiftVal !== 'ALL' && row.shift !== shiftVal) return false;
          if (q && !`${row.name} ${row.shift}`.toLowerCase().includes(q)) return false;
          return true;
        })
      : lineManpowerList.filter(mp => {
          if (!C.matchesShiftFilter(mp.shift, shiftVal)) return false;
          if (secVal !== 'ALL' && (mp.section || '-') !== secVal) return false;
          if (q && !`${mp.name} ${mp.nik}`.toLowerCase().includes(q)) return false;
          return true;
        });

    const metrics = IS_WIRE_COLLECT ? ['OUTPUT'] : (metricVal === 'ALL' ? ['OUTPUT', 'WOS', 'DOWNTIME'] : [metricVal]);
    currentBulkDates = dates;
    currentBulkMps = mps;
    currentBulkMetrics = metrics;

    if (mps.length === 0) {
      if (saveBtn) saveBtn.disabled = true;
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-desc">Tidak ada data untuk filter ini.</div></div>`;
      updateBulkAchAnchorLabel();
      return;
    }

    if (activeBulkAnchor.rowIdx >= mps.length) activeBulkAnchor.rowIdx = 0;
    if (activeBulkAnchor.slotIdx >= dates.length * metrics.length) activeBulkAnchor.slotIdx = 0;

    const mShort = { OUTPUT: 'OUT', WOS: 'WOS', DOWNTIME: 'DT' };

    let head = `<tr>
      <th rowspan="2" class="text-left sticky-col-name">${IS_WIRE_COLLECT ? 'Unit Shift Wire Collect' : 'Nama Manpower'}</th>`;
    dates.forEach((dt, di) => {
      head += `<th colspan="${metrics.length}" class="mono" data-paste-col="${di * metrics.length}" title="Klik tanggal ${dt.label} untuk pilih baris awal paste">${dt.label}</th>`;
    });
    head += `</tr><tr>`;
    dates.forEach((dt, di) => {
      metrics.forEach((m, mi) => {
        const slotIdx = di * metrics.length + mi;
        head += `<th style="min-width:68px;top:33px;" data-paste-col="${slotIdx}" title="Klik kolom ${dt.label} ${mShort[m]} untuk pilih baris awal paste">${mShort[m]}</th>`;
      });
    });
    head += `</tr>`;

    let body = '';
    const stShortLabel = { S: 'Sakit', I: 'Izin', C: 'Cuti', A: 'Alpha', OFF: 'OFF', LIBUR: 'Libur', '': 'Belum Absen' };
    mps.forEach((mp, ri) => {
      body += `<tr data-row-idx="${ri}">
        <td class="excel-meta sticky-col-name" title="${C.escapeHtml(mp.name)} (${C.escapeHtml(mp.nik)})">${C.escapeHtml(mp.name)}</td>`;
      dates.forEach((dt, di) => {
        const attSt = IS_WIRE_COLLECT ? 'H' : C.getAttendanceStatusForMp(ACTIVE_LINE, mp, dt.y, dt.m, dt.d);
        if (!IS_WIRE_COLLECT && !bypassBulkGatekeeper && attSt !== 'H') {
          const blk = getAttendanceBlockMeta(attSt, attSt === 'LIBUR');
          const blkCls = blk ? blk.cls : '';
          const lbl = stShortLabel[attSt] || attSt || 'Belum Absen';
          const dayStartSlot = di * metrics.length;
          const isLockedAnchor = ri === activeBulkAnchor.rowIdx &&
            activeBulkAnchor.slotIdx >= dayStartSlot &&
            activeBulkAnchor.slotIdx < dayStartSlot + metrics.length;
          body += `<td colspan="${metrics.length}" tabindex="0" data-row="${ri}" data-slot="${dayStartSlot}" class="bulk-locked-cell ${blkCls}${isLockedAnchor ? ' is-paste-anchor' : ''}" title="Gatekeeper Absensi: ${C.escapeHtml(lbl)} pada ${dt.label} (klik sel ini lalu Ctrl+V untuk auto-bypass &amp; paste)">${C.escapeHtml(lbl)}</td>`;
          return;
        }
        const bypassedLbl = (!IS_WIRE_COLLECT && bypassBulkGatekeeper && attSt !== 'H') ? (stShortLabel[attSt] || attSt || 'Belum Absen') : '';
        metrics.forEach((metric, mi) => {
          const val = getMetricVal(metric, mp, dt.y, dt.m, dt.d);
          const colId = `${di}_${mi}`;
          const slotIdx = di * metrics.length + mi;
          const isAnchor = ri === activeBulkAnchor.rowIdx && slotIdx === activeBulkAnchor.slotIdx;
          body += `
            <td class="${isAnchor ? 'is-paste-anchor' : ''}" data-row="${ri}" data-slot="${slotIdx}" ${bypassedLbl ? `title="Bypass Absensi (${C.escapeHtml(bypassedLbl)})"` : ''}>
              <input type="number" step="any" class="excel-input excel-nav bulk-ach-inp" data-nik="${C.escapeHtml(mp.nik)}" data-name="${C.escapeHtml(mp.name)}" data-iso="${dt.iso}" data-metric="${metric}" data-col="${colId}" data-row="${ri}" data-slot="${slotIdx}" value="${val !== undefined ? val : ''}" placeholder="-">
            </td>`;
        });
      });
      body += `</tr>`;
    });

    wrap.innerHTML = `<table class="excel-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    C.bindExcelNavigation(wrap);
    updateBulkAchAnchorLabel();
  }

  function saveBulkEdit() {
    const inputs = document.querySelectorAll('#bulkEditTableWrap .bulk-ach-inp');
    if (inputs.length === 0) return;

    const grouped = {}; // `${iso}|${nik}` -> { iso, y, m, d, nik, name, OUTPUT, WOS, DOWNTIME }
    const touchedMonths = new Set();

    inputs.forEach(inp => {
      const nik = inp.dataset.nik;
      const name = inp.dataset.name;
      const iso = inp.dataset.iso;
      const metric = inp.dataset.metric;
      const raw = inp.value.trim();
      const [y, m, d] = iso.split('-').map(Number);

      const data = getMonthData(y, m);
      if (!data[metric][nik]) data[metric][nik] = {};
      if (raw === '') delete data[metric][nik][d];
      else {
        data[metric][nik][d] = Number(raw);
        if (data.STATUS[nik]) delete data.STATUS[nik][d];
      }
      touchedMonths.add(`${y}_${m}`);

      const gk = `${iso}|${nik}`;
      if (!grouped[gk]) grouped[gk] = { iso, y, m, d, nik, name };
    });

    const syncedAchMonths = [];
    touchedMonths.forEach(ym => {
      const [y, m] = ym.split('_').map(Number);
      saveMonthData(y, m);
      syncedAchMonths.push({ year: y, month: m, achievementStore: getMonthData(y, m) });
    });

    // Post per date to GSheets
    const byDate = {};
    Object.values(grouped).forEach(g => {
      const data = getMonthData(g.y, g.m);
      const o = data.OUTPUT[g.nik]?.[g.d];
      const w = data.WOS[g.nik]?.[g.d];
      const dt = data.DOWNTIME[g.nik]?.[g.d];
      if (o !== undefined || w !== undefined || dt !== undefined) {
        if (!byDate[g.iso]) byDate[g.iso] = { y: g.y, m: g.m, d: g.d, records: [] };
        const mp = findMpByNik(lineManpowerList, g.nik) || findMpByNik(masterManpowerPool, g.nik);
        byDate[g.iso].records.push({
          nik: g.nik,
          name: (mp && mp.name) || g.name || '',
          shift: IS_WIRE_COLLECT ? (g.nik === 'WC_SHIFT_A' ? 'Shift A' : 'Shift B') : ((mp && mp.shift) || 'BULK'),
          section: IS_WIRE_COLLECT ? 'WIRE COLLECT' : ((mp && mp.section) || '-'),
          output: o || 0,
          wos: w || 0,
          downtime: dt || 0
        });
      }
    });
    Object.values(byDate).forEach(gr => postAchievementBatch(gr.y, gr.m, gr.d, 'BULK', gr.records));

    notifyParent({
      type: 'achievementUpdated',
      sourceModule: 'ach',
      line: ACTIVE_LINE,
      months: syncedAchMonths
    });

    renderTable();
    if (activeView === 'charts') renderDashboardCharts();
    if (activeView === 'dossier') renderDossierTable();
    closeBulkEditModal();
    C.showToast('Perubahan multi-hari berhasil disimpan.');
  }

  /* ================= INSIGHTS & GRAFIK ================= */
  function renderDashboardCharts() {
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const labels = Array.from({ length: daysInMonth }, (_, i) => `${i + 1}`);
    const mpList = getActiveManpower();

    let sumOut = 0, sumWos = 0, sumDt = 0;
    const dailyOut = Array(daysInMonth).fill(0);
    const dailyWos = Array(daysInMonth).fill(0);
    const dailyDt = Array(daysInMonth).fill(0);
    let cntGreen = 0, cntOrange = 0, cntRed = 0;

    mpList.forEach(mp => {
      const eff = getEffectiveTargetForMp(mp);
      for (let d = 1; d <= daysInMonth; d++) {
        if (isDayLibur(mp, currentYear, currentMonth, d)) continue;
        const o = getMetricVal('OUTPUT', mp, currentYear, currentMonth, d);
        const w = getMetricVal('WOS', mp, currentYear, currentMonth, d);
        const dt = getMetricVal('DOWNTIME', mp, currentYear, currentMonth, d);

        if (o !== undefined) {
          sumOut += Number(o);
          dailyOut[d - 1] += Number(o);
          if (eff.effOutput > 0) {
            const p = (Number(o) / eff.effOutput) * 100;
            if (p >= 91) cntGreen++;
            else if (p >= 71) cntOrange++;
            else cntRed++;
          }
        }
        if (w !== undefined) { sumWos += Number(w); dailyWos[d - 1] += Number(w); }
        if (dt !== undefined) { sumDt += Number(dt); dailyDt[d - 1] += Number(dt); }
      }
    });

    const effRatio = sumWos > 0 ? Math.round((sumOut / sumWos) * 100) : 0;
    document.getElementById('kpiTotalOutput').textContent = sumOut.toLocaleString();
    document.getElementById('kpiTotalWos').textContent = IS_WIRE_COLLECT ? '-' : sumWos.toLocaleString();
    document.getElementById('kpiEffRatio').textContent = IS_WIRE_COLLECT ? 'Per Shift' : `${effRatio}%`;
    document.getElementById('kpiTotalDowntime').textContent = IS_WIRE_COLLECT ? '-' : sumDt.toLocaleString();

    C.renderGroupedBarChart(document.getElementById('chartOutputWos'), {
      labels,
      series: IS_WIRE_COLLECT
        ? [{ label: 'Output Wire Collect (Pcs)', data: dailyOut, color: '#2563eb' }]
        : [
            { label: 'Output (Pcs)', data: dailyOut, color: '#2563eb' },
            { label: 'WOS (Qty)', data: dailyWos, color: '#6366f1' }
          ]
    });

    C.renderDonutChart(document.getElementById('chartTargetDist'), {
      items: [
        { label: '≥ 91% Target (Hijau)', value: cntGreen, color: '#16a34a' },
        { label: '71–90% Target (Oranye)', value: cntOrange, color: '#ea580c' },
        { label: '≤ 70% Target (Merah)', value: cntRed, color: '#dc2626' }
      ]
    });

    C.renderLineChart(document.getElementById('chartDowntime'), {
      labels,
      yUnit: IS_WIRE_COLLECT ? ' pcs' : 'm',
      series: IS_WIRE_COLLECT
        ? [{ label: 'Tren Output Harian', data: dailyOut, color: '#2563eb', fill: '#93c5fd' }]
        : [{ label: 'Downtime', data: dailyDt, color: '#dc2626', fill: '#f43f5e' }]
    });

    const ranking = mpList.map(mp => {
      let tot = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        const o = getMetricVal('OUTPUT', mp, currentYear, currentMonth, d);
        if (o !== undefined) tot += Number(o);
      }
      return { label: mp.name, value: tot, color: '#059669' };
    }).sort((a, b) => b.value - a.value).slice(0, 10);

    C.renderHorizontalBarChart(document.getElementById('chartTopPerformers'), {
      items: ranking,
      unit: ' pcs'
    });
  }

  /* ================= DOSSIER MP & INDIVIDUAL MODAL ================= */
  function collectMpAchievementRange(mp, startDate, endDate) {
    let sOut = 0, sWos = 0, sDt = 0, workDays = 0;
    const eff = getEffectiveTargetForMp(mp);
    const dailyLogs = [];

    const cur = new Date(startDate);
    while (cur <= endDate) {
      const y = cur.getFullYear();
      const m = cur.getMonth() + 1;
      const d = cur.getDate();
      if (!isDayLibur(mp, y, m, d)) {
        const o = getMetricVal('OUTPUT', mp, y, m, d);
        const w = getMetricVal('WOS', mp, y, m, d);
        const dt = getMetricVal('DOWNTIME', mp, y, m, d);
        if (o !== undefined || w !== undefined || dt !== undefined) {
          workDays++;
          if (o !== undefined) sOut += Number(o);
          if (w !== undefined) sWos += Number(w);
          if (dt !== undefined) sDt += Number(dt);
          dailyLogs.push({
            iso: C.toISODate(cur),
            label: `${d} ${C.MONTH_SHORT[m - 1]}`,
            output: o !== undefined ? Number(o) : 0,
            wos: w !== undefined ? Number(w) : 0,
            dt: dt !== undefined ? Number(dt) : 0,
            outPct: (o !== undefined && eff.effOutput > 0) ? Math.round((Number(o) / eff.effOutput) * 100) : null,
            wosPct: (w !== undefined && eff.effWos > 0) ? Math.round((Number(w) / eff.effWos) * 100) : null
          });
        }
      }
      cur.setDate(cur.getDate() + 1);
    }

    const ratio = sWos > 0 ? Math.round((sOut / sWos) * 100) : 0;
    const targetPct = (workDays > 0 && eff.effOutput > 0) ? Math.round((sOut / (eff.effOutput * workDays)) * 100) : null;
    return { sOut, sWos, sDt, workDays, ratio, targetPct, eff, dailyLogs };
  }

  function renderDossierTable() {
    const startVal = document.getElementById('dossierStartDate').value;
    const endVal = document.getElementById('dossierEndDate').value;
    const shiftFilter = document.getElementById('dossierShiftFilter').value;
    const secFilter = document.getElementById('dossierSectionFilter').value;
    const searchQ = (document.getElementById('dossierSearch').value || '').trim().toLowerCase();

    const startDate = C.parseFlexibleDate(startVal);
    const endDate = C.parseFlexibleDate(endVal);
    if (!startDate || !endDate || endDate < startDate) return;

    const totalCalDays = Math.floor((endDate - startDate) / (1000 * 60 * 60 * 24)) + 1;
    const weeks = Math.max(1, totalCalDays / 7);
    const months = Math.max(1, totalCalDays / 30);

    const filteredMps = IS_WIRE_COLLECT
      ? WC_SHIFT_ROWS.filter(row => {
          if (shiftFilter !== 'ALL' && row.shift !== shiftFilter) return false;
          if (searchQ && !`${row.name} ${row.shift}`.toLowerCase().includes(searchQ)) return false;
          return true;
        })
      : lineManpowerList.filter(mp => {
          if (!C.matchesShiftFilter(mp.shift, shiftFilter)) return false;
          if (secFilter !== 'ALL' && (mp.section || '-') !== secFilter) return false;
          if (searchQ && !`${mp.name} ${mp.nik} ${mp.section || ''}`.toLowerCase().includes(searchQ)) return false;
          return true;
        });

    const tbody = document.getElementById('dossierTableBody');
    let sumOut = 0, sumWos = 0, sumDt = 0, sumWorkDays = 0;

    tbody.innerHTML = filteredMps.map((mp, idx) => {
      const r = collectMpAchievementRange(mp, startDate, endDate);
      sumOut += r.sOut;
      if (!IS_WIRE_COLLECT) { sumWos += r.sWos; sumDt += r.sDt; }
      sumWorkDays += r.workDays;
      const dailyAvg = r.workDays > 0 ? Math.round(r.sOut / r.workDays) : 0;
      const weeklyAvg = Math.round(r.sOut / weeks);
      const monthlyAvg = Math.round(r.sOut / months);

      return `
        <tr class="clickable-row dossier-mp-row" data-nik="${C.escapeHtml(mp.nik)}" title="Klik 2x untuk membuka grafik & detail">
          <td class="text-center mono" style="color:#64748b;">${idx + 1}</td>
          <td class="mono" style="color:#475569;">${C.escapeHtml(IS_WIRE_COLLECT ? mp.shift.replace('Shift ', 'SH-') : mp.nik)}</td>
          <td style="font-weight:700;color:#0f172a;">${C.escapeHtml(mp.name)}</td>
          <td style="color:#475569;">${C.escapeHtml(mp.section || '-')}</td>
          <td style="color:#475569;">${C.escapeHtml(mp.shift)}</td>
          <td class="text-center" style="font-weight:600;">${r.workDays} Hr</td>
          <td class="text-right" style="font-weight:700;color:#2563eb;background:#eff6ff;">${r.sOut.toLocaleString()}</td>
          <td class="text-right" style="font-weight:700;color:#4f46e5;">${IS_WIRE_COLLECT ? '-' : r.sWos.toLocaleString()}</td>
          <td class="text-right" style="font-weight:700;color:${!IS_WIRE_COLLECT && r.sDt > 0 ? '#dc2626' : '#64748b'};">${IS_WIRE_COLLECT ? '-' : r.sDt.toLocaleString()}</td>
          <td class="text-right">${dailyAvg.toLocaleString()}</td>
          <td class="text-right">${weeklyAvg.toLocaleString()}</td>
          <td class="text-right">${monthlyAvg.toLocaleString()}</td>
          <td class="text-center" style="font-weight:700;color:${r.ratio >= 95 ? '#059669' : '#d97706'};">${IS_WIRE_COLLECT ? '-' : `${r.ratio}%`}</td>
          <td class="text-center" style="font-weight:700;color:${getAttainmentColorHex(r.targetPct)};">${r.targetPct !== null ? `${r.targetPct}%` : '-'}</td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="14" style="text-align:center;padding:28px;color:#64748b;">Tidak ada data untuk ditampilkan.</td></tr>`;

    const avgDaily = sumWorkDays > 0 ? Math.round(sumOut / (sumWorkDays / Math.max(1, filteredMps.length))) : 0;
    const avgWeekly = Math.round(sumOut / weeks);
    const ratioAll = sumWos > 0 ? Math.round((sumOut / sumWos) * 100) : 0;
    const avgDt = Math.round(sumDt / totalCalDays);

    document.getElementById('dossierDailyAvgOut').textContent = `${avgDaily.toLocaleString()} Pcs/Hr`;
    document.getElementById('dossierWeeklyAvgOut').textContent = `${avgWeekly.toLocaleString()} Pcs/Mgg`;
    document.getElementById('dossierAchRatio').textContent = IS_WIRE_COLLECT ? 'Output Only' : `${ratioAll}%`;
    document.getElementById('dossierDailyAvgDt').textContent = IS_WIRE_COLLECT ? '-' : `${avgDt.toLocaleString()} Mnt/Hr`;
  }

  function openIndividualDossierModal(nik) {
    const mp = (IS_WIRE_COLLECT ? WC_SHIFT_ROWS : lineManpowerList).find(m => m.nik === nik);
    if (!mp) return;
    activeDossierMp = mp;

    const eff = getEffectiveTargetForMp(mp);
    const idInfo = C.getIdentityInfo(mp);
    document.getElementById('mpDossierTitle').textContent = `Dossier Achievement — ${mp.name}`;
    document.getElementById('mpDossierSub').textContent =
      `NIK ${mp.nik} · ${mp.section || '-'} · ${mp.shift} · Masa Kerja: ${eff.tenure.formatted} (Matrix ${eff.factorPct}%)${idInfo.history.length ? ` · ${idInfo.history.length}x Perubahan NIK` : ''}`;

    document.getElementById('mpDossierPreset').value = '3m';
    applyMpDossierPreset('3m');
    document.getElementById('mpDossierModal').classList.remove('hidden');
  }

  function closeIndividualDossierModal() {
    document.getElementById('mpDossierModal').classList.add('hidden');
    activeDossierMp = null;
  }

  function applyMpDossierPreset(preset) {
    const today = new Date();
    let start = new Date(today);
    if (preset === '3m') start.setMonth(start.getMonth() - 3);
    else if (preset === '1y') start.setFullYear(start.getFullYear() - 1);
    else if (preset === 'all') {
      const stored = C.listStoredMonths(STORE_PREFIX, ACTIVE_LINE);
      if (stored.length > 0) start = new Date(stored[0].year, stored[0].month - 1, 1);
      else if (activeDossierMp && activeDossierMp.joinDate) start = C.parseFlexibleDate(activeDossierMp.joinDate) || new Date(today.getFullYear(), 0, 1);
      else start = new Date(today.getFullYear(), 0, 1);
    } else {
      renderIndividualDossierContent();
      return;
    }

    document.getElementById('mpDossierStart').value = C.toISODate(start);
    document.getElementById('mpDossierEnd').value = C.toISODate(today);
    renderIndividualDossierContent();
  }

  function renderIndividualDossierContent() {
    if (!activeDossierMp) return;
    const startVal = document.getElementById('mpDossierStart').value;
    const endVal = document.getElementById('mpDossierEnd').value;
    const startDate = C.parseFlexibleDate(startVal);
    const endDate = C.parseFlexibleDate(endVal);
    if (!startDate || !endDate || endDate < startDate) return;

    const r = collectMpAchievementRange(activeDossierMp, startDate, endDate);
    const totalDays = Math.floor((endDate - startDate) / (1000 * 60 * 60 * 24)) + 1;
    const weeks = Math.max(1, totalDays / 7);
    const avgDaily = r.workDays > 0 ? Math.round(r.sOut / r.workDays) : 0;

    document.getElementById('mpDossierKpis').innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Total Output (${r.workDays} Hr Kerja)</span>
        <span class="kpi-value tabular" style="font-size:21px;color:#2563eb;">${r.sOut.toLocaleString()}</span>
        <span class="kpi-sub">Rata2 ${avgDaily.toLocaleString()} Pcs/Hr · ${Math.round(r.sOut / weeks).toLocaleString()} Pcs/Mgg</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Total WOS</span>
        <span class="kpi-value tabular" style="font-size:21px;color:#4f46e5;">${r.sWos.toLocaleString()}</span>
        <span class="kpi-sub">Rasio Out/WOS: <strong>${r.ratio}%</strong></span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Pencapaian Target Efektif</span>
        <span class="kpi-value tabular" style="font-size:21px;color:${getAttainmentColorHex(r.targetPct)};">${r.targetPct !== null ? `${r.targetPct}%` : '-'}</span>
        <span class="kpi-sub">Target Efektif: ${r.eff.effOutput ? r.eff.effOutput.toLocaleString() : '-'} Pcs/Hr</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Total Downtime</span>
        <span class="kpi-value tabular" style="font-size:21px;color:#dc2626;">${r.sDt.toLocaleString()} Mnt</span>
        <span class="kpi-sub">Rata2 ${r.workDays > 0 ? (r.sDt / r.workDays).toFixed(1) : '0.0'} Mnt/Hr kerja</span>
      </div>
    `;

    C.renderLineChart(document.getElementById('mpDossierChart'), {
      labels: r.dailyLogs.map(x => x.label),
      targetLine: r.eff.effOutput || undefined,
      series: [
        { label: 'Output', data: r.dailyLogs.map(x => x.output), color: '#2563eb', fill: '#3b82f6' },
        { label: 'WOS', data: r.dailyLogs.map(x => x.wos), color: '#6366f1' }
      ]
    });

    const tbody = document.getElementById('mpDossierDetailBody');
    tbody.innerHTML = r.dailyLogs.slice().reverse().map(log => `
      <tr>
        <td class="mono">${C.formatDisplayDate(log.iso)}</td>
        <td class="text-right mono" style="font-weight:700;">${log.output.toLocaleString()}</td>
        <td class="text-right mono" style="color:#4f46e5;">${log.wos.toLocaleString()}</td>
        <td class="text-right mono" style="color:${log.dt > 0 ? '#dc2626' : '#64748b'};">${log.dt.toLocaleString()}</td>
        <td class="text-center mono" style="font-weight:700;color:${getAttainmentColorHex(log.outPct)};">${log.outPct !== null ? `${log.outPct}%` : '-'}</td>
        <td class="text-center mono" style="font-weight:700;color:${getAttainmentColorHex(log.wosPct)};">${log.wosPct !== null ? `${log.wosPct}%` : '-'}</td>
      </tr>
    `).join('') || `<tr><td colspan="6" style="text-align:center;padding:24px;color:#64748b;">Belum ada catatan achievement pada rentang ini.</td></tr>`;
  }

  function exportIndividualMpExcel() {
    if (!activeDossierMp) return;
    const startVal = document.getElementById('mpDossierStart').value;
    const endVal = document.getElementById('mpDossierEnd').value;
    const startDate = C.parseFlexibleDate(startVal);
    const endDate = C.parseFlexibleDate(endVal);
    const r = collectMpAchievementRange(activeDossierMp, startDate, endDate);

    const summaryHtml = `
      <table>
        <tr><th>Nama</th><td>${C.escapeHtml(activeDossierMp.name)}</td><th>NIK</th><td>="${C.escapeHtml(activeDossierMp.nik)}"</td></tr>
        <tr><th>Line / Section</th><td>${C.escapeHtml(ACTIVE_LINE)} / ${C.escapeHtml(activeDossierMp.section || '-')}</td><th>Shift</th><td>${C.escapeHtml(activeDossierMp.shift)}</td></tr>
        <tr><th>Join Date</th><td>${C.formatDisplayDate(activeDossierMp.joinDate)}</td><th>Masa Kerja</th><td>${C.escapeHtml(r.eff.tenure.formatted)} (Matrix ${r.eff.factorPct}%)</td></tr>
        <tr><th>Total Output</th><td>${r.sOut}</td><th>Total WOS</th><td>${r.sWos}</td></tr>
        <tr><th>Total Downtime</th><td>${r.sDt} Menit</td><th>Rasio Out/WOS</th><td>${r.ratio}%</td></tr>
      </table>
      ${document.getElementById('mpDossierDetailTable').outerHTML}
    `;
    const safeName = activeDossierMp.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    C.exportHtmlTableToExcel(
      `Dossier Achievement Personal - ${activeDossierMp.name} (${startVal} s/d ${endVal})`,
      summaryHtml,
      `Dossier_Achievement_${safeName}_${startVal}_sd_${endVal}.xls`
    );
  }

  /* ================= MP MANAGEMENT ================= */
  function openMpManagementModal() {
    document.getElementById('mpManagementModal').classList.remove('hidden');
    switchMpSubTab('current');
  }

  function closeMpManagementModal() {
    document.getElementById('mpManagementModal').classList.add('hidden');
    cancelDeleteMp();
  }

  function switchMpSubTab(tab) {
    ['current', 'gdocs', 'nik'].forEach(t => {
      const cap = t === 'current' ? 'Current' : t === 'gdocs' ? 'Gdocs' : 'Nik';
      document.getElementById(`mpSubTab${cap}`).classList.toggle('hidden', t !== tab);
      document.getElementById(`mpTab${cap}Btn`).classList.toggle('active', t === tab);
    });
    if (tab === 'current') renderMpManagementList();
    if (tab === 'gdocs') renderGdocsPoolList();
    if (tab === 'nik') renderNikHistoryTab();
  }

  function renderMpManagementList() {
    const q = (document.getElementById('currentMpSearch').value || '').toLowerCase();
    const s = document.getElementById('currentMpShiftFilter').value;
    const container = document.getElementById('currentMpContainer');

    const list = lineManpowerList.filter(mp => {
      if (s !== 'ALL' && mp.shift !== s) return false;
      if (q && !`${mp.name} ${mp.nik} ${mp.section || ''}`.toLowerCase().includes(q)) return false;
      return true;
    });

    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:24px;"><div class="empty-state-desc">Belum ada manpower DIRECT di line ini.</div></div>`;
      return;
    }

    container.innerHTML = list.map(mp => `
      <div class="mp-list-row">
        <div>
          <div style="font-size:12.5px;font-weight:700;">${C.escapeHtml(mp.name)}</div>
          <div class="mono" style="font-size:11px;color:#64748b;">${C.escapeHtml(mp.nik)} · ${C.escapeHtml(mp.shift)} · ${C.escapeHtml(mp.section || '-')}</div>
        </div>
        <button type="button" class="btn btn-danger-ghost btn-del-mp" data-nik="${C.escapeHtml(mp.nik)}" data-name="${C.escapeHtml(mp.name)}">${C.ICONS.trash}<span>Hapus</span></button>
      </div>
    `).join('');
  }

  function renderGdocsPoolList() {
    const q = (document.getElementById('gdocsMpSearch').value || '').toLowerCase();
    const container = document.getElementById('gdocsMpContainer');
    const existing = new Set();
    lineManpowerList.forEach(m => {
      if (m && m.nik) {
        existing.add(m.nik);
        existing.add(C.normalizeNikKey(m.nik));
      }
    });
    const pool = masterManpowerPool.filter(m =>
      (m.proses || 'DIRECT').toUpperCase().trim() === 'DIRECT' &&
      !existing.has(m.nik) &&
      !existing.has(C.normalizeNikKey(m.nik)) &&
      (!q || `${m.name} ${m.nik} ${m.line || ''}`.toLowerCase().includes(q))
    );

    if (pool.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:24px;"><div class="empty-state-desc">Tidak ada manpower DIRECT tambahan yang tersedia.</div></div>`;
      return;
    }

    container.innerHTML = pool.map(mp => `
      <div class="mp-list-row">
        <div>
          <div style="font-size:12.5px;font-weight:700;">${C.escapeHtml(mp.name)}</div>
          <div class="mono" style="font-size:11px;color:#64748b;">${C.escapeHtml(mp.nik)} · ${C.escapeHtml(mp.line || '-')} · ${C.escapeHtml(mp.section || '-')}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <select class="ctrl-select" id="addShift_${C.escapeHtml(mp.nik)}" style="height:32px;">
            <option value="Shift A" ${mp.shift === 'Shift A' ? 'selected' : ''}>Shift A</option>
            <option value="Shift B" ${mp.shift === 'Shift B' ? 'selected' : ''}>Shift B</option>
            <option value="Non-shift" ${mp.shift === 'Non-shift' ? 'selected' : ''}>Non-shift</option>
          </select>
          <button type="button" class="btn btn-primary btn-sm btn-add-mp" data-nik="${C.escapeHtml(mp.nik)}">${C.ICONS.plus}<span>Tambah</span></button>
        </div>
      </div>
    `).join('');
  }

  function renderNikHistoryTab() {
    const sel = document.getElementById('manualNewNik');
    sel.innerHTML = lineManpowerList.map(mp => `<option value="${C.escapeHtml(mp.nik)}">${C.escapeHtml(mp.name)} (${C.escapeHtml(mp.nik)})</option>`).join('');
    document.getElementById('manualNikDate').value = C.toISODate(new Date());

    const listEl = document.getElementById('nikHistoryListContainer');
    const items = [];
    lineManpowerList.forEach(mp => {
      const info = C.getIdentityInfo(mp);
      if (info.history && info.history.length > 0) {
        info.history.forEach(h => items.push({ mp, ...h }));
      }
    });

    if (items.length === 0) {
      listEl.innerHTML = `<div class="empty-state" style="padding:20px;"><div class="empty-state-desc">Belum ada riwayat perubahan NIK yang tercatat.</div></div>`;
      return;
    }

    listEl.innerHTML = items.map(it => `
      <div class="mp-list-row">
        <div>
          <div style="font-size:12.5px;font-weight:700;">${C.escapeHtml(it.mp.name)}</div>
          <div class="mono" style="font-size:11.5px;color:#2563eb;font-weight:600;">${C.escapeHtml(it.oldNik)} &rarr; ${C.escapeHtml(it.newNik)}</div>
          <div style="font-size:11px;color:#64748b;">Tanggal Perubahan: ${C.formatDisplayDate(it.changeDate)} · ${C.escapeHtml(it.reason || '')}</div>
        </div>
      </div>
    `).join('');
  }

  function cancelDeleteMp() {
    pendingDeleteNik = null;
    document.getElementById('deleteConfirmBanner').classList.add('hidden');
  }

  /* ================= VIEW SWITCHING & CSV EXPORT ================= */
  function switchView(view) {
    activeView = view;
    const map = { grid: 'Grid', charts: 'Charts', dossier: 'Dossier', target: 'Target' };
    Object.keys(map).forEach(v => {
      const pane = document.getElementById(`view${map[v]}`);
      const tab = document.getElementById(`tabBtn${map[v]}`);
      if (pane) pane.classList.toggle('hidden', v !== view);
      if (tab) tab.classList.toggle('active', v === view);
    });
    document.getElementById('mainToolbar').classList.toggle('hidden', view === 'dossier' || view === 'target');
    refreshTodayBtn();
    if (view === 'charts') renderDashboardCharts();
    if (view === 'dossier') renderDossierTable();
    if (view === 'target') renderTargetViews();
    notifyParent({ type: 'viewSynced', module: 'ach', view });
  }

  function exportGridCsv() {
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const mpList = getActiveManpower();
    const csv = [];
    const effectiveMetric = IS_WIRE_COLLECT ? 'OUTPUT' : currentMetric;

    if (effectiveMetric === 'ALL') {
      const h = ['NO', 'NIK', 'NAMA MANPOWER', 'SECTION', 'SHIFT'];
      for (let d = 1; d <= daysInMonth; d++) h.push(`Tgl ${d} OUT`, `Tgl ${d} WOS`, `Tgl ${d} DT`);
      h.push('TOTAL OUT', 'TOTAL WOS', 'TOTAL DT');
      csv.push(h.join(','));

      mpList.forEach((mp, i) => {
        const row = [i + 1, `="${mp.nik}"`, `"${mp.name}"`, `"${mp.section || '-'}"`, `"${mp.shift}"`];
        let sO = 0, sW = 0, sD = 0;
        for (let d = 1; d <= daysInMonth; d++) {
          const o = getMetricVal('OUTPUT', mp, currentYear, currentMonth, d) || 0;
          const w = getMetricVal('WOS', mp, currentYear, currentMonth, d) || 0;
          const dt = getMetricVal('DOWNTIME', mp, currentYear, currentMonth, d) || 0;
          sO += Number(o); sW += Number(w); sD += Number(dt);
          row.push(o, w, dt);
        }
        row.push(sO, sW, sD);
        csv.push(row.join(','));
      });
    } else {
      const h = IS_WIRE_COLLECT
        ? ['NO', 'UNIT SHIFT', 'SHIFT']
        : ['NO', 'NIK', 'NAMA MANPOWER', 'SECTION', 'SHIFT'];
      for (let d = 1; d <= daysInMonth; d++) h.push(`Tgl ${d}`);
      h.push(IS_WIRE_COLLECT ? 'TOTAL OUTPUT' : 'TOTAL');
      csv.push(h.join(','));

      mpList.forEach((mp, i) => {
        const row = IS_WIRE_COLLECT
          ? [i + 1, `"${mp.name}"`, `"${mp.shift}"`]
          : [i + 1, `="${mp.nik}"`, `"${mp.name}"`, `"${mp.section || '-'}"`, `"${mp.shift}"`];
        let s = 0;
        for (let d = 1; d <= daysInMonth; d++) {
          const v = getMetricVal(effectiveMetric, mp, currentYear, currentMonth, d) || 0;
          s += Number(v);
          row.push(v);
        }
        row.push(s);
        csv.push(row.join(','));
      });
    }

    const blob = new Blob([csv.join('\n')], { type: 'text/csv;charset=utf-8;' });
    C.downloadBlob(blob, `Achievement_${ACTIVE_LINE}_${effectiveMetric}_${currentYear}_${C.pad2(currentMonth)}.csv`);
  }

  /* ================= EXPORT OUTPUT HARIAN KE GAMBAR (ADAPTIF 1 HALAMAN) ================= */
  const EXPORT_IMG_PORTRAIT_W = 1080;
  const EXPORT_IMG_LANDSCAPE_W = 1980;
  const EXPORT_IMG_AUTO_SPLIT_THRESHOLD = 22;
  let exportImgState = {
    dateStr: '',
    shift: 'ALL',
    layoutMode: 'auto', // 'auto' | 'vertical' | 'horizontal'
    resolvedOrientation: 'vertical',
    onlyWithOutput: true,
    sortByOutput: false,
    rows: [],
    summary: null,
    canvasWidth: EXPORT_IMG_PORTRAIT_W,
    canvasHeight: 1360
  };
  const exportImgLoadedMonths = new Set();

  function findBestDefaultExportDate() {
    const today = new Date();
    const daysInCur = new Date(currentYear, currentMonth, 0).getDate();
    const isSameMonth = today.getFullYear() === currentYear && (today.getMonth() + 1) === currentMonth;
    const activeMps = IS_WIRE_COLLECT ? WC_SHIFT_ROWS : lineManpowerList;

    const dayHasOutput = (d) => activeMps.some(mp => {
      const v = getMetricVal('OUTPUT', mp, currentYear, currentMonth, d);
      return v !== undefined && v !== '' && Number(v) > 0;
    });

    if (isSameMonth && dayHasOutput(today.getDate())) {
      return `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(today.getDate())}`;
    }
    const maxDay = isSameMonth ? today.getDate() : daysInCur;
    for (let d = maxDay; d >= 1; d--) {
      if (dayHasOutput(d)) {
        return `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(d)}`;
      }
    }
    if (isSameMonth) {
      return `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(today.getDate())}`;
    }
    return `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(daysInCur)}`;
  }

  function computeMonthlyAttendanceForMp(mp, y, m) {
    if (IS_WIRE_COLLECT) {
      return { hadir: 0, effWorkDays: 0, attPct: null };
    }
    const daysInMonth = new Date(y, m, 0).getDate();
    let hadir = 0;
    let effWorkDays = 0;
    for (let day = 1; day <= daysInMonth; day++) {
      const st = C.getAttendanceStatusForMp(ACTIVE_LINE, mp, y, m, day);
      if (st === 'H') {
        hadir += 1;
        effWorkDays += 1;
      } else if (st === 'I' || st === 'S' || st === 'C' || st === 'A') {
        effWorkDays += 1;
      }
    }
    const attPct = effWorkDays > 0 ? Math.round((hadir / effWorkDays) * 1000) / 10 : null;
    return { hadir, effWorkDays, attPct };
  }

  function formatIndoLongDate(y, m, d) {
    const dayNames = ['Minggu', 'Senin', 'Selasa', 'Rabu', 'Kamis', 'Jumat', 'Sabtu'];
    const dt = new Date(y, m - 1, d);
    const dayLabel = dayNames[dt.getDay()] || '';
    const monthLabel = C.MONTH_LABELS[m - 1] || '';
    return `${dayLabel}, ${C.pad2(d)} ${monthLabel} ${y}`;
  }

  function mapAttStatusShortLabel(st, isLibur) {
    if (isLibur) return 'LIBUR';
    if (st === 'S') return 'SAKIT';
    if (st === 'I') return 'IZIN';
    if (st === 'C') return 'CUTI';
    if (st === 'A') return 'ALPHA';
    if (st === 'OFF') return 'OFF';
    if (st === 'LIBUR') return 'LIBUR';
    if (st === 'H') return 'HADIR (0)';
    return '-';
  }

  function getStatusToneByPct(pct) {
    if (pct === null || pct === undefined || !Number.isFinite(pct)) return null;
    if (pct >= 91) {
      return {
        rowTint: 'rgba(34, 197, 94, 0.08)',
        cellBg: 'rgba(34, 197, 94, 0.22)',
        cellBorder: 'rgba(22, 163, 74, 0.35)',
        text: '#15803d'
      };
    }
    if (pct >= 71) {
      return {
        rowTint: 'rgba(249, 115, 22, 0.09)',
        cellBg: 'rgba(249, 115, 22, 0.22)',
        cellBorder: 'rgba(234, 88, 12, 0.35)',
        text: '#c2410c'
      };
    }
    return {
      rowTint: 'rgba(239, 68, 68, 0.09)',
      cellBg: 'rgba(239, 68, 68, 0.22)',
      cellBorder: 'rgba(220, 38, 38, 0.35)',
      text: '#b91c1c'
    };
  }

  function buildDailyOutputExportRows(y, m, d, shiftVal, onlyWithOutput, sortByOutput) {
    const baseList = IS_WIRE_COLLECT ? WC_SHIFT_ROWS : lineManpowerList;
    const filteredMps = baseList.filter(mp => {
      if (!mp) return false;
      if (shiftVal === 'ALL') return true;
      if (IS_WIRE_COLLECT) return mp.shift === shiftVal;
      return C.matchesShiftFilter(mp.shift, shiftVal);
    });

    const absOrderMap = new Map();
    if (!IS_WIRE_COLLECT) {
      const absRoster = C.loadLineRoster(ACTIVE_LINE) || [];
      absRoster.forEach((mp, idx) => {
        if (!mp) return;
        if (mp.nik) absOrderMap.set(String(mp.nik), idx);
        const norm = C.normalizeNikKey(mp.nik);
        if (norm && !absOrderMap.has(norm)) absOrderMap.set(norm, idx);
      });
    }

    const rows = filteredMps.map((mp, idx) => {
      const rawOut = getMetricVal('OUTPUT', mp, y, m, d);
      const rawWos = getMetricVal('WOS', mp, y, m, d);
      const rawDt = getMetricVal('DOWNTIME', mp, y, m, d);

      const isLibur = isDayLibur(mp, y, m, d);
      const hasOutput = !isLibur && rawOut !== undefined && rawOut !== '' && Number.isFinite(Number(rawOut));
      const hasWos = !isLibur && rawWos !== undefined && rawWos !== '' && Number.isFinite(Number(rawWos));
      const hasDt = !isLibur && rawDt !== undefined && rawDt !== '' && Number.isFinite(Number(rawDt));

      const outputVal = hasOutput ? Number(rawOut) : 0;
      const wosVal = hasWos ? Number(rawWos) : 0;
      const dtVal = hasDt ? Number(rawDt) : 0;

      const dayAttStatus = IS_WIRE_COLLECT ? 'H' : C.getAttendanceStatusForMp(ACTIVE_LINE, mp, y, m, d);
      const tgt = getEffectiveTargetForMp(mp);
      const effOutput = tgt && tgt.effOutput > 0 ? tgt.effOutput : 0;
      const effWos = tgt && tgt.effWos > 0 ? tgt.effWos : 0;

      const outPct = (hasOutput && effOutput > 0) ? (outputVal / effOutput) * 100 : null;
      const wosPct = (hasWos && effWos > 0) ? (wosVal / effWos) * 100 : null;
      const monthlyAtt = computeMonthlyAttendanceForMp(mp, y, m);

      const normNik = C.normalizeNikKey(mp.nik);
      const absIdx = absOrderMap.has(String(mp.nik || ''))
        ? absOrderMap.get(String(mp.nik || ''))
        : (normNik && absOrderMap.has(normNik) ? absOrderMap.get(normNik) : 100000 + idx);

      return {
        nik: mp.nik || '',
        name: mp.name || '-',
        section: mp.section || '-',
        shift: mp.shift || '-',
        absIdx,
        hasOutput,
        output: outputVal,
        outPct,
        hasWos,
        wos: wosVal,
        wosPct,
        hasDt,
        downtime: dtVal,
        isLibur,
        dayAttStatus,
        attHadir: monthlyAtt.hadir,
        attWorkDays: monthlyAtt.effWorkDays,
        attPct: monthlyAtt.attPct
      };
    });

    const finalRows = onlyWithOutput
      ? rows.filter(r => r.hasOutput && r.output > 0)
      : rows;

    if (sortByOutput) {
      // Sort by Output descending (largest at top), then WOS desc, then name
      finalRows.sort((a, b) => {
        const aActive = a.hasOutput && a.output > 0 ? 1 : 0;
        const bActive = b.hasOutput && b.output > 0 ? 1 : 0;
        if (bActive !== aActive) return bActive - aActive;
        if (b.output !== a.output) return b.output - a.output;
        const aHasOut = a.hasOutput ? 1 : 0;
        const bHasOut = b.hasOutput ? 1 : 0;
        if (bHasOut !== aHasOut) return bHasOut - aHasOut;
        if (b.wos !== a.wos) return b.wos - a.wos;
        return a.name.localeCompare(b.name);
      });
    } else {
      // Follow Attendance roster order
      finalRows.sort((a, b) => a.absIdx - b.absIdx);
    }

    let totalOutput = 0;
    let totalWos = 0;
    let totalDowntime = 0;
    let activeMpCount = 0;
    let attSum = 0;
    let attCount = 0;

    finalRows.forEach(r => {
      if (r.hasOutput && r.output > 0) {
        totalOutput += r.output;
        activeMpCount += 1;
      }
      if (r.hasWos && r.wos > 0) totalWos += r.wos;
      if (r.hasDt && r.downtime > 0) totalDowntime += r.downtime;
      if (r.attPct !== null) {
        attSum += r.attPct;
        attCount += 1;
      }
    });

    return {
      rows: finalRows,
      summary: {
        totalMp: finalRows.length,
        activeMpCount,
        totalOutput,
        totalWos,
        totalDowntime,
        avgAttendancePct: attCount > 0 ? Math.round((attSum / attCount) * 10) / 10 : null
      }
    };
  }

  function drawRoundedRectPath(ctx, x, y, w, h, r) {
    const radius = Math.min(r, w / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + radius, y);
    ctx.arcTo(x + w, y, x + w, y + h, radius);
    ctx.arcTo(x + w, y + h, x, y + h, radius);
    ctx.arcTo(x, y + h, x, y, radius);
    ctx.arcTo(x, y, x + w, y, radius);
    ctx.closePath();
  }

  function truncateCanvasText(ctx, text, maxWidth) {
    const str = String(text || '');
    if (ctx.measureText(str).width <= maxWidth) return str;
    const ell = '…';
    let lo = 0;
    let hi = str.length;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (ctx.measureText(str.slice(0, mid) + ell).width <= maxWidth) lo = mid;
      else hi = mid - 1;
    }
    return str.slice(0, Math.max(0, lo)) + ell;
  }

  function formatCompactNumber(val) {
    const n = Number(val);
    if (!Number.isFinite(n)) return '-';
    return Number.isInteger(n)
      ? n.toLocaleString('id-ID')
      : n.toLocaleString('id-ID', { maximumFractionDigits: 1 });
  }

  function resolveExportOrientation(rowCount, layoutMode) {
    if (layoutMode === 'horizontal') return 'horizontal';
    if (layoutMode === 'vertical') return 'vertical';
    return rowCount > EXPORT_IMG_AUTO_SPLIT_THRESHOLD ? 'horizontal' : 'vertical';
  }

  function drawExportTablePanel(ctx, opts) {
    const {
      x, y, w, theadH, rowH, rows, startRank, totalSlots,
      shiftFilter, fontSans, fontMono, compactCols
    } = opts;

    const slotCount = Math.max(rows.length, totalSlots || 0);
    const panelH = theadH + (slotCount > 0 ? slotCount * rowH : 300);

    drawRoundedRectPath(ctx, x, y, w, panelH, 18);
    ctx.fillStyle = '#ffffff';
    ctx.fill();
    ctx.strokeStyle = '#cbd5e1';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.save();
    drawRoundedRectPath(ctx, x, y, w, panelH, 18);
    ctx.clip();

    // Column geometry proportional to w (1000px portrait vs 930px landscape half)
    const wRank = compactCols ? 58 : 66;
    const wOut = compactCols ? 136 : 146;
    const wWos = compactCols ? 124 : 132;
    const wDt = compactCols ? 112 : 120;
    const wAtt = compactCols ? 154 : 164;
    const wName = w - (wRank + wOut + wWos + wDt + wAtt);

    const cRank = { x, w: wRank };
    const cName = { x: x + wRank, w: wName };
    const cOut = { x: x + wRank + wName, w: wOut };
    const cWos = { x: x + wRank + wName + wOut, w: wWos };
    const cDt = { x: x + wRank + wName + wOut + wWos, w: wDt };
    const cAtt = { x: x + wRank + wName + wOut + wWos + wDt, w: wAtt };

    // Table Header
    ctx.fillStyle = '#f1f5f9';
    ctx.fillRect(x, y, w, theadH);
    ctx.fillStyle = '#cbd5e1';
    ctx.fillRect(x, y + theadH - 2, w, 2);

    ctx.font = `800 ${compactCols ? 15 : 16}px ${fontSans}`;
    ctx.fillStyle = '#475569';
    ctx.textBaseline = 'middle';
    const thMidY = y + theadH / 2;

    ctx.textAlign = 'center';
    ctx.fillText('#', cRank.x + cRank.w / 2, thMidY);
    ctx.textAlign = 'left';
    ctx.fillText('MANPOWER / SECTION', cName.x + 10, thMidY);
    ctx.textAlign = 'center';
    ctx.fillText('OUTPUT', cOut.x + cOut.w / 2, thMidY);
    ctx.fillText('WOS', cWos.x + cWos.w / 2, thMidY);
    ctx.fillText('DOWNTIME', cDt.x + cDt.w / 2, thMidY);
    ctx.textAlign = 'right';
    ctx.fillText('HADIR BLN', cAtt.x + cAtt.w - 16, thMidY);

    const bodyStartY = y + theadH;

    if (slotCount === 0) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.font = `700 24px ${fontSans}`;
      ctx.fillStyle = '#64748b';
      ctx.fillText('Belum ada data Manpower untuk filter ini', x + w / 2, bodyStartY + 135);
      ctx.font = `500 18px ${fontSans}`;
      ctx.fillStyle = '#94a3b8';
      ctx.fillText('Pilih tanggal atau shift lain pada panel di atas', x + w / 2, bodyStartY + 170);
      ctx.restore();
      return panelH;
    }

    const nameFontSize = rowH <= 54 ? 19 : 20;
    const subFontSize = rowH <= 54 ? 13 : 14;
    const outFontSize = rowH <= 54 ? 21 : 23;
    const wosFontSize = rowH <= 54 ? 20 : 21;
    const dtFontSize = rowH <= 54 ? 19 : 20;
    const attFontSize = rowH <= 54 ? 19 : 20;
    const rankRadius = rowH <= 54 ? 16 : 17;

    for (let i = 0; i < slotCount; i++) {
      const row = rows[i];
      const ry = bodyStartY + i * rowH;
      const midY = ry + rowH / 2;

      if (!row) {
        // Balanced trailing empty slot on right panel when total rows is odd
        ctx.fillStyle = i % 2 === 1 ? '#f8fafc' : '#ffffff';
        ctx.fillRect(x, ry, w, rowH);
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.font = `500 14px ${fontSans}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('— Akhir Daftar —', x + w / 2, midY);
        continue;
      }

      const rank = startRank + i;
      const outTone = getStatusToneByPct(row.outPct);
      const wosTone = getStatusToneByPct(row.wosPct);

      // Base zebra row background
      ctx.fillStyle = i % 2 === 1 ? '#f8fafc' : '#ffffff';
      ctx.fillRect(x, ry, w, rowH);

      // Subtle semi-transparent row tint matching output status (green / orange / red)
      if (outTone) {
        ctx.fillStyle = outTone.rowTint;
        ctx.fillRect(x, ry, w, rowH);
      }

      // Semi-transparent colored cell background for OUTPUT
      if (row.hasOutput && outTone) {
        ctx.fillStyle = outTone.cellBg;
        ctx.fillRect(cOut.x + 3, ry + 4, cOut.w - 6, rowH - 8);
      }

      // Semi-transparent colored cell background for WOS
      if (row.hasWos && wosTone) {
        ctx.fillStyle = wosTone.cellBg;
        ctx.fillRect(cWos.x + 3, ry + 4, cWos.w - 6, rowH - 8);
      }

      // Light vertical separators between metric columns
      ctx.fillStyle = 'rgba(203, 213, 225, 0.45)';
      [cOut.x, cWos.x, cDt.x, cAtt.x].forEach(vx => {
        ctx.fillRect(vx, ry, 1, rowH);
      });

      // Bottom row divider
      ctx.fillStyle = '#e2e8f0';
      ctx.fillRect(x, ry + rowH - 1, w, 1);

      // Rank Badge (#1 Gold, #2 Silver, #3 Bronze when sorted by output; plain row number when attendance order)
      const rankCx = cRank.x + cRank.w / 2;
      if (opts.sortByOutput && rank <= 3 && row.hasOutput && row.output > 0) {
        ctx.beginPath();
        ctx.arc(rankCx, midY, rankRadius, 0, Math.PI * 2);
        ctx.fillStyle = rank === 1 ? '#f59e0b' : (rank === 2 ? '#64748b' : '#b45309');
        ctx.fill();
        ctx.fillStyle = '#ffffff';
        ctx.font = `800 17px ${fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(rank), rankCx, midY + 1);
      } else {
        ctx.fillStyle = '#64748b';
        ctx.font = `700 17px ${fontMono}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(rank), rankCx, midY);
      }

      // Manpower Name + Subline (NIK · Section · Shift)
      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `700 ${nameFontSize}px ${fontSans}`;
      ctx.fillStyle = '#0f172a';
      const nameMaxW = cName.w - 18;
      ctx.fillText(truncateCanvasText(ctx, row.name, nameMaxW), cName.x + 10, midY - 2);

      const subParts = [];
      if (row.nik && !IS_WIRE_COLLECT) subParts.push(row.nik);
      if (row.section && row.section !== '-') subParts.push(row.section);
      if (shiftFilter === 'ALL' && row.shift && row.shift !== '-') subParts.push(row.shift);
      ctx.font = `500 ${subFontSize}px ${fontSans}`;
      ctx.fillStyle = '#64748b';
      ctx.fillText(truncateCanvasText(ctx, subParts.join('  •  '), nameMaxW), cName.x + 10, midY + 16);

      // OUTPUT Value
      const outCx = cOut.x + cOut.w / 2;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (row.hasOutput) {
        ctx.font = `800 ${outFontSize}px ${fontMono}`;
        ctx.fillStyle = outTone ? outTone.text : (row.output > 0 ? '#0f172a' : '#64748b');
        ctx.fillText(formatCompactNumber(row.output), outCx, midY + 1);
      } else {
        const stLbl = mapAttStatusShortLabel(row.dayAttStatus, row.isLibur);
        ctx.font = `700 13px ${fontSans}`;
        const pillW = Math.min(cOut.w - 14, Math.max(60, ctx.measureText(stLbl).width + 16));
        drawRoundedRectPath(ctx, outCx - pillW / 2, midY - 12, pillW, 24, 6);
        ctx.fillStyle = row.dayAttStatus === 'A' ? 'rgba(239, 68, 68, 0.18)' : 'rgba(148, 163, 184, 0.18)';
        ctx.fill();
        ctx.fillStyle = row.dayAttStatus === 'A' ? '#b91c1c' : '#64748b';
        ctx.fillText(stLbl, outCx, midY + 1);
      }

      // WOS Value
      const wosCx = cWos.x + cWos.w / 2;
      if (row.hasWos) {
        ctx.font = `800 ${wosFontSize}px ${fontMono}`;
        ctx.fillStyle = wosTone ? wosTone.text : '#0f172a';
        ctx.fillText(formatCompactNumber(row.wos), wosCx, midY + 1);
      } else {
        ctx.font = `600 17px ${fontMono}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('-', wosCx, midY + 1);
      }

      // DOWNTIME Value
      const dtCx = cDt.x + cDt.w / 2;
      if (row.hasDt) {
        ctx.font = `700 ${dtFontSize}px ${fontMono}`;
        ctx.fillStyle = row.downtime > 0 ? '#b45309' : '#64748b';
        ctx.fillText(formatCompactNumber(row.downtime), dtCx, midY + 1);
      } else {
        ctx.font = `600 17px ${fontMono}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.fillText('-', dtCx, midY + 1);
      }

      // HADIR BULAN (%)
      const attRx = cAtt.x + cAtt.w - 16;
      ctx.textAlign = 'right';
      ctx.textBaseline = 'alphabetic';
      if (row.attPct !== null) {
        const ap = row.attPct;
        const attColor = ap >= 95 ? '#15803d' : (ap >= 85 ? '#2563eb' : (ap >= 75 ? '#c2410c' : '#b91c1c'));
        ctx.font = `800 ${attFontSize}px ${fontMono}`;
        ctx.fillStyle = attColor;
        ctx.fillText(`${ap.toFixed(1)}%`, attRx, midY - 1);

        ctx.font = `500 12px ${fontMono}`;
        ctx.fillStyle = '#64748b';
        ctx.fillText(`${row.attHadir}/${row.attWorkDays} hr`, attRx, midY + 16);
      } else {
        ctx.font = `600 17px ${fontMono}`;
        ctx.fillStyle = '#cbd5e1';
        ctx.textBaseline = 'middle';
        ctx.fillText('-', attRx, midY);
      }
    }

    ctx.restore();
    return panelH;
  }

  function renderDailyOutputCanvas(canvas, state) {
    if (!canvas || !state) return;
    const [y, m, d] = (state.dateStr || '').split('-').map(Number);
    const rows = state.rows || [];
    const summary = state.summary || { totalMp: 0, activeMpCount: 0, totalOutput: 0, totalWos: 0, totalDowntime: 0, avgAttendancePct: null };

    const orientation = resolveExportOrientation(rows.length, state.layoutMode || 'auto');
    state.resolvedOrientation = orientation;

    const isHorizontal = orientation === 'horizontal';
    const canvasW = isHorizontal ? EXPORT_IMG_LANDSCAPE_W : EXPORT_IMG_PORTRAIT_W;
    const padX = 40;
    const usableW = canvasW - padX * 2;

    const fontSans = 'Inter, -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
    const fontMono = '"JetBrains Mono", ui-monospace, SFMono-Regular, Menlo, monospace';
    const dateLabel = (y && m && d) ? formatIndoLongDate(y, m, d) : '-';
    const shiftLabel = state.shift === 'ALL' ? 'Semua Shift' : state.shift;

    const avgAttColor = summary.avgAttendancePct === null
      ? '#475569'
      : (summary.avgAttendancePct >= 95 ? '#15803d' : (summary.avgAttendancePct >= 85 ? '#2563eb' : '#c2410c'));

    const kpis = [
      {
        label: 'TOTAL OUTPUT',
        value: formatCompactNumber(summary.totalOutput),
        sub: 'pcs diproduksi',
        color: '#1d4ed8',
        bar: '#2563eb'
      },
      {
        label: 'TOTAL WOS',
        value: formatCompactNumber(summary.totalWos),
        sub: 'akumulasi WOS',
        color: '#0f766e',
        bar: '#14b8a6'
      },
      {
        label: 'TOTAL DOWNTIME',
        value: formatCompactNumber(summary.totalDowntime),
        sub: 'menit downtime',
        color: '#b45309',
        bar: '#f59e0b'
      },
      {
        label: 'KEHADIRAN BLN',
        value: summary.avgAttendancePct !== null ? `${summary.avgAttendancePct.toFixed(1)}%` : '-',
        sub: `${C.MONTH_SHORT[(m || 1) - 1]} ${y || ''}`,
        color: avgAttColor,
        bar: avgAttColor
      }
    ];

    let headerH;
    let tblY;
    let theadH;
    let rowH;
    let actualTableH;
    const footerH = 102;

    let leftRows = rows;
    let rightRows = [];
    let maxRowsPerCol = rows.length;

    if (isHorizontal) {
      headerH = 218;
      tblY = 242;
      theadH = 54;
      const splitAt = Math.ceil(rows.length / 2);
      leftRows = rows.slice(0, splitAt);
      rightRows = rows.slice(splitAt);
      maxRowsPerCol = leftRows.length;
      rowH = maxRowsPerCol <= 15 ? 62 : (maxRowsPerCol <= 22 ? 56 : 52);
      actualTableH = rows.length > 0 ? (theadH + maxRowsPerCol * rowH) : (theadH + 300);
    } else {
      headerH = 250;
      const kpiH = 124;
      tblY = headerH + 20 + kpiH + 20;
      theadH = 56;
      rowH = rows.length <= 16 ? 64 : (rows.length <= 22 ? 58 : 54);
      actualTableH = rows.length > 0 ? (theadH + rows.length * rowH) : (theadH + 300);
    }

    const totalH = tblY + actualTableH + footerH;
    canvas.width = canvasW;
    canvas.height = totalH;
    state.canvasWidth = canvasW;
    state.canvasHeight = totalH;

    // Adjust preview display width nicely in modal
    canvas.style.width = isHorizontal ? 'min(100%, 820px)' : 'min(100%, 460px)';

    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    // 1. Base background
    ctx.fillStyle = '#f8fafc';
    ctx.fillRect(0, 0, canvasW, totalH);

    // 2. Top Header Banner
    const hdrGrad = ctx.createLinearGradient(0, 0, canvasW, headerH);
    hdrGrad.addColorStop(0, '#0f172a');
    hdrGrad.addColorStop(1, '#1e293b');
    ctx.fillStyle = hdrGrad;
    ctx.fillRect(0, 0, canvasW, headerH);

    const accGrad = ctx.createLinearGradient(0, 0, canvasW, 0);
    accGrad.addColorStop(0, '#10b981');
    accGrad.addColorStop(0.55, '#2563eb');
    accGrad.addColorStop(1, '#38bdf8');
    ctx.fillStyle = accGrad;
    ctx.fillRect(0, 0, canvasW, 10);

    // Decorative circles
    ctx.save();
    ctx.fillStyle = 'rgba(56, 189, 248, 0.08)';
    ctx.beginPath();
    ctx.arc(canvasW - 110, 66, 160, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(16, 185, 129, 0.07)';
    ctx.beginPath();
    ctx.arc(canvasW - 240, 210, 110, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    if (isHorizontal) {
      // Horizontal compact header: Left = Title + Date + Pills, Right = 4 KPI Cards
      ctx.font = `700 17px ${fontSans}`;
      const lineTag = `DAILY ACHIEVEMENT  •  LINE ${ACTIVE_LINE}`;
      const lineTagW = ctx.measureText(lineTag).width + 32;
      drawRoundedRectPath(ctx, padX, 30, lineTagW, 34, 17);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#6ee7b7';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lineTag, padX + 16, 47);

      const mpTag = `${summary.activeMpCount}/${summary.totalMp} MP AKTIF`;
      ctx.font = `700 16px ${fontMono}`;
      const mpTagW = ctx.measureText(mpTag).width + 26;
      drawRoundedRectPath(ctx, padX + lineTagW + 12, 30, mpTagW, 34, 17);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.fillText(mpTag, padX + lineTagW + 12 + mpTagW / 2, 47);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `800 38px ${fontSans}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Laporan Output Produksi Harian', padX, 112);

      ctx.font = `600 21px ${fontSans}`;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(dateLabel, padX, 148);

      ctx.font = `700 17px ${fontSans}`;
      const shiftPillText = `SHIFT: ${shiftLabel.toUpperCase()}`;
      const spw = ctx.measureText(shiftPillText).width + 26;
      drawRoundedRectPath(ctx, padX, 164, spw, 34, 9);
      ctx.fillStyle = '#2563eb';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(shiftPillText, padX + 13, 181);

      const sortText = state.sortByOutput
        ? 'URUTAN: OUTPUT TERBESAR  •  2 KOLOM'
        : 'URUTAN: SESUAI ABSENSI  •  2 KOLOM';
      const stw = ctx.measureText(sortText).width + 24;
      drawRoundedRectPath(ctx, padX + spw + 10, 164, stw, 34, 9);
      ctx.fillStyle = 'rgba(255,255,255,0.1)';
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(sortText, padX + spw + 22, 181);

      // Right-aligned 4 KPI cards inside header band
      const kpiAreaX = 870;
      const kpiAreaW = canvasW - padX - kpiAreaX; // 1070px
      const kpiGap = 14;
      const cardW = (kpiAreaW - kpiGap * 3) / 4;
      const kpiY = 44;
      const kpiH = 134;

      kpis.forEach((k, idx) => {
        const cx = kpiAreaX + idx * (cardW + kpiGap);
        drawRoundedRectPath(ctx, cx, kpiY, cardW, kpiH, 15);
        ctx.fillStyle = 'rgba(255, 255, 255, 0.96)';
        ctx.fill();

        drawRoundedRectPath(ctx, cx + 16, kpiY + 14, 32, 5, 3);
        ctx.fillStyle = k.bar;
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font = `700 14px ${fontSans}`;
        ctx.fillStyle = '#64748b';
        ctx.fillText(k.label, cx + 16, kpiY + 42);

        ctx.font = `800 32px ${fontMono}`;
        ctx.fillStyle = k.color;
        ctx.fillText(truncateCanvasText(ctx, k.value, cardW - 28), cx + 16, kpiY + 86);

        ctx.font = `500 14px ${fontSans}`;
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(k.sub, cx + 16, kpiY + 114);
      });

      // 3. Dual Side-by-Side Tables with Center Page-Break Divider
      const colGap = 40;
      const halfW = (usableW - colGap) / 2; // 930px each
      const leftX = padX;
      const rightX = padX + halfW + colGap;

      if (rows.length === 0) {
        drawExportTablePanel(ctx, {
          x: padX,
          y: tblY,
          w: usableW,
          theadH,
          rowH,
          rows: [],
          startRank: 1,
          totalSlots: 0,
          shiftFilter: state.shift,
          fontSans,
          fontMono,
          compactCols: false,
          sortByOutput: Boolean(state.sortByOutput)
        });
      } else {
        drawExportTablePanel(ctx, {
          x: leftX,
          y: tblY,
          w: halfW,
          theadH,
          rowH,
          rows: leftRows,
          startRank: 1,
          totalSlots: maxRowsPerCol,
          shiftFilter: state.shift,
          fontSans,
          fontMono,
          compactCols: true,
          sortByOutput: Boolean(state.sortByOutput)
        });

        // Subtle dashed center page-break divider between Left and Right columns
        const midBreakX = canvasW / 2;
        ctx.save();
        ctx.strokeStyle = '#94a3b8';
        ctx.lineWidth = 2;
        ctx.setLineDash([8, 8]);
        ctx.beginPath();
        ctx.moveTo(midBreakX, tblY + 10);
        ctx.lineTo(midBreakX, tblY + actualTableH - 10);
        ctx.stroke();
        ctx.restore();

        drawExportTablePanel(ctx, {
          x: rightX,
          y: tblY,
          w: halfW,
          theadH,
          rowH,
          rows: rightRows,
          startRank: leftRows.length + 1,
          totalSlots: maxRowsPerCol,
          shiftFilter: state.shift,
          fontSans,
          fontMono,
          compactCols: true,
          sortByOutput: Boolean(state.sortByOutput)
        });
      }
    } else {
      // Portrait 1-Column Header + KPI Strip + Single Table
      ctx.font = `700 18px ${fontSans}`;
      const lineTag = `DAILY ACHIEVEMENT  •  LINE ${ACTIVE_LINE}`;
      const lineTagW = ctx.measureText(lineTag).width + 36;
      drawRoundedRectPath(ctx, padX, 34, lineTagW, 36, 18);
      ctx.fillStyle = 'rgba(16, 185, 129, 0.18)';
      ctx.fill();
      ctx.strokeStyle = 'rgba(52, 211, 153, 0.45)';
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#6ee7b7';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'middle';
      ctx.fillText(lineTag, padX + 18, 52);

      const mpTag = `${summary.activeMpCount}/${summary.totalMp} MP AKTIF`;
      ctx.font = `700 17px ${fontMono}`;
      const mpTagW = ctx.measureText(mpTag).width + 30;
      drawRoundedRectPath(ctx, canvasW - padX - mpTagW, 34, mpTagW, 36, 18);
      ctx.fillStyle = 'rgba(255,255,255,0.12)';
      ctx.fill();
      ctx.fillStyle = '#e2e8f0';
      ctx.textAlign = 'center';
      ctx.fillText(mpTag, canvasW - padX - mpTagW / 2, 52);

      ctx.textAlign = 'left';
      ctx.textBaseline = 'alphabetic';
      ctx.font = `800 42px ${fontSans}`;
      ctx.fillStyle = '#ffffff';
      ctx.fillText('Laporan Output Produksi Harian', padX, 130);

      ctx.font = `600 22px ${fontSans}`;
      ctx.fillStyle = '#cbd5e1';
      ctx.fillText(dateLabel, padX, 172);

      ctx.font = `700 18px ${fontSans}`;
      const shiftPillText = `SHIFT: ${shiftLabel.toUpperCase()}`;
      const spw = ctx.measureText(shiftPillText).width + 28;
      drawRoundedRectPath(ctx, padX, 192, spw, 34, 10);
      ctx.fillStyle = '#2563eb';
      ctx.fill();
      ctx.fillStyle = '#ffffff';
      ctx.textBaseline = 'middle';
      ctx.fillText(shiftPillText, padX + 14, 209);

      const sortText = state.sortByOutput ? 'URUTAN: OUTPUT TERBESAR' : 'URUTAN: SESUAI ABSENSI';
      const stw = ctx.measureText(sortText).width + 26;
      drawRoundedRectPath(ctx, padX + spw + 12, 192, stw, 34, 10);
      ctx.fillStyle = 'rgba(255,255,255,0.1)';
      ctx.fill();
      ctx.fillStyle = '#94a3b8';
      ctx.fillText(sortText, padX + spw + 25, 209);

      // KPI Strip
      const kpiY = headerH + 20;
      const kpiH = 124;
      const gap = 16;
      const cardW = (usableW - gap * 3) / 4;

      kpis.forEach((k, idx) => {
        const cx = padX + idx * (cardW + gap);
        drawRoundedRectPath(ctx, cx, kpiY, cardW, kpiH, 16);
        ctx.fillStyle = '#ffffff';
        ctx.fill();
        ctx.strokeStyle = '#e2e8f0';
        ctx.lineWidth = 2;
        ctx.stroke();

        drawRoundedRectPath(ctx, cx + 18, kpiY + 14, 34, 5, 3);
        ctx.fillStyle = k.bar;
        ctx.fill();

        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        ctx.font = `700 14px ${fontSans}`;
        ctx.fillStyle = '#64748b';
        ctx.fillText(k.label, cx + 18, kpiY + 42);

        ctx.font = `800 31px ${fontMono}`;
        ctx.fillStyle = k.color;
        ctx.fillText(truncateCanvasText(ctx, k.value, cardW - 32), cx + 18, kpiY + 84);

        ctx.font = `500 14px ${fontSans}`;
        ctx.fillStyle = '#94a3b8';
        ctx.fillText(k.sub, cx + 18, kpiY + 110);
      });

      // Single full-width vertical table
      drawExportTablePanel(ctx, {
        x: padX,
        y: tblY,
        w: usableW,
        theadH,
        rowH,
        rows,
        startRank: 1,
        totalSlots: rows.length,
        shiftFilter: state.shift,
        fontSans,
        fontMono,
        compactCols: false,
        sortByOutput: Boolean(state.sortByOutput)
      });
    }

    // Footer Strip
    const footBaseY = tblY + actualTableH + 32;
    const legends = [
      { bg: 'rgba(34, 197, 94, 0.28)', border: '#16a34a', label: 'Hijau ≥91%' },
      { bg: 'rgba(249, 115, 22, 0.28)', border: '#ea580c', label: 'Orange 71–90%' },
      { bg: 'rgba(239, 68, 68, 0.28)', border: '#dc2626', label: 'Merah ≤70%' }
    ];
    let lx = padX;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.font = `600 16px ${fontSans}`;
    legends.forEach(lg => {
      drawRoundedRectPath(ctx, lx, footBaseY - 9, 18, 18, 5);
      ctx.fillStyle = lg.bg;
      ctx.fill();
      ctx.strokeStyle = lg.border;
      ctx.lineWidth = 1.5;
      ctx.stroke();
      ctx.fillStyle = '#475569';
      ctx.fillText(lg.label, lx + 25, footBaseY);
      lx += ctx.measureText(lg.label).width + 50;
    });

    ctx.textAlign = 'right';
    ctx.font = `600 16px ${fontSans}`;
    ctx.fillStyle = '#64748b';
    const monthName = C.MONTH_LABELS[(m || 1) - 1] || '';
    ctx.fillText(`Hadir Bln: ${monthName} ${y || ''}`, canvasW - padX, footBaseY);

    const now = new Date();
    const genStr = `Dicetak ${C.pad2(now.getDate())}/${C.pad2(now.getMonth() + 1)}/${now.getFullYear()} ${C.pad2(now.getHours())}:${C.pad2(now.getMinutes())}`;
    ctx.textAlign = 'left';
    ctx.font = `500 14px ${fontSans}`;
    ctx.fillStyle = '#94a3b8';
    ctx.fillText(`Production Monitoring System  •  Line ${ACTIVE_LINE}`, padX, footBaseY + 34);
    ctx.textAlign = 'right';
    ctx.fillText(genStr, canvasW - padX, footBaseY + 34);
  }

  async function ensureMonthDataForExport(y, m) {
    const mk = getMonthKey(y, m);
    const tasks = [];
    if (y !== currentYear || m !== currentMonth) {
      if (!exportImgLoadedMonths.has(mk)) {
        exportImgLoadedMonths.add(mk);
        tasks.push(fetchAchievementsFromGoogleSheets(y, m, true, false).catch(() => null));
      }
    }
    if (!IS_WIRE_COLLECT && !syncedAttMonths.has(mk)) {
      tasks.push(syncGatekeeperAttendanceMonth(y, m).catch(() => null));
    }
    if (tasks.length > 0) {
      await Promise.all(tasks);
    }
  }

  async function refreshExportImgPreview() {
    const dateInput = document.getElementById('exportImgDate');
    const shiftInput = document.getElementById('exportImgShift');
    const layoutInput = document.getElementById('exportImgLayout');
    const onlyChk = document.getElementById('exportImgOnlyWithOutput');
    const sortChk = document.getElementById('exportImgSortByOutput');
    const canvas = document.getElementById('exportImgPreviewCanvas');
    const hintEl = document.getElementById('exportImgStatusHint');
    if (!dateInput || !shiftInput || !canvas) return;

    const dateStr = dateInput.value || findBestDefaultExportDate();
    if (!dateInput.value) dateInput.value = dateStr;
    const [y, m, d] = dateStr.split('-').map(Number);
    if (!y || !m || !d) return;

    exportImgState.dateStr = dateStr;
    exportImgState.shift = shiftInput.value || 'ALL';
    exportImgState.layoutMode = (layoutInput && layoutInput.value) ? layoutInput.value : 'auto';
    exportImgState.onlyWithOutput = onlyChk ? Boolean(onlyChk.checked) : true;
    exportImgState.sortByOutput = sortChk ? Boolean(sortChk.checked) : false;

    const applyRender = () => {
      const built = buildDailyOutputExportRows(
        y,
        m,
        d,
        exportImgState.shift,
        exportImgState.onlyWithOutput,
        exportImgState.sortByOutput
      );
      exportImgState.rows = built.rows;
      exportImgState.summary = built.summary;

      renderDailyOutputCanvas(canvas, exportImgState);

      if (hintEl) {
        const s = built.summary;
        const orientLabel = exportImgState.resolvedOrientation === 'horizontal'
          ? 'Horizontal 2 Kolom'
          : 'Vertikal 1 Kolom';
        const orderLabel = exportImgState.sortByOutput ? 'Urut Output' : 'Sesuai Absen';
        hintEl.textContent = `${s.totalMp} MP (${s.activeMpCount} ada output) · Output ${formatCompactNumber(s.totalOutput)} · WOS ${formatCompactNumber(s.totalWos)} · DT ${formatCompactNumber(s.totalDowntime)} · ${orderLabel} · ${orientLabel} (${exportImgState.canvasWidth}×${exportImgState.canvasHeight} px)`;
      }
    };

    applyRender();

    const mk = getMonthKey(y, m);
    const needsFetch = (!IS_WIRE_COLLECT && !syncedAttMonths.has(mk)) || ((y !== currentYear || m !== currentMonth) && !exportImgLoadedMonths.has(mk));
    if (needsFetch) {
      if (hintEl) hintEl.textContent = 'Memuat data absensi & output bulan terpilih...';
      await ensureMonthDataForExport(y, m);
      if (exportImgState.dateStr === dateStr) {
        applyRender();
      }
    }
  }

  function openExportImgModal(opts) {
    const modal = document.getElementById('exportImgModal');
    const dateInput = document.getElementById('exportImgDate');
    const shiftInput = document.getElementById('exportImgShift');
    const onlyChk = document.getElementById('exportImgOnlyWithOutput');
    const sortChk = document.getElementById('exportImgSortByOutput');
    if (!modal || !dateInput || !shiftInput) return;

    const cfg = (opts && typeof opts === 'object' && !(opts instanceof Event)) ? opts : {};
    dateInput.value = cfg.dateStr || findBestDefaultExportDate();

    const desiredShift = cfg.shift || currentShift || 'ALL';
    const hasShiftOpt = Array.from(shiftInput.options).some(o => o.value === desiredShift);
    shiftInput.value = hasShiftOpt ? desiredShift : 'ALL';

    if (onlyChk) onlyChk.checked = true;
    if (sortChk) sortChk.checked = false;

    modal.classList.remove('hidden');
    refreshExportImgPreview();
  }

  function closeExportImgModal() {
    const modal = document.getElementById('exportImgModal');
    if (modal) modal.classList.add('hidden');
  }

  function buildExportImgFileName() {
    const cleanLine = ACTIVE_LINE.replace(/\s+/g, '_');
    const cleanShift = (exportImgState.shift || 'ALL').replace(/\s+/g, '_');
    const dateTag = (exportImgState.dateStr || '').replace(/-/g, '');
    return `Output_${cleanLine}_${cleanShift}_${dateTag}.png`;
  }

  function canvasToPngBlob(canvas) {
    return new Promise((resolve, reject) => {
      canvas.toBlob((blob) => {
        if (blob) resolve(blob);
        else reject(new Error('Gagal membuat file gambar PNG.'));
      }, 'image/png', 1.0);
    });
  }

  async function downloadExportImgPng() {
    const canvas = document.getElementById('exportImgPreviewCanvas');
    if (!canvas) return;
    try {
      renderDailyOutputCanvas(canvas, exportImgState);
      const blob = await canvasToPngBlob(canvas);
      C.downloadBlob(blob, buildExportImgFileName());
      C.showToast('Gambar output harian berhasil diunduh.');
    } catch (err) {
      C.showToast((err && err.message) || 'Gagal mengunduh gambar.');
    }
  }

  async function copyExportImgToClipboard() {
    const canvas = document.getElementById('exportImgPreviewCanvas');
    if (!canvas) return;
    try {
      renderDailyOutputCanvas(canvas, exportImgState);
      const blob = await canvasToPngBlob(canvas);
      if (navigator.clipboard && typeof window.ClipboardItem === 'function') {
        await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
        C.showToast('Gambar disalin ke clipboard — siap ditempel (Ctrl+V).');
      } else {
        C.downloadBlob(blob, buildExportImgFileName());
        C.showToast('Clipboard gambar tidak didukung browser ini — file PNG otomatis diunduh.');
      }
    } catch (_err) {
      C.showToast('Gagal menyalin gambar ke clipboard. Gunakan tombol Unduh PNG.');
    }
  }

  /* ================= EVENTS & BOOTSTRAP ================= */
  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.querySelectorAll('#metricSegmented .seg-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        currentMetric = btn.dataset.metric;
        document.querySelectorAll('#metricSegmented .seg-btn').forEach(b => b.classList.toggle('active', b === btn));
        renderTable();
      });
    });

    document.getElementById('shiftFilter').addEventListener('change', (e) => {
      currentShift = e.target.value;
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
    });
    document.getElementById('searchInput').addEventListener('input', renderTable);

    // Month Picker
    document.getElementById('monthPickerBtn').addEventListener('click', (e) => {
      e.stopPropagation();
      const pop = document.getElementById('monthPickerPopover');
      if (pop.classList.contains('hidden')) {
        pickerYear = currentYear;
        renderMonthPickerGrid();
        pop.classList.remove('hidden');
      } else {
        pop.classList.add('hidden');
      }
    });
    document.getElementById('btnPrevYear').addEventListener('click', (e) => { e.stopPropagation(); pickerYear--; renderMonthPickerGrid(); });
    document.getElementById('btnNextYear').addEventListener('click', (e) => { e.stopPropagation(); pickerYear++; renderMonthPickerGrid(); });
    document.addEventListener('click', (e) => {
      const wrap = document.getElementById('monthPickerWrapper');
      if (wrap && !wrap.contains(e.target)) document.getElementById('monthPickerPopover').classList.add('hidden');
    });

    // Floating Today
    document.getElementById('gridScrollContainer').addEventListener('scroll', refreshTodayBtn);
    window.addEventListener('resize', refreshTodayBtn);
    document.getElementById('floatingTodayBtn').addEventListener('click', jumpToToday);

    // Toolbar actions
    const btnOpenMpMgmt = document.getElementById('btnOpenMpMgmt');
    const btnOpenBulkEdit = document.getElementById('btnOpenBulkEdit');
    const btnOpenInputChoice = document.getElementById('btnOpenInputChoice');
    const btnForceRefreshLine = document.getElementById('btnForceRefreshLine');
    if (btnForceRefreshLine) {
      btnForceRefreshLine.addEventListener('click', forceRefreshDirectFromGsheets);
    }
    const btnOpenExportImg = document.getElementById('btnOpenExportImg');
    if (btnOpenExportImg) btnOpenExportImg.addEventListener('click', () => openExportImgModal());
    const btnExportCsv = document.getElementById('btnExportCsv');
    if (btnExportCsv) btnExportCsv.addEventListener('click', exportGridCsv);

    // Export Vertical Image Modal events
    const btnCloseExportImg = document.getElementById('btnCloseExportImg');
    const exportImgModalEl = document.getElementById('exportImgModal');
    const exportImgDateEl = document.getElementById('exportImgDate');
    const exportImgShiftEl = document.getElementById('exportImgShift');
    const exportImgLayoutEl = document.getElementById('exportImgLayout');
    const exportImgOnlyEl = document.getElementById('exportImgOnlyWithOutput');
    const exportImgSortEl = document.getElementById('exportImgSortByOutput');
    const btnDlImg = document.getElementById('btnDownloadExportImg');
    const btnCopyImg = document.getElementById('btnCopyExportImg');

    if (btnCloseExportImg) btnCloseExportImg.addEventListener('click', closeExportImgModal);
    if (exportImgModalEl) {
      exportImgModalEl.addEventListener('click', (e) => {
        if (e.target === exportImgModalEl) closeExportImgModal();
      });
    }
    if (exportImgDateEl) exportImgDateEl.addEventListener('change', refreshExportImgPreview);
    if (exportImgShiftEl) exportImgShiftEl.addEventListener('change', refreshExportImgPreview);
    if (exportImgLayoutEl) exportImgLayoutEl.addEventListener('change', refreshExportImgPreview);
    if (exportImgOnlyEl) exportImgOnlyEl.addEventListener('change', refreshExportImgPreview);
    if (exportImgSortEl) exportImgSortEl.addEventListener('change', refreshExportImgPreview);
    if (btnDlImg) btnDlImg.addEventListener('click', downloadExportImgPng);
    if (btnCopyImg) btnCopyImg.addEventListener('click', copyExportImgToClipboard);

    if (!IS_LEADER) {
      if (btnOpenMpMgmt) btnOpenMpMgmt.addEventListener('click', openMpManagementModal);
      if (btnOpenBulkEdit) btnOpenBulkEdit.addEventListener('click', openBulkEditModal);
      if (btnOpenInputChoice) btnOpenInputChoice.addEventListener('click', openModeChoiceModal);
    }

    // Target Proses tab & modals
    document.getElementById('subTabTargetMain').addEventListener('click', () => switchTargetSubTab('main'));
    document.getElementById('subTabTargetMatrix').addEventListener('click', () => switchTargetSubTab('matrix'));
    const btnOpenTargetEdit = document.getElementById('btnOpenTargetEditModal');
    const btnOpenMatrixEdit = document.getElementById('btnOpenMatrixEditModal');
    if (!IS_LEADER) {
      if (btnOpenTargetEdit) btnOpenTargetEdit.addEventListener('click', openEditTargetModal);
      if (btnOpenMatrixEdit) btnOpenMatrixEdit.addEventListener('click', openEditMatrixModal);
    }
    document.getElementById('btnCloseEditTarget').addEventListener('click', () => document.getElementById('editTargetModal').classList.add('hidden'));
    document.getElementById('btnCloseEditMatrix').addEventListener('click', () => document.getElementById('editMatrixModal').classList.add('hidden'));
    document.getElementById('btnAddCustomSection').addEventListener('click', () => {
      const inp = document.getElementById('newSectionNameInput');
      const name = (inp.value || '').trim();
      if (!name) return;
      if (!targetConfig.main[name]) targetConfig.main[name] = { output: 0, wos: 0 };
      inp.value = '';
      renderEditTargetTable();
    });
    document.getElementById('btnSaveTargetMain').addEventListener('click', saveEditTargetMain);
    document.getElementById('btnSaveTargetMatrix').addEventListener('click', saveEditTargetMatrix);

    // Mode choice
    document.getElementById('btnCloseModeChoice').addEventListener('click', closeModeChoiceModal);
    document.getElementById('btnChooseHkw').addEventListener('click', () => openAchievementInputModal('HKW'));
    document.getElementById('btnChooseCc').addEventListener('click', () => openCcSelectModal(false));

    // CC Select modal
    document.getElementById('btnCloseCcSelect').addEventListener('click', closeCcSelectModal);
    document.getElementById('ccDateInput').addEventListener('change', (e) => {
      ccSelectedNiks = loadCcSelection(e.target.value);
      renderCcChecklist();
    });
    document.getElementById('ccTabLine').addEventListener('click', () => {
      ccSourceTab = 'line';
      document.getElementById('ccTabLine').classList.add('active');
      document.getElementById('ccTabDb').classList.remove('active');
      renderCcChecklist();
    });
    document.getElementById('ccTabDb').addEventListener('click', () => {
      ccSourceTab = 'db';
      document.getElementById('ccTabDb').classList.add('active');
      document.getElementById('ccTabLine').classList.remove('active');
      renderCcChecklist();
    });
    document.getElementById('ccShiftFilter').addEventListener('change', renderCcChecklist);
    document.getElementById('ccSectionFilter').addEventListener('change', renderCcChecklist);
    document.getElementById('ccSearchInput').addEventListener('input', renderCcChecklist);

    document.getElementById('ccSelectAllCheckbox').addEventListener('change', (e) => {
      getFilteredCcPool().forEach(mp => {
        if (e.target.checked) ccSelectedNiks.add(mp.nik);
        else ccSelectedNiks.delete(mp.nik);
      });
      saveCcSelection(document.getElementById('ccDateInput').value);
      renderCcChecklist();
    });

    document.getElementById('ccListContainer').addEventListener('change', (e) => {
      if (!e.target.classList.contains('cc-mp-chk')) return;
      const nik = e.target.dataset.nik;
      if (e.target.checked) ccSelectedNiks.add(nik);
      else ccSelectedNiks.delete(nik);
      saveCcSelection(document.getElementById('ccDateInput').value);
      renderCcChecklist();
    });

    document.getElementById('btnConfirmCcSelection').addEventListener('click', () => {
      if (ccSelectedNiks.size === 0) return C.showToast('Pilih minimal 1 peserta CC terlebih dahulu.');
      saveCcSelection(document.getElementById('ccDateInput').value);
      openAchievementInputModal('CC');
    });

    // Input modal
    document.getElementById('btnCloseInputModal').addEventListener('click', closeInputModal);
    document.getElementById('modalDate').addEventListener('change', renderModalMpList);
    document.getElementById('modalShift').addEventListener('change', renderModalMpList);
    document.getElementById('modalSearch').addEventListener('input', filterModalMpList);
    document.getElementById('btnBackToEditCc').addEventListener('click', () => {
      closeInputModal();
      openCcSelectModal(true);
    });
    document.getElementById('btnSaveAchievements').addEventListener('click', saveModalAchievements);

    const inputWrapEl = document.getElementById('modalMpContainer');
    const setDailyAnchor = (inp, shouldFocus) => {
      if (!inp || !inp.classList.contains('excel-input')) return;
      const row = inp.closest('.mp-modal-row');
      const visibleRows = Array.from(inputWrapEl.querySelectorAll('.mp-modal-row'))
        .filter(r => r.style.display !== 'none');
      const vIdx = row ? visibleRows.indexOf(row) : -1;
      activeInputAnchor = {
        rowIdx: vIdx !== -1 ? vIdx : (Number(inp.dataset.row) || 0),
        colIdx: Number(inp.dataset.colIdx) || 0
      };
      inputWrapEl.querySelectorAll('td.is-paste-anchor').forEach(td => td.classList.remove('is-paste-anchor'));
      if (inp.parentElement) inp.parentElement.classList.add('is-paste-anchor');
      if (shouldFocus) inp.focus({ preventScroll: true });
      updateDailyAchAnchorLabel();
    };
    inputWrapEl.addEventListener('focusin', (e) => setDailyAnchor(e.target.closest('.excel-input'), false));
    inputWrapEl.addEventListener('mousedown', (e) => {
      const th = e.target.closest('th[data-paste-col]');
      if (th) {
        e.preventDefault();
        const colIdx = Number(th.dataset.pasteCol) || 0;
        const firstVisible = Array.from(inputWrapEl.querySelectorAll('.mp-modal-row'))
          .find(r => r.style.display !== 'none');
        const targetInp = firstVisible && firstVisible.querySelector(`.excel-input[data-col-idx="${colIdx}"]`);
        if (targetInp) setDailyAnchor(targetInp, true);
        return;
      }
      const td = e.target.closest('td');
      const row = e.target.closest('.mp-modal-row');
      const directInp = e.target.closest('.excel-input');
      const inp = directInp ||
        (td && td.querySelector('.excel-input')) ||
        (row && row.querySelector('.excel-input'));
      if (inp) setDailyAnchor(inp, !directInp);
    });

    // Quick Paste Drawer (Input Achievement)
    const inputPasteDrawer = document.getElementById('inputPasteDrawer');
    const inputPasteTextarea = document.getElementById('inputPasteTextarea');
    const btnToggleInputPaste = document.getElementById('btnToggleInputPaste');
    const btnCloseInputPaste = document.getElementById('btnCloseInputPaste');
    const btnApplyInputPaste = document.getElementById('btnApplyInputPaste');

    if (btnToggleInputPaste && inputPasteDrawer) {
      btnToggleInputPaste.addEventListener('click', async () => {
        let clip = '';
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          try {
            clip = await navigator.clipboard.readText();
          } catch (_err) {
            clip = '';
          }
        }
        if (clip && clip.trim()) {
          applyPasteToDailyModal(clip, 'manual');
          return;
        }
        inputPasteDrawer.classList.toggle('hidden');
        if (!inputPasteDrawer.classList.contains('hidden') && inputPasteTextarea) {
          inputPasteTextarea.focus();
        }
      });
    }
    if (btnCloseInputPaste && inputPasteDrawer) {
      btnCloseInputPaste.addEventListener('click', () => inputPasteDrawer.classList.add('hidden'));
    }
    if (inputPasteTextarea) {
      inputPasteTextarea.addEventListener('paste', (e) => {
        const direct = extractPasteTextFromEvent(e);
        if (direct && direct.trim()) {
          setTimeout(() => {
            if (!inputPasteTextarea.value.trim()) inputPasteTextarea.value = direct;
            applyPasteToDailyModal(direct, 'manual');
          }, 0);
          return;
        }
        setTimeout(() => {
          if (inputPasteTextarea.value.trim()) applyPasteToDailyModal(inputPasteTextarea.value, 'manual');
        }, 20);
      });
    }
    if (btnApplyInputPaste && inputPasteTextarea) {
      btnApplyInputPaste.addEventListener('click', () => {
        applyPasteToDailyModal(inputPasteTextarea.value, 'manual');
      });
    }

    // Quick Paste Drawer (Bulk Edit Achievement)
    const bulkPasteDrawer = document.getElementById('bulkPasteDrawer');
    const bulkPasteTextarea = document.getElementById('bulkPasteTextarea');
    const btnToggleBulkPaste = document.getElementById('btnToggleBulkPaste');
    const btnCloseBulkPaste = document.getElementById('btnCloseBulkPaste');
    const btnApplyBulkPaste = document.getElementById('btnApplyBulkPaste');

    if (btnToggleBulkPaste && bulkPasteDrawer) {
      btnToggleBulkPaste.addEventListener('click', async () => {
        let clip = '';
        if (navigator.clipboard && typeof navigator.clipboard.readText === 'function') {
          try {
            clip = await navigator.clipboard.readText();
          } catch (_err) {
            clip = '';
          }
        }
        if (clip && clip.trim()) {
          applyPasteToBulkModal(clip, 'manual');
          return;
        }
        bulkPasteDrawer.classList.toggle('hidden');
        if (!bulkPasteDrawer.classList.contains('hidden') && bulkPasteTextarea) {
          bulkPasteTextarea.focus();
        }
      });
    }
    if (btnCloseBulkPaste && bulkPasteDrawer) {
      btnCloseBulkPaste.addEventListener('click', () => bulkPasteDrawer.classList.add('hidden'));
    }
    if (bulkPasteTextarea) {
      bulkPasteTextarea.addEventListener('paste', (e) => {
        const direct = extractPasteTextFromEvent(e);
        if (direct && direct.trim()) {
          setTimeout(() => {
            if (!bulkPasteTextarea.value.trim()) bulkPasteTextarea.value = direct;
            applyPasteToBulkModal(direct, 'manual');
          }, 0);
          return;
        }
        setTimeout(() => {
          if (bulkPasteTextarea.value.trim()) applyPasteToBulkModal(bulkPasteTextarea.value, 'manual');
        }, 20);
      });
    }
    if (btnApplyBulkPaste && bulkPasteTextarea) {
      btnApplyBulkPaste.addEventListener('click', () => {
        applyPasteToBulkModal(bulkPasteTextarea.value, 'manual');
      });
    }

    // Direct Ctrl+V paste handler in capture phase so .excel-input <input type="number"> and locked cells never swallow multi-cell Excel pastes
    document.addEventListener('paste', (e) => {
      const bulkModal = document.getElementById('bulkEditModal');
      const inModal = document.getElementById('inputModal');
      const targetEl = (e.target && e.target.nodeType === 1) ? e.target : document.activeElement;
      const activeEl = document.activeElement;
      const isTableCell =
        (targetEl && targetEl.classList && (targetEl.classList.contains('excel-input') || targetEl.classList.contains('bulk-locked-cell'))) ||
        (activeEl && activeEl.classList && (activeEl.classList.contains('excel-input') || activeEl.classList.contains('bulk-locked-cell')));
      const checkEl = targetEl || activeEl;
      const isNonTableTextControl = !isTableCell && checkEl && (
        checkEl.tagName === 'TEXTAREA' ||
        (checkEl.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((checkEl.type || '').toLowerCase()))
      );

      if (bulkModal && !bulkModal.classList.contains('hidden')) {
        if (isNonTableTextControl) return;
        const focusedCell =
          (targetEl && targetEl.closest && targetEl.closest('.bulk-ach-inp, .bulk-locked-cell')) ||
          (activeEl && activeEl.closest && activeEl.closest('.bulk-ach-inp, .bulk-locked-cell'));
        if (focusedCell && focusedCell.dataset.row !== undefined && focusedCell.dataset.slot !== undefined) {
          activeBulkAnchor = {
            rowIdx: Number(focusedCell.dataset.row) || 0,
            slotIdx: Number(focusedCell.dataset.slot) || 0
          };
          updateBulkAchAnchorLabel();
        }
        const text = extractPasteTextFromEvent(e);
        if (!text || !text.trim()) return;
        e.preventDefault();
        e.stopPropagation();
        applyPasteToBulkModal(text, 'shortcut');
        return;
      }

      if (inModal && !inModal.classList.contains('hidden')) {
        if (isNonTableTextControl) return;
        const focusedInp =
          (targetEl && targetEl.closest && targetEl.closest('#modalMpContainer .excel-input')) ||
          (activeEl && activeEl.closest && activeEl.closest('#modalMpContainer .excel-input'));
        if (focusedInp) {
          setDailyAnchor(focusedInp, false);
        }
        const text = extractPasteTextFromEvent(e);
        if (!text || !text.trim()) return;
        e.preventDefault();
        e.stopPropagation();
        applyPasteToDailyModal(text, 'shortcut');
      }
    }, true);

    // Input bypass toggle & Bulk edit
    const inputBypassChk = document.getElementById('inputBypassGatekeeper');
    if (inputBypassChk) {
      inputBypassChk.addEventListener('change', (e) => {
        bypassInputGatekeeper = Boolean(e.target.checked);
        renderModalMpList();
      });
    }
    const bulkBypassChk = document.getElementById('bulkBypassGatekeeper');
    if (bulkBypassChk) {
      bulkBypassChk.addEventListener('change', (e) => {
        bypassBulkGatekeeper = Boolean(e.target.checked);
        renderBulkEditTable();
      });
    }
    document.getElementById('btnCloseBulkEdit').addEventListener('click', closeBulkEditModal);
    ['bulkStartDate', 'bulkEndDate', 'bulkMetricFilter', 'bulkShiftFilter', 'bulkSectionFilter'].forEach(id => {
      document.getElementById(id).addEventListener('change', renderBulkEditTable);
    });
    document.getElementById('bulkSearch').addEventListener('input', renderBulkEditTable);

    const bulkWrapEl = document.getElementById('bulkEditTableWrap');
    const setBulkAnchor = (el, shouldFocus) => {
      if (!el) return;
      const isInp = el.classList.contains('bulk-ach-inp');
      const isLocked = el.classList.contains('bulk-locked-cell');
      if (!isInp && !isLocked) return;
      activeBulkAnchor = {
        rowIdx: Number(el.dataset.row) || 0,
        slotIdx: Number(el.dataset.slot) || 0
      };
      bulkWrapEl.querySelectorAll('td.is-paste-anchor').forEach(td => td.classList.remove('is-paste-anchor'));
      const anchorTd = isInp ? el.parentElement : el;
      if (anchorTd) anchorTd.classList.add('is-paste-anchor');
      if (shouldFocus) el.focus({ preventScroll: true });
      updateBulkAchAnchorLabel();
    };
    bulkWrapEl.addEventListener('focusin', (e) => {
      const target = e.target.closest('.bulk-ach-inp, .bulk-locked-cell');
      if (target) setBulkAnchor(target, false);
    });
    bulkWrapEl.addEventListener('mousedown', (e) => {
      const th = e.target.closest('th[data-paste-col]');
      if (th) {
        e.preventDefault();
        const slotIdx = Number(th.dataset.pasteCol) || 0;
        const firstCell = bulkWrapEl.querySelector(`.bulk-ach-inp[data-row="0"][data-slot="${slotIdx}"]`) ||
          bulkWrapEl.querySelector(`.bulk-locked-cell[data-row="0"][data-slot="${slotIdx}"]`) ||
          Array.from(bulkWrapEl.querySelectorAll('.bulk-locked-cell[data-row="0"]')).find(td => {
            const s = Number(td.dataset.slot) || 0;
            return slotIdx >= s && slotIdx < s + Math.max(1, currentBulkMetrics.length);
          });
        if (firstCell) {
          setBulkAnchor(firstCell, true);
          if (firstCell.classList.contains('bulk-locked-cell')) {
            activeBulkAnchor = { rowIdx: 0, slotIdx };
            updateBulkAchAnchorLabel();
          }
        }
        return;
      }
      const lockedTd = e.target.closest('.bulk-locked-cell');
      if (lockedTd) {
        setBulkAnchor(lockedTd, true);
        return;
      }
      const td = e.target.closest('td');
      const tr = e.target.closest('tr');
      const directInp = e.target.closest('.bulk-ach-inp');
      const target = directInp ||
        (td && td.querySelector('.bulk-ach-inp')) ||
        (tr && tr.querySelector('.bulk-ach-inp, .bulk-locked-cell'));
      if (target) setBulkAnchor(target, !directInp);
    });

    document.getElementById('btnSaveBulkEdit').addEventListener('click', saveBulkEdit);

    // Dossier tab
    ['dossierStartDate', 'dossierEndDate', 'dossierShiftFilter', 'dossierSectionFilter'].forEach(id => {
      document.getElementById(id).addEventListener('change', renderDossierTable);
    });
    document.getElementById('dossierSearch').addEventListener('input', renderDossierTable);
    document.getElementById('btnExportDossierExcel').addEventListener('click', () => {
      const s = document.getElementById('dossierStartDate').value;
      const e = document.getElementById('dossierEndDate').value;
      C.exportHtmlTableToExcel(
        `DOSSIER REKAPITULASI ACHIEVEMENTS - LINE ${ACTIVE_LINE} (${s} s/d ${e})`,
        document.getElementById('dossierTable').outerHTML,
        `Dossier_Achievement_${ACTIVE_LINE}_${s}_sd_${e}.xls`
      );
    });

    document.getElementById('dossierTableBody').addEventListener('dblclick', (e) => {
      const row = e.target.closest('.dossier-mp-row');
      if (row) openIndividualDossierModal(row.dataset.nik);
    });

    // Individual Dossier modal
    document.getElementById('btnCloseMpDossier').addEventListener('click', closeIndividualDossierModal);
    document.getElementById('mpDossierPreset').addEventListener('change', (e) => applyMpDossierPreset(e.target.value));
    document.getElementById('mpDossierStart').addEventListener('change', () => {
      document.getElementById('mpDossierPreset').value = 'custom';
      renderIndividualDossierContent();
    });
    document.getElementById('mpDossierEnd').addEventListener('change', () => {
      document.getElementById('mpDossierPreset').value = 'custom';
      renderIndividualDossierContent();
    });
    document.getElementById('btnExportIndividualExcel').addEventListener('click', exportIndividualMpExcel);

    // MP Management
    document.getElementById('btnCloseMpMgmt').addEventListener('click', closeMpManagementModal);
    document.getElementById('mpTabCurrentBtn').addEventListener('click', () => switchMpSubTab('current'));
    document.getElementById('mpTabGdocsBtn').addEventListener('click', () => switchMpSubTab('gdocs'));
    document.getElementById('mpTabNikBtn').addEventListener('click', () => switchMpSubTab('nik'));
    document.getElementById('currentMpSearch').addEventListener('input', renderMpManagementList);
    document.getElementById('currentMpShiftFilter').addEventListener('change', renderMpManagementList);
    document.getElementById('gdocsMpSearch').addEventListener('input', renderGdocsPoolList);

    document.getElementById('currentMpContainer').addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-del-mp');
      if (!btn) return;
      pendingDeleteNik = btn.dataset.nik;
      document.getElementById('deleteTargetName').textContent = btn.dataset.name;
      document.getElementById('deleteConfirmBanner').classList.remove('hidden');
    });
    async function executeRemoveFromLine() {
      if (!pendingDeleteNik) return;
      const targetNik = pendingDeleteNik;
      const targetNorm = C.normalizeNikKey(targetNik);
      const mpObj = findMpByNik(lineManpowerList, targetNik) || findMpByNik(masterManpowerPool, targetNik);
      const isTarget = (m) => m && (m.nik === targetNik || (targetNorm && C.normalizeNikKey(m.nik) === targetNorm));
      const mpName = (mpObj && mpObj.name) || targetNik;

      // 1. Immediately exclude locally + persist to Supabase & update both Absensi + Achievements rosters
      C.excludeMpFromModule(ACTIVE_LINE, 'both', mpObj || targetNik);
      const curAbs = C.loadLineRoster(ACTIVE_LINE);
      const updatedAbs = curAbs.filter(m => !isTarget(m));
      C.saveLineRoster(ACTIVE_LINE, updatedAbs);

      lineManpowerList = lineManpowerList.filter(m => !isTarget(m));
      C.saveAchievementLineRoster(ACTIVE_LINE, lineManpowerList);

      notifyParent({
        type: 'rosterUpdated',
        sourceModule: 'ach',
        scope: 'both',
        excludedNik: targetNik,
        line: ACTIVE_LINE,
        lineRoster: updatedAbs,
        achRoster: lineManpowerList,
        masterPool: masterManpowerPool
      });

      // 2. Refresh UI immediately before awaiting background cloud notifications
      cancelDeleteMp();
      populateSectionDropdowns();
      renderMpManagementList();
      renderGdocsPoolList();
      renderTable();
      renderTargetViews();

      const otherLines = typeof C.findOtherActiveLinesForMp === 'function'
        ? C.findOtherActiveLinesForMp(mpObj || targetNik, ACTIVE_LINE)
        : [];

      if (otherLines.length === 0 && typeof C.reportOrphanedMpAlert === 'function') {
        await C.reportOrphanedMpAlert({
          nik: targetNik,
          mpId: mpObj && mpObj.mpId,
          name: mpName,
          removedFromLine: ACTIVE_LINE,
          section: (mpObj && mpObj.section) || '-',
          shift: (mpObj && mpObj.shift) || 'Shift A'
        });
        C.showToast(`${mpName} dikeluarkan dari Line ${ACTIVE_LINE} (Absensi & Achievements). Pemberitahuan dikirim ke Distribusi MP karena MP belum memiliki line lain.`);
      } else {
        C.showToast(`${mpName} dikeluarkan dari Line ${ACTIVE_LINE} (Absensi & Achievements).`);
      }
    }

    async function executeMakeIndirect() {
      if (!pendingDeleteNik) return;
      const targetNik = pendingDeleteNik;
      const mpObj = findMpByNik(lineManpowerList, targetNik) || findMpByNik(masterManpowerPool, targetNik);
      const mpName = (mpObj && mpObj.name) || targetNik;

      const res = typeof C.setMpIndirectAcrossSystem === 'function'
        ? await C.setMpIndirectAcrossSystem(mpObj || targetNik, ACTIVE_LINE)
        : null;

      masterManpowerPool = (res && res.masterPool) || C.getMasterPool();
      const updatedAbs = (res && res.lineRoster) || C.loadLineRoster(ACTIVE_LINE);
      lineManpowerList = (res && res.achRoster) || C.loadAchievementLineRoster(ACTIVE_LINE);

      notifyParent({
        type: 'rosterUpdated',
        sourceModule: 'ach',
        scope: 'both',
        excludedNik: targetNik,
        madeIndirectNik: targetNik,
        line: ACTIVE_LINE,
        lineRoster: updatedAbs,
        achRoster: lineManpowerList,
        masterPool: masterManpowerPool
      });

      C.showToast(`${mpName} dijadikan INDIRECT (dikeluarkan dari Achievements saja, tetap di Absensi & tersinkron ke Supabase + GSheets).`);
      cancelDeleteMp();
      populateSectionDropdowns();
      renderMpManagementList();
      renderTable();
      renderTargetViews();
    }

    document.getElementById('btnCancelDeleteMp').addEventListener('click', cancelDeleteMp);
    document.getElementById('btnExecMakeIndirect').addEventListener('click', () => { void executeMakeIndirect(); });
    document.getElementById('btnExecRemoveFromLine').addEventListener('click', () => { void executeRemoveFromLine(); });

    document.getElementById('gdocsMpContainer').addEventListener('click', (e) => {
      const btn = e.target.closest('.btn-add-mp');
      if (!btn) return;
      const nik = btn.dataset.nik;
      const mp = findMpByNik(masterManpowerPool, nik);
      if (!mp) return;
      C.unexcludeMpFromModule(ACTIVE_LINE, 'ach', mp);
      if (typeof C.resolveOrphanMpAlert === 'function') {
        void C.resolveOrphanMpAlert(mp.nik, ACTIVE_LINE);
      }
      const selShift = document.getElementById(`addShift_${nik}`)?.value || mp.shift;
      lineManpowerList.push({ ...mp, shift: selShift });
      lineManpowerList.sort((a, b) => a.shift.localeCompare(b.shift) || a.name.localeCompare(b.name));
      C.saveAchievementLineRoster(ACTIVE_LINE, lineManpowerList);
      notifyParent({
        type: 'rosterUpdated',
        sourceModule: 'ach',
        scope: 'ach',
        addedNik: mp.nik,
        line: ACTIVE_LINE,
        achRoster: lineManpowerList,
        masterPool: masterManpowerPool
      });
      populateSectionDropdowns();
      renderGdocsPoolList();
      renderTable();
      renderTargetViews();
    });

    document.getElementById('btnSaveManualNik').addEventListener('click', () => {
      const oldNik = (document.getElementById('manualOldNik').value || '').trim();
      const newNik = document.getElementById('manualNewNik').value;
      const dt = document.getElementById('manualNikDate').value;
      const mp = lineManpowerList.find(m => m.nik === newNik);
      if (!oldNik || !newNik) return C.showToast('Isi NIK lama dan pilih NIK baru.');
      C.registerManualNikChange(oldNik, newNik, dt, mp ? mp.name : '');
      document.getElementById('manualOldNik').value = '';
      renderNikHistoryTab();
      renderTable();
      C.showToast(`NIK ${oldNik} berhasil ditautkan ke ${newNik}.`);
    });

    document.getElementById('btnCloseQuickAtt').addEventListener('click', () => {
      document.getElementById('quickAttGateModal').classList.add('hidden');
    });
    document.getElementById('quickAttAllHadir').addEventListener('change', (e) => {
      if (e.target.checked) {
        document.querySelectorAll('#quickAttTableWrap .quick-att-sel').forEach(sel => { sel.value = 'H'; });
      }
    });
    document.getElementById('btnSaveQuickAtt').addEventListener('click', saveQuickAttendanceGate);

    bindTableHoverPopovers();

    let messageRenderTimer = null;
    let pendingMsgFlags = { sections: false, targets: false, today: false, mpModal: false, reloadRoster: false, toastSilent: true };

    function scheduleMessageRender(opts) {
      if (opts) {
        if (opts.sections) pendingMsgFlags.sections = true;
        if (opts.targets) pendingMsgFlags.targets = true;
        if (opts.today) pendingMsgFlags.today = true;
        if (opts.mpModal) pendingMsgFlags.mpModal = true;
        if (opts.reloadRoster) pendingMsgFlags.reloadRoster = true;
        if (opts.toastSilent === false) pendingMsgFlags.toastSilent = false;
      }
      if (messageRenderTimer) clearTimeout(messageRenderTimer);
      messageRenderTimer = setTimeout(() => {
        messageRenderTimer = null;
        const flags = pendingMsgFlags;
        pendingMsgFlags = { sections: false, targets: false, today: false, mpModal: false, reloadRoster: false, toastSilent: true };
        if (flags.reloadRoster) {
          reloadFromUnifiedStorage(flags.toastSilent);
          return;
        }
        if (flags.sections) populateSectionDropdowns();
        renderTable();
        if (flags.targets) renderTargetViews();
        if (flags.today) refreshTodayBtn();
        if (activeView === 'charts') renderDashboardCharts();
        if (activeView === 'dossier') renderDossierTable();
        const bulkModal = document.getElementById('bulkEditModal');
        if (bulkModal && !bulkModal.classList.contains('hidden')) renderBulkEditTable();
        const inputModal = document.getElementById('inputModal');
        if (inputModal && !inputModal.classList.contains('hidden')) renderModalMpList();
        if (flags.mpModal) {
          const mpModal = document.getElementById('mpManagementModal');
          if (mpModal && !mpModal.classList.contains('hidden')) {
            renderMpManagementList();
            renderGdocsPoolList();
            renderNikHistoryTab();
          }
        }
      }, 150);
    }

    window.addEventListener('message', (e) => {
      if (e.origin && window.location.origin && window.location.origin !== 'null' && e.origin !== window.location.origin) {
        return;
      }
      const msg = e && e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'setView' && msg.view) {
        switchView(msg.view);
      } else if (msg.type === 'openMpMgmt' && !IS_LEADER) {
        openMpManagementModal();
      } else if (msg.type === 'openBulkEdit' && !IS_LEADER) {
        openBulkEditModal();
      } else if (msg.type === 'exportExcel') {
        exportGridCsv();
      } else if (msg.type === 'onTabActivated' || msg.type === 'refreshAttendanceGate') {
        if (msg.type === 'refreshAttendanceGate') {
          if (Array.isArray(msg.months)) {
            msg.months.forEach(item => {
              if (item && item.year && item.month && item.attendanceStore) {
                C.saveMonthStore('attendance', ACTIVE_LINE, item.year, item.month, item.attendanceStore);
                syncedAttMonths.add(getMonthKey(item.year, item.month));
              }
            });
          } else if (msg.year && msg.month && msg.attendanceStore) {
            C.saveMonthStore('attendance', ACTIVE_LINE, msg.year, msg.month, msg.attendanceStore);
            syncedAttMonths.add(getMonthKey(msg.year, msg.month));
          }
          if (msg.year && msg.month && msg.attendanceMeta) {
            C.saveMonthStore('attendance_meta', ACTIVE_LINE, msg.year, msg.month, msg.attendanceMeta);
          }
          if (msg.ccKey && Array.isArray(msg.ccSelected)) {
            C.safeSetItem(msg.ccKey, JSON.stringify(msg.ccSelected));
          }
        }
        if (msg.playEntrance) pendingGridEntrance = true;
        scheduleMessageRender({ today: true });
      } else if (msg.type === 'cloudDataUpdated') {
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
          masterManpowerPool = C.getMasterPool();
        }
        if (Array.isArray(msg.achRoster)) {
          C.saveAchievementLineRoster(ACTIVE_LINE, msg.achRoster);
          lineManpowerList = C.loadAchievementLineRoster(ACTIVE_LINE);
        } else if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          initDefaultLineManpower([]);
        }
        if (msg.year && msg.month && msg.attendanceStore) {
          C.saveMonthStore('attendance', ACTIVE_LINE, msg.year, msg.month, msg.attendanceStore);
          syncedAttMonths.add(getMonthKey(msg.year, msg.month));
        }
        if (msg.year && msg.month && msg.achievementStore) {
          C.saveMonthStore(STORE_PREFIX, ACTIVE_LINE, msg.year, msg.month, msg.achievementStore);
          delete monthDataCache[getMonthKey(msg.year, msg.month)];
        }
        if (msg.targetConfig) {
          applyCloudTargetConfig(msg.targetConfig, true);
        }
        scheduleMessageRender({ sections: true, targets: true, mpModal: true });
      } else if (msg.type === 'targetConfigUpdated' && msg.targetConfig) {
        applyCloudTargetConfig(msg.targetConfig, true);
      } else if (msg.type === 'forceRefreshedFromCloud') {
        if (messageRenderTimer) { clearTimeout(messageRenderTimer); messageRenderTimer = null; }
        monthDataCache = {};
        syncedAttMonths.clear();
        if (msg.targetConfig) {
          applyCloudTargetConfig(msg.targetConfig, true);
        } else {
          loadTargetConfig();
        }
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
        }
        if (Array.isArray(msg.achRoster)) {
          C.saveAchievementLineRoster(ACTIVE_LINE, msg.achRoster);
        } else if (Array.isArray(msg.lineRoster)) {
          C.saveLineRoster(ACTIVE_LINE, msg.lineRoster);
        }
        if (msg.year && msg.month) {
          if (msg.attendanceStore) {
            C.saveMonthStore('attendance', ACTIVE_LINE, msg.year, msg.month, msg.attendanceStore);
            syncedAttMonths.add(getMonthKey(msg.year, msg.month));
          }
          if (msg.achievementStore) {
            C.saveMonthStore(STORE_PREFIX, ACTIVE_LINE, msg.year, msg.month, msg.achievementStore);
          }
          if (msg.year !== currentYear || msg.month !== currentMonth) {
            currentYear = Number(msg.year);
            currentMonth = Number(msg.month);
            pickerYear = currentYear;
            updateMonthPickerLabel();
            const daysInNew = new Date(currentYear, currentMonth, 0).getDate();
            const ds = document.getElementById('dossierStartDate');
            const de = document.getElementById('dossierEndDate');
            if (ds) ds.value = `${currentYear}-${C.pad2(currentMonth)}-01`;
            if (de) de.value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(daysInNew)}`;
          }
        }
        masterManpowerPool = C.getMasterPool();
        lineManpowerList = C.loadAchievementLineRoster(ACTIVE_LINE);
        populateSectionDropdowns();
        pendingGridEntrance = true;
        renderTable();
        renderTargetViews();
        if (activeView === 'charts') renderDashboardCharts();
        if (activeView === 'dossier') renderDossierTable();
        const bulkModal = document.getElementById('bulkEditModal');
        if (bulkModal && !bulkModal.classList.contains('hidden')) renderBulkEditTable();
        const inputModal = document.getElementById('inputModal');
        if (inputModal && !inputModal.classList.contains('hidden')) renderModalMpList();
      } else if (msg.type === 'refreshRoster') {
        const appliesToAch = !msg.scope || msg.scope === 'ach' || msg.scope === 'both';
        if (msg.excludedNik && appliesToAch) {
          C.excludeMpFromModule(ACTIVE_LINE, 'ach', msg.excludedNik, { localOnly: true });
        }
        if (msg.addedNik && appliesToAch) {
          C.unexcludeMpFromModule(ACTIVE_LINE, 'ach', msg.addedNik, { localOnly: true });
        }
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
        }
        if (appliesToAch) {
          if (Array.isArray(msg.achRoster)) {
            C.saveAchievementLineRoster(ACTIVE_LINE, msg.achRoster);
          } else if (Array.isArray(msg.lineRoster)) {
            C.saveLineRoster(ACTIVE_LINE, msg.lineRoster);
          }
          scheduleMessageRender({ reloadRoster: true, toastSilent: Boolean(msg.silentSync) });
        }
      }
    });
  }

  async function forceRefreshDirectFromGsheets() {
    const btn = document.getElementById('btnForceRefreshLine');
    const labelEl = btn ? btn.querySelector('span') : null;
    const prevText = labelEl ? labelEl.textContent : 'Force Refresh';
    if (btn) {
      if (btn.disabled) return;
      btn.disabled = true;
      btn.classList.add('is-spinning');
      if (labelEl) labelEl.textContent = 'Menarik...';
    }
    try {
      monthDataCache = {};
      syncedAttMonths.clear();
      const res = await C.forceRefreshLineFromGsheets(ACTIVE_LINE, currentYear, currentMonth, { module: 'ach' });
      if (res && res.targetConfig) {
        applyCloudTargetConfig(res.targetConfig, false);
      } else {
        loadTargetConfig();
      }
      masterManpowerPool = C.getMasterPool();
      lineManpowerList = C.loadAchievementLineRoster(ACTIVE_LINE);
      if (res && res.year && res.month && (res.year !== currentYear || res.month !== currentMonth)) {
        currentYear = res.year;
        currentMonth = res.month;
        pickerYear = currentYear;
        updateMonthPickerLabel();
      }
      if (res && res.year && res.month) {
        syncedAttMonths.add(getMonthKey(res.year, res.month));
      }
      populateSectionDropdowns();
      pendingGridEntrance = true;
      renderTable();
      renderTargetViews();
      if (activeView === 'charts') renderDashboardCharts();
      if (activeView === 'dossier') renderDossierTable();
      C.showToast(
        `Force Refresh selesai (${ACTIVE_LINE} · ${C.MONTH_LABELS[(res.month || currentMonth) - 1]} ${res.year || currentYear}): ${res.achEntries} achievement & ${res.absEntries} absensi dari Supabase.`
      );
    } catch (err) {
      C.showToast(
        (err && err.message) || `Gagal Force Refresh Supabase untuk Line ${ACTIVE_LINE}. Periksa koneksi atau config.js.`
      );
    } finally {
      if (btn) {
        btn.disabled = false;
        btn.classList.remove('is-spinning');
        if (labelEl) labelEl.textContent = prevText;
      }
    }
  }

  function reloadFromUnifiedStorage(silent) {
    masterManpowerPool = C.getMasterPool();
    lineManpowerList = C.loadAchievementLineRoster(ACTIVE_LINE);
    monthDataCache = {};
    populateSectionDropdowns();
    renderTable();
    renderTargetViews();
    const mpModal = document.getElementById('mpManagementModal');
    if (mpModal && !mpModal.classList.contains('hidden')) {
      renderMpManagementList();
      renderGdocsPoolList();
    }
    if (activeView === 'charts') renderDashboardCharts();
    if (activeView === 'dossier') renderDossierTable();
    if (!silent) {
      C.showToast(`Line ${ACTIVE_LINE} telah diperbarui realtime sesuai Master MP terbaru (data historis aman).`);
    }
  }

  function init() {
    const cachedActive = C.getActiveGsheetMonth(ACTIVE_LINE);
    if (cachedActive) {
      currentYear = cachedActive.year;
      currentMonth = cachedActive.month;
      pickerYear = currentYear;
    }

    loadTargetConfig();
    buildAppDom();

    const today = new Date();
    const daysInCur = new Date(currentYear, currentMonth, 0).getDate();
    document.getElementById('modalDate').value = C.toISODate(today);
    document.getElementById('dossierStartDate').value = `${currentYear}-${C.pad2(currentMonth)}-01`;
    document.getElementById('dossierEndDate').value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(daysInCur)}`;

    masterManpowerPool = C.getMasterPool();
    lineManpowerList = C.loadAchievementLineRoster(ACTIVE_LINE);
    if (masterManpowerPool.length > 0) {
      initDefaultLineManpower([]);
    }

    populateSectionDropdowns();
    bindEvents();
    notifyParent({ type: 'monthChanged', module: 'ach', year: currentYear, month: currentMonth });
    C.mountSyncBanner(ACTIVE_LINE, reloadFromUnifiedStorage);
    renderTable();
    renderTargetViews();
    if (typeof C.subscribeLineTargetCloud === 'function') {
      C.subscribeLineTargetCloud(ACTIVE_LINE, (res) => {
        if (res && res.targetConfig) {
          applyCloudTargetConfig(res.targetConfig, false);
        }
      });
    }
    syncFromGoogleSheetsMaster(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
