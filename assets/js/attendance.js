(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const CFG = window.APP_CONFIG || {
    line: 'ACCESSORIES',
    scriptUrl: ''
  };

  const ACTIVE_LINE = CFG.line;
  const SCRIPT_URL = (window.MONITORING_CONFIG && window.MONITORING_CONFIG.supabaseUrl) || CFG.scriptUrl || C.DEFAULT_GSHEET_ABS_URL;
  const STORE_PREFIX = 'attendance';
  const URL_PARAMS = new URLSearchParams(window.location.search);
  const APP_MODE = URL_PARAMS.get('mode') === 'leader' ? 'leader' : 'line';
  const IS_LEADER = APP_MODE === 'leader';
  const IS_EMBEDDED = URL_PARAMS.get('embedded') === '1';

  let currentShift = 'ALL';
  let currentYear = new Date().getFullYear();
  let currentMonth = new Date().getMonth() + 1;
  let pickerYear = currentYear;
  let activeView = 'grid';

  let masterManpowerPool = [];
  let lineManpowerList = [];
  let monthDataCache = {};
  let pendingDeleteNik = null;

  let inputModeType = 'HKW';
  let ccSelectedNiks = new Set();
  let ccSourceTab = 'line';
  let activeDossierMp = null;
  let pendingGridEntrance = true;
  let lastRenderedMpCount = 0;
  let gridAnimTimer = null;

  let activeInputPasteRowIdx = 0;
  let activeBulkAnchor = { rowIdx: 0, colIdx: 0 };
  let currentBulkDates = [];
  let currentBulkMps = [];

  const loadedCloudMonths = new Set();
  let syncLoadingDepth = 0;
  let loadingStage = '';
  let loadingProgress = 0;
  let loadingTrickleTimer = null;
  let loadingWatchdogTimer = null;
  let parentSyncToken = false;

  function getMonthKey(y, m) {
    return `${y}_${C.pad2(m)}`;
  }

  function hasMonthRecords(y, m) {
    const map = getMonthData(y, m);
    if (!map || typeof map !== 'object') return false;
    return Object.keys(map).some(nik => map[nik] && Object.keys(map[nik]).length > 0);
  }

  function getLoadingCopy() {
    const period = `${C.MONTH_LABELS[currentMonth - 1]} ${currentYear}`;
    if (loadingStage === 'master' || lineManpowerList.length === 0) {
      return {
        title: `Memuat daftar nama Manpower Line ${ACTIVE_LINE}...`,
        sub: `Menarik data operator & status absensi ${period}`
      };
    }
    if (loadingStage === 'fallback') {
      return {
        title: `Menyelaraskan bulan aktif ${ACTIVE_LINE}...`,
        sub: `Mengecek catatan absensi terbaru (${period})`
      };
    }
    return {
      title: `Memuat data Absensi ${period}...`,
      sub: `${lineManpowerList.length} Manpower Line ${ACTIVE_LINE} · Sinkronisasi cloud`
    };
  }

  function syncLoadingIndicators() {
    const pct = Math.max(8, Math.min(100, Math.round(loadingProgress)));
    const copy = getLoadingCopy();
    const fill = document.getElementById('gridLoadingFill');
    const pctEl = document.getElementById('gridLoadingPct');
    const titleEl = document.getElementById('gridLoadingTitle');
    const subEl = document.getElementById('gridLoadingSub');
    if (fill) fill.style.width = `${pct}%`;
    if (pctEl) pctEl.textContent = `${pct}%`;
    if (titleEl) titleEl.textContent = copy.title;
    if (subEl) subEl.textContent = copy.sub;

    const stripFill = document.getElementById('gridSyncMiniFill');
    const stripPct = document.getElementById('gridSyncPct');
    const stripText = document.getElementById('gridSyncText');
    if (stripFill) stripFill.style.width = `${pct}%`;
    if (stripPct) stripPct.textContent = `${pct}%`;
    if (stripText) stripText.textContent = copy.title;
  }

  function clearLoadingWatchdog() {
    if (loadingWatchdogTimer) {
      clearTimeout(loadingWatchdogTimer);
      loadingWatchdogTimer = null;
    }
  }

  function armLoadingWatchdog() {
    clearLoadingWatchdog();
    loadingWatchdogTimer = setTimeout(() => {
      loadingWatchdogTimer = null;
      if (syncLoadingDepth <= 0) return;
      syncLoadingDepth = 0;
      parentSyncToken = false;
      if (loadingTrickleTimer) {
        clearInterval(loadingTrickleTimer);
        loadingTrickleTimer = null;
      }
      loadingStage = '';
      loadingProgress = 0;
      const syncBtn = document.getElementById('btnForceRefreshLine') || document.getElementById('btnSyncGsheets');
      if (syncBtn) {
        syncBtn.disabled = false;
        syncBtn.classList.remove('is-spinning');
      }
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
      if (activeView === 'dossier') renderDossierTable();
      C.showToast('Koneksi sinkronisasi timeout — klik Refresh untuk mencoba ulang.');
    }, 32000);
  }

  function startLoadingTrickle() {
    if (loadingTrickleTimer) return;
    loadingTrickleTimer = setInterval(() => {
      if (syncLoadingDepth <= 0) {
        clearInterval(loadingTrickleTimer);
        loadingTrickleTimer = null;
        return;
      }
      if (loadingProgress < 92) {
        loadingProgress = Math.min(92, loadingProgress + (loadingProgress < 60 ? 5 : 2));
        syncLoadingIndicators();
      }
    }, 360);
  }

  function beginLoadStage(stage, pct) {
    syncLoadingDepth++;
    loadingStage = stage || 'data';
    loadingProgress = Math.max(loadingProgress || 0, Number(pct || 25));
    startLoadingTrickle();
    armLoadingWatchdog();
    syncLoadingIndicators();
  }

  function setLoadStage(stage, pct) {
    if (stage) loadingStage = stage;
    if (typeof pct === 'number') loadingProgress = Math.max(loadingProgress, pct);
    if (syncLoadingDepth > 0) armLoadingWatchdog();
    syncLoadingIndicators();
  }

  function endLoadStage() {
    syncLoadingDepth = Math.max(0, syncLoadingDepth - 1);
    if (syncLoadingDepth === 0) {
      clearLoadingWatchdog();
      if (loadingTrickleTimer) {
        clearInterval(loadingTrickleTimer);
        loadingTrickleTimer = null;
      }
      loadingProgress = 100;
      syncLoadingIndicators();
      loadingStage = '';
      loadingProgress = 0;
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
      if (activeView === 'dossier') renderDossierTable();
    }
  }

  function buildGridLoadingHtml(daysInMonth) {
    const pct = Math.max(8, Math.min(99, Math.round(loadingProgress)));
    const copy = getLoadingCopy();
    const previewDays = Math.min(12, daysInMonth || 10);
    let thDays = '';
    for (let d = 1; d <= previewDays; d++) {
      thDays += `<th style="width:42px;text-align:center;">${d}</th>`;
    }
    let skelRows = '';
    for (let r = 0; r < 8; r++) {
      let tds = `
        <td style="width:44px;"><span class="grid-skel-bar is-sm" style="width:20px;"></span></td>
        <td style="width:128px;"><span class="grid-skel-bar" style="width:76%;"></span></td>
        <td style="width:204px;"><span class="grid-skel-bar" style="width:${64 + (r % 3) * 11}%;"></span></td>
        <td style="width:124px;"><span class="grid-skel-bar" style="width:70%;"></span></td>`;
      for (let d = 1; d <= previewDays; d++) {
        tds += `<td><span class="grid-skel-bar is-sm" style="width:18px;"></span></td>`;
      }
      skelRows += `<tr>${tds}</tr>`;
    }
    return `
      <div class="grid-loading-card" role="status" aria-live="polite">
        <div class="grid-loading-head">
          <div class="grid-loading-title-wrap">
            <span class="grid-load-spinner is-lg" aria-hidden="true"></span>
            <div>
              <div class="grid-loading-title" id="gridLoadingTitle">${C.escapeHtml(copy.title)}</div>
              <div class="grid-loading-sub" id="gridLoadingSub">${C.escapeHtml(copy.sub)}</div>
            </div>
          </div>
          <span class="grid-loading-pct mono" id="gridLoadingPct">${pct}%</span>
        </div>
        <div class="grid-loading-track">
          <div class="grid-loading-fill" id="gridLoadingFill" style="width:${pct}%;"></div>
        </div>
      </div>
      <div class="grid-skeleton-wrap" aria-hidden="true">
        <table class="grid-skeleton-table">
          <thead>
            <tr>
              <th style="width:44px;">NO</th>
              <th style="width:128px;">NIK</th>
              <th style="width:204px;">NAMA MANPOWER</th>
              <th style="width:124px;">SECTION</th>
              ${thDays}
            </tr>
          </thead>
          <tbody>${skelRows}</tbody>
        </table>
      </div>
    `;
  }

  function getMonthData(y, m) {
    const mk = getMonthKey(y, m);
    if (!monthDataCache[mk]) {
      monthDataCache[mk] = C.loadMonthStore(STORE_PREFIX, ACTIVE_LINE, y, m, () => ({}));
    }
    return monthDataCache[mk];
  }

  function saveMonthData(y, m) {
    const mk = getMonthKey(y, m);
    C.saveMonthStore(STORE_PREFIX, ACTIVE_LINE, y, m, monthDataCache[mk] || {});
  }

  function findMpByNik(list, nik) {
    if (!nik || !Array.isArray(list)) return null;
    const exact = list.find(m => m && m.nik === nik);
    if (exact) return exact;
    const norm = C.normalizeNikKey(nik);
    if (!norm) return null;
    return list.find(m => m && C.normalizeNikKey(m.nik) === norm) || null;
  }

  function getStatus(mp, y, m, d) {
    const map = getMonthData(y, m);
    return C.resolveMpDayValue(map, mp, d) || '';
  }

  function setStatus(nik, y, m, d, status) {
    const map = getMonthData(y, m);
    if (!map[nik]) map[nik] = {};
    if (!status) delete map[nik][d];
    else map[nik][d] = status;
  }

  function getCcPersistKey(dateVal) {
    return `cc_sel_abs_${ACTIVE_LINE}_${dateVal}`;
  }

  function notifyParent(payload) {
    if (C && typeof C.isSameOriginParent === 'function' ? C.isSameOriginParent() : (window.parent && window.parent !== window)) {
      try {
        const targetOrigin = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : '*';
        window.parent.postMessage(payload, targetOrigin);
      } catch (_e) { /* ignore */ }
    }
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

  function getLineSections() {
    const set = new Set();
    lineManpowerList.forEach(mp => {
      if (mp.section && mp.section !== '-') set.add(mp.section);
    });
    return Array.from(set).sort();
  }

  function getActiveManpower() {
    const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
    return lineManpowerList.filter(mp => {
      if (!C.matchesShiftFilter(mp.shift, currentShift)) return false;
      if (q) {
        const hay = `${mp.name} ${mp.nik} ${mp.section || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }

  function buildAppDom() {
    document.body.className = 'theme-abs';
    const lineCode = C.getLineCode(ACTIVE_LINE);
    const modeQs = IS_LEADER ? '?mode=leader' : '';

    document.body.innerHTML = `
      ${!IS_EMBEDDED ? `
        <header class="app-header line-topbar">
          <div class="header-left-group">
            <div class="header-brand">
              <div class="brand-badge brand-badge-sm" aria-hidden="true">
                <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>
              </div>
              <h1 class="brand-title">LINE ${C.escapeHtml(ACTIVE_LINE)}</h1>
              ${IS_LEADER ? `<span class="brand-viewonly-text" id="lineHeaderBadge">View Only</span>` : `<span class="hidden" id="lineHeaderBadge"></span>`}
            </div>

            <span class="header-divider" aria-hidden="true"></span>

            <div class="module-switch" role="tablist" aria-label="Pilih Modul">
              <span class="module-switch-btn active-abs" aria-current="page">Absensi</span>
              <a href="${C.appUrl(`line.html?line=${lineCode}&module=ach${IS_LEADER ? '&mode=leader' : ''}`)}" class="module-switch-btn" title="Beralih ke Achievements Line ${C.escapeHtml(ACTIVE_LINE)}">Achievements</a>
              <a href="${C.appUrl(`line.html?line=${lineCode}&module=dash${IS_LEADER ? '&mode=leader' : ''}`)}" class="module-switch-btn" title="Beralih ke Dashboard Line ${C.escapeHtml(ACTIVE_LINE)}">Dashboard</a>
            </div>
          </div>

          <div class="header-right">
            ${!IS_LEADER ? `<button type="button" class="btn-ghost-nav" id="btnOpenMpMgmt" title="Kelola Daftar Manpower Line">${C.ICONS.users}<span>Manajemen MP</span></button><span class="header-divider"></span>` : ''}
            <button type="button" class="btn-ghost-nav" id="btnForceRefreshLine" title="Tarik data absensi terbaru dari Supabase">
              ${C.ICONS.refresh}
              <span>Sync</span>
            </button>
            <button type="button" class="btn-ghost-nav" id="btnExportCsv" title="Export Excel" aria-label="Export Excel">${C.ICONS.excel}<span>Export</span></button>
          </div>
        </header>

        <div class="workspace-subbar">
          <nav class="nav-tabs" aria-label="Tampilan">
            <button type="button" class="nav-tab active" data-view="grid" id="tabBtnGrid">Sheet Grid</button>
            <button type="button" class="nav-tab" data-view="charts" id="tabBtnCharts">Insights &amp; Grafik</button>
            <button type="button" class="nav-tab" data-view="dossier" id="tabBtnDossier">Dossier MP</button>
            <a href="${C.appUrl(`line.html?line=${lineCode}&module=abs&view=resume${IS_LEADER ? '&mode=leader' : ''}`)}" class="nav-tab" id="tabBtnResume">Resume</a>
          </nav>
          ${!IS_LEADER ? `
            <div class="subbar-actions">
              <button type="button" class="btn-subbar-edit" id="btnOpenBulkEdit" title="Edit Absensi">${C.ICONS.edit}<span>Edit Absensi</span></button>
            </div>
          ` : ''}
        </div>
      ` : ''}

      <section class="app-toolbar" id="mainToolbar">
        <div class="toolbar-group">
          <select id="shiftFilter" class="ctrl-select" aria-label="Filter Shift">
            <option value="ALL" selected>All Shift</option>
            <option value="Shift A">Shift A</option>
            <option value="Shift B">Shift B</option>
            <option value="Non-shift">Non-shift</option>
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

        ${!IS_LEADER ? `
          <div class="toolbar-group toolbar-actions">
            <button type="button" class="btn btn-primary" id="btnOpenInputChoice" title="Isi Absensi Hari Ini">${C.ICONS.plus}<span>Isi Absensi Hari Ini</span></button>
          </div>
        ` : ''}
      </section>

      <main class="view-pane" id="viewGrid">
        <div id="gridSyncBanner" class="grid-sync-strip hidden" role="status" aria-live="polite">
          <div class="grid-sync-left">
            <span class="grid-load-spinner" aria-hidden="true"></span>
            <span id="gridSyncText">Memuat data Absensi terbaru...</span>
          </div>
          <div class="grid-sync-right">
            <div class="grid-sync-mini-track">
              <div class="grid-sync-mini-fill" id="gridSyncMiniFill" style="width:30%;"></div>
            </div>
            <span class="grid-sync-pct mono" id="gridSyncPct">30%</span>
          </div>
        </div>
        <div class="view-scroll custom-scroll" id="gridScrollContainer">
          <table class="sheet-table" id="attendanceTable">
            <thead id="tableHeader"></thead>
            <tbody id="tableBody"></tbody>
            <tfoot id="tableFooter"></tfoot>
          </table>
          <div id="gridLoadingState" class="grid-loading-state hidden"></div>
          <div id="gridEmptyState" class="empty-state hidden">
            <div class="empty-state-title">Belum ada data Manpower di Line ${C.escapeHtml(ACTIVE_LINE)}</div>
            <div class="empty-state-desc">${IS_LEADER
              ? 'Belum ada data absensi atau daftar manpower yang tercatat untuk line ini.'
              : 'Data manpower belum tersedia di line ini. Gunakan Manajemen MP untuk menambah operator.'}</div>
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
              <span class="legend-item"><span class="legend-swatch" style="background:#dcfce7;border:1px solid #86efac;"></span>✓ Hadir</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#fef3c7;border:1px solid #fcd34d;"></span>S Sakit</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#dbeafe;border:1px solid #93c5fd;"></span>I Izin</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#fee2e2;border:1px solid #fca5a5;"></span>A Alpha</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#f3e8ff;border:1px solid #d8b4fe;"></span>C Cuti</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#ccfbf1;border:1px solid #5eead4;"></span>GH Ganti Hari</span>
              <span class="legend-item"><span class="legend-swatch" style="background:#f1f5f9;border:1px solid #cbd5e1;"></span>L Libur (Non-CC)</span>
            </div>
          </div>
          <div style="font-size:11px;color:#64748b;">Arahkan mouse ke NIK / Nama MP untuk detail</div>
        </footer>
      </main>

      <main class="view-pane hidden" id="viewCharts">
        <div class="page-scroll custom-scroll">
          <div class="page-container">
            <div class="kpi-grid">
              <div class="kpi-card">
                <span class="kpi-label">% Kehadiran Bulanan</span>
                <span class="kpi-value tabular" style="color:#059669;" id="kpiAvgAttendance">0%</span>
                <span class="kpi-sub">Hadir dibanding hari kerja aktif (excl. Libur)</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Total Sakit (S)</span>
                <span class="kpi-value tabular" style="color:#d97706;" id="kpiTotalSakit">0</span>
                <span class="kpi-sub">Akumulasi izin sakit bulan ini</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Total Izin &amp; Cuti (I / C)</span>
                <span class="kpi-value tabular" style="color:#2563eb;" id="kpiTotalIzinCuti">0</span>
                <span class="kpi-sub">Akumulasi izin &amp; cuti terdaftar</span>
              </div>
              <div class="kpi-card">
                <span class="kpi-label">Total Alpha (A)</span>
                <span class="kpi-value tabular" style="color:#dc2626;" id="kpiTotalAlpha">0</span>
                <span class="kpi-sub">Ketidakhadiran tanpa keterangan</span>
              </div>
            </div>

            <div class="charts-row">
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Tren Kehadiran Harian (%)</h3>
                    <p class="panel-desc">Persentase kehadiran harian dibanding target ideal 95%</p>
                  </div>
                </div>
                <div class="chart-stage" id="chartDailyAttendance"></div>
              </div>
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Komposisi Status Absensi</h3>
                    <p class="panel-desc">Proporsi setiap kategori kehadiran</p>
                  </div>
                </div>
                <div class="chart-stage" id="chartAttendanceDist"></div>
              </div>
            </div>

            <div class="charts-row-equal">
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Perbandingan Antar Shift</h3>
                    <p class="panel-desc">Total Hadir vs Tidak Hadir (S/I/A/C) per shift</p>
                  </div>
                </div>
                <div class="chart-stage-sm" id="chartShiftComparison"></div>
              </div>
              <div class="panel-card">
                <div class="panel-head">
                  <div>
                    <h3 class="panel-title">Rasio Kehadiran per Section (%)</h3>
                    <p class="panel-desc">Peringkat tingkat kehadiran berdasarkan section</p>
                  </div>
                </div>
                <div class="chart-stage-sm" id="chartSectionAttendance"></div>
              </div>
            </div>
          </div>
        </div>
      </main>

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
              <span class="kpi-label">Rentang Periode</span>
              <span class="kpi-value tabular" id="dossierDaysCount" style="font-size:21px;">0 Hari</span>
              <span class="kpi-sub">Klik 2x pada nama MP untuk detail grafik</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Rata-Rata Hadir / Minggu</span>
              <span class="kpi-value tabular" style="color:#2563eb;font-size:21px;" id="dossierWeeklyAvg">0 Hr/Mgg</span>
              <span class="kpi-sub">Rata-rata per manpower</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Rasio Kehadiran Periode</span>
              <span class="kpi-value tabular" style="color:#059669;font-size:21px;" id="dossierPeriodRatio">0%</span>
              <span class="kpi-sub">Total hadir / hari aktif</span>
            </div>
            <div class="kpi-card">
              <span class="kpi-label">Total Ketidakhadiran</span>
              <span class="kpi-value tabular" style="color:#dc2626;font-size:21px;" id="dossierTotalAbsent">0 Hari</span>
              <span class="kpi-sub">Akumulasi S / I / A / C</span>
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
                  <th class="text-center">Hadir (✓)</th>
                  <th class="text-center">Sakit</th>
                  <th class="text-center">Izin</th>
                  <th class="text-center">Alpha</th>
                  <th class="text-center">Cuti</th>
                  <th class="text-center">GH</th>
                  <th class="text-center">Libur</th>
                  <th class="text-center">Rata2/Mgg</th>
                  <th class="text-center">Rata2/Bln</th>
                  <th class="text-center">Rasio Hadir</th>
                </tr>
              </thead>
              <tbody id="dossierTableBody" class="tabular"></tbody>
            </table>
          </div>
        </div>
      </main>

      <!-- MODAL 1: PILIHAN MODE INPUT (HKW vs CC) -->
      <div class="modal-backdrop hidden" id="modeChoiceModal">
        <div class="modal-card modal-sm">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Pilih Jenis Input Absensi</h2>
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
                <span class="mode-choice-desc">Lembur khusus. Pilih peserta yang masuk terlebih dahulu; sisanya otomatis Libur.</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <!-- MODAL 2: PILIH PESERTA CC -->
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

      <!-- MODAL 3: INPUT ABSENSI HARIAN (HKW / CC) -->
      <div class="modal-backdrop hidden" id="attendanceModal">
        <div class="modal-split-shell" id="attendanceModalShell">
          <div class="modal-card" id="attendanceModalMainCard">
            <div class="modal-header">
              <div>
                <h2 class="modal-title" id="attendanceModalTitle">Input Absensi Harian</h2>
                <p class="modal-subtitle" id="attendanceModalSubtitle">Gunakan centang Hadir Semua, atur per operator, atau langsung Ctrl+V cell dari Excel.</p>
              </div>
              <button type="button" class="modal-close" id="btnCloseAttendanceModal" aria-label="Tutup">${C.ICONS.close}</button>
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
                  <option value="ALL">All Shift</option>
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
            </div>

            <div style="padding:10px 20px;background:#f8fafc;border-bottom:1px solid var(--border-hairline);display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap;">
              <label class="check-label">
                <input type="checkbox" id="chkHadirSemua">
                <span>Hadir Semua (Tanggal Ini)</span>
              </label>
              <div style="display:flex;align-items:center;gap:10px;">
                <button type="button" class="btn btn-sm btn-secondary" id="btnToggleInputPaste" title="Tempel raw cell dari Excel (atau langsung tekan Ctrl+V)">${C.ICONS.excel}<span>Tempel Excel (Ctrl+V)</span></button>
                <span style="font-size:11.5px;color:#64748b;" id="modalMpCountLabel">0 Manpower</span>
              </div>
            </div>

            <div class="excel-paste-drawer hidden" id="inputPasteDrawer">
              <div class="excel-paste-head">
                <span class="excel-paste-title">Tempel Raw Cell Excel (Auto-Deteksi Arah &amp; Kolom)</span>
                <span class="excel-paste-hint">Baris baru (Enter) &darr; isi ke bawah per MP · Tab / gap lebar &rarr; isi ke kanan per tanggal (otomatis ke Spreadsheet)</span>
              </div>
              <textarea id="inputPasteTextarea" class="excel-paste-textarea" rows="3" placeholder="Klik di sini lalu tekan Ctrl+V dari Excel..."></textarea>
              <div class="excel-paste-foot">
                <span class="excel-paste-meta" id="inputPastePreview">Atau langsung tekan Ctrl+V di mana saja saat modal ini terbuka.</span>
                <div class="excel-paste-actions">
                  <button type="button" class="btn btn-sm" id="btnCloseInputPaste">Tutup</button>
                  <button type="button" class="btn btn-sm btn-primary" id="btnApplyInputPaste">Terapkan</button>
                </div>
              </div>
            </div>

            <div class="modal-body flush custom-scroll" id="modalMpContainer" style="max-height:48vh;"></div>

            <div class="modal-footer">
              <span class="paste-anchor-status" id="attDailyAnchorLabel">Klik sel/baris awal lalu tekan Ctrl+V langsung di kolomnya.</span>
              <button type="button" class="btn btn-primary" id="btnSaveAttendance">${C.ICONS.save}<span>Konfirmasi &amp; Simpan</span></button>
            </div>
          </div>

          <aside class="modal-card absent-side-card hidden" id="absentSideModalCard" aria-label="Daftar MP Tidak Hadir">
            <div class="modal-header">
              <div>
                <h2 class="modal-title">MP Selain Hadir</h2>
                <p class="modal-subtitle" id="absentSideSubtitle">Daftar status S / I / A / C / GH</p>
              </div>
              <span class="absent-side-count mono" id="absentSideCount">0 MP</span>
            </div>

            <div class="absent-side-breakdown mono" id="absentSideBreakdown"></div>

            <div class="modal-body flush custom-scroll" id="absentSideListContainer" style="flex:1;min-height:0;"></div>

            <div class="modal-footer">
              <span style="font-size:11.5px;color:#64748b;">Ubah status langsung lewat dropdown, atau klik nama untuk sorot baris.</span>
            </div>
          </aside>
        </div>
      </div>

      <!-- MODAL 4: EDIT MULTI-HARI (EXCEL STYLE) -->
      <div class="modal-backdrop hidden" id="bulkEditModal">
        <div class="modal-card modal-xl">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Edit Absensi Multi-Hari (Tampilan Spreadsheet)</h2>
              <p class="modal-subtitle">Klik sel lalu Ctrl+V langsung dari Excel (auto-parse kolom NIK, Nama, Tanggal &amp; Status), atau gunakan Enter untuk berpindah sel.</p>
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
            <div class="field-col">
              <label class="field-label" for="bulkShiftFilter">Shift</label>
              <select id="bulkShiftFilter" class="ctrl-select">
                <option value="">-- Pilih Shift --</option>
                <option value="Shift A">Shift A</option>
                <option value="Shift B">Shift B</option>
                <option value="Non-shift">Non-shift</option>
                <option value="ALL">Semua Shift</option>
              </select>
            </div>
            <div class="field-col">
              <label class="field-label" for="bulkSectionFilter">Section</label>
              <select id="bulkSectionFilter" class="ctrl-select">
                <option value="ALL">Semua Section</option>
              </select>
            </div>
            <div class="field-col" style="flex:1;min-width:160px;">
              <label class="field-label" for="bulkSearch">Cari Manpower</label>
              <input type="text" id="bulkSearch" class="ctrl-input" style="min-width:0;width:100%;" placeholder="Nama / NIK...">
            </div>
            <div class="field-col">
              <label class="field-label">&nbsp;</label>
              <button type="button" class="btn btn-secondary" id="btnToggleBulkPaste" title="Tempel raw cell dari Excel (atau langsung klik sel &amp; Ctrl+V)">${C.ICONS.excel}<span>Tempel Excel</span></button>
            </div>
          </div>

          <div class="excel-paste-drawer hidden" id="bulkPasteDrawer">
            <div class="excel-paste-head">
              <span class="excel-paste-title">Tempel Raw Cell Excel ke Spreadsheet (Auto-Deteksi Arah &amp; Kolom)</span>
              <span class="excel-paste-hint">Baris baru &darr; isi ke bawah per MP (tgl sama) · Tab / gap lebar &rarr; isi ke kanan per tanggal (MP sama)</span>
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
            <span class="paste-anchor-status" id="attBulkAnchorLabel">Klik sel awal lalu tekan Ctrl+V langsung di kolomnya (klik lagi untuk ubah dropdown).</span>
            <button type="button" class="btn btn-primary" id="btnSaveBulkEdit">${C.ICONS.save}<span>Simpan Perubahan</span></button>
          </div>
        </div>
      </div>

      <!-- MODAL 5: INDIVIDUAL MP DOSSIER (DOUBLE CLICK) -->
      <div class="modal-backdrop hidden" id="mpDossierModal">
        <div class="modal-card modal-lg">
          <div class="modal-header">
            <div>
              <h2 class="modal-title" id="mpDossierTitle">Dossier Personal Manpower</h2>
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
                  <h3 class="panel-title">Grafik Kehadiran Hari Demi Hari</h3>
                  <p class="panel-desc">Visualisasi status harian (100% = Hadir, 0% = Tidak Hadir)</p>
                </div>
              </div>
              <div class="chart-stage-sm" id="mpDossierChart"></div>
            </div>

            <div class="data-table-wrap custom-scroll" style="max-height:240px;">
              <table class="data-table" id="mpDossierDetailTable">
                <thead>
                  <tr>
                    <th>Tanggal</th>
                    <th>Status</th>
                    <th>Keterangan</th>
                  </tr>
                </thead>
                <tbody id="mpDossierDetailBody" class="tabular"></tbody>
              </table>
            </div>
          </div>
        </div>
      </div>

      <!-- MODAL 6: MANAJEMEN MANPOWER -->
      <div class="modal-backdrop hidden" id="mpManagementModal">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <h2 class="modal-title">Manajemen Manpower Line ${C.escapeHtml(ACTIVE_LINE)}</h2>
              <p class="modal-subtitle">Kelola daftar manpower, tarik dari Database MP, atau tautkan perubahan NIK kontrak</p>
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
            <p style="margin:0 0 12px;font-size:12px;color:#475569;">Sistem mendeteksi penggantian NIK otomatis saat sync Google Sheets. Anda juga dapat menautkan NIK lama ke NIK baru secara manual agar riwayat tetap menyatu.</p>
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
    `;
  }

  function initDefaultLineManpower(extraActiveNiks) {
    lineManpowerList = C.reconcileLineRosterWithMaster(ACTIVE_LINE, masterManpowerPool, extraActiveNiks || [], {
      directOnly: false,
      previousList: lineManpowerList
    });
  }

  function replaceParsedAttendance(y, m, parsed) {
    const mk = getMonthKey(y, m);
    const next = {};
    Object.keys(parsed || {}).forEach(rawNik => {
      const nik = String(rawNik).trim();
      if (!nik || !parsed[rawNik]) return;
      next[nik] = { ...parsed[rawNik] };
    });
    if (typeof C.applyPendingQueueToAttendanceStore === 'function') {
      C.applyPendingQueueToAttendanceStore(ACTIVE_LINE, y, m, next);
    }
    monthDataCache[mk] = next;
    saveMonthData(y, m);
  }

  let _initialSyncInFlight = null;

  function syncFromGoogleSheetsMaster(showFeedback) {
    if (!showFeedback && _initialSyncInFlight) {
      return _initialSyncInFlight;
    }
    const forceSync = Boolean(showFeedback);
    const syncBtn = document.getElementById('btnForceRefreshLine') || document.getElementById('btnSyncGsheets');
    const hasCachedMaster = Array.isArray(masterManpowerPool) && masterManpowerPool.length > 0;

    if (syncBtn) syncBtn.disabled = true;
    beginLoadStage(hasCachedMaster ? 'data' : 'master', hasCachedMaster ? 55 : 25);

    const flushTask = (typeof C.flushPendingSyncQueue === 'function')
      ? C.flushPendingSyncQueue({ force: forceSync, silent: true }).catch(() => null)
      : Promise.resolve(null);

    const runSync = flushTask.then(() => {
      const masterTask = (!forceSync && hasCachedMaster)
        ? Promise.resolve(masterManpowerPool)
        : C.fetchMasterManpowerFromGsheets({ forceGsheet: forceSync, force: forceSync });

      return masterTask
        .then(pulled => {
          if (Array.isArray(pulled) && pulled.length > 0) {
            masterManpowerPool = pulled;
            initDefaultLineManpower([]);
            populateSectionDropdowns();
            setLoadStage('data', 60);
            renderTable();
            if (showFeedback) {
              C.showToast(`Master MP termuat (${lineManpowerList.length} MP Line ${ACTIVE_LINE} / ${masterManpowerPool.length} total). Menarik data absensi dari Supabase...`);
            }
          } else {
            setLoadStage('data', 60);
          }
          // Single lightweight fetch for active month; max 1 fallback to latest active month if empty
          return fetchAttendanceFromGoogleSheets(currentYear, currentMonth, false, true, { force: forceSync });
        })
        .catch(err => {
          if (err && err.htmlError) {
            C.showToast(err.message);
          } else if (showFeedback) {
            C.showToast('Gagal mengambil Master MP dari Supabase. Menggunakan data tersimpan.');
          }
          setLoadStage('data', 60);
          return fetchAttendanceFromGoogleSheets(currentYear, currentMonth, false, true, { force: forceSync });
        });
    }).finally(() => {
      if (syncBtn) syncBtn.disabled = false;
      if (_initialSyncInFlight === runSync) {
        _initialSyncInFlight = null;
      }
      endLoadStage();
    });

    if (!showFeedback) {
      _initialSyncInFlight = runSync;
    }
    return runSync;
  }

  function fetchAttendanceFromGoogleSheets(y, m, silent, autoDetectActiveMonth, options) {
    const force = Boolean(options && options.force);
    beginLoadStage('data', 60);
    let fetchSucceeded = false;
    return C.gsheetGet('abs', { action: 'getAttendance', year: y, month: m, line: ACTIVE_LINE }, SCRIPT_URL, { force })
      .then(res => {
        fetchSucceeded = true;
        const result = C.parseAttendanceResponse(res, y, m);
        const validPayload = Boolean(res && (res.status === 'success' || res.data || res.attendance));
        if (result.totalEntries > 0) {
          replaceParsedAttendance(y, m, result.parsed);
          loadedCloudMonths.add(getMonthKey(y, m));
          C.setActiveGsheetMonth(ACTIVE_LINE, y, m);
          if (result.activeNiks && result.activeNiks.length > 0 && masterManpowerPool.length > 0) {
            initDefaultLineManpower(result.activeNiks);
            populateSectionDropdowns();
          }
          notifyParent({
            type: 'attendanceUpdated',
            sourceModule: 'abs',
            line: ACTIVE_LINE,
            year: y,
            month: m,
            attendanceStore: getMonthData(y, m),
            silentSync: true
          });
          if (!silent && y === currentYear && m === currentMonth) {
            renderTable();
            if (activeView === 'charts') renderDashboardCharts();
            if (activeView === 'dossier') renderDossierTable();
          }
          return result;
        }

        // If requested month has 0 records on initial load, probe active sheet (skip when serving quota-restricted cache)
        if (autoDetectActiveMonth && !(res && res.quotaRestricted)) {
          setLoadStage('fallback', 80);
          return C.gsheetGet('abs', { action: 'getAttendance', line: ACTIVE_LINE }, SCRIPT_URL, { force })
            .then(fallbackRes => {
              const fb = C.parseAttendanceResponse(fallbackRes);
              if (fb.totalEntries > 0 && fb.year && fb.month) {
                const prevLabel = `${C.MONTH_LABELS[m - 1]} ${y}`;
                replaceParsedAttendance(fb.year, fb.month, fb.parsed);
                loadedCloudMonths.add(getMonthKey(fb.year, fb.month));
                C.setActiveGsheetMonth(ACTIVE_LINE, fb.year, fb.month);
                if (fb.activeNiks && fb.activeNiks.length > 0 && masterManpowerPool.length > 0) {
                  initDefaultLineManpower(fb.activeNiks);
                  populateSectionDropdowns();
                }
                if (fb.year !== currentYear || fb.month !== currentMonth) {
                  currentYear = fb.year;
                  currentMonth = fb.month;
                  pickerYear = currentYear;
                  updateMonthPickerLabel();
                  const daysInFb = new Date(currentYear, currentMonth, 0).getDate();
                  const ds = document.getElementById('dossierStartDate');
                  const de = document.getElementById('dossierEndDate');
                  if (ds) ds.value = `${currentYear}-${C.pad2(currentMonth)}-01`;
                  if (de) de.value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(daysInFb)}`;
                  notifyParent({ type: 'monthChanged', module: 'abs', year: currentYear, month: currentMonth });
                }
                notifyParent({
                  type: 'attendanceUpdated',
                  sourceModule: 'abs',
                  line: ACTIVE_LINE,
                  year: fb.year,
                  month: fb.month,
                  attendanceStore: getMonthData(fb.year, fb.month),
                  silentSync: true
                });
                if (!silent) {
                  pendingGridEntrance = true;
                  renderTable();
                  if (activeView === 'charts') renderDashboardCharts();
                  if (activeView === 'dossier') renderDossierTable();
                  C.showToast(`Data ${prevLabel} kosong — menampilkan bulan aktif Supabase (${C.MONTH_LABELS[currentMonth - 1]} ${currentYear}, ${fb.totalEntries} catatan).`);
                }
                return fb;
              }
              if (validPayload) {
                replaceParsedAttendance(y, m, {});
                loadedCloudMonths.add(getMonthKey(y, m));
                if (!silent && y === currentYear && m === currentMonth) renderTable();
              }
              return result;
            })
            .catch(fbErr => {
              if (fbErr && fbErr.htmlError) C.showToast(fbErr.message);
              return result;
            });
        } else if (validPayload) {
          replaceParsedAttendance(y, m, {});
          loadedCloudMonths.add(getMonthKey(y, m));
          notifyParent({
            type: 'attendanceUpdated',
            sourceModule: 'abs',
            line: ACTIVE_LINE,
            year: y,
            month: m,
            attendanceStore: getMonthData(y, m),
            silentSync: true
          });
          if (!silent && y === currentYear && m === currentMonth) {
            renderTable();
            if (activeView === 'charts') renderDashboardCharts();
            if (activeView === 'dossier') renderDossierTable();
          }
        }
        return result;
      })
      .catch(err => {
        console.error(`[Attendance] Gagal mengambil data ${ACTIVE_LINE} ${y}-${C.pad2(m)}:`, err);
        if (err && (err.htmlError || (!silent && err.message))) {
          C.showToast(err.message, { level: 'error', error: err });
        }
      })
      .finally(() => {
        if (fetchSucceeded) {
          loadedCloudMonths.add(getMonthKey(y, m));
          loadedCloudMonths.add(getMonthKey(currentYear, currentMonth));
        }
        endLoadStage();
      });
  }

  function postAttendanceBatch(y, m, d, _shiftLabel, records) {
    if (records.length === 0) return;
    C.gsheetPost('abs', {
      action: 'saveBatchAttendance',
      altAction: 'saveAttendance',
      line: ACTIVE_LINE,
      year: y,
      month: m,
      day: d,
      entries: records
    }, SCRIPT_URL)
      .then(res => {
        if (res && res.ok === false) {
          if (res.queued) {
            C.showToast('Absensi tersimpan lokal & masuk antrean sinkronisasi — akan dikirim otomatis saat koneksi kembali.');
          } else {
            C.showToast(res.error || 'Gagal menyimpan absensi ke database Supabase.');
          }
        }
      })
      .catch(err => {
        if (err && err.message) {
          C.showToast(`Absensi tersimpan lokal & masuk antrean sinkronisasi (${err.message}).`);
        }
      });
  }

  function loadDemoData() {
    C.seedUnifiedDemoData(ACTIVE_LINE);
    masterManpowerPool = C.getMasterPool();
    lineManpowerList = C.loadLineRoster(ACTIVE_LINE);
    monthDataCache = {};

    populateSectionDropdowns();
    renderTable();
    C.showToast('Data contoh terpadu (Absensi + Achievement 45 hari) berhasil dimuat.');
  }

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
        notifyParent({ type: 'monthChanged', module: 'abs', year: currentYear, month: currentMonth });
        pendingGridEntrance = true;
        fetchAttendanceFromGoogleSheets(currentYear, currentMonth);
        renderTable();
        if (activeView === 'charts') renderDashboardCharts();
      });
      container.appendChild(btn);
    });
  }

  function populateSectionDropdowns() {
    const secs = getLineSections();
    ['dossierSectionFilter', 'bulkSectionFilter', 'ccSectionFilter'].forEach(id => {
      const sel = document.getElementById(id);
      if (!sel) return;
      const prev = sel.value;
      sel.innerHTML = '<option value="ALL">Semua Section</option>' +
        secs.map(s => `<option value="${C.escapeHtml(s)}">${C.escapeHtml(s)}</option>`).join('');
      if (secs.includes(prev)) sel.value = prev;
    });
  }

  function statusDisplayChar(st) {
    if (st === 'H') return '✓';
    if (st === 'LIBUR') return 'L';
    return st || '';
  }

  function statusClass(st) {
    return st ? `st-${st}` : 'st-empty';
  }

  function renderTable() {
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const today = new Date();
    const isCurrentMonth = today.getFullYear() === currentYear && (today.getMonth() + 1) === currentMonth;
    const todayDate = isCurrentMonth ? today.getDate() : -1;

    const mpList = getActiveManpower();
    document.getElementById('footerTotalMP').textContent = mpList.length;

    const table = document.getElementById('attendanceTable');
    const emptyEl = document.getElementById('gridEmptyState');
    const loadEl = document.getElementById('gridLoadingState');
    const syncBanner = document.getElementById('gridSyncBanner');
    const thead = document.getElementById('tableHeader');
    const tbody = document.getElementById('tableBody');
    const tfoot = document.getElementById('tableFooter');

    const isLoadingAny = syncLoadingDepth > 0;
    const monthCachedOrSynced = hasMonthRecords(currentYear, currentMonth) || loadedCloudMonths.has(getMonthKey(currentYear, currentMonth));
    const needBlockingLoader = isLoadingAny && (lineManpowerList.length === 0 || !monthCachedOrSynced);

    if (needBlockingLoader) {
      table.classList.add('hidden');
      emptyEl.classList.add('hidden');
      if (syncBanner) syncBanner.classList.add('hidden');
      if (loadEl) {
        loadEl.innerHTML = buildGridLoadingHtml(daysInMonth);
        loadEl.classList.remove('hidden');
        syncLoadingIndicators();
      }
      const fb = document.getElementById('floatingTodayBtn');
      if (fb) fb.classList.add('is-hidden');
      return;
    }

    if (loadEl) loadEl.classList.add('hidden');

    if (lineManpowerList.length === 0) {
      table.classList.add('hidden');
      if (syncBanner) syncBanner.classList.add('hidden');
      emptyEl.classList.remove('hidden');
      return;
    }
    table.classList.remove('hidden');
    emptyEl.classList.add('hidden');

    if (syncBanner) {
      if (isLoadingAny) {
        syncBanner.classList.remove('hidden');
        syncLoadingIndicators();
      } else {
        syncBanner.classList.add('hidden');
      }
    }

    const shouldAnimate = (pendingGridEntrance || (lastRenderedMpCount === 0 && mpList.length > 0)) && mpList.length > 0;
    pendingGridEntrance = false;
    lastRenderedMpCount = mpList.length;

    let hRow = `<tr>
      <th class="col-no anim-mp-head">NO</th>
      <th class="col-nik anim-mp-head">NIK</th>
      <th class="col-name anim-mp-head">NAMA MANPOWER</th>
      <th class="col-section anim-mp-head">SECTION</th>`;

    for (let d = 1; d <= daysInMonth; d++) {
      const isToday = d === todayDate;
      hRow += `<th data-day="${d}" style="--d:${d};" class="col-day-abs tabular ${isToday ? 'today-head' : ''}">${d}</th>`;
    }

    const sumDayIdx = daysInMonth + 1;
    hRow += `
      <th class="col-sum-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#15803d;">✓</th>
      <th class="col-sum-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#b45309;">S</th>
      <th class="col-sum-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#1d4ed8;">I</th>
      <th class="col-sum-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#b91c1c;">A</th>
      <th class="col-sum-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#7e22ce;">C</th>
      <th class="col-sum-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#0f766e;">GH</th>
      <th class="col-pct-abs anim-sum-head" style="--d:${sumDayIdx};background:#f1f5f9;color:#0f172a;">%</th>
    </tr>`;
    thead.innerHTML = hRow;

    const dailyPresent = {};
    for (let d = 1; d <= daysInMonth; d++) dailyPresent[d] = 0;

    let grandH = 0, grandS = 0, grandI = 0, grandA = 0, grandC = 0, grandGH = 0;
    let bodyHtml = '';

    mpList.forEach((mp, idx) => {
      const idInfo = C.getIdentityInfo(mp);
      const hasNikHist = idInfo.history && idInfo.history.length > 0;
      const rowI = Math.min(idx, 18);
      const rWave = Math.min(idx, 12);

      let row = `<tr style="--row-i:${rowI};--r:${rWave};">
        <td class="col-no mono anim-mp-cell">${idx + 1}</td>
        <td class="col-nik mono mp-nik-cell anim-mp-cell" data-nik="${C.escapeHtml(mp.nik)}">${C.escapeHtml(mp.nik)}${hasNikHist ? '<span class="nik-changed-dot" title="Riwayat perubahan NIK">●</span>' : ''}</td>
        <td class="col-name mp-name-cell anim-mp-cell" data-nik="${C.escapeHtml(mp.nik)}">${C.escapeHtml(mp.name)}</td>
        <td class="col-section anim-mp-cell" title="${C.escapeHtml(mp.section || '-')}">${C.escapeHtml(mp.section || '-')}</td>`;

      let cH = 0, cS = 0, cI = 0, cA = 0, cC = 0, cGH = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        const st = getStatus(mp, currentYear, currentMonth, d);
        if (st === 'H') { cH++; dailyPresent[d]++; }
        else if (st === 'S') cS++;
        else if (st === 'I') cI++;
        else if (st === 'A') cA++;
        else if (st === 'C') cC++;
        else if (st === 'GH') cGH++;

        const isToday = d === todayDate;
        row += `<td style="--d:${d};" class="col-day-abs tabular anim-day-cell ${statusClass(st)} ${isToday ? 'today-col-single' : ''}">${statusDisplayChar(st)}</td>`;
      }

      grandH += cH; grandS += cS; grandI += cI; grandA += cA; grandC += cC; grandGH += cGH;
      const activeDays = cH + cS + cI + cA + cC + cGH;
      const pct = activeDays > 0 ? Math.round((cH / activeDays) * 100) : 0;

      row += `
        <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#f0fdf4;color:#15803d;">${cH}</td>
        <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#fffbeb;color:#b45309;">${cS}</td>
        <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#eff6ff;color:#1d4ed8;">${cI}</td>
        <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#fef2f2;color:#b91c1c;">${cA}</td>
        <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#faf5ff;color:#7e22ce;">${cC}</td>
        <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#f0fdfa;color:#0f766e;">${cGH}</td>
        <td class="col-pct-abs tabular anim-day-cell" style="--d:${sumDayIdx};background:#f8fafc;">${pct}%</td>
      </tr>`;
      bodyHtml += row;
    });

    tbody.innerHTML = bodyHtml || `<tr><td colspan="${daysInMonth + 11}" style="text-align:center;padding:28px;color:#64748b;">Tidak ada manpower yang cocok dengan filter.</td></tr>`;

    const footR = Math.min(mpList.length, 12);
    let fRow = `<tr style="--row-i:${Math.min(mpList.length, 18)};--r:${footR};"><td colspan="4" class="col-sticky-total">TOTAL KEHADIRAN (✓)</td>`;
    for (let d = 1; d <= daysInMonth; d++) {
      const isToday = d === todayDate;
      fRow += `<td style="--d:${d};" class="col-day-abs tabular anim-day-cell ${isToday ? 'today-col-single today-foot' : ''}">${dailyPresent[d] || '-'}</td>`;
    }
    const grandActive = grandH + grandS + grandI + grandA + grandC + grandGH;
    const grandPct = grandActive > 0 ? Math.round((grandH / grandActive) * 100) : 0;

    fRow += `
      <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};color:#15803d;">${grandH}</td>
      <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};color:#b45309;">${grandS}</td>
      <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};color:#1d4ed8;">${grandI}</td>
      <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};color:#b91c1c;">${grandA}</td>
      <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};color:#7e22ce;">${grandC}</td>
      <td class="col-sum-abs tabular anim-day-cell" style="--d:${sumDayIdx};color:#0f766e;">${grandGH}</td>
      <td class="col-pct-abs tabular anim-day-cell" style="--d:${sumDayIdx};">${grandPct}%</td>
    </tr>`;
    tfoot.innerHTML = fRow;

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
      fetchAttendanceFromGoogleSheets(currentYear, currentMonth);
      renderTable();
    }
    setTimeout(() => {
      C.scrollToTodayCenter(document.getElementById('gridScrollContainer'), today.getDate());
      setTimeout(refreshTodayBtn, 320);
    }, 30);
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
      C.hideHoverPopover();
    });
    tbody.addEventListener('mouseleave', () => C.hideHoverPopover());
  }

  function openModeChoiceModal() {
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

    const selectAllEl = document.getElementById('ccSelectAllCheckbox');
    selectAllEl.checked = list.length > 0 && list.every(mp => ccSelectedNiks.has(mp.nik));

    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:28px;"><div class="empty-state-desc">Tidak ada manpower yang cocok dengan filter.</div></div>`;
      return;
    }

    container.innerHTML = list.map(mp => {
      const checked = ccSelectedNiks.has(mp.nik);
      return `
        <label class="cc-item-row ${checked ? 'selected' : ''}">
          <div style="display:flex;align-items:center;gap:10px;min-width:0;">
            <input type="checkbox" class="cc-mp-chk" data-nik="${C.escapeHtml(mp.nik)}" ${checked ? 'checked' : ''} style="width:16px;height:16px;accent-color:#059669;">
            <div style="min-width:0;">
              <div style="font-size:12.5px;font-weight:700;color:#0f172a;">${C.escapeHtml(mp.name)}</div>
              <div class="mono" style="font-size:11px;color:#64748b;">${C.escapeHtml(mp.nik)} · ${C.escapeHtml(mp.shift)} · ${C.escapeHtml(mp.section || '-')}${ccSourceTab === 'db' ? ` · ${C.escapeHtml(mp.line || '-')}` : ''}</div>
            </div>
          </div>
          <span style="font-size:11px;font-weight:600;color:${checked ? '#059669' : '#94a3b8'};">${checked ? 'Ikut CC' : 'Tidak'}</span>
        </label>
      `;
    }).join('');
  }

  function openAttendanceInputModal(modeType) {
    inputModeType = modeType;
    closeModeChoiceModal();
    closeCcSelectModal();

    const modalDateEl = document.getElementById('modalDate');
    if (modeType === 'CC') {
      modalDateEl.value = document.getElementById('ccDateInput').value || C.toISODate(new Date());
      document.getElementById('attendanceModalTitle').textContent = 'Input Absensi CC (Cash Carry / Lembur)';
      document.getElementById('attendanceModalSubtitle').textContent = 'Hanya menampilkan peserta CC terpilih. MP line lainnya otomatis tercatat Libur.';
      document.getElementById('modalShiftWrap').classList.add('hidden');
      document.getElementById('btnEditCcWrap').classList.remove('hidden');
    } else {
      if (!modalDateEl.value) modalDateEl.value = C.toISODate(new Date());
      document.getElementById('attendanceModalTitle').textContent = 'Input Absensi Harian (HKW)';
      document.getElementById('attendanceModalSubtitle').textContent = 'Pilih shift (jika belum difilter di tabel utama), lalu atur status kehadiran.';
      document.getElementById('modalShiftWrap').classList.remove('hidden');
      document.getElementById('btnEditCcWrap').classList.add('hidden');
      document.getElementById('modalShift').value = currentShift === 'ALL' ? '' : currentShift;
    }

    document.getElementById('modalSearch').value = '';
    renderModalMpList();
    document.getElementById('attendanceModal').classList.remove('hidden');
  }

  function closeAttendanceModal() {
    document.getElementById('attendanceModal').classList.add('hidden');
    const drawer = document.getElementById('inputPasteDrawer');
    if (drawer) drawer.classList.add('hidden');
  }

  function getModalTargetMps() {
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

  function renderModalMpList() {
    const dateVal = document.getElementById('modalDate').value;
    const container = document.getElementById('modalMpContainer');
    const chkAll = document.getElementById('chkHadirSemua');
    const countLabel = document.getElementById('modalMpCountLabel');

    if (!dateVal) {
      container.innerHTML = `<div class="empty-state" style="padding:28px;"><div class="empty-state-desc">Pilih tanggal terlebih dahulu.</div></div>`;
      chkAll.checked = false;
      countLabel.textContent = '0 Manpower';
      renderAbsentSideModalCard();
      return;
    }

    if (inputModeType === 'HKW' && !document.getElementById('modalShift').value) {
      container.innerHTML = `<div class="empty-state" style="padding:36px;">
        <div class="empty-state-title">Pilih Shift Terlebih Dahulu</div>
        <div class="empty-state-desc">Filter tabel utama masih All Shift. Klik salah satu shift di bawah untuk langsung menampilkan daftar manpower.</div>
        <div class="quick-shift-picker" role="group" aria-label="Pilih Shift Cepat">
          <button type="button" class="quick-shift-btn" data-quick-shift="Shift A">A</button>
          <button type="button" class="quick-shift-btn" data-quick-shift="Shift B">B</button>
          <button type="button" class="quick-shift-btn" data-quick-shift="Non-shift">NS</button>
          <button type="button" class="quick-shift-btn is-all" data-quick-shift="ALL">All Shift</button>
        </div>
      </div>`;
      container.querySelectorAll('[data-quick-shift]').forEach(btn => {
        btn.addEventListener('click', () => {
          const sel = document.getElementById('modalShift');
          if (sel) {
            sel.value = btn.dataset.quickShift || '';
            renderModalMpList();
          }
        });
      });
      chkAll.checked = false;
      countLabel.textContent = '0 Manpower';
      renderAbsentSideModalCard();
      return;
    }

    const [y, m, d] = dateVal.split('-').map(Number);
    const list = getModalTargetMps();
    countLabel.textContent = `${list.length} Manpower`;

    if (list.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:32px;"><div class="empty-state-desc">Tidak ada manpower pada pilihan ini.</div></div>`;
      chkAll.checked = false;
      renderAbsentSideModalCard();
      return;
    }

    const opts = [
      { v: 'H', lbl: '✓ Hadir' },
      { v: 'S', lbl: 'S' },
      { v: 'I', lbl: 'I' },
      { v: 'A', lbl: 'A' },
      { v: 'C', lbl: 'C' },
      { v: 'GH', lbl: 'GH' }
    ];

    const rowsHtml = list.map((mp, ri) => {
      const recorded = getStatus(mp, y, m, d);
      const currentSt = (recorded && recorded !== 'LIBUR') ? recorded : 'H';
      const btns = opts.map(o => `
        <button type="button" class="abs-radio-btn ${currentSt === o.v ? `sel-${o.v}` : ''}" data-nik="${C.escapeHtml(mp.nik)}" data-val="${o.v}">${o.lbl}</button>
      `).join('');
      const isFirst = ri === 0;

      return `
        <tr class="mp-modal-row${isFirst ? ' is-paste-anchor-row' : ''}"
          data-name="${C.escapeHtml(mp.name.toLowerCase())}"
          data-display-name="${C.escapeHtml(mp.name)}"
          data-section="${C.escapeHtml(mp.section || '-')}"
          data-shift="${C.escapeHtml(mp.shift || '')}"
          data-nik="${C.escapeHtml(mp.nik)}"
          data-status="${C.escapeHtml(currentSt)}">
          <td class="excel-meta sticky-col-name" title="${C.escapeHtml(mp.name)} (klik untuk pilih baris awal paste)">${C.escapeHtml(mp.name)}</td>
          <td class="att-daily-paste-cell${isFirst ? ' is-paste-anchor' : ''}" tabindex="0" style="padding:6px 10px;" title="Klik sel ini lalu tekan Ctrl+V untuk paste dari Excel">
            <div class="abs-radio-group">${btns}</div>
          </td>
        </tr>
      `;
    }).join('');

    activeInputPasteRowIdx = 0;

    container.innerHTML = `
      <table class="excel-table">
        <thead>
          <tr>
            <th class="text-left sticky-col-name">Nama Manpower</th>
            <th class="text-left" data-paste-col="0" style="min-width:290px;" title="Klik header untuk pilih baris pertama sebagai awal paste">Status Kehadiran</th>
          </tr>
        </thead>
        <tbody>${rowsHtml}</tbody>
      </table>
    `;

    syncHadirSemuaCheckbox();
    filterModalMpList();
    renderAbsentSideModalCard();
    updateDailyAnchorLabel();
  }

  function updateDailyAnchorLabel() {
    const el = document.getElementById('attDailyAnchorLabel');
    if (!el) return;
    const visibleRows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'))
      .filter(r => r.style.display !== 'none');
    const row = visibleRows[activeInputPasteRowIdx] || visibleRows[0];
    const dateVal = document.getElementById('modalDate')?.value || '';
    if (!row) {
      el.textContent = 'Klik sel/baris awal lalu tekan Ctrl+V langsung di kolomnya.';
      return;
    }
    const mpName = row.dataset.displayName || row.dataset.nik || '-';
    const dateText = dateVal ? ` · ${C.formatDisplayDate(dateVal)}` : '';
    el.innerHTML = `Kolom awal: <strong>${C.escapeHtml(mpName)}${C.escapeHtml(dateText)}</strong> · Tekan Ctrl+V langsung di sel ini.`;
  }

  function updateBulkAnchorLabel() {
    const el = document.getElementById('attBulkAnchorLabel');
    if (!el) return;
    const mp = currentBulkMps[activeBulkAnchor.rowIdx];
    const dt = currentBulkDates[activeBulkAnchor.colIdx];
    if (!mp || !dt) {
      el.textContent = 'Klik sel awal lalu tekan Ctrl+V langsung di kolomnya (klik lagi untuk ubah dropdown).';
      return;
    }
    el.innerHTML = `Sel awal: <strong>${C.escapeHtml(mp.name)} · ${C.escapeHtml(dt.label)}</strong> · Ctrl+V langsung di sel ini (klik lagi untuk dropdown).`;
  }

  function renderAbsentSideModalCard() {
    const sideCard = document.getElementById('absentSideModalCard');
    const countEl = document.getElementById('absentSideCount');
    const breakdownEl = document.getElementById('absentSideBreakdown');
    const listEl = document.getElementById('absentSideListContainer');
    const subEl = document.getElementById('absentSideSubtitle');
    if (!sideCard || !listEl) return;

    const rows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
    const nonHadir = rows.filter(r => r.dataset.status && r.dataset.status !== 'H');

    if (nonHadir.length === 0) {
      sideCard.classList.add('hidden');
      listEl.innerHTML = '';
      if (breakdownEl) breakdownEl.innerHTML = '';
      if (countEl) countEl.textContent = '0 MP';
      return;
    }

    const dateVal = document.getElementById('modalDate').value;
    if (subEl) {
      subEl.textContent = dateVal
        ? `Status selain ✓ Hadir (${C.formatDisplayDate(dateVal)})`
        : 'Daftar status S / I / A / C / GH';
    }
    if (countEl) countEl.textContent = `${nonHadir.length} MP`;

    const counts = { S: 0, I: 0, A: 0, C: 0, GH: 0 };
    nonHadir.forEach(r => {
      const st = r.dataset.status;
      if (counts[st] !== undefined) counts[st]++;
    });

    if (breakdownEl) {
      const tags = Object.entries(counts)
        .filter(([, v]) => v > 0)
        .map(([code, val]) => `<span class="absent-side-tag ${statusClass(code)}">${code}: ${val}</span>`)
        .join('');
      breakdownEl.innerHTML = tags;
      breakdownEl.classList.toggle('hidden', !tags);
    }

    const sideOpts = [
      { v: 'H', lbl: '✓ Hadir' },
      { v: 'S', lbl: 'S - Sakit' },
      { v: 'I', lbl: 'I - Izin' },
      { v: 'A', lbl: 'A - Alpha' },
      { v: 'C', lbl: 'C - Cuti' },
      { v: 'GH', lbl: 'GH - Ganti Hari' }
    ];

    listEl.innerHTML = nonHadir.map(r => {
      const nik = r.dataset.nik || '';
      const name = r.dataset.displayName || nik;
      const section = r.dataset.section || '-';
      const shift = r.dataset.shift || '';
      const st = r.dataset.status || '';
      const optHtml = sideOpts.map(o => `<option value="${o.v}" ${st === o.v ? 'selected' : ''}>${o.lbl}</option>`).join('');
      return `
        <div class="absent-side-row" data-nik="${C.escapeHtml(nik)}" title="Klik nama untuk sorot di daftar utama">
          <div class="absent-side-row-left">
            <div class="absent-side-info">
              <div class="absent-side-name">${C.escapeHtml(name)}</div>
              <div class="absent-side-meta mono">${C.escapeHtml(nik)} · ${C.escapeHtml(section)}${shift ? ` · ${C.escapeHtml(shift)}` : ''}</div>
            </div>
          </div>
          <select class="absent-side-select ${statusClass(st)}" data-nik="${C.escapeHtml(nik)}" aria-label="Status kehadiran ${C.escapeHtml(name)}">${optHtml}</select>
        </div>
      `;
    }).join('');

    sideCard.classList.remove('hidden');
  }

  function syncHadirSemuaCheckbox() {
    const rows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
    const chk = document.getElementById('chkHadirSemua');
    if (rows.length === 0) {
      chk.checked = false;
      return;
    }
    chk.checked = rows.every(r => r.dataset.status === 'H');
  }

  function applyHadirSemua(checked) {
    if (!checked) return;
    document.querySelectorAll('#modalMpContainer .mp-modal-row').forEach(row => {
      row.dataset.status = 'H';
      row.querySelectorAll('.abs-radio-btn').forEach(btn => {
        btn.className = 'abs-radio-btn' + (btn.dataset.val === 'H' ? ' sel-H' : '');
      });
    });
    renderAbsentSideModalCard();
  }

  function filterModalMpList() {
    const q = (document.getElementById('modalSearch').value || '').trim().toLowerCase();
    document.querySelectorAll('#modalMpContainer .mp-modal-row').forEach(row => {
      const match = !q || row.dataset.name.includes(q);
      row.style.display = match ? '' : 'none';
    });
  }

  function saveModalAttendance() {
    const dateVal = document.getElementById('modalDate').value;
    if (!dateVal) return C.showToast('Pilih tanggal terlebih dahulu.');
    const [y, m, d] = dateVal.split('-').map(Number);

    const rows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
    if (rows.length === 0) return C.showToast('Tidak ada manpower untuk disimpan.');

    const records = [];
    const shiftLabel = inputModeType === 'CC' ? 'CC' : document.getElementById('modalShift').value;

    const achMonth = C.loadMonthStore('achievements', ACTIVE_LINE, y, m, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    const conflictNames = [];

    rows.forEach(row => {
      const nik = row.dataset.nik;
      const st = row.dataset.status || 'H';
      const mp = findMpByNik(lineManpowerList, nik) || findMpByNik(masterManpowerPool, nik);
      setStatus(nik, y, m, d, st);
      records.push({
        nik,
        name: (mp && mp.name) || row.dataset.displayName || '',
        shift: (mp && mp.shift) || shiftLabel || '',
        section: (mp && mp.section) || row.dataset.section || '-',
        status: st,
        value: st,
        mode: inputModeType
      });

      if (st !== 'H' && mp) {
        const hasOut = C.resolveMpDayValue(achMonth.OUTPUT, mp, d) !== undefined;
        const hasWos = C.resolveMpDayValue(achMonth.WOS, mp, d) !== undefined;
        if (hasOut || hasWos) conflictNames.push(mp.name);
      }
    });

    let ccPayloadList = null;
    const ccStorageKey = `cc_sel_ach_${ACTIVE_LINE}_${dateVal}`;
    if (inputModeType === 'CC') {
      const selectedSet = new Set(rows.map(r => r.dataset.nik));
      const selectedNormSet = new Set(rows.map(r => C.normalizeNikKey(r.dataset.nik)));
      lineManpowerList.forEach(mp => {
        if (!selectedSet.has(mp.nik) && !selectedNormSet.has(C.normalizeNikKey(mp.nik))) {
          setStatus(mp.nik, y, m, d, 'LIBUR');
          records.push({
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
      ccPayloadList = Array.from(selectedSet);
      // Sync CC participants key so Achievements CC picks them up seamlessly
      try {
        C.safeSetItem(ccStorageKey, JSON.stringify(ccPayloadList));
      } catch (e) { /* ignore */ }
    }

    saveMonthData(y, m);
    C.saveAttendanceMeta(ACTIVE_LINE, y, m, d, { mode: inputModeType, shift: shiftLabel });
    postAttendanceBatch(y, m, d, shiftLabel, records);
    notifyParent({
      type: 'attendanceUpdated',
      sourceModule: 'abs',
      line: ACTIVE_LINE,
      year: y,
      month: m,
      attendanceStore: getMonthData(y, m),
      attendanceMeta: C.loadAttendanceMeta(ACTIVE_LINE, y, m),
      ccKey: ccPayloadList ? ccStorageKey : undefined,
      ccSelected: ccPayloadList || undefined
    });

    if (y === currentYear && m === currentMonth) {
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
    }
    if (activeView === 'dossier') renderDossierTable();

    closeAttendanceModal();
    if (conflictNames.length > 0) {
      C.showToast(`Absensi tersimpan. Perhatian: ${conflictNames.slice(0, 2).join(', ')} tercatat tidak hadir namun memiliki data Achievement di tanggal ini.`);
    } else {
      C.showToast(`Absensi tanggal ${C.formatDisplayDate(dateVal)} tersimpan — MP Hadir (H) kini terbuka di modul Achievements.`);
    }
  }

  /* ================= EXCEL RAW CLIPBOARD & AUTO-PARSE ENGINE ================= */
  function addDaysToIso(isoDate, deltaDays) {
    const dt = C.parseFlexibleDate(isoDate);
    if (!dt) return isoDate;
    dt.setDate(dt.getDate() + Number(deltaDays || 0));
    return C.toISODate(dt);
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
      } catch (_e) { /* ignore html fallback */ }
    }
    return plain || '';
  }

  function parseExcelRawGrid(rawText) {
    const text = String(rawText == null ? '' : rawText).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    if (!text.trim()) return [];

    // Priority: TAB (Excel native) > wide horizontal space gap (2+ spaces) > semicolon > comma > pure status space-separated
    let delimiter = '\t';
    let splitByWideGap = false;
    let splitBySingleSpace = false;
    if (!text.includes('\t')) {
      const nonEmptyLines = text.split('\n').filter(l => l.trim() !== '');
      const hasWideGap = nonEmptyLines.some(l => /[ \u00a0]{2,}|[\u2000-\u200a\u3000]/.test(l.trim()));
      const hasSemi = nonEmptyLines.some(l => l.includes(';'));
      const hasComma = nonEmptyLines.some(l => l.includes(','));
      if (hasWideGap) splitByWideGap = true;
      else if (hasSemi) delimiter = ';';
      else if (hasComma) delimiter = ',';
      else if (nonEmptyLines.some(l => /\s+/.test(l.trim()))) {
        const allStatusTokens = nonEmptyLines.every(l => {
          const parts = l.trim().split(/\s+/);
          return parts.length >= 2 && parts.every(p => normalizePastedAttStatus(p, true, true).valid);
        });
        if (allStatusTokens) splitBySingleSpace = true;
      }
    }

    let rows = [];
    if (splitByWideGap) {
      rows = text.split('\n').map(line => {
        const trimmed = line.trim();
        if (!trimmed) return [''];
        return trimmed.split(/[ \u00a0]{2,}|[\u2000-\u200a\u3000]+/);
      });
    } else if (splitBySingleSpace) {
      rows = text.split('\n').map(line => {
        const trimmed = line.trim();
        if (!trimmed) return [''];
        return trimmed.split(/\s+/);
      });
    } else {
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

  function normalizePastedAttStatus(raw, allowLibur, allowNumericOne) {
    const clean = String(raw == null ? '' : raw).replace(/\u00a0/g, ' ').trim();
    const up = clean.replace(/\s+/g, ' ').toUpperCase();
    if (!up) return { valid: true, code: '', isBlank: true, isExplicitClear: false };
    if (up === '-' || up === '—' || up === '–' || up === 'KOSONG') {
      return { valid: true, code: '', isBlank: true, isExplicitClear: true };
    }
    if (up === 'H' || up === '✓' || up === '✔' || up === '√' || up === 'V' || up === 'HADIR' || up === 'MASUK' || up === 'PRESENT' || up === 'OK') {
      return { valid: true, code: 'H', isBlank: false };
    }
    if (allowNumericOne && up === '1') {
      return { valid: true, code: 'H', isBlank: false };
    }
    if (up === 'S' || up === 'SAKIT' || up === 'SKD' || up === 'SICK') {
      return { valid: true, code: 'S', isBlank: false };
    }
    if (up === 'I' || up === 'IZIN' || up === 'IJIN' || up === 'IZIN RESMI' || up === 'PERMIT') {
      return { valid: true, code: 'I', isBlank: false };
    }
    if (up === 'A' || up === 'ALPHA' || up === 'ALPA' || up === 'MANGKIR' || up === 'ABSEN' || up === 'TANPA KETERANGAN' || up === 'TK') {
      return { valid: true, code: 'A', isBlank: false };
    }
    if (up === 'C' || up === 'CUTI' || up === 'CT' || up === 'ANNUAL' || up === 'LEAVE') {
      return { valid: true, code: 'C', isBlank: false };
    }
    if (up === 'GH' || up === 'GANTI HARI' || up === 'GANTI' || up === 'G.H') {
      return { valid: true, code: 'GH', isBlank: false };
    }
    if (up === 'L' || up === 'LIBUR' || up === 'OFF' || up === 'HOLIDAY' || up === 'FREE') {
      if (allowLibur) return { valid: true, code: 'LIBUR', isBlank: false };
      return { valid: false, code: '', isBlank: false };
    }
    return { valid: false, code: '', isBlank: false };
  }

  function normPasteName(str) {
    return String(str || '').replace(/\u00a0/g, ' ').trim().replace(/\s+/g, ' ').toLowerCase();
  }

  function buildMpLookup(mps) {
    const byNik = new Map();
    const byNormNik = new Map();
    const byName = new Map();

    (mps || []).forEach((mp, idx) => {
      if (!mp) return;
      const rawNik = String(mp.nik || '').trim().toUpperCase();
      if (rawNik && !byNik.has(rawNik)) byNik.set(rawNik, idx);
      const normNik = C.normalizeNikKey(mp.nik);
      if (normNik && !byNormNik.has(normNik)) byNormNik.set(normNik, idx);

      const nName = normPasteName(mp.name);
      if (nName) {
        if (!byName.has(nName)) byName.set(nName, []);
        byName.get(nName).push(idx);
      }
    });

    return { mps: mps || [], byNik, byNormNik, byName };
  }

  function resolveMpIndexFromLookup(lookup, rawNik, rawName, allowPartial = true) {
    if (rawNik) {
      const upNik = String(rawNik).trim().replace(/^'+/, '').toUpperCase();
      if (lookup.byNik.has(upNik)) return lookup.byNik.get(upNik);
      const nNik = C.normalizeNikKey(upNik);
      if (nNik && lookup.byNormNik.has(nNik)) return lookup.byNormNik.get(nNik);
    }
    if (rawName) {
      const nName = normPasteName(rawName);
      if (nName && lookup.byName.has(nName)) {
        return lookup.byName.get(nName)[0];
      }
      if (allowPartial && nName.length >= 3) {
        const partialHits = [];
        lookup.mps.forEach((mp, idx) => {
          const cand = normPasteName(mp && mp.name);
          if (cand && (cand.includes(nName) || nName.includes(cand))) {
            partialHits.push(idx);
          }
        });
        if (partialHits.length === 1) return partialHits[0];
      }
    }
    return -1;
  }

  const PASTE_MONTH_MAP = {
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

  function matchDateHeaderToCol(headerStr, dates) {
    if (!Array.isArray(dates) || dates.length === 0) return -1;
    const raw = String(headerStr || '').replace(/\u00a0/g, ' ').trim();
    if (!raw) return -1;
    const low = raw.replace(/\s+/g, ' ').toLowerCase();

    // Direct ISO YYYY-MM-DD or YYYY/MM/DD
    let m = low.match(/^(\d{4})[\/\-](\d{1,2})[\/\-](\d{1,2})$/);
    if (m) {
      const iso = `${m[1]}-${C.pad2(Number(m[2]))}-${C.pad2(Number(m[3]))}`;
      return dates.findIndex(dt => dt.iso === iso);
    }

    // DD/MM/YYYY or DD-MM-YYYY or DD/MM
    m = low.match(/^(\d{1,2})[\/\-](\d{1,2})(?:[\/\-](\d{2,4}))?$/);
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

    // "7 Des", "07 Desember 2026", "7-Des", "7 Dec"
    m = low.match(/^(\d{1,2})[\s\-]+([a-z]+)(?:[\s\-]+(\d{2,4}))?$/);
    if (m && PASTE_MONTH_MAP[m[2]]) {
      const d = Number(m[1]);
      const mo = PASTE_MONTH_MAP[m[2]];
      const yrRaw = m[3] ? Number(m[3]) : null;
      const yr = yrRaw ? (yrRaw < 100 ? 2000 + yrRaw : yrRaw) : null;
      const idx = dates.findIndex(dt => dt.d === d && dt.m === mo && (!yr || dt.y === yr));
      if (idx !== -1) return idx;
    }

    // "Tgl 7" or pure day number "7", "07"
    m = low.match(/^(?:tgl\.?\s*)?(\d{1,2})$/);
    if (m) {
      const dayNum = Number(m[1]);
      if (dayNum >= 1 && dayNum <= 31) {
        return dates.findIndex(dt => dt.d === dayNum);
      }
    }

    return -1;
  }

  function analyzeExcelAttendancePaste(rawText, options) {
    const mode = (options && options.mode) || 'bulk';
    const allowLibur = mode === 'bulk';
    const dates = (options && options.dates) || [];
    const mps = (options && options.mps) || [];
    const lookup = buildMpLookup(mps);
    const grid = parseExcelRawGrid(rawText);

    if (grid.length === 0) {
      return { grid: [], hasHeader: false, dataRows: [], colSpecs: [], hasIdentifierCol: false, statusCols: [], dateCols: [] };
    }

    const numCols = grid[0].length;
    const sectionSet = new Set(getLineSections().map(s => s.toLowerCase()));
    const shiftTokens = new Set(['shift a', 'shift b', 'non-shift', 'non shift', 'ns', 'a', 'b']);

    // 1. Check whether Row 0 is a header row
    const headerCandidates = grid[0].map(cell => {
      const up = String(cell || '').replace(/\s+/g, ' ').trim().toUpperCase();
      if (!up) return null;
      if (/^(NO|NO\.|#|URUT|NO URUT)$/.test(up)) return { role: 'ignore', label: 'No' };
      if (/^(NIK|ID|NPK|BADGE|NO KARYAWAN|ID KARYAWAN)$/.test(up)) return { role: 'nik', label: 'NIK' };
      if (/^(NAMA|NAME|NAMA MANPOWER|NAMA KARYAWAN|NAMA OPERATOR|OPERATOR|MANPOWER|KARYAWAN|MP)$/.test(up)) return { role: 'name', label: 'Nama' };
      if (/^(SECTION|PROSES|PROCESS|BAGIAN|DEPT|DEPARTMENT|LINE|LINI|MASA KERJA|TENURE|JOIN DATE|TGL MASUK|SHIFT|GRUP|GROUP|TOTAL|RATA2|%|% KEHADIRAN)$/.test(up)) {
        return { role: 'ignore', label: up };
      }
      if (/^(STATUS|ABSEN|ABSENSI|KEHADIRAN|KETERANGAN|KET|ATTENDANCE)$/.test(up)) {
        return { role: 'status', label: 'Status' };
      }
      if (dates.length > 0) {
        const dCol = matchDateHeaderToCol(cell, dates);
        if (dCol !== -1) return { role: 'date', targetColIdx: dCol, label: dates[dCol].label };
      }
      if (/^(HADIR|SAKIT|IZIN|ALPHA|ALPA|CUTI|LIBUR|OFF|✓)$/.test(up)) {
        return { role: 'summaryOrStatus', label: up };
      }
      return null;
    });

    const row0MatchesMp = grid[0].some(cell => resolveMpIndexFromLookup(lookup, cell, cell, false) !== -1);
    const strongHeaderHits = headerCandidates.filter(h => h && h.role !== 'summaryOrStatus').length;
    const hasHeader = grid.length >= 2 && strongHeaderHits >= 1 && !row0MatchesMp;
    const dataRows = hasHeader ? grid.slice(1) : grid;

    // 2. Assign role for each column
    const colSpecs = [];
    for (let c = 0; c < numCols; c++) {
      const hdr = hasHeader ? headerCandidates[c] : null;
      if (hdr && hdr.role !== 'summaryOrStatus') {
        colSpecs.push({ col: c, ...hdr });
        continue;
      }

      const vals = dataRows.map(r => r[c] || '');
      const nonEmptyVals = vals.filter(v => v.trim() !== '');
      if (nonEmptyVals.length === 0) {
        colSpecs.push({ col: c, role: 'blank', label: 'Kosong' });
        continue;
      }

      let nikHits = 0;
      let nameHits = 0;
      let statusHits = 0;
      let explicitClearHits = 0;
      let metaHits = 0;
      let numericVals = [];

      nonEmptyVals.forEach(v => {
        const up = v.trim().replace(/^'+/, '').toUpperCase();
        if (lookup.byNik.has(up) || lookup.byNormNik.has(C.normalizeNikKey(up))) nikHits++;
        else if (resolveMpIndexFromLookup(lookup, '', v, true) !== -1 && normPasteName(v).length >= 2) nameHits++;

        const st = normalizePastedAttStatus(v, allowLibur, false);
        if (st.valid && !st.isBlank) statusHits++;
        if (st.isExplicitClear) explicitClearHits++;

        const low = normPasteName(v);
        if (sectionSet.has(low) || shiftTokens.has(low)) metaHits++;
        if (/^\d+$/.test(v.trim())) numericVals.push(Number(v.trim()));
      });

      const isSeqNo = nonEmptyVals.length >= 2 &&
        numericVals.length === nonEmptyVals.length &&
        numericVals[0] >= 1 &&
        numericVals[0] <= 5 &&
        numericVals.every((n, i) => i === 0 || n === numericVals[i - 1] + 1);

      if (numCols === 1 && !hasHeader && (statusHits > 0 || explicitClearHits > 0)) {
        colSpecs.push({ col: c, role: 'status', label: 'Status' });
      } else if (nikHits > 0 && nikHits >= statusHits && nikHits >= nameHits) {
        colSpecs.push({ col: c, role: 'nik', label: 'NIK' });
      } else if (nameHits > 0 && nameHits >= statusHits) {
        colSpecs.push({ col: c, role: 'name', label: 'Nama' });
      } else if (isSeqNo && c === 0 && numCols > 1) {
        colSpecs.push({ col: c, role: 'ignore', label: 'No' });
      } else if (hdr && hdr.role === 'summaryOrStatus' && numericVals.length > statusHits) {
        colSpecs.push({ col: c, role: 'ignore', label: hdr.label });
      } else if (metaHits > statusHits && metaHits >= Math.ceil(nonEmptyVals.length * 0.5) && statusHits === 0) {
        colSpecs.push({ col: c, role: 'ignore', label: 'Info' });
      } else if (statusHits > 0 || explicitClearHits > 0) {
        colSpecs.push({ col: c, role: 'status', label: 'Status' });
      } else {
        colSpecs.push({ col: c, role: 'unknown', label: 'Lainnya' });
      }
    }

    const hasIdentifierCol = colSpecs.some(s => s.role === 'nik' || s.role === 'name');
    const statusCols = colSpecs.filter(s => s.role === 'status');
    const dateCols = colSpecs.filter(s => s.role === 'date');

    if (!hasIdentifierCol && statusCols.length === 0 && dateCols.length === 0) {
      colSpecs.forEach(s => {
        if (s.role === 'ignore' && s.label === 'No') {
          const vals = dataRows.map(r => r[s.col]).filter(v => v !== '');
          if (vals.length > 0 && vals.every(v => v.trim() === '1')) {
            s.role = 'status';
            s.label = 'Status';
          }
        }
      });
    }

    const finalStatusCols = colSpecs.filter(s => s.role === 'status');
    const finalDateCols = colSpecs.filter(s => s.role === 'date');

    // Positional value span (includes internal/leading blank columns when no identifier/date header shifts them)
    const firstStatusIdx = colSpecs.findIndex(s => s.role === 'status');
    const lastStatusIdx = colSpecs.reduce((acc, s, idx) => (s.role === 'status' ? idx : acc), -1);
    const positionalCols = [];
    if (firstStatusIdx !== -1) {
      const spanStart = (!hasIdentifierCol && finalDateCols.length === 0) ? 0 : firstStatusIdx;
      for (let i = spanStart; i <= lastStatusIdx; i++) {
        const sp = colSpecs[i];
        if (sp.role === 'status' || sp.role === 'blank') {
          positionalCols.push(sp);
        }
      }
    }

    const totalValCols = finalDateCols.length > 0 ? finalDateCols.length : positionalCols.length;
    const orientation = (dataRows.length > 1 && totalValCols > 1)
      ? 'grid'
      : (totalValCols > 1 ? 'horizontal' : (dataRows.length > 1 ? 'vertical' : 'single'));

    return {
      grid,
      hasHeader,
      dataRows,
      colSpecs,
      lookup,
      hasIdentifierCol,
      statusCols: finalStatusCols,
      dateCols: finalDateCols,
      positionalCols,
      orientation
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

    // If shift wasn't chosen yet in HKW, auto-detect shift if pasted rows identify MPs in lineManpowerList
    if (inputModeType === 'HKW' && !document.getElementById('modalShift').value) {
      const probe = analyzeExcelAttendancePaste(rawText, { mode: 'daily', mps: lineManpowerList });
      if (probe.hasIdentifierCol && probe.dataRows.length > 0) {
        const nikCol = probe.colSpecs.find(s => s.role === 'nik');
        const nameCol = probe.colSpecs.find(s => s.role === 'name');
        const matchedShifts = new Set();
        probe.dataRows.forEach(r => {
          const idx = resolveMpIndexFromLookup(
            probe.lookup,
            nikCol ? r[nikCol.col] : '',
            nameCol ? r[nameCol.col] : ''
          );
          if (idx !== -1 && lineManpowerList[idx]) {
            matchedShifts.add(lineManpowerList[idx].shift);
          }
        });
        if (matchedShifts.size === 1) {
          const onlyShift = Array.from(matchedShifts)[0];
          const sel = document.getElementById('modalShift');
          if (Array.from(sel.options).some(o => o.value === onlyShift)) {
            sel.value = onlyShift;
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

    const allRows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
    if (allRows.length === 0) {
      const msg = 'Belum ada daftar manpower pada modal.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const rowMps = allRows.map(r => ({
      nik: r.dataset.nik || '',
      name: r.dataset.displayName || '',
      section: r.dataset.section || '-',
      shift: r.dataset.shift || ''
    }));
    const [ty, tm, td] = dateVal.split('-').map(Number);
    const targetDateObj = [{ iso: dateVal, y: ty, m: tm, d: td, label: `${td} ${C.MONTH_SHORT[tm - 1]}` }];
    const parsed = analyzeExcelAttendancePaste(rawText, { mode: 'daily', mps: rowMps, dates: targetDateObj });

    if (parsed.dataRows.length === 0) {
      const msg = 'Data clipboard kosong.';
      if (previewEl) previewEl.textContent = msg;
      if (triggerSource === 'manual') C.showToast(msg);
      return;
    }

    const multiDateColCount = parsed.positionalCols.length;
    if (multiDateColCount >= 2 && parsed.dateCols.length === 0) {
      // Detected horizontal wide-gap / multi-date paste inside Daily modal -> hand off seamlessly to Multi-Day Spreadsheet
      const visibleRows = allRows.filter(r => r.style.display !== 'none');
      const anchorRowEl = visibleRows[activeInputPasteRowIdx] || visibleRows[0] || allRows[0];
      const anchorNik = anchorRowEl ? anchorRowEl.dataset.nik : '';
      const shiftForBulk = inputModeType === 'HKW' ? (document.getElementById('modalShift').value || 'ALL') : 'ALL';
      const endIso = addDaysToIso(dateVal, Math.min(34, multiDateColCount - 1));

      closeAttendanceModal();
      document.getElementById('bulkStartDate').value = dateVal;
      document.getElementById('bulkEndDate').value = endIso;
      document.getElementById('bulkShiftFilter').value = shiftForBulk;
      document.getElementById('bulkSectionFilter').value = 'ALL';
      document.getElementById('bulkSearch').value = '';
      populateSectionDropdowns();
      renderBulkEditTable();
      const targetBulkIdx = anchorNik ? currentBulkMps.findIndex(mp => mp.nik === anchorNik) : 0;
      activeBulkAnchor = { rowIdx: targetBulkIdx !== -1 ? targetBulkIdx : 0, colIdx: 0 };
      renderBulkEditTable();
      document.getElementById('bulkEditModal').classList.remove('hidden');
      applyPasteToBulkModal(rawText, triggerSource);
      return;
    }

    const statusColSpec = parsed.dateCols[0] || parsed.statusCols[0];
    if (!statusColSpec) {
      const msg = 'Kolom status (H / S / I / A / C / GH) tidak terdeteksi dari data Excel.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const nikCol = parsed.colSpecs.find(s => s.role === 'nik');
    const nameCol = parsed.colSpecs.find(s => s.role === 'name');
    const visibleRows = allRows.filter(r => r.style.display !== 'none');

    let updated = 0;
    let unmatched = 0;
    let invalid = 0;
    let firstUpdatedRow = null;

    parsed.dataRows.forEach((dataRow, rIdx) => {
      let targetRow = null;
      if (parsed.hasIdentifierCol) {
        const mpIdx = resolveMpIndexFromLookup(
          parsed.lookup,
          nikCol ? dataRow[nikCol.col] : '',
          nameCol ? dataRow[nameCol.col] : ''
        );
        if (mpIdx === -1) {
          unmatched++;
          return;
        }
        targetRow = allRows[mpIdx];
      } else {
        targetRow = visibleRows[activeInputPasteRowIdx + rIdx] || null;
        if (!targetRow) return;
      }

      const norm = normalizePastedAttStatus(dataRow[statusColSpec.col], false, true);
      if (!norm.valid) {
        invalid++;
        return;
      }
      if (norm.isBlank) return;

      targetRow.dataset.status = norm.code;
      targetRow.querySelectorAll('.abs-radio-btn').forEach(b => {
        b.className = 'abs-radio-btn' + (b.dataset.val === norm.code ? ` sel-${norm.code}` : '');
      });
      targetRow.classList.remove('excel-pasted-flash');
      void targetRow.offsetWidth;
      targetRow.classList.add('excel-pasted-flash');
      if (!firstUpdatedRow) firstUpdatedRow = targetRow;
      updated++;
    });

    syncHadirSemuaCheckbox();
    renderAbsentSideModalCard();
    if (firstUpdatedRow) firstUpdatedRow.scrollIntoView({ behavior: 'smooth', block: 'nearest' });

    const dirLabel = parsed.hasIdentifierCol
      ? 'auto-match MP'
      : (updated > 1 ? `↓ ke bawah · ${C.formatDisplayDate(dateVal)}` : C.formatDisplayDate(dateVal));
    const extraNotes = [];
    if (unmatched > 0) extraNotes.push(`${unmatched} MP tidak cocok`);
    if (invalid > 0) extraNotes.push(`${invalid} sel tidak valid`);
    const summary = `${updated} MP diisi (${dirLabel})${extraNotes.length ? ` · ${extraNotes.join(', ')}` : ''}`;

    if (previewEl) previewEl.textContent = summary;
    C.showToast(summary);
  }

  function applyPasteToBulkModal(rawText, triggerSource) {
    const previewEl = document.getElementById('bulkPastePreview');
    if (!document.getElementById('bulkShiftFilter').value) {
      const msg = 'Pilih Shift terlebih dahulu sebelum paste.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }
    const wrap = document.getElementById('bulkEditTableWrap');
    const tbodyRows = Array.from(wrap.querySelectorAll('tbody tr'));
    if (tbodyRows.length === 0 || currentBulkDates.length === 0 || currentBulkMps.length === 0) {
      const msg = 'Tabel Edit Multi-Hari belum memiliki data.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const parsed = analyzeExcelAttendancePaste(rawText, {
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

    const hasDateMapped = parsed.dateCols.length > 0;
    if (!hasDateMapped && parsed.statusCols.length === 0) {
      const msg = 'Kolom tanggal atau kode status absensi tidak terdeteksi dari data Excel.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    const nikCol = parsed.colSpecs.find(s => s.role === 'nik');
    const nameCol = parsed.colSpecs.find(s => s.role === 'name');
    const startRow = parsed.hasIdentifierCol ? 0 : Math.max(0, activeBulkAnchor.rowIdx || 0);
    const startCol = Math.max(0, activeBulkAnchor.colIdx || 0);

    // Map each pasted status/date column to target column index in Bulk Edit table (preserving blank column gaps!)
    const colMappings = [];
    let overflowCols = 0;
    parsed.dateCols.forEach(dc => {
      colMappings.push({ srcCol: dc.col, dstCol: dc.targetColIdx, viaHeader: true });
    });
    if (parsed.positionalCols.length > 0) {
      const usedDst = new Set(colMappings.map(m => m.dstCol));
      let nextCol = hasDateMapped ? 0 : startCol;
      parsed.positionalCols.forEach(sc => {
        while (usedDst.has(nextCol) && nextCol < currentBulkDates.length) nextCol++;
        if (nextCol < currentBulkDates.length) {
          if (sc.role !== 'blank') {
            colMappings.push({ srcCol: sc.col, dstCol: nextCol, viaHeader: false });
          }
          usedDst.add(nextCol);
          nextCol++;
        } else if (sc.role !== 'blank') {
          overflowCols++;
        }
      });
    }

    if (colMappings.length === 0) {
      const msg = 'Tanggal pada Excel di luar rentang kolom yang sedang ditampilkan.';
      if (previewEl) previewEl.textContent = msg;
      return C.showToast(msg);
    }

    let updatedCells = 0;
    const touchedRows = new Set();
    const touchedCols = new Set();
    let unmatchedRows = 0;
    let invalidCells = 0;

    parsed.dataRows.forEach((dataRow, rIdx) => {
      let targetRowIdx = -1;
      if (parsed.hasIdentifierCol) {
        targetRowIdx = resolveMpIndexFromLookup(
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

      colMappings.forEach(({ srcCol, dstCol }) => {
        const sel = tr.querySelector(`.bulk-cell[data-col="${dstCol}"]`);
        if (!sel) return;
        const norm = normalizePastedAttStatus(dataRow[srcCol], true, true);
        if (!norm.valid) {
          invalidCells++;
          return;
        }
        if (norm.isBlank && !norm.isExplicitClear) return;

        sel.value = norm.code;
        const td = sel.parentElement;
        td.className = statusClass(norm.code) + (td.classList.contains('is-paste-anchor') ? ' is-paste-anchor' : '');
        td.classList.remove('excel-pasted-flash');
        void td.offsetWidth;
        td.classList.add('excel-pasted-flash');
        updatedCells++;
        touchedRows.add(targetRowIdx);
        touchedCols.add(dstCol);
      });
    });

    // Sync column "Hadir Semua" checkboxes
    currentBulkDates.forEach((_, ci) => {
      const allCells = Array.from(wrap.querySelectorAll(`.bulk-cell[data-col="${ci}"]`));
      const chk = wrap.querySelector(`.bulk-hadir-all[data-col="${ci}"]`);
      if (chk) chk.checked = allCells.length > 0 && allCells.every(c => c.value === 'H');
    });

    const sortedCols = Array.from(touchedCols).sort((a, b) => a - b);
    const dateRangeDesc = sortedCols.length === 1
      ? currentBulkDates[sortedCols[0]].label
      : (sortedCols.length > 1
        ? `${currentBulkDates[sortedCols[0]].label} – ${currentBulkDates[sortedCols[sortedCols.length - 1]].label}`
        : '');
    let dirNote = '';
    if (parsed.hasIdentifierCol) dirNote = 'auto-match MP';
    else if (parsed.orientation === 'horizontal') dirNote = `→ ke kanan (${dateRangeDesc})`;
    else if (parsed.orientation === 'vertical') dirNote = `↓ ke bawah (${dateRangeDesc})`;
    else if (parsed.orientation === 'grid') dirNote = `↘ grid (${dateRangeDesc})`;
    else if (dateRangeDesc) dirNote = dateRangeDesc;

    const warns = [];
    if (overflowCols > 0) warns.push(`${overflowCols} tanggal melebihi Sampai Tanggal`);
    if (unmatchedRows > 0) warns.push(`${unmatchedRows} MP tidak cocok`);
    if (invalidCells > 0) warns.push(`${invalidCells} nilai dilewati`);
    const summary = `${updatedCells} sel diisi (${touchedRows.size} MP${dirNote ? ` · ${dirNote}` : ''})${warns.length ? ` · ${warns.join(', ')}` : ''}`;

    if (previewEl) previewEl.textContent = summary;
    C.showToast(summary);
  }

  function openBulkEditModal() {
    const today = new Date();
    const maxDay = new Date(currentYear, currentMonth, 0).getDate();
    const endDay = Math.min(maxDay, today.getDate());
    const startDay = Math.max(1, endDay - 4);
    document.getElementById('bulkStartDate').value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(startDay)}`;
    document.getElementById('bulkEndDate').value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(endDay)}`;
    document.getElementById('bulkShiftFilter').value = currentShift === 'ALL' ? '' : currentShift;
    document.getElementById('bulkSectionFilter').value = 'ALL';
    document.getElementById('bulkSearch').value = '';
    activeBulkAnchor = { rowIdx: 0, colIdx: 0 };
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
    while (cur <= e && safety < 35) {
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
    const shiftVal = document.getElementById('bulkShiftFilter').value;
    const secVal = document.getElementById('bulkSectionFilter').value;
    const q = (document.getElementById('bulkSearch').value || '').trim().toLowerCase();

    if (saveBtn) saveBtn.disabled = false;

    const dates = getDateListInRange(startVal, endVal);
    if (dates.length === 0) {
      currentBulkDates = [];
      currentBulkMps = [];
      if (saveBtn) saveBtn.disabled = true;
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-desc">Pilih rentang tanggal yang valid (maks. 35 hari).</div></div>`;
      updateBulkAnchorLabel();
      return;
    }

    if (!shiftVal) {
      currentBulkDates = [];
      currentBulkMps = [];
      if (saveBtn) saveBtn.disabled = true;
      wrap.innerHTML = `<div class="empty-state" style="padding:36px;">
        <div class="empty-state-title">Pilih Shift Terlebih Dahulu</div>
        <div class="empty-state-desc">Filter tabel utama masih All Shift. Klik salah satu shift di bawah untuk langsung menampilkan daftar manpower.</div>
        <div class="quick-shift-picker" role="group" aria-label="Pilih Shift Cepat">
          <button type="button" class="quick-shift-btn" data-quick-bulk-shift="Shift A">A</button>
          <button type="button" class="quick-shift-btn" data-quick-bulk-shift="Shift B">B</button>
          <button type="button" class="quick-shift-btn" data-quick-bulk-shift="Non-shift">NS</button>
          <button type="button" class="quick-shift-btn is-all" data-quick-bulk-shift="ALL">All Shift</button>
        </div>
      </div>`;
      wrap.querySelectorAll('[data-quick-bulk-shift]').forEach(btn => {
        btn.addEventListener('click', () => {
          const sel = document.getElementById('bulkShiftFilter');
          if (sel) {
            sel.value = btn.dataset.quickBulkShift || '';
            renderBulkEditTable();
          }
        });
      });
      updateBulkAnchorLabel();
      return;
    }

    const mps = lineManpowerList.filter(mp => {
      if (!C.matchesShiftFilter(mp.shift, shiftVal)) return false;
      if (secVal !== 'ALL' && (mp.section || '-') !== secVal) return false;
      if (q && !`${mp.name} ${mp.nik}`.toLowerCase().includes(q)) return false;
      return true;
    });

    currentBulkDates = dates;
    currentBulkMps = mps;

    if (mps.length === 0) {
      if (saveBtn) saveBtn.disabled = true;
      wrap.innerHTML = `<div class="empty-state"><div class="empty-state-desc">Tidak ada manpower untuk filter ini.</div></div>`;
      updateBulkAnchorLabel();
      return;
    }

    if (activeBulkAnchor.rowIdx >= mps.length) activeBulkAnchor.rowIdx = 0;
    if (activeBulkAnchor.colIdx >= dates.length) activeBulkAnchor.colIdx = 0;

    const statusOptions = [
      { v: '', l: '-' },
      { v: 'H', l: '✓ H' },
      { v: 'S', l: 'S' },
      { v: 'I', l: 'I' },
      { v: 'A', l: 'A' },
      { v: 'C', l: 'C' },
      { v: 'GH', l: 'GH' },
      { v: 'LIBUR', l: 'L' }
    ];

    let head = `<tr>
      <th class="text-left sticky-col-name">Nama Manpower</th>`;

    dates.forEach((dt, ci) => {
      const allH = mps.every(mp => getStatus(mp, dt.y, dt.m, dt.d) === 'H');
      head += `
        <th style="min-width:74px;" data-paste-col="${ci}" title="Klik kolom ${dt.label} untuk pilih baris awal paste">
          <div class="mono" style="margin-bottom:4px;">${dt.label}</div>
          <label style="display:inline-flex;align-items:center;gap:4px;font-size:10px;font-weight:600;cursor:pointer;color:#059669;" title="Centang Hadir Semua untuk ${dt.label}">
            <input type="checkbox" class="bulk-hadir-all" data-col="${ci}" ${allH ? 'checked' : ''} style="width:13px;height:13px;accent-color:#059669;">
            <span>Hadir</span>
          </label>
        </th>`;
    });
    head += `</tr>`;

    let body = '';
    mps.forEach((mp, ri) => {
      body += `<tr data-row-idx="${ri}">
        <td class="excel-meta sticky-col-name" title="${C.escapeHtml(mp.name)} (${C.escapeHtml(mp.nik)})">${C.escapeHtml(mp.name)}</td>`;

      dates.forEach((dt, ci) => {
        const cur = getStatus(mp, dt.y, dt.m, dt.d);
        const optHtml = statusOptions.map(o => `<option value="${o.v}" ${cur === o.v ? 'selected' : ''}>${o.l}</option>`).join('');
        const isAnchor = ri === activeBulkAnchor.rowIdx && ci === activeBulkAnchor.colIdx;
        body += `
          <td class="${statusClass(cur)}${isAnchor ? ' is-paste-anchor' : ''}" data-row="${ri}" data-col="${ci}" title="Klik sel untuk memilih awal paste (Ctrl+V), klik lagi untuk dropdown">
            <select class="excel-select excel-nav bulk-cell" data-nik="${C.escapeHtml(mp.nik)}" data-iso="${dt.iso}" data-row="${ri}" data-col="${ci}">${optHtml}</select>
          </td>`;
      });
      body += `</tr>`;
    });

    wrap.innerHTML = `<table class="excel-table"><thead>${head}</thead><tbody>${body}</tbody></table>`;
    C.bindExcelNavigation(wrap);
    updateBulkAnchorLabel();
  }

  function saveBulkEdit() {
    const cells = document.querySelectorAll('#bulkEditTableWrap .bulk-cell');
    if (cells.length === 0) return;

    const byDate = {};
    const touchedMonths = new Set();

    cells.forEach(sel => {
      const nik = sel.dataset.nik;
      const iso = sel.dataset.iso;
      const val = sel.value;
      const [y, m, d] = iso.split('-').map(Number);

      setStatus(nik, y, m, d, val);
      touchedMonths.add(`${y}_${m}`);

      if (!byDate[iso]) byDate[iso] = { y, m, d, records: [] };
      const mp = findMpByNik(lineManpowerList, nik) || findMpByNik(masterManpowerPool, nik);
      byDate[iso].records.push({
        nik,
        name: (mp && mp.name) || '',
        shift: (mp && mp.shift) || 'BULK',
        section: (mp && mp.section) || '-',
        status: val,
        value: val,
        mode: 'BULK'
      });
    });

    const syncedMonths = [];
    touchedMonths.forEach(ym => {
      const [y, m] = ym.split('_').map(Number);
      saveMonthData(y, m);
      syncedMonths.push({ year: y, month: m, attendanceStore: getMonthData(y, m) });
    });

    Object.values(byDate).forEach(group => {
      postAttendanceBatch(group.y, group.m, group.d, 'BULK', group.records);
    });

    renderTable();
    if (activeView === 'charts') renderDashboardCharts();
    if (activeView === 'dossier') renderDossierTable();
    notifyParent({
      type: 'attendanceUpdated',
      sourceModule: 'abs',
      line: ACTIVE_LINE,
      months: syncedMonths
    });
    closeBulkEditModal();
    C.showToast('Perubahan multi-hari berhasil disimpan.');
  }

  function renderDashboardCharts() {
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const labels = Array.from({ length: daysInMonth }, (_, i) => `${i + 1}`);
    const mpList = getActiveManpower();

    let tH = 0, tS = 0, tI = 0, tA = 0, tC = 0, tGH = 0;
    const dailyPct = Array(daysInMonth).fill(0);

    for (let d = 1; d <= daysInMonth; d++) {
      let dayH = 0, dayTot = 0;
      mpList.forEach(mp => {
        const st = getStatus(mp, currentYear, currentMonth, d);
        if (st && st !== 'LIBUR') {
          dayTot++;
          if (st === 'H') { dayH++; tH++; }
          else if (st === 'S') tS++;
          else if (st === 'I') tI++;
          else if (st === 'A') tA++;
          else if (st === 'C') tC++;
          else if (st === 'GH') tGH++;
        }
      });
      dailyPct[d - 1] = dayTot > 0 ? Math.round((dayH / dayTot) * 100) : 0;
    }

    const totalActive = tH + tS + tI + tA + tC + tGH;
    const avgPct = totalActive > 0 ? Math.round((tH / totalActive) * 100) : 0;

    document.getElementById('kpiAvgAttendance').textContent = `${avgPct}%`;
    document.getElementById('kpiTotalSakit').textContent = tS.toLocaleString();
    document.getElementById('kpiTotalIzinCuti').textContent = (tI + tC).toLocaleString();
    document.getElementById('kpiTotalAlpha').textContent = tA.toLocaleString();

    C.renderLineChart(document.getElementById('chartDailyAttendance'), {
      labels,
      yMax: 100,
      yUnit: '%',
      targetLine: 95,
      series: [{ label: 'Kehadiran', data: dailyPct, color: '#059669', fill: '#10b981' }]
    });

    C.renderDonutChart(document.getElementById('chartAttendanceDist'), {
      items: [
        { label: 'Hadir (✓)', value: tH, color: '#10b981' },
        { label: 'Sakit (S)', value: tS, color: '#f59e0b' },
        { label: 'Izin (I)', value: tI, color: '#3b82f6' },
        { label: 'Alpha (A)', value: tA, color: '#ef4444' },
        { label: 'Cuti (C)', value: tC, color: '#a855f7' },
        { label: 'Ganti Hari (GH)', value: tGH, color: '#14b8a6' }
      ]
    });

    const shiftLabels = ['Shift A', 'Shift B', 'Non-shift'];
    const shiftH = [0, 0, 0];
    const shiftAbs = [0, 0, 0];
    lineManpowerList.forEach(mp => {
      const si = shiftLabels.indexOf(mp.shift);
      if (si === -1) return;
      for (let d = 1; d <= daysInMonth; d++) {
        const st = getStatus(mp, currentYear, currentMonth, d);
        if (st === 'H') shiftH[si]++;
        else if (['S', 'I', 'A', 'C'].includes(st)) shiftAbs[si]++;
      }
    });

    C.renderGroupedBarChart(document.getElementById('chartShiftComparison'), {
      labels: shiftLabels,
      series: [
        { label: 'Hadir (✓)', data: shiftH, color: '#10b981' },
        { label: 'Tidak Hadir (S/I/A/C)', data: shiftAbs, color: '#ef4444' }
      ]
    });

    const secStats = {};
    mpList.forEach(mp => {
      const sec = mp.section || '-';
      if (!secStats[sec]) secStats[sec] = { h: 0, tot: 0 };
      for (let d = 1; d <= daysInMonth; d++) {
        const st = getStatus(mp, currentYear, currentMonth, d);
        if (st && st !== 'LIBUR') {
          secStats[sec].tot++;
          if (st === 'H') secStats[sec].h++;
        }
      }
    });

    const secItems = Object.entries(secStats)
      .map(([label, v]) => ({
        label,
        value: v.tot > 0 ? Math.round((v.h / v.tot) * 100) : 0,
        color: v.tot > 0 && (v.h / v.tot) >= 0.95 ? '#059669' : '#2563eb'
      }))
      .sort((a, b) => b.value - a.value);

    C.renderHorizontalBarChart(document.getElementById('chartSectionAttendance'), {
      items: secItems,
      unit: '%'
    });
  }

  function collectMpAttendanceRange(mp, startDate, endDate) {
    let ch = 0, cs = 0, ci = 0, ca = 0, cc = 0, cgh = 0, clib = 0;
    const dailyLogs = [];
    const cur = new Date(startDate);
    while (cur <= endDate) {
      const y = cur.getFullYear();
      const m = cur.getMonth() + 1;
      const d = cur.getDate();
      const st = getStatus(mp, y, m, d);
      if (st) {
        if (st === 'H') ch++;
        else if (st === 'S') cs++;
        else if (st === 'I') ci++;
        else if (st === 'A') ca++;
        else if (st === 'C') cc++;
        else if (st === 'GH') cgh++;
        else if (st === 'LIBUR') clib++;
        dailyLogs.push({ iso: C.toISODate(cur), label: `${d} ${C.MONTH_SHORT[m - 1]}`, status: st });
      }
      cur.setDate(cur.getDate() + 1);
    }
    const active = ch + cs + ci + ca + cc + cgh;
    const pct = active > 0 ? Math.round((ch / active) * 100) : 0;
    return { ch, cs, ci, ca, cc, cgh, clib, active, pct, dailyLogs };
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

    const filteredMps = lineManpowerList.filter(mp => {
      if (!C.matchesShiftFilter(mp.shift, shiftFilter)) return false;
      if (secFilter !== 'ALL' && (mp.section || '-') !== secFilter) return false;
      if (searchQ && !`${mp.name} ${mp.nik} ${mp.section || ''}`.toLowerCase().includes(searchQ)) return false;
      return true;
    });

    const tbody = document.getElementById('dossierTableBody');
    let sumH = 0, sumAbsent = 0, sumActive = 0;

    tbody.innerHTML = filteredMps.map((mp, idx) => {
      const r = collectMpAttendanceRange(mp, startDate, endDate);
      sumH += r.ch;
      sumAbsent += (r.cs + r.ci + r.ca + r.cc);
      sumActive += r.active;

      return `
        <tr class="clickable-row dossier-mp-row" data-nik="${C.escapeHtml(mp.nik)}" title="Klik 2x untuk membuka grafik & detail per-MP">
          <td class="text-center mono" style="color:#64748b;">${idx + 1}</td>
          <td class="mono" style="color:#475569;">${C.escapeHtml(mp.nik)}</td>
          <td style="font-weight:700;color:#0f172a;">${C.escapeHtml(mp.name)}</td>
          <td style="color:#475569;">${C.escapeHtml(mp.section || '-')}</td>
          <td style="color:#475569;">${C.escapeHtml(mp.shift)}</td>
          <td class="text-center" style="font-weight:700;color:#15803d;background:#f0fdf4;">${r.ch}</td>
          <td class="text-center" style="font-weight:600;color:#b45309;">${r.cs}</td>
          <td class="text-center" style="font-weight:600;color:#1d4ed8;">${r.ci}</td>
          <td class="text-center" style="font-weight:600;color:#b91c1c;">${r.ca}</td>
          <td class="text-center" style="font-weight:600;color:#7e22ce;">${r.cc}</td>
          <td class="text-center" style="font-weight:600;color:#0f766e;">${r.cgh}</td>
          <td class="text-center" style="color:#64748b;">${r.clib}</td>
          <td class="text-center" style="font-weight:600;">${(r.ch / weeks).toFixed(1)}</td>
          <td class="text-center" style="font-weight:600;">${(r.ch / months).toFixed(1)}</td>
          <td class="text-center" style="font-weight:700;color:${r.pct >= 95 ? '#059669' : r.pct >= 85 ? '#d97706' : '#dc2626'};">${r.pct}%</td>
        </tr>
      `;
    }).join('') || `<tr><td colspan="15" style="text-align:center;padding:28px;color:#64748b;">Tidak ada data untuk ditampilkan.</td></tr>`;

    const periodRatio = sumActive > 0 ? Math.round((sumH / sumActive) * 100) : 0;
    const overallWeekly = filteredMps.length > 0 ? (sumH / filteredMps.length / weeks).toFixed(1) : '0.0';

    document.getElementById('dossierDaysCount').textContent = `${totalCalDays} Hari`;
    document.getElementById('dossierWeeklyAvg').textContent = `${overallWeekly} Hr/Mgg`;
    document.getElementById('dossierPeriodRatio').textContent = `${periodRatio}%`;
    document.getElementById('dossierTotalAbsent').textContent = `${sumAbsent} Hari`;
  }

  function openIndividualDossierModal(nik) {
    const mp = lineManpowerList.find(m => m.nik === nik);
    if (!mp) return;
    activeDossierMp = mp;

    const tenure = C.calculateTenure(mp.joinDate);
    const idInfo = C.getIdentityInfo(mp);
    document.getElementById('mpDossierTitle').textContent = `Dossier Absensi — ${mp.name}`;
    document.getElementById('mpDossierSub').textContent =
      `NIK ${mp.nik} · ${mp.section || '-'} · ${mp.shift} · Masa Kerja: ${tenure.formatted}${idInfo.history.length ? ` · ${idInfo.history.length}x Perubahan NIK` : ''}`;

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
    if (preset === '3m') {
      start.setMonth(start.getMonth() - 3);
    } else if (preset === '1y') {
      start.setFullYear(start.getFullYear() - 1);
    } else if (preset === 'all') {
      const stored = C.listStoredMonths(STORE_PREFIX, ACTIVE_LINE);
      if (stored.length > 0) {
        start = new Date(stored[0].year, stored[0].month - 1, 1);
      } else if (activeDossierMp && activeDossierMp.joinDate) {
        start = C.parseFlexibleDate(activeDossierMp.joinDate) || new Date(today.getFullYear(), 0, 1);
      } else {
        start = new Date(today.getFullYear(), 0, 1);
      }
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

    const r = collectMpAttendanceRange(activeDossierMp, startDate, endDate);
    const totalDays = Math.floor((endDate - startDate) / (1000 * 60 * 60 * 24)) + 1;
    const weeks = Math.max(1, totalDays / 7);
    const months = Math.max(1, totalDays / 30);

    document.getElementById('mpDossierKpis').innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Rasio Kehadiran</span>
        <span class="kpi-value tabular" style="font-size:22px;color:#059669;">${r.pct}%</span>
        <span class="kpi-sub">${r.ch} Hadir / ${r.active} Hari Aktif</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Sakit / Izin / Cuti / GH</span>
        <span class="kpi-value tabular" style="font-size:20px;color:#2563eb;">${r.cs} / ${r.ci} / ${r.cc} / ${r.cgh}</span>
        <span class="kpi-sub">Alpha: <strong style="color:#dc2626;">${r.ca}</strong> · Libur: ${r.clib}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Rata-Rata Hadir / Minggu</span>
        <span class="kpi-value tabular" style="font-size:22px;">${(r.ch / weeks).toFixed(1)} Hr</span>
        <span class="kpi-sub">Periode ${totalDays} hari kalender</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Rata-Rata Hadir / Bulan</span>
        <span class="kpi-value tabular" style="font-size:22px;">${(r.ch / months).toFixed(1)} Hr</span>
        <span class="kpi-sub">Estimasi per 30 hari</span>
      </div>
    `;

    const chartLogs = r.dailyLogs.filter(x => x.status !== 'LIBUR');
    C.renderLineChart(document.getElementById('mpDossierChart'), {
      labels: chartLogs.map(x => x.label),
      yMax: 100,
      yUnit: '%',
      series: [{
        label: 'Status Hadir',
        data: chartLogs.map(x => (x.status === 'H' ? 100 : 0)),
        color: '#059669',
        fill: '#10b981'
      }]
    });

    const statusDesc = {
      H: 'Hadir (✓)',
      S: 'Sakit',
      I: 'Izin',
      A: 'Alpha (Tanpa Keterangan)',
      C: 'Cuti',
      GH: 'Ganti Hari',
      LIBUR: 'Libur / Tidak Ikut CC'
    };

    const tbody = document.getElementById('mpDossierDetailBody');
    tbody.innerHTML = r.dailyLogs.slice().reverse().map(log => `
      <tr>
        <td class="mono">${C.formatDisplayDate(log.iso)}</td>
        <td class="text-center ${statusClass(log.status)}" style="width:90px;">${statusDisplayChar(log.status)}</td>
        <td>${statusDesc[log.status] || log.status}</td>
      </tr>
    `).join('') || `<tr><td colspan="3" style="text-align:center;padding:24px;color:#64748b;">Belum ada catatan absensi pada rentang ini.</td></tr>`;
  }

  function exportIndividualMpExcel() {
    if (!activeDossierMp) return;
    const startVal = document.getElementById('mpDossierStart').value;
    const endVal = document.getElementById('mpDossierEnd').value;
    const startDate = C.parseFlexibleDate(startVal);
    const endDate = C.parseFlexibleDate(endVal);
    const r = collectMpAttendanceRange(activeDossierMp, startDate, endDate);
    const tenure = C.calculateTenure(activeDossierMp.joinDate);

    const summaryHtml = `
      <table>
        <tr><th>Nama</th><td>${C.escapeHtml(activeDossierMp.name)}</td><th>NIK</th><td>="${C.escapeHtml(activeDossierMp.nik)}"</td></tr>
        <tr><th>Line / Section</th><td>${C.escapeHtml(ACTIVE_LINE)} / ${C.escapeHtml(activeDossierMp.section || '-')}</td><th>Shift</th><td>${C.escapeHtml(activeDossierMp.shift)}</td></tr>
        <tr><th>Join Date</th><td>${C.formatDisplayDate(activeDossierMp.joinDate)}</td><th>Masa Kerja</th><td>${C.escapeHtml(tenure.formatted)}</td></tr>
        <tr><th>Total Hadir</th><td>${r.ch}</td><th>Rasio Kehadiran</th><td>${r.pct}%</td></tr>
        <tr><th>S / I / A / C / GH / Libur</th><td colspan="3">${r.cs} / ${r.ci} / ${r.ca} / ${r.cc} / ${r.cgh} / ${r.clib}</td></tr>
      </table>
      ${document.getElementById('mpDossierDetailTable').outerHTML}
    `;
    const safeName = activeDossierMp.name.replace(/[^a-zA-Z0-9_-]/g, '_');
    C.exportHtmlTableToExcel(
      `Dossier Absensi Personal - ${activeDossierMp.name} (${startVal} s/d ${endVal})`,
      summaryHtml,
      `Dossier_Absensi_${safeName}_${startVal}_sd_${endVal}.xls`
    );
  }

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
      container.innerHTML = `<div class="empty-state" style="padding:24px;"><div class="empty-state-desc">Belum ada manpower di line ini.</div></div>`;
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
      !existing.has(m.nik) &&
      !existing.has(C.normalizeNikKey(m.nik)) &&
      (!q || `${m.name} ${m.nik} ${m.line || ''}`.toLowerCase().includes(q))
    );

    if (pool.length === 0) {
      container.innerHTML = `<div class="empty-state" style="padding:24px;"><div class="empty-state-desc">Tidak ada manpower tambahan yang tersedia.</div></div>`;
      return;
    }

    container.innerHTML = pool.map(mp => `
      <div class="mp-list-row">
        <div>
          <div style="font-size:12.5px;font-weight:700;">${C.escapeHtml(mp.name)}</div>
          <div class="mono" style="font-size:11px;color:#64748b;">${C.escapeHtml(mp.nik)} · ${C.escapeHtml(mp.line || '-')} · ${C.escapeHtml(mp.section || '-')}</div>
        </div>
        <div style="display:flex;gap:6px;align-items:center;">
          <select class="ctrl-select sel-add-shift" id="addShift_${C.escapeHtml(mp.nik)}" style="height:32px;">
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

  function switchView(view) {
    activeView = view;
    ['grid', 'charts', 'dossier'].forEach(v => {
      const cap = v === 'grid' ? 'Grid' : v === 'charts' ? 'Charts' : 'Dossier';
      const pane = document.getElementById(`view${cap}`);
      const tab = document.getElementById(`tabBtn${cap}`);
      if (pane) pane.classList.toggle('hidden', v !== view);
      if (tab) tab.classList.toggle('active', v === view);
    });
    document.getElementById('mainToolbar').classList.toggle('hidden', view === 'dossier');
    refreshTodayBtn();
    if (view === 'charts') renderDashboardCharts();
    if (view === 'dossier') renderDossierTable();
    notifyParent({ type: 'viewSynced', module: 'abs', view });
  }

  function exportGridCsv() {
    const daysInMonth = new Date(currentYear, currentMonth, 0).getDate();
    const mpList = getActiveManpower();
    const csv = [];

    const header = ['NO', 'NIK', 'NAMA MANPOWER', 'SECTION', 'SHIFT'];
    for (let d = 1; d <= daysInMonth; d++) header.push(`Tgl ${d}`);
    header.push('HADIR', 'SAKIT', 'IZIN', 'ALPHA', 'CUTI', 'GH', '% KEHADIRAN');
    csv.push(header.join(','));

    mpList.forEach((mp, i) => {
      const row = [i + 1, `="${mp.nik}"`, `"${mp.name}"`, `"${mp.section || '-'}"`, `"${mp.shift}"`];
      let ch = 0, cs = 0, ci = 0, ca = 0, cc = 0, cgh = 0;
      for (let d = 1; d <= daysInMonth; d++) {
        const st = getStatus(mp, currentYear, currentMonth, d);
        if (st === 'H') ch++;
        else if (st === 'S') cs++;
        else if (st === 'I') ci++;
        else if (st === 'A') ca++;
        else if (st === 'C') cc++;
        else if (st === 'GH') cgh++;
        row.push(st);
      }
      const tot = ch + cs + ci + ca + cc + cgh;
      const pct = tot > 0 ? Math.round((ch / tot) * 100) : 0;
      row.push(ch, cs, ci, ca, cc, cgh, `${pct}%`);
      csv.push(row.join(','));
    });

    const blob = new Blob([csv.join('\n')], { type: 'text/csv;charset=utf-8;' });
    C.downloadBlob(blob, `Attendance_${ACTIVE_LINE}_${currentYear}_${C.pad2(currentMonth)}.csv`);
  }

  function bindEvents() {
    document.querySelectorAll('.nav-tab').forEach(btn => {
      if (!btn.dataset.view) return;
      btn.addEventListener('click', () => switchView(btn.dataset.view));
    });

    document.getElementById('shiftFilter').addEventListener('change', (e) => {
      currentShift = e.target.value;
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
    });
    document.getElementById('searchInput').addEventListener('input', () => renderTable());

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

    document.getElementById('gridScrollContainer').addEventListener('scroll', refreshTodayBtn);
    window.addEventListener('resize', refreshTodayBtn);
    document.getElementById('floatingTodayBtn').addEventListener('click', jumpToToday);

    const btnOpenMpMgmt = document.getElementById('btnOpenMpMgmt');
    const btnOpenBulkEdit = document.getElementById('btnOpenBulkEdit');
    const btnOpenInputChoice = document.getElementById('btnOpenInputChoice');
    const btnForceRefreshLine = document.getElementById('btnForceRefreshLine');

    const btnExportCsv = document.getElementById('btnExportCsv');
    if (btnForceRefreshLine) {
      btnForceRefreshLine.addEventListener('click', forceRefreshDirectFromGsheets);
    }
    if (btnExportCsv) {
      btnExportCsv.addEventListener('click', exportGridCsv);
    }
    if (!IS_LEADER) {
      if (btnOpenMpMgmt) btnOpenMpMgmt.addEventListener('click', openMpManagementModal);
      if (btnOpenBulkEdit) btnOpenBulkEdit.addEventListener('click', openBulkEditModal);
      if (btnOpenInputChoice) btnOpenInputChoice.addEventListener('click', openModeChoiceModal);
    }

    document.getElementById('btnCloseModeChoice').addEventListener('click', closeModeChoiceModal);
    document.getElementById('btnChooseHkw').addEventListener('click', () => openAttendanceInputModal('HKW'));
    document.getElementById('btnChooseCc').addEventListener('click', () => openCcSelectModal(false));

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
      openAttendanceInputModal('CC');
    });

    document.getElementById('btnCloseAttendanceModal').addEventListener('click', closeAttendanceModal);
    document.getElementById('modalDate').addEventListener('change', renderModalMpList);
    document.getElementById('modalShift').addEventListener('change', renderModalMpList);
    document.getElementById('modalSearch').addEventListener('input', filterModalMpList);
    document.getElementById('btnBackToEditCc').addEventListener('click', () => {
      closeAttendanceModal();
      openCcSelectModal(true);
    });
    document.getElementById('chkHadirSemua').addEventListener('change', (e) => applyHadirSemua(e.target.checked));

    const modalMpContainer = document.getElementById('modalMpContainer');
    const setDailyRowAnchor = (row, shouldFocusCell) => {
      if (!row) return;
      const visibleRows = Array.from(modalMpContainer.querySelectorAll('.mp-modal-row'))
        .filter(r => r.style.display !== 'none');
      const vIdx = visibleRows.indexOf(row);
      if (vIdx !== -1) activeInputPasteRowIdx = vIdx;
      modalMpContainer.querySelectorAll('.mp-modal-row.is-paste-anchor-row')
        .forEach(r => r.classList.remove('is-paste-anchor-row'));
      modalMpContainer.querySelectorAll('td.is-paste-anchor')
        .forEach(td => td.classList.remove('is-paste-anchor'));
      row.classList.add('is-paste-anchor-row');
      const pasteTd = row.querySelector('.att-daily-paste-cell');
      if (pasteTd) {
        pasteTd.classList.add('is-paste-anchor');
        if (shouldFocusCell) pasteTd.focus({ preventScroll: true });
      }
      updateDailyAnchorLabel();
    };

    modalMpContainer.addEventListener('mousedown', (e) => {
      const th = e.target.closest('th[data-paste-col]');
      if (th) {
        const firstVisible = Array.from(modalMpContainer.querySelectorAll('.mp-modal-row'))
          .find(r => r.style.display !== 'none');
        if (firstVisible) setDailyRowAnchor(firstVisible, true);
        return;
      }
      const row = e.target.closest('.mp-modal-row');
      if (row) {
        const isRadioBtn = Boolean(e.target.closest('.abs-radio-btn'));
        setDailyRowAnchor(row, !isRadioBtn);
      }
    });

    modalMpContainer.addEventListener('focusin', (e) => {
      const row = e.target.closest('.mp-modal-row');
      if (row) setDailyRowAnchor(row, false);
    });

    modalMpContainer.addEventListener('click', (e) => {
      const row = e.target.closest('.mp-modal-row');
      const btn = e.target.closest('.abs-radio-btn');
      if (!btn || !row) return;
      setDailyRowAnchor(row, true);
      const val = btn.dataset.val;
      row.dataset.status = val;
      row.querySelectorAll('.abs-radio-btn').forEach(b => {
        b.className = 'abs-radio-btn' + (b.dataset.val === val ? ` sel-${val}` : '');
      });
      syncHadirSemuaCheckbox();
      renderAbsentSideModalCard();
    });

    const absentSideListEl = document.getElementById('absentSideListContainer');
    if (absentSideListEl) {
      absentSideListEl.addEventListener('change', (e) => {
        const sel = e.target.closest('.absent-side-select');
        if (!sel) return;
        const nik = sel.dataset.nik;
        const newVal = sel.value || 'H';
        const rows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
        const targetRow = rows.find(r => r.dataset.nik === nik);
        if (targetRow) {
          targetRow.dataset.status = newVal;
          targetRow.querySelectorAll('.abs-radio-btn').forEach(b => {
            b.className = 'abs-radio-btn' + (b.dataset.val === newVal ? ` sel-${newVal}` : '');
          });
          syncHadirSemuaCheckbox();
          renderAbsentSideModalCard();
        }
      });

      absentSideListEl.addEventListener('click', (e) => {
        if (e.target.closest('.absent-side-select')) return;
        const sideRow = e.target.closest('.absent-side-row');
        if (sideRow) {
          const nik = sideRow.dataset.nik;
          const rows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'));
          const targetRow = rows.find(r => r.dataset.nik === nik);
          if (targetRow) {
            if (targetRow.style.display === 'none') {
              document.getElementById('modalSearch').value = '';
              filterModalMpList();
            }
            targetRow.scrollIntoView({ behavior: 'smooth', block: 'center' });
            targetRow.classList.add('modal-row-flash');
            setTimeout(() => targetRow.classList.remove('modal-row-flash'), 900);
          }
        }
      });
    }

    document.getElementById('btnSaveAttendance').addEventListener('click', saveModalAttendance);

    // Quick Paste Drawer & Clipboard Handler (Input Absensi Harian)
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

    // Quick Paste Drawer & Clipboard Handler (Edit Absensi Multi-Hari)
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

    // Direct Ctrl+V paste listener (capture phase) when Input or Bulk Edit modal is open
    document.addEventListener('paste', (e) => {
      const bulkModal = document.getElementById('bulkEditModal');
      const attModal = document.getElementById('attendanceModal');
      const targetEl = (e.target && e.target.nodeType === 1) ? e.target : document.activeElement;
      const activeEl = document.activeElement;
      const checkEl = targetEl || activeEl;
      const isTextControl = checkEl && (
        checkEl.tagName === 'TEXTAREA' ||
        (checkEl.tagName === 'INPUT' && !['checkbox', 'radio', 'button'].includes((checkEl.type || '').toLowerCase()))
      );

      if (bulkModal && !bulkModal.classList.contains('hidden')) {
        if (isTextControl) return;
        const focusedCell = (targetEl && targetEl.closest && targetEl.closest('.bulk-cell')) ||
          (activeEl && activeEl.closest && activeEl.closest('.bulk-cell'));
        if (focusedCell) {
          activeBulkAnchor = {
            rowIdx: Number(focusedCell.dataset.row) || 0,
            colIdx: Number(focusedCell.dataset.col) || 0
          };
          updateBulkAnchorLabel();
        }
        const text = extractPasteTextFromEvent(e);
        if (!text || !text.trim()) return;
        e.preventDefault();
        e.stopPropagation();
        applyPasteToBulkModal(text, 'shortcut');
        return;
      }

      if (attModal && !attModal.classList.contains('hidden')) {
        if (isTextControl) return;
        const focusedRow = (targetEl && targetEl.closest && targetEl.closest('#modalMpContainer .mp-modal-row')) ||
          (activeEl && activeEl.closest && activeEl.closest('#modalMpContainer .mp-modal-row'));
        if (focusedRow) {
          const visibleRows = Array.from(document.querySelectorAll('#modalMpContainer .mp-modal-row'))
            .filter(r => r.style.display !== 'none');
          const vIdx = visibleRows.indexOf(focusedRow);
          if (vIdx !== -1) activeInputPasteRowIdx = vIdx;
        }
        const text = extractPasteTextFromEvent(e);
        if (!text || !text.trim()) return;
        e.preventDefault();
        e.stopPropagation();
        applyPasteToDailyModal(text, 'shortcut');
      }
    }, true);

    document.getElementById('btnCloseBulkEdit').addEventListener('click', closeBulkEditModal);
    ['bulkStartDate', 'bulkEndDate', 'bulkShiftFilter', 'bulkSectionFilter'].forEach(id => {
      document.getElementById(id).addEventListener('change', renderBulkEditTable);
    });
    document.getElementById('bulkSearch').addEventListener('input', renderBulkEditTable);

    const bulkWrapEl = document.getElementById('bulkEditTableWrap');
    const setBulkAnchor = (sel, shouldFocus) => {
      if (!sel || !sel.classList.contains('bulk-cell')) return;
      activeBulkAnchor = {
        rowIdx: Number(sel.dataset.row) || 0,
        colIdx: Number(sel.dataset.col) || 0
      };
      bulkWrapEl.querySelectorAll('td.is-paste-anchor').forEach(td => td.classList.remove('is-paste-anchor'));
      if (sel.parentElement) sel.parentElement.classList.add('is-paste-anchor');
      if (shouldFocus) sel.focus({ preventScroll: true });
      updateBulkAnchorLabel();
    };
    bulkWrapEl.addEventListener('focusin', (e) => setBulkAnchor(e.target.closest('.bulk-cell'), false));
    bulkWrapEl.addEventListener('mousedown', (e) => {
      if (e.target.closest('.bulk-hadir-all') || e.target.closest('label')) return;
      const th = e.target.closest('th[data-paste-col]');
      if (th) {
        e.preventDefault();
        const colIdx = Number(th.dataset.pasteCol) || 0;
        const firstCell = bulkWrapEl.querySelector(`.bulk-cell[data-row="0"][data-col="${colIdx}"]`);
        if (firstCell) setBulkAnchor(firstCell, true);
        return;
      }
      const td = e.target.closest('td');
      const tr = e.target.closest('tr');
      const sel = e.target.closest('.bulk-cell') ||
        (td && td.querySelector('.bulk-cell')) ||
        (tr && tr.querySelector('.bulk-cell'));
      if (!sel) return;
      const selTd = sel.parentElement;
      const alreadyActive = selTd && selTd.classList.contains('is-paste-anchor') && document.activeElement === sel;
      if (!alreadyActive) {
        // Klik pertama memilih sel sebagai titik awal paste tanpa membuka dropdown native (agar Ctrl+V langsung bekerja di sel)
        e.preventDefault();
        setBulkAnchor(sel, true);
      } else {
        setBulkAnchor(sel, false);
      }
    });
    bulkWrapEl.addEventListener('keydown', (e) => {
      const sel = e.target.closest('.bulk-cell');
      if (!sel || e.ctrlKey || e.metaKey || e.altKey) return;
      const keyMap = { h: 'H', s: 'S', i: 'I', a: 'A', c: 'C', g: 'GH', l: 'LIBUR' };
      const k = (e.key || '').toLowerCase();
      if (k === 'backspace' || k === 'delete') {
        e.preventDefault();
        sel.value = '';
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      } else if (keyMap[k]) {
        e.preventDefault();
        sel.value = keyMap[k];
        sel.dispatchEvent(new Event('change', { bubbles: true }));
      }
    });

    bulkWrapEl.addEventListener('change', (e) => {
      if (e.target.classList.contains('bulk-hadir-all')) {
        const col = e.target.dataset.col;
        if (e.target.checked) {
          bulkWrapEl.querySelectorAll(`.bulk-cell[data-col="${col}"]`).forEach(sel => {
            sel.value = 'H';
            sel.parentElement.className = statusClass('H') + (sel.parentElement.classList.contains('is-paste-anchor') ? ' is-paste-anchor' : '');
          });
        }
      } else if (e.target.classList.contains('bulk-cell')) {
        const sel = e.target;
        sel.parentElement.className = statusClass(sel.value) + (sel.parentElement.classList.contains('is-paste-anchor') ? ' is-paste-anchor' : '');
        const col = sel.dataset.col;
        const allCells = Array.from(bulkWrapEl.querySelectorAll(`.bulk-cell[data-col="${col}"]`));
        const chk = bulkWrapEl.querySelector(`.bulk-hadir-all[data-col="${col}"]`);
        if (chk) chk.checked = allCells.length > 0 && allCells.every(c => c.value === 'H');
      }
    });
    document.getElementById('btnSaveBulkEdit').addEventListener('click', saveBulkEdit);

    ['dossierStartDate', 'dossierEndDate', 'dossierShiftFilter', 'dossierSectionFilter'].forEach(id => {
      document.getElementById(id).addEventListener('change', renderDossierTable);
    });
    document.getElementById('dossierSearch').addEventListener('input', renderDossierTable);
    document.getElementById('btnExportDossierExcel').addEventListener('click', () => {
      const s = document.getElementById('dossierStartDate').value;
      const e = document.getElementById('dossierEndDate').value;
      C.exportHtmlTableToExcel(
        `DOSSIER REKAPITULASI ABSENSI - LINE ${ACTIVE_LINE} (${s} s/d ${e})`,
        document.getElementById('dossierTable').outerHTML,
        `Dossier_Absensi_${ACTIVE_LINE}_${s}_sd_${e}.xls`
      );
    });

    document.getElementById('dossierTableBody').addEventListener('dblclick', (e) => {
      const row = e.target.closest('.dossier-mp-row');
      if (row) openIndividualDossierModal(row.dataset.nik);
    });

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
      lineManpowerList = lineManpowerList.filter(m => !isTarget(m));
      C.saveLineRoster(ACTIVE_LINE, lineManpowerList);

      const curAch = C.loadAchievementLineRoster(ACTIVE_LINE);
      const updatedAch = curAch.filter(m => !isTarget(m));
      C.saveAchievementLineRoster(ACTIVE_LINE, updatedAch);

      notifyParent({
        type: 'rosterUpdated',
        sourceModule: 'abs',
        scope: 'both',
        excludedNik: targetNik,
        line: ACTIVE_LINE,
        lineRoster: lineManpowerList,
        achRoster: updatedAch,
        masterPool: masterManpowerPool
      });

      // 2. Refresh UI immediately before awaiting background cloud notifications
      cancelDeleteMp();
      populateSectionDropdowns();
      renderMpManagementList();
      renderGdocsPoolList();
      renderTable();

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
      lineManpowerList = (res && res.lineRoster) || C.loadLineRoster(ACTIVE_LINE);
      const updatedAch = (res && res.achRoster) || C.loadAchievementLineRoster(ACTIVE_LINE);

      notifyParent({
        type: 'rosterUpdated',
        sourceModule: 'abs',
        scope: 'both',
        excludedNik: targetNik,
        madeIndirectNik: targetNik,
        line: ACTIVE_LINE,
        lineRoster: lineManpowerList,
        achRoster: updatedAch,
        masterPool: masterManpowerPool
      });

      C.showToast(`${mpName} dijadikan INDIRECT (dikeluarkan dari Achievements saja, tetap di Absensi & tersinkron ke Supabase + GSheets).`);
      cancelDeleteMp();
      populateSectionDropdowns();
      renderMpManagementList();
      renderTable();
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
      C.unexcludeMpFromModule(ACTIVE_LINE, 'abs', mp);
      if (typeof C.resolveOrphanMpAlert === 'function') {
        void C.resolveOrphanMpAlert(mp.nik, ACTIVE_LINE);
      }
      const selShift = document.getElementById(`addShift_${nik}`)?.value || mp.shift;
      lineManpowerList.push({ ...mp, shift: selShift });
      lineManpowerList.sort((a, b) => a.shift.localeCompare(b.shift) || a.name.localeCompare(b.name));
      C.saveLineRoster(ACTIVE_LINE, lineManpowerList);
      notifyParent({
        type: 'rosterUpdated',
        sourceModule: 'abs',
        scope: 'abs',
        addedNik: mp.nik,
        line: ACTIVE_LINE,
        lineRoster: lineManpowerList,
        masterPool: masterManpowerPool
      });
      populateSectionDropdowns();
      renderGdocsPoolList();
      renderTable();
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

    bindTableHoverPopovers();

    let messageRenderTimer = null;
    let pendingMsgFlags = { sections: false, modals: false, toastSilent: true, reloadRoster: false };

    function scheduleMessageRender(opts) {
      if (opts) {
        if (opts.sections) pendingMsgFlags.sections = true;
        if (opts.modals) pendingMsgFlags.modals = true;
        if (opts.reloadRoster) pendingMsgFlags.reloadRoster = true;
        if (opts.toastSilent === false) pendingMsgFlags.toastSilent = false;
      }
      if (messageRenderTimer) clearTimeout(messageRenderTimer);
      messageRenderTimer = setTimeout(() => {
        messageRenderTimer = null;
        const flags = pendingMsgFlags;
        pendingMsgFlags = { sections: false, modals: false, toastSilent: true, reloadRoster: false };
        if (flags.reloadRoster) {
          reloadFromUnifiedStorage(flags.toastSilent);
          return;
        }
        if (flags.sections) populateSectionDropdowns();
        renderTable();
        if (flags.modals) {
          const mpModal = document.getElementById('mpManagementModal');
          if (mpModal && !mpModal.classList.contains('hidden')) {
            renderMpManagementList();
            renderGdocsPoolList();
          }
        }
        if (activeView === 'charts') renderDashboardCharts();
        if (activeView === 'dossier') renderDossierTable();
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
      } else if (msg.type === 'onTabActivated') {
        if (msg.playEntrance) pendingGridEntrance = true;
        refreshTodayBtn();
        scheduleMessageRender({});
      } else if (msg.type === 'refreshAttendanceFromParent') {
        if (Array.isArray(msg.months)) {
          msg.months.forEach(item => {
            if (item && item.year && item.month && item.attendanceStore) {
              C.saveMonthStore('attendance', ACTIVE_LINE, item.year, item.month, item.attendanceStore);
              delete monthDataCache[getMonthKey(item.year, item.month)];
            }
          });
        } else if (msg.year && msg.month && msg.attendanceStore) {
          C.saveMonthStore('attendance', ACTIVE_LINE, msg.year, msg.month, msg.attendanceStore);
          delete monthDataCache[getMonthKey(msg.year, msg.month)];
        }
        if (msg.year && msg.month && msg.attendanceMeta) {
          C.saveMonthStore('attendance_meta', ACTIVE_LINE, msg.year, msg.month, msg.attendanceMeta);
        }
        scheduleMessageRender({});
      } else if (msg.type === 'cloudDataUpdated') {
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
          masterManpowerPool = C.getMasterPool();
          if (Array.isArray(msg.lineRoster)) {
            C.saveLineRoster(ACTIVE_LINE, msg.lineRoster);
            lineManpowerList = C.loadLineRoster(ACTIVE_LINE);
          } else {
            initDefaultLineManpower([]);
          }
        }
        if (msg.year && msg.month && msg.attendanceStore) {
          C.saveMonthStore('attendance', ACTIVE_LINE, msg.year, msg.month, msg.attendanceStore);
          delete monthDataCache[getMonthKey(msg.year, msg.month)];
        }
        scheduleMessageRender({ sections: true, modals: true });
      } else if (msg.type === 'cloudSyncStarted') {
        loadedCloudMonths.clear();
        if (!parentSyncToken) {
          parentSyncToken = true;
          beginLoadStage('master', 25);
        }
        renderTable();
      } else if (msg.type === 'cloudSyncFinished') {
        if (parentSyncToken) {
          parentSyncToken = false;
          endLoadStage();
        }
      } else if (msg.type === 'forceRefreshedFromCloud') {
        if (messageRenderTimer) { clearTimeout(messageRenderTimer); messageRenderTimer = null; }
        monthDataCache = {};
        loadedCloudMonths.clear();
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
        }
        if (Array.isArray(msg.lineRoster)) {
          C.saveLineRoster(ACTIVE_LINE, msg.lineRoster);
        }
        if (msg.year && msg.month && msg.attendanceStore) {
          C.saveMonthStore('attendance', ACTIVE_LINE, msg.year, msg.month, msg.attendanceStore);
          loadedCloudMonths.add(getMonthKey(msg.year, msg.month));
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
        loadedCloudMonths.add(getMonthKey(currentYear, currentMonth));
        masterManpowerPool = C.getMasterPool();
        lineManpowerList = C.loadLineRoster(ACTIVE_LINE);
        populateSectionDropdowns();
        pendingGridEntrance = true;
        if (parentSyncToken) {
          parentSyncToken = false;
          endLoadStage();
        } else {
          renderTable();
          if (activeView === 'charts') renderDashboardCharts();
          if (activeView === 'dossier') renderDossierTable();
        }
        const modalEl = document.getElementById('attendanceModal');
        if (modalEl && !modalEl.classList.contains('hidden')) renderModalMpList();
        const bulkEl = document.getElementById('bulkEditModal');
        if (bulkEl && !bulkEl.classList.contains('hidden')) renderBulkEditTable();
      } else if (msg.type === 'refreshRoster') {
        const appliesToAbs = !msg.scope || msg.scope === 'abs' || msg.scope === 'both';
        if (msg.excludedNik && appliesToAbs && !msg.madeIndirectNik) {
          C.excludeMpFromModule(ACTIVE_LINE, 'abs', msg.excludedNik, { localOnly: true });
        }
        if (msg.addedNik && appliesToAbs) {
          C.unexcludeMpFromModule(ACTIVE_LINE, 'abs', msg.addedNik, { localOnly: true });
        }
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
        }
        if (appliesToAbs && Array.isArray(msg.lineRoster)) {
          C.saveLineRoster(ACTIVE_LINE, msg.lineRoster);
        }
        if (appliesToAbs) {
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
    loadedCloudMonths.clear();
    beginLoadStage('master', 25);
    renderTable();
    try {
      monthDataCache = {};
      const res = await C.forceRefreshLineFromGsheets(ACTIVE_LINE, currentYear, currentMonth, { module: 'abs' });
      masterManpowerPool = C.getMasterPool();
      lineManpowerList = C.loadLineRoster(ACTIVE_LINE);
      if (res && res.year && res.month && (res.year !== currentYear || res.month !== currentMonth)) {
        currentYear = res.year;
        currentMonth = res.month;
        pickerYear = currentYear;
        updateMonthPickerLabel();
      }
      loadedCloudMonths.add(getMonthKey(currentYear, currentMonth));
      populateSectionDropdowns();
      pendingGridEntrance = true;
      renderTable();
      if (activeView === 'charts') renderDashboardCharts();
      if (activeView === 'dossier') renderDossierTable();
      C.showToast(
        `Force Refresh selesai (${ACTIVE_LINE} · ${C.MONTH_LABELS[(res.month || currentMonth) - 1]} ${res.year || currentYear}): ${res.absEntries} absensi dimuat langsung dari Supabase.`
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
      endLoadStage();
    }
  }

  function reloadFromUnifiedStorage(silent) {
    masterManpowerPool = C.getMasterPool();
    lineManpowerList = C.loadLineRoster(ACTIVE_LINE);
    monthDataCache = {};
    populateSectionDropdowns();
    renderTable();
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

    buildAppDom();

    const today = new Date();
    const daysInCur = new Date(currentYear, currentMonth, 0).getDate();
    document.getElementById('modalDate').value = C.toISODate(today);
    document.getElementById('dossierStartDate').value = `${currentYear}-${C.pad2(currentMonth)}-01`;
    document.getElementById('dossierEndDate').value = `${currentYear}-${C.pad2(currentMonth)}-${C.pad2(daysInCur)}`;

    masterManpowerPool = C.getMasterPool();
    lineManpowerList = C.loadLineRoster(ACTIVE_LINE);
    if (masterManpowerPool.length > 0) {
      initDefaultLineManpower([]);
    }

    populateSectionDropdowns();
    bindEvents();
    notifyParent({ type: 'monthChanged', module: 'abs', year: currentYear, month: currentMonth });
    C.mountSyncBanner(ACTIVE_LINE, reloadFromUnifiedStorage);
    syncFromGoogleSheetsMaster(false);
    renderTable();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
