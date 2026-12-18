(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const LINES = (C.ALL_LINES || []).map(name => ({
    name,
    code: C.getLineCode(name),
    short: ({
      ACCESSORIES: 'ACC',
      CAT: 'CAT',
      CRIMPING: 'CRMP',
      CUTTING: 'CUT',
      JOINTING: 'JNT',
      MVVS: 'MVVS',
      SMV: 'SMV',
      'WIRE COLLECT': 'WC'
    })[name] || name.slice(0, 4)
  }));

  const params = new URLSearchParams(window.location.search);
  const reqMod = params.get('module');
  let activeModule = (reqMod === 'abs' || reqMod === 'ach') ? reqMod : 'overview';
  const reqLine = C.canonicalLineName(params.get('line') || '');
  let activeLine = (reqLine && LINES.some(l => l.name === reqLine))
    ? reqLine
    : (LINES[0] ? LINES[0].name : 'ACCESSORIES');
  const viewByModule = { abs: 'grid', ach: 'grid' };
  let loadedLineCode = '';
  let overviewLayout = 'cards'; // 'cards' | 'table'
  let leaderResumeController = null;

  const cachedActiveMonth = C.getActiveGsheetMonth() || { year: new Date().getFullYear(), month: new Date().getMonth() + 1 };
  let summaryYear = cachedActiveMonth.year;
  let summaryMonth = cachedActiveMonth.month;

  function isLeaderResumeActive() {
    return activeModule !== 'overview' && (viewByModule[activeModule] || 'grid') === 'resume';
  }

  function activateLeaderResume() {
    const pane = document.getElementById('leaderPaneResume');
    if (!pane || !window.ResumeReportModule || typeof window.ResumeReportModule.mountPage !== 'function') return;
    if (!leaderResumeController) {
      try {
        leaderResumeController = window.ResumeReportModule.mountPage(pane, {
          isModal: false,
          embeddedInLine: true,
          lockedLine: activeLine
        });
      } catch (err) {
        console.error('Gagal memuat ResumeReportModule di Leader:', err);
      }
    } else if (typeof leaderResumeController.setLine === 'function') {
      leaderResumeController.setLine(activeLine);
    } else if (typeof leaderResumeController.refresh === 'function') {
      leaderResumeController.refresh();
    }
  }

  function deactivateLeaderResume() {
    if (leaderResumeController && typeof leaderResumeController.onDeactivated === 'function') {
      leaderResumeController.onDeactivated();
    }
  }

  function postToFrame(mod, payload) {
    const frame = document.getElementById(mod === 'ach' ? 'leaderFrameAch' : 'leaderFrameAbs');
    if (frame && frame.contentWindow) {
      try {
        const targetOrigin = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : '*';
        frame.contentWindow.postMessage(payload, targetOrigin);
      } catch (_e) { /* ignore */ }
    }
  }

  function loadLineFramesIfChanged() {
    const code = C.getLineCode(activeLine);
    if (loadedLineCode === code) return;
    loadedLineCode = code;
    const fAbs = document.getElementById('leaderFrameAbs');
    const fAch = document.getElementById('leaderFrameAch');
    if (fAbs) fAbs.src = C.appUrl(`abs/abs-${code}.html?mode=leader&embedded=1`);
    if (fAch) fAch.src = C.appUrl(`ach/ach-${code}.html?mode=leader&embedded=1`);
  }

  function getLineMpList(lineName) {
    const roster = C.loadLineRoster(lineName);
    if (roster && roster.length > 0) return roster;
    const pool = C.getMasterPool();
    return pool.filter(m => (C.resolveMpCanonicalLine(m) || m.line) === lineName);
  }

  function collectLineSummary(lineName, year, month) {
    const mps = getLineMpList(lineName);
    const attMap = C.loadMonthStore('attendance', lineName, year, month, () => ({}));
    const achObj = C.loadMonthStore('achievements', lineName, year, month, () => ({ OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }));
    const daysInMonth = new Date(year, month, 0).getDate();

    let h = 0, s = 0, i = 0, a = 0, c = 0, gh = 0;
    let totalOut = 0, totalWos = 0, totalDt = 0;

    mps.forEach(mp => {
      for (let d = 1; d <= daysInMonth; d++) {
        const st = C.normalizeAttendanceCode(C.resolveMpDayValue(attMap, mp, d) || '');
        if (st === 'H') h++;
        else if (st === 'S') s++;
        else if (st === 'I') i++;
        else if (st === 'A') a++;
        else if (st === 'C') c++;
        else if (st === 'GH') gh++;

        const o = C.resolveMpDayValue(achObj.OUTPUT || {}, mp, d);
        const w = C.resolveMpDayValue(achObj.WOS || {}, mp, d);
        const dt = C.resolveMpDayValue(achObj.DOWNTIME || {}, mp, d);
        if (o !== undefined && !isNaN(Number(o))) totalOut += Number(o);
        if (w !== undefined && !isNaN(Number(w))) totalWos += Number(w);
        if (dt !== undefined && !isNaN(Number(dt))) totalDt += Number(dt);
      }
    });

    const absentTotal = s + i + a + c + gh;
    const activeTotal = h + absentTotal;
    const attPct = activeTotal > 0 ? Math.round((h / activeTotal) * 100) : 0;

    return {
      line: lineName,
      mpCount: mps.length,
      h, s, i, a, c, gh,
      absentTotal,
      activeTotal,
      attPct,
      totalOut,
      totalWos,
      totalDt
    };
  }

  function renderQuickLineStrip() {
    const strip = document.getElementById('leaderLineStrip');
    if (!strip) return;
    strip.innerHTML = LINES.map(l => {
      const cnt = getLineMpList(l.name).length;
      const isAct = l.name === activeLine;
      return `
        <button type="button" class="leader-line-btn ${isAct ? 'active' : ''}" data-line="${C.escapeHtml(l.name)}" title="Line ${C.escapeHtml(l.name)} (${cnt} MP)">
          <span>${C.escapeHtml(l.short)}</span>
          ${cnt > 0 ? `<span class="leader-line-count">${cnt}</span>` : ''}
        </button>
      `;
    }).join('');

    strip.querySelectorAll('.leader-line-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeLine = btn.dataset.line;
        updateView();
      });
    });
  }

  function renderOverview() {
    const kpiWrap = document.getElementById('leaderOverviewKpis');
    const contentWrap = document.getElementById('leaderOverviewContent');
    if (!kpiWrap || !contentWrap) return;

    const q = (document.getElementById('leaderOverviewSearch')?.value || '').trim().toLowerCase();
    const summaries = LINES.map(l => ({ ...l, ...collectLineSummary(l.name, summaryYear, summaryMonth) }));

    const grandMp = summaries.reduce((acc, x) => acc + x.mpCount, 0);
    const grandH = summaries.reduce((acc, x) => acc + x.h, 0);
    const grandActive = summaries.reduce((acc, x) => acc + x.activeTotal, 0);
    const grandAbsent = summaries.reduce((acc, x) => acc + x.absentTotal, 0);
    const grandOut = summaries.reduce((acc, x) => acc + x.totalOut, 0);
    const grandDt = summaries.reduce((acc, x) => acc + x.totalDt, 0);
    const avgAtt = grandActive > 0 ? Math.round((grandH / grandActive) * 100) : 0;

    kpiWrap.innerHTML = `
      <div class="kpi-card">
        <span class="kpi-label">Total Manpower (8 Line)</span>
        <span class="kpi-value tabular">${grandMp.toLocaleString()}</span>
        <span class="kpi-sub">Operator terdaftar di seluruh line produksi</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Rata-rata Kehadiran</span>
        <span class="kpi-value tabular" style="color:${avgAtt >= 90 ? '#059669' : avgAtt >= 75 ? '#d97706' : '#dc2626'};">${avgAtt}%</span>
        <span class="kpi-sub">${grandH.toLocaleString()} hari hadir · ${C.MONTH_LABELS[summaryMonth - 1]} ${summaryYear}</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Total Ketidakhadiran</span>
        <span class="kpi-value tabular" style="color:#d97706;">${grandAbsent.toLocaleString()}</span>
        <span class="kpi-sub">Gabungan S / I / A / C / GH seluruh line</span>
      </div>
      <div class="kpi-card">
        <span class="kpi-label">Total Output Produksi</span>
        <span class="kpi-value tabular" style="color:#2563eb;">${grandOut.toLocaleString()}</span>
        <span class="kpi-sub">Downtime total: ${grandDt.toLocaleString()} menit</span>
      </div>
    `;

    const visible = summaries.filter(x => !q || x.name.toLowerCase().includes(q) || x.short.toLowerCase().includes(q));

    if (overviewLayout === 'table') {
      const rows = visible.map(x => {
        const pctColor = x.attPct >= 90 ? '#059669' : x.attPct >= 75 ? '#d97706' : '#dc2626';
        return `
          <tr>
            <td style="font-weight:800;color:#0f172a;">${C.escapeHtml(x.name)}</td>
            <td class="text-center mono" style="font-weight:700;">${x.mpCount}</td>
            <td class="text-center mono" style="font-weight:800;color:${pctColor};">${x.attPct}%</td>
            <td class="text-center mono">${x.h}</td>
            <td class="text-center mono" style="color:#b45309;">${x.s}</td>
            <td class="text-center mono" style="color:#1d4ed8;">${x.i}</td>
            <td class="text-center mono" style="color:#dc2626;">${x.a}</td>
            <td class="text-center mono" style="color:#0f766e;">${x.gh}</td>
            <td class="text-center mono" style="color:#7e22ce;">${x.c}</td>
            <td class="text-right mono" style="font-weight:700;color:#2563eb;">${x.totalOut.toLocaleString()}</td>
            <td class="text-right mono">${x.totalWos.toLocaleString()}</td>
            <td class="text-right mono" style="color:${x.totalDt > 0 ? '#dc2626' : '#64748b'};">${x.totalDt.toLocaleString()}</td>
            <td class="text-right" style="white-space:nowrap;">
              <button type="button" class="btn btn-xs leader-jump-btn" data-line="${C.escapeHtml(x.name)}" data-mod="abs">Absensi</button>
              <button type="button" class="btn btn-xs leader-jump-btn" data-line="${C.escapeHtml(x.name)}" data-mod="ach" style="margin-left:4px;">Achievement</button>
            </td>
          </tr>
        `;
      }).join('');

      contentWrap.innerHTML = `
        <div class="panel-card">
          <div class="data-table-wrap">
            <table class="data-table">
              <thead>
                <tr>
                  <th>Line Produksi</th>
                  <th class="text-center">MP</th>
                  <th class="text-center">% Hadir</th>
                  <th class="text-center">H</th>
                  <th class="text-center">S</th>
                  <th class="text-center">I</th>
                  <th class="text-center">A</th>
                  <th class="text-center">GH</th>
                  <th class="text-center">C</th>
                  <th class="text-right">Output</th>
                  <th class="text-right">WOS</th>
                  <th class="text-right">DT (Mnt)</th>
                  <th class="text-right">Buka Detail</th>
                </tr>
              </thead>
              <tbody class="tabular">${rows || '<tr><td colspan="13" style="text-align:center;padding:24px;color:#64748b;">Line tidak ditemukan.</td></tr>'}</tbody>
            </table>
          </div>
        </div>
      `;
    } else {
      contentWrap.innerHTML = `
        <div class="leader-line-grid">
          ${visible.map(x => {
            const pctColor = x.attPct >= 90 ? '#059669' : x.attPct >= 75 ? '#d97706' : '#dc2626';
            return `
              <article class="leader-line-card">
                <div class="leader-card-top">
                  <div class="leader-card-name">${C.escapeHtml(x.name)}</div>
                  <span class="leader-card-mp">${x.mpCount} MP</span>
                </div>

                <div class="leader-att-bar-wrap">
                  <div class="leader-att-bar-head">
                    <span>Kehadiran (${x.h} H)</span>
                    <span class="leader-att-pct" style="color:${pctColor};">${x.attPct}%</span>
                  </div>
                  <div class="leader-progress-track">
                    <div class="leader-progress-fill" style="width:${x.attPct}%;background:${pctColor};"></div>
                  </div>
                </div>

                <div class="leader-absent-line">
                  <span class="leader-absent-chip st-S" title="Sakit">S:${x.s}</span>
                  <span class="leader-absent-chip st-I" title="Izin">I:${x.i}</span>
                  <span class="leader-absent-chip st-A" title="Alpha">A:${x.a}</span>
                  <span class="leader-absent-chip st-GH" title="Ganti Hari">GH:${x.gh}</span>
                  <span class="leader-absent-chip st-C" title="Cuti">C:${x.c}</span>
                </div>

                <div class="leader-mini-metrics">
                  <div class="leader-mini-item">
                    <span class="leader-mini-label">Output</span>
                    <span class="leader-mini-val" style="color:#2563eb;">${x.totalOut.toLocaleString()}</span>
                  </div>
                  <div class="leader-mini-item">
                    <span class="leader-mini-label">WOS</span>
                    <span class="leader-mini-val">${x.totalWos.toLocaleString()}</span>
                  </div>
                  <div class="leader-mini-item">
                    <span class="leader-mini-label">DT</span>
                    <span class="leader-mini-val" style="color:${x.totalDt > 0 ? '#dc2626' : '#64748b'};">${x.totalDt.toLocaleString()}</span>
                  </div>
                </div>

                <div class="leader-card-actions">
                  <button type="button" class="leader-card-btn btn-abs leader-jump-btn" data-line="${C.escapeHtml(x.name)}" data-mod="abs">Lihat Absensi</button>
                  <button type="button" class="leader-card-btn btn-ach leader-jump-btn" data-line="${C.escapeHtml(x.name)}" data-mod="ach">Achievement</button>
                </div>
              </article>
            `;
          }).join('')}
        </div>
      `;
    }

    contentWrap.querySelectorAll('.leader-jump-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        activeLine = btn.dataset.line;
        activeModule = btn.dataset.mod === 'ach' ? 'ach' : 'abs';
        updateView();
        postToFrame(activeModule, { type: 'onTabActivated' });
      });
    });
  }

  function updateView() {
    const isOverview = activeModule === 'overview';
    document.body.className = activeModule === 'ach' ? 'theme-ach' : activeModule === 'abs' ? 'theme-abs' : 'theme-adm';

    const btnOv = document.getElementById('leaderModOverview');
    const btnAbs = document.getElementById('leaderModAbs');
    const btnAch = document.getElementById('leaderModAch');
    if (btnOv) btnOv.className = `module-switch-btn ${isOverview ? 'active-overview' : ''}`;
    if (btnAbs) btnAbs.className = `module-switch-btn ${activeModule === 'abs' ? 'active-abs' : ''}`;
    if (btnAch) btnAch.className = `module-switch-btn ${activeModule === 'ach' ? 'active-ach' : ''}`;

    const sub = document.getElementById('leaderSubBadge');
    if (sub) {
      sub.textContent = isOverview
        ? `Ringkasan 8 Line · ${C.MONTH_LABELS[summaryMonth - 1]} ${summaryYear} · View Only`
        : `Line ${activeLine} · ${activeModule === 'abs' ? 'Absensi' : 'Achievements'} · View Only`;
    }

    const subbar = document.getElementById('leaderSubbar');
    const ovPane = document.getElementById('leaderOverviewPane');
    const stack = document.getElementById('leaderWorkspaceStack');
    if (subbar) subbar.classList.toggle('hidden', isOverview);
    if (ovPane) ovPane.classList.toggle('hidden', !isOverview);
    if (stack) stack.classList.toggle('hidden', isOverview);

    if (isOverview) {
      deactivateLeaderResume();
      renderOverview();
    } else {
      const tabTarget = document.getElementById('tabBtnTarget');
      if (tabTarget) tabTarget.classList.toggle('hidden', activeModule !== 'ach');

      const curView = viewByModule[activeModule] || 'grid';
      const isResumeView = curView === 'resume';
      const viewMap = { grid: 'Grid', charts: 'Charts', dossier: 'Dossier', resume: 'Resume', target: 'Target' };
      Object.keys(viewMap).forEach(v => {
        const btn = document.getElementById(`tabBtn${viewMap[v]}`);
        if (btn) btn.classList.toggle('active', v === curView);
      });

      renderQuickLineStrip();
      loadLineFramesIfChanged();

      const fAbs = document.getElementById('leaderFrameAbs');
      const fAch = document.getElementById('leaderFrameAch');
      const pResume = document.getElementById('leaderPaneResume');
      if (fAbs) fAbs.classList.toggle('active', activeModule === 'abs' && !isResumeView);
      if (fAch) fAch.classList.toggle('active', activeModule === 'ach' && !isResumeView);
      if (pResume) pResume.classList.toggle('active', isResumeView);

      if (isResumeView) {
        activateLeaderResume();
      } else {
        deactivateLeaderResume();
      }
    }

    try {
      const nextUrl = isOverview
        ? `${window.location.pathname}`
        : `${window.location.pathname}?line=${encodeURIComponent(activeLine)}&module=${activeModule}`;
      window.history.replaceState(null, '', nextUrl);
    } catch (_e) { /* ignore */ }
  }

  function buildDom() {
    const showHomeBtn = !C.isInIframe();
    const curYr = new Date().getFullYear();
    const years = [curYr - 1, curYr, curYr + 1];
    if (!years.includes(summaryYear)) years.push(summaryYear);
    years.sort((a, b) => a - b);

    document.body.innerHTML = `
      <header class="app-header">
        <div class="header-brand">
          <div class="brand-badge" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7-10-7-10-7Z"/><circle cx="12" cy="12" r="3"/></svg>
          </div>
          <div class="brand-titles">
            <h1 class="brand-title">LEADER MONITORING</h1>
            <p class="brand-sub" id="leaderSubBadge">Ringkasan 8 Line · View Only</p>
          </div>
        </div>

        <div class="header-center">
          <div class="module-switch" role="tablist" aria-label="Pilih Modul">
            <button type="button" class="module-switch-btn active-overview" id="leaderModOverview">Ringkasan 8 Line</button>
            <button type="button" class="module-switch-btn" id="leaderModAbs">Absensi</button>
            <button type="button" class="module-switch-btn" id="leaderModAch">Achievements</button>
          </div>
        </div>

        <div class="header-right">
          <span class="badge-viewonly" title="Akses Leader bersifat lihat saja tanpa hak input/edit/sinkronisasi">View Only</span>
          ${showHomeBtn ? `<span class="header-divider"></span><a href="${C.appUrl('index.html')}" class="btn btn-sm">${C.ICONS.home}<span>Portal</span></a>` : ''}
        </div>
      </header>

      <!-- Quick 1-Click Line Bar + View Tabs (Active on Absensi & Achievements) -->
      <div class="leader-subbar hidden" id="leaderSubbar" style="padding:4px 18px;">
        <div class="leader-line-strip" id="leaderLineStrip" role="tablist" aria-label="Pilih Line Produksi"></div>
        <nav class="nav-tabs" aria-label="Tampilan">
          <button type="button" class="nav-tab active" data-view="grid" id="tabBtnGrid">Sheet Grid</button>
          <button type="button" class="nav-tab" data-view="charts" id="tabBtnCharts">Insights &amp; Grafik</button>
          <button type="button" class="nav-tab" data-view="dossier" id="tabBtnDossier">Dossier MP</button>
          <button type="button" class="nav-tab" data-view="resume" id="tabBtnResume">Resume</button>
          <button type="button" class="nav-tab hidden" data-view="target" id="tabBtnTarget">Target Proses</button>
        </nav>
      </div>

      <!-- TAB 0: RINGKASAN 8 LINE -->
      <main class="leader-overview-pane custom-scroll" id="leaderOverviewPane">
        <div class="leader-overview-inner">
          <div class="leader-overview-head">
            <div>
              <h2 class="leader-overview-title">Ikhtisar Kehadiran &amp; Produksi Seluruh Line</h2>
              <p class="leader-overview-sub">Klik tombol <strong>Lihat Absensi</strong> atau <strong>Achievement</strong> pada kartu line untuk inspeksi detail secara instan.</p>
            </div>
            <div class="toolbar-group">
              <div class="search-box">
                ${C.ICONS.search}
                <input type="text" id="leaderOverviewSearch" class="ctrl-input" style="height:32px;width:155px;min-width:120px;padding-left:30px;" placeholder="Cari line...">
              </div>
              <select id="leaderSummaryMonth" class="ctrl-select" style="height:32px;">
                ${C.MONTH_LABELS.map((m, idx) => `<option value="${idx + 1}" ${idx + 1 === summaryMonth ? 'selected' : ''}>${m}</option>`).join('')}
              </select>
              <select id="leaderSummaryYear" class="ctrl-select" style="height:32px;">
                ${years.map(y => `<option value="${y}" ${y === summaryYear ? 'selected' : ''}>${y}</option>`).join('')}
              </select>
              <div class="segmented" style="height:32px;padding:2px;">
                <button type="button" class="seg-btn active" id="btnLayoutCards" style="height:26px;">Kartu</button>
                <button type="button" class="seg-btn" id="btnLayoutTable" style="height:26px;">Tabel</button>
              </div>
            </div>
          </div>

          <div class="kpi-grid" id="leaderOverviewKpis"></div>
          <div id="leaderOverviewContent"></div>
        </div>
      </main>

      <!-- TABS 1 & 2: INSTANT TWIN-PANE ABSENSI & ACHIEVEMENTS -->
      <div class="workspace-stack hidden" id="leaderWorkspaceStack">
        <iframe id="leaderFrameAbs" class="workspace-pane" title="Leader Absensi Frame"></iframe>
        <iframe id="leaderFrameAch" class="workspace-pane" title="Leader Achievements Frame"></iframe>
        <div id="leaderPaneResume" class="workspace-pane resume-workspace-pane" aria-label="Resume Laporan Line"></div>
      </div>
    `;

    document.getElementById('leaderModOverview').addEventListener('click', () => {
      activeModule = 'overview';
      updateView();
    });

    document.getElementById('leaderModAbs').addEventListener('click', () => {
      if (activeModule === 'abs') return;
      activeModule = 'abs';
      updateView();
      postToFrame('abs', { type: 'onTabActivated' });
    });

    document.getElementById('leaderModAch').addEventListener('click', () => {
      if (activeModule === 'ach') return;
      activeModule = 'ach';
      updateView();
      postToFrame('ach', { type: 'onTabActivated' });
    });

    document.getElementById('leaderOverviewSearch').addEventListener('input', renderOverview);
    document.getElementById('leaderSummaryMonth').addEventListener('change', (e) => {
      summaryMonth = Number(e.target.value);
      updateView();
    });
    document.getElementById('leaderSummaryYear').addEventListener('change', (e) => {
      summaryYear = Number(e.target.value);
      updateView();
    });
    document.getElementById('btnLayoutCards').addEventListener('click', () => {
      overviewLayout = 'cards';
      document.getElementById('btnLayoutCards').classList.add('active');
      document.getElementById('btnLayoutTable').classList.remove('active');
      renderOverview();
    });
    document.getElementById('btnLayoutTable').addEventListener('click', () => {
      overviewLayout = 'table';
      document.getElementById('btnLayoutTable').classList.add('active');
      document.getElementById('btnLayoutCards').classList.remove('active');
      renderOverview();
    });

    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const view = tab.dataset.view;
        if (!view || activeModule === 'overview') return;
        viewByModule[activeModule] = view;
        updateView();
        if (view !== 'resume') {
          postToFrame(activeModule, { type: 'setView', view });
        }
      });
    });

    window.addEventListener('message', (e) => {
      const msg = e && e.data;
      if (!msg || typeof msg !== 'object') return;
      if (msg.type === 'switchModule' && (msg.module === 'abs' || msg.module === 'ach')) {
        activeModule = msg.module;
        updateView();
        postToFrame(activeModule, { type: 'onTabActivated' });
      }
    });
  }

  function init() {
    buildDom();
    updateView();

    // Silently refresh active data if local cache has not synced all lines yet
    if (C && typeof C.syncAllLinesFromGsheets === 'function' && C.getMasterPool().length === 0) {
      C.syncAllLinesFromGsheets().then(() => {
        const activeM = C.getActiveGsheetMonth();
        if (activeM) {
          summaryYear = activeM.year;
          summaryMonth = activeM.month;
          const mSel = document.getElementById('leaderSummaryMonth');
          const ySel = document.getElementById('leaderSummaryYear');
          if (mSel) mSel.value = String(summaryMonth);
          if (ySel) ySel.value = String(summaryYear);
        }
        if (activeModule === 'overview') updateView();
        else renderQuickLineStrip();
      }).catch(() => { /* ignore offline */ });
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
