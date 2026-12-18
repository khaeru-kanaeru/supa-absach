(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const params = new URLSearchParams(window.location.search);

  const rawLine = (params.get('line') || 'acc').trim();
  const matchedByCode = (C.ALL_LINES || []).find(l => C.getLineCode(l) === rawLine.toLowerCase());
  const canonLine = matchedByCode || C.canonicalLineName(rawLine) || 'ACCESSORIES';
  const lineCode = C.getLineCode(canonLine);

  const IS_LEADER = params.get('mode') === 'leader';
  const rawMod = params.get('module');
  let activeModule = rawMod === 'ach' ? 'ach' : (rawMod === 'dash' ? 'dash' : 'abs');
  const rawView = (params.get('view') || '').trim().toLowerCase();
  const validViews = new Set(['grid', 'charts', 'dossier', 'resume', 'target']);
  const initView = validViews.has(rawView) && !(rawView === 'target' && activeModule !== 'ach') ? rawView : 'grid';
  const viewByModule = {
    abs: activeModule === 'abs' ? initView : 'grid',
    ach: activeModule === 'ach' ? initView : 'grid'
  };
  const initialActiveMonth = C.getActiveGsheetMonth(canonLine) || {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1
  };
  const viewedMonthByModule = {
    abs: { year: initialActiveMonth.year, month: initialActiveMonth.month },
    ach: { year: initialActiveMonth.year, month: initialActiveMonth.month },
    dash: { year: initialActiveMonth.year, month: initialActiveMonth.month }
  };
  const firstVisitByMod = { abs: activeModule !== 'abs', ach: activeModule !== 'ach', dash: activeModule !== 'dash' };
  let dashController = null;
  let resumeController = null;

  function isResumeActive() {
    return activeModule !== 'dash' && (viewByModule[activeModule] || 'grid') === 'resume';
  }

  function refreshDashboard(nextPeriod) {
    if (dashController && typeof dashController.refresh === 'function') {
      dashController.refresh(nextPeriod);
    }
  }

  function refreshResume() {
    if (resumeController && typeof resumeController.refresh === 'function') {
      resumeController.refresh();
    }
  }

  function deactivateResumePane() {
    if (resumeController && typeof resumeController.onDeactivated === 'function') {
      resumeController.onDeactivated();
    }
  }

  function activateResumePane() {
    const paneResume = document.getElementById('paneResume');
    if (!paneResume || !window.ResumeReportModule || typeof window.ResumeReportModule.mountPage !== 'function') {
      return;
    }
    if (!resumeController) {
      try {
        resumeController = window.ResumeReportModule.mountPage(paneResume, {
          isModal: false,
          embeddedInLine: true,
          lockedLine: canonLine
        });
      } catch (err) {
        console.error('Gagal memuat ResumeReportModule:', err);
      }
    } else {
      refreshResume();
    }
  }

  function syncUrlState() {
    try {
      const qs = new URLSearchParams(window.location.search);
      qs.set('line', lineCode);
      qs.set('module', activeModule);
      const curView = activeModule !== 'dash' ? (viewByModule[activeModule] || 'grid') : 'grid';
      if (curView === 'resume') qs.set('view', 'resume');
      else qs.delete('view');
      window.history.replaceState(null, '', `${window.location.pathname}?${qs.toString()}`);
    } catch (_e) { /* ignore */ }
  }

  function updateHeaderUi() {
    document.body.className = activeModule === 'ach'
      ? 'theme-ach'
      : (activeModule === 'dash' ? 'theme-dash' : 'theme-abs');
    const modTitle = activeModule === 'ach'
      ? 'Achievements'
      : (activeModule === 'dash' ? 'Performance Dashboard' : 'Absensi');
    document.title = `${modTitle} — Line ${canonLine}`;

    const btnAbs = document.getElementById('lineModAbs');
    const btnAch = document.getElementById('lineModAch');
    const btnDash = document.getElementById('lineModDash');
    if (btnAbs) btnAbs.className = `module-switch-btn ${activeModule === 'abs' ? 'active-abs' : ''}`;
    if (btnAch) btnAch.className = `module-switch-btn ${activeModule === 'ach' ? 'active-ach' : ''}`;
    if (btnDash) btnDash.className = `module-switch-btn ${activeModule === 'dash' ? 'active-dash' : ''}`;

    const sub = document.getElementById('lineSubBadge');
    if (sub) {
      sub.textContent = IS_LEADER ? 'View Only' : '';
      sub.classList.toggle('hidden', !IS_LEADER);
    }

    const subbar = document.getElementById('lineSubbar');
    if (subbar) subbar.classList.toggle('hidden', activeModule === 'dash');
    const navTabs = document.getElementById('lineNavTabs');
    if (navTabs) navTabs.classList.toggle('hidden', activeModule === 'dash');

    const tabTarget = document.getElementById('tabBtnTarget');
    if (tabTarget) tabTarget.classList.toggle('hidden', activeModule !== 'ach');

    const curView = viewByModule[activeModule] || 'grid';
    const isResumeView = isResumeActive();
    const viewMap = { grid: 'Grid', charts: 'Charts', dossier: 'Dossier', resume: 'Resume', target: 'Target' };
    Object.keys(viewMap).forEach(v => {
      const btn = document.getElementById(`tabBtn${viewMap[v]}`);
      if (btn) btn.classList.toggle('active', v === curView);
    });

    const fAbs = document.getElementById('frameAbs');
    const fAch = document.getElementById('frameAch');
    const pDash = document.getElementById('paneDash');
    const pResume = document.getElementById('paneResume');
    if (fAbs) fAbs.classList.toggle('active', activeModule === 'abs' && !isResumeView);
    if (fAch) fAch.classList.toggle('active', activeModule === 'ach' && !isResumeView);
    if (pDash) pDash.classList.toggle('active', activeModule === 'dash');
    if (pResume) pResume.classList.toggle('active', isResumeView);

    const btnHeaderEdit = document.getElementById('btnHeaderBulkEdit');
    const btnHeaderEditLabel = document.getElementById('btnHeaderBulkEditLabel');
    const btnHeaderExport = document.getElementById('btnHeaderExportExcel');
    const headerDiv = document.getElementById('lineHeaderActionDivider');
    const hideHeaderTools = activeModule === 'dash' || isResumeView;
    if (btnHeaderEdit) {
      btnHeaderEdit.classList.toggle('hidden', hideHeaderTools);
      const editTitle = activeModule === 'ach' ? 'Edit Achievement' : 'Edit Absensi';
      btnHeaderEdit.title = editTitle;
      if (btnHeaderEditLabel) btnHeaderEditLabel.textContent = editTitle;
    }
    if (btnHeaderExport) {
      btnHeaderExport.classList.toggle('hidden', hideHeaderTools);
      btnHeaderExport.title = activeModule === 'ach' ? 'Export Excel Achievement' : 'Export Excel Absensi';
    }
    if (headerDiv) {
      headerDiv.classList.toggle('hidden', IS_LEADER);
    }
  }

  function postToFrame(mod, payload) {
    const frame = document.getElementById(mod === 'ach' ? 'frameAch' : 'frameAbs');
    if (frame && frame.contentWindow) {
      try {
        const targetOrigin = (window.location.origin && window.location.origin !== 'null') ? window.location.origin : '*';
        frame.contentWindow.postMessage(payload, targetOrigin);
      } catch (_e) { /* ignore */ }
    }
  }

  function switchModule(nextMod) {
    if (nextMod !== 'abs' && nextMod !== 'ach' && nextMod !== 'dash') return;
    if (activeModule === nextMod) return;
    const wasResume = isResumeActive();
    activeModule = nextMod;
    const nowResume = isResumeActive();
    if (wasResume && !nowResume) deactivateResumePane();
    updateHeaderUi();
    const playEntrance = Boolean(firstVisitByMod[activeModule]);
    firstVisitByMod[activeModule] = false;
    if (activeModule === 'dash') {
      if (dashController && typeof dashController.onActivated === 'function') {
        dashController.onActivated();
      }
    } else if (nowResume) {
      activateResumePane();
    } else {
      postToFrame(activeModule, { type: 'onTabActivated', playEntrance });
    }

    syncUrlState();
  }

  function buildDom() {
    const modeQs = IS_LEADER ? '&mode=leader' : '';

    document.body.innerHTML = `
      <header class="app-header line-topbar" id="lineAppHeader">
        <div class="header-left-group">
          <div class="header-brand">
            <div class="brand-badge brand-badge-sm" aria-hidden="true">
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>
            </div>
            <h1 class="brand-title">LINE ${C.escapeHtml(canonLine)}</h1>
            <span class="brand-viewonly-text ${IS_LEADER ? '' : 'hidden'}" id="lineSubBadge">View Only</span>
          </div>

          <span class="header-divider" aria-hidden="true"></span>

          <div class="module-switch" role="tablist" aria-label="Pilih Modul">
            <button type="button" class="module-switch-btn active-abs" id="lineModAbs">Absensi</button>
            <button type="button" class="module-switch-btn" id="lineModAch">Achievements</button>
            <button type="button" class="module-switch-btn" id="lineModDash">Dashboard</button>
          </div>
        </div>

        <div class="header-right">
          ${!IS_LEADER ? `<button type="button" class="btn-ghost-nav" id="btnOpenMpMgmt" title="Kelola Daftar Manpower Line">${C.ICONS.users}<span>Manajemen MP</span></button>` : ''}
          <span class="header-divider ${IS_LEADER ? 'hidden' : ''}" id="lineHeaderActionDivider"></span>
          <button type="button" class="btn-ghost-nav" id="btnForceRefreshLine" title="Tarik data terbaru dari Supabase">
            ${C.ICONS.refresh}
            <span>Sync</span>
          </button>
          <button type="button" class="btn-ghost-nav" id="btnHeaderExportExcel" title="Export Excel">${C.ICONS.excel}<span>Export</span></button>
        </div>
      </header>

      <div class="workspace-subbar" id="lineSubbar">
        <nav class="nav-tabs" aria-label="Tampilan" id="lineNavTabs">
          <button type="button" class="nav-tab active" data-view="grid" id="tabBtnGrid">Sheet Grid</button>
          <button type="button" class="nav-tab" data-view="charts" id="tabBtnCharts">Insights &amp; Grafik</button>
          <button type="button" class="nav-tab" data-view="dossier" id="tabBtnDossier">Dossier MP</button>
          <button type="button" class="nav-tab" data-view="resume" id="tabBtnResume">Resume</button>
          <button type="button" class="nav-tab hidden" data-view="target" id="tabBtnTarget">Target Proses</button>
        </nav>
        ${!IS_LEADER ? `
          <div class="subbar-actions">
            <button type="button" class="btn-subbar-edit" id="btnHeaderBulkEdit" title="Edit Absensi">${C.ICONS.edit}<span id="btnHeaderBulkEditLabel">Edit Absensi</span></button>
          </div>
        ` : ''}
      </div>

      <div class="workspace-stack">
        <iframe id="frameAbs" class="workspace-pane ${activeModule === 'abs' && !isResumeActive() ? 'active' : ''}" src="${C.appUrl(`abs/abs-${lineCode}.html?embedded=1${modeQs}`)}" title="Absensi Line ${C.escapeHtml(canonLine)}"></iframe>
        <iframe id="frameAch" class="workspace-pane ${activeModule === 'ach' && !isResumeActive() ? 'active' : ''}" src="${C.appUrl(`ach/ach-${lineCode}.html?embedded=1${modeQs}`)}" title="Achievements Line ${C.escapeHtml(canonLine)}"></iframe>
        <div id="paneDash" class="workspace-pane dash-workspace-pane ${activeModule === 'dash' ? 'active' : ''}" aria-label="Performance Dashboard Line ${C.escapeHtml(canonLine)}"></div>
        <div id="paneResume" class="workspace-pane resume-workspace-pane ${isResumeActive() ? 'active' : ''}" aria-label="Resume Laporan Line ${C.escapeHtml(canonLine)}"></div>
      </div>
    `;

    document.getElementById('lineModAbs').addEventListener('click', () => switchModule('abs'));
    document.getElementById('lineModAch').addEventListener('click', () => switchModule('ach'));
    document.getElementById('lineModDash').addEventListener('click', () => switchModule('dash'));

    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const view = tab.dataset.view;
        if (!view || activeModule === 'dash') return;
        const prevView = viewByModule[activeModule] || 'grid';
        viewByModule[activeModule] = view;
        if (prevView === 'resume' && view !== 'resume') {
          deactivateResumePane();
        }
        updateHeaderUi();
        if (view === 'resume') {
          activateResumePane();
        } else {
          postToFrame(activeModule, { type: 'setView', view });
        }
        syncUrlState();
      });
    });

    const btnMp = document.getElementById('btnOpenMpMgmt');
    if (btnMp && !IS_LEADER) {
      btnMp.addEventListener('click', () => {
        if (activeModule === 'dash') {
          switchModule('abs');
          if (viewByModule.abs === 'resume') {
            deactivateResumePane();
            viewByModule.abs = 'grid';
            updateHeaderUi();
            syncUrlState();
          }
          setTimeout(() => postToFrame('abs', { type: 'openMpMgmt' }), 80);
        } else if (viewByModule[activeModule] === 'resume') {
          deactivateResumePane();
          viewByModule[activeModule] = 'grid';
          updateHeaderUi();
          syncUrlState();
          postToFrame(activeModule, { type: 'setView', view: 'grid' });
          setTimeout(() => postToFrame(activeModule, { type: 'openMpMgmt' }), 80);
        } else {
          postToFrame(activeModule, { type: 'openMpMgmt' });
        }
      });
    }

    const btnHeaderEdit = document.getElementById('btnHeaderBulkEdit');
    if (btnHeaderEdit && !IS_LEADER) {
      btnHeaderEdit.addEventListener('click', () => {
        if (activeModule === 'dash' || isResumeActive()) return;
        postToFrame(activeModule, { type: 'openBulkEdit' });
      });
    }

    const btnHeaderExport = document.getElementById('btnHeaderExportExcel');
    if (btnHeaderExport) {
      btnHeaderExport.addEventListener('click', () => {
        if (activeModule === 'dash' || isResumeActive()) return;
        postToFrame(activeModule, { type: 'exportExcel' });
      });
    }

    const paneDash = document.getElementById('paneDash');
    if (paneDash && window.LineDashboardModule && typeof window.LineDashboardModule.mount === 'function') {
      try {
        dashController = window.LineDashboardModule.mount(paneDash, {
          line: canonLine,
          year: initialActiveMonth.year,
          month: initialActiveMonth.month,
          onMonthChanged: (y, m) => {
            viewedMonthByModule.dash = { year: y, month: m };
          }
        });
        if (activeModule === 'dash' && typeof dashController.onActivated === 'function') {
          dashController.onActivated();
        }
      } catch (err) {
        console.error('Gagal memuat LineDashboardModule:', err);
      }
    }

    if (isResumeActive()) {
      activateResumePane();
    }

    const btnForceRefresh = document.getElementById('btnForceRefreshLine');
    if (btnForceRefresh) {
      btnForceRefresh.addEventListener('click', async () => {
        if (btnForceRefresh.disabled) return;
        const labelEl = btnForceRefresh.querySelector('span');
        const prevText = labelEl ? labelEl.textContent : 'Force Refresh';
        btnForceRefresh.disabled = true;
        btnForceRefresh.classList.add('is-spinning');
        if (labelEl) labelEl.textContent = 'Menarik...';

        try {
          const curMonthInfo = viewedMonthByModule[activeModule] || viewedMonthByModule.abs || viewedMonthByModule.ach;
          const nowDt = new Date();
          const targetY = (curMonthInfo && curMonthInfo.year) ? curMonthInfo.year : nowDt.getFullYear();
          const targetM = (curMonthInfo && curMonthInfo.month) ? curMonthInfo.month : (nowDt.getMonth() + 1);
          const startMsg = { type: 'cloudSyncStarted', module: 'both', year: targetY, month: targetM };
          postToFrame('abs', startMsg);
          postToFrame('ach', startMsg);
          if (dashController && typeof dashController.setLoading === 'function') {
            dashController.setLoading(true);
          }

          const res = await C.forceRefreshLineFromGsheets(
            canonLine,
            targetY,
            targetM,
            { module: 'both' }
          );
          if (res && res.year && res.month) {
            viewedMonthByModule.abs = { year: res.year, month: res.month };
            viewedMonthByModule.ach = { year: res.year, month: res.month };
            viewedMonthByModule.dash = { year: res.year, month: res.month };
          }
          const payload = {
            type: 'forceRefreshedFromCloud',
            line: canonLine,
            year: res.year,
            month: res.month,
            masterPool: res.masterPool || null,
            lineRoster: res.lineRoster || null,
            achRoster: res.achRoster || null,
            attendanceStore: res.attendanceStore || null,
            achievementStore: res.achievementStore || null,
            targetConfig: res.targetConfig || null
          };
          postToFrame('abs', payload);
          postToFrame('ach', payload);
          refreshDashboard(res && res.year && res.month ? { year: res.year, month: res.month } : undefined);
          refreshResume();
          C.showToast(
            `Force Refresh selesai (${canonLine} · ${C.MONTH_LABELS[(res.month || 1) - 1]} ${res.year}): ${res.absEntries} absensi & ${res.achEntries} achievement dari Supabase.`
          );
        } catch (err) {
          C.showToast(
            (err && err.message) || `Gagal Force Refresh Supabase untuk Line ${canonLine}. Periksa koneksi atau config.js.`
          );
        } finally {
          postToFrame('abs', { type: 'cloudSyncFinished' });
          postToFrame('ach', { type: 'cloudSyncFinished' });
          if (dashController && typeof dashController.setLoading === 'function') {
            dashController.setLoading(false);
          }
          btnForceRefresh.disabled = false;
          btnForceRefresh.classList.remove('is-spinning');
          if (labelEl) labelEl.textContent = prevText;
        }
      });
    }

    // Realtime sync propagation (Distribusi MP / Smart Cloud Polling) to both Absensi & Achievements frames
    C.subscribeSyncSignal((ev) => {
      if (ev && ev.source === 'smart-cloud-sync') {
        const payload = {
          type: 'cloudDataUpdated',
          line: canonLine,
          year: ev.year,
          month: ev.month,
          masterChanged: Boolean(ev.masterChanged),
          absChanged: Boolean(ev.absChanged),
          achChanged: Boolean(ev.achChanged),
          masterPool: ev.masterPool || null,
          lineRoster: ev.masterChanged ? C.loadLineRoster(canonLine) : null,
          achRoster: ev.masterChanged ? C.loadAchievementLineRoster(canonLine) : null,
          attendanceStore: ev.attendanceStore || null,
          achievementStore: ev.achievementStore || null
        };
        postToFrame('abs', payload);
        postToFrame('ach', payload);
        refreshDashboard();
        refreshResume();
        return;
      }

      // Ignore pure orphan-alert notification broadcasts that don't carry a master update
      const changes = ev && ev.changes ? ev.changes : {};
      const isOrphanOnlyEvent = Boolean(
        (ev && (ev.orphanAlertsChanged || ev.orphanAlert || ev.resolvedOrphanNik)) ||
        changes.orphanAlertsChanged || changes.orphanAlert || changes.resolvedOrphanNik
      ) && !(Array.isArray(ev?.masterPool) && ev.masterPool.length > 0) && !changes.fullResync;
      if (isOrphanOnlyEvent) return;

      if (Array.isArray(ev?.masterPool) && ev.masterPool.length > 0) {
        try { C.validateAndMigrateAllLines(ev.masterPool); } catch (_e) { /* ignore */ }
      }
      const rosterPayload = {
        type: 'refreshRoster',
        silentSync: true,
        masterPool: Array.isArray(ev?.masterPool) && ev.masterPool.length > 0 ? ev.masterPool : C.getMasterPool(),
        lineRoster: C.loadLineRoster(canonLine),
        achRoster: C.loadAchievementLineRoster(canonLine)
      };
      postToFrame('abs', rosterPayload);
      postToFrame('ach', rosterPayload);
      refreshDashboard();
      refreshResume();
    }, { mode: 'line', line: canonLine });

    if (typeof C.subscribeLineTargetCloud === 'function') {
      C.subscribeLineTargetCloud(canonLine, (res) => {
        if (res && res.targetConfig) {
          C.safeSetItem(`target_proses_${canonLine}`, JSON.stringify(res.targetConfig));
          postToFrame('ach', {
            type: 'targetConfigUpdated',
            sourceModule: 'cloud',
            line: canonLine,
            targetConfig: res.targetConfig,
            fromCloud: true
          });
          refreshDashboard();
          refreshResume();
        }
      });
    }

    window.addEventListener('message', (e) => {
      if (e.origin && window.location.origin && window.location.origin !== 'null' && e.origin !== window.location.origin) {
        return;
      }
      const msg = e && e.data;
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'attendanceUpdated') {
        if (Array.isArray(msg.months)) {
          msg.months.forEach(item => {
            if (item && item.year && item.month && item.attendanceStore) {
              C.saveMonthStore('attendance', canonLine, item.year, item.month, item.attendanceStore);
            }
          });
        } else if (msg.year && msg.month && msg.attendanceStore) {
          C.saveMonthStore('attendance', canonLine, msg.year, msg.month, msg.attendanceStore);
        }
        if (msg.year && msg.month && msg.attendanceMeta) {
          C.saveMonthStore('attendance_meta', canonLine, msg.year, msg.month, msg.attendanceMeta);
        }
        if (msg.ccKey && Array.isArray(msg.ccSelected)) {
          C.safeSetItem(msg.ccKey, JSON.stringify(msg.ccSelected));
        }

        if (msg.sourceModule !== 'ach') {
          postToFrame('ach', { ...msg, type: 'refreshAttendanceGate' });
        }
        if (msg.sourceModule === 'ach') {
          postToFrame('abs', { ...msg, type: 'refreshAttendanceFromParent' });
        }
        refreshDashboard();
        refreshResume();
      } else if (msg.type === 'achievementUpdated') {
        if (Array.isArray(msg.months)) {
          msg.months.forEach(item => {
            if (item && item.year && item.month && item.achievementStore) {
              C.saveMonthStore('achievements', canonLine, item.year, item.month, item.achievementStore);
            }
          });
        } else if (msg.year && msg.month && msg.achievementStore) {
          C.saveMonthStore('achievements', canonLine, msg.year, msg.month, msg.achievementStore);
        }
        refreshDashboard();
        refreshResume();
      } else if (msg.type === 'targetConfigUpdated' && msg.targetConfig) {
        C.safeSetItem(`target_proses_${canonLine}`, JSON.stringify(msg.targetConfig));
        refreshDashboard();
        refreshResume();
      } else if (msg.type === 'rosterUpdated') {
        const scope = msg.scope || 'both';
        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          C.saveMasterPool(msg.masterPool);
        }
        if (msg.excludedNik) {
          if (msg.madeIndirectNik) {
            C.excludeMpFromModule(canonLine, 'ach', msg.excludedNik, { localOnly: true });
          } else {
            C.excludeMpFromModule(canonLine, scope, msg.excludedNik, { localOnly: true });
          }
        }
        if (msg.addedNik) {
          C.unexcludeMpFromModule(canonLine, scope, msg.addedNik, { localOnly: true });
        }
        if (Array.isArray(msg.lineRoster)) {
          C.saveLineRoster(canonLine, msg.lineRoster);
        }
        if (Array.isArray(msg.achRoster)) {
          C.saveAchievementLineRoster(canonLine, msg.achRoster);
        }
        const rosterPayload = { ...msg, type: 'refreshRoster', silentSync: true };
        if (msg.sourceModule !== 'abs' && (scope === 'abs' || scope === 'both')) {
          postToFrame('abs', rosterPayload);
        }
        if (msg.sourceModule !== 'ach' && (scope === 'ach' || scope === 'both')) {
          postToFrame('ach', rosterPayload);
        }
        refreshDashboard();
        refreshResume();
      } else if (msg.type === 'mpSyncSignal') {
        const evChanges = (msg.event && msg.event.changes) || {};
        const isOrphanOnly = Boolean(evChanges.orphanAlertsChanged || evChanges.orphanAlert || evChanges.resolvedOrphanNik) &&
          !(Array.isArray(msg.masterPool) && msg.masterPool.length > 0) && !evChanges.fullResync;
        if (isOrphanOnly) return;

        if (Array.isArray(msg.masterPool) && msg.masterPool.length > 0) {
          try { C.validateAndMigrateAllLines(msg.masterPool); } catch (_err) { /* ignore */ }
        }
        const rosterPayload = {
          type: 'refreshRoster',
          silentSync: true,
          masterPool: Array.isArray(msg.masterPool) ? msg.masterPool : C.getMasterPool(),
          lineRoster: C.loadLineRoster(canonLine),
          achRoster: C.loadAchievementLineRoster(canonLine)
        };
        postToFrame('abs', rosterPayload);
        postToFrame('ach', rosterPayload);
        refreshDashboard();
        refreshResume();
      } else if (msg.type === 'switchModule' && (msg.module === 'abs' || msg.module === 'ach' || msg.module === 'dash')) {
        switchModule(msg.module);
      } else if (msg.type === 'viewSynced' && msg.module && msg.view) {
        if (viewByModule[msg.module] === 'resume') return;
        viewByModule[msg.module] = msg.view;
        if (msg.module === activeModule) updateHeaderUi();
      } else if (msg.type === 'monthChanged' && msg.year && msg.month) {
        const mod = msg.module === 'ach' ? 'ach' : 'abs';
        viewedMonthByModule[mod] = { year: Number(msg.year), month: Number(msg.month) };
        viewedMonthByModule.dash = { year: Number(msg.year), month: Number(msg.month) };
        refreshDashboard({ year: Number(msg.year), month: Number(msg.month) });
      }
    });
  }

  function init() {
    document.body.classList.add('line-shell-enter');
    buildDom();
    updateHeaderUi();
    setTimeout(() => document.body.classList.remove('line-shell-enter'), 500);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
