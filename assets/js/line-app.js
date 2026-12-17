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
  const viewByModule = { abs: 'grid', ach: 'grid' };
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

  function refreshDashboard(nextPeriod) {
    if (dashController && typeof dashController.refresh === 'function') {
      dashController.refresh(nextPeriod);
    }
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
      const subLabel = activeModule === 'ach'
        ? 'Achievement Monitoring'
        : (activeModule === 'dash' ? 'Performance Dashboard' : 'Attendance Monitoring');
      sub.textContent = `${subLabel}${IS_LEADER ? ' · View Only' : ''}`;
    }

    const navTabs = document.getElementById('lineNavTabs');
    if (navTabs) navTabs.classList.toggle('hidden', activeModule === 'dash');

    const tabTarget = document.getElementById('tabBtnTarget');
    if (tabTarget) tabTarget.classList.toggle('hidden', activeModule !== 'ach');

    const curView = viewByModule[activeModule] || 'grid';
    const viewMap = { grid: 'Grid', charts: 'Charts', dossier: 'Dossier', target: 'Target' };
    Object.keys(viewMap).forEach(v => {
      const btn = document.getElementById(`tabBtn${viewMap[v]}`);
      if (btn) btn.classList.toggle('active', v === curView);
    });

    const fAbs = document.getElementById('frameAbs');
    const fAch = document.getElementById('frameAch');
    const pDash = document.getElementById('paneDash');
    if (fAbs) fAbs.classList.toggle('active', activeModule === 'abs');
    if (fAch) fAch.classList.toggle('active', activeModule === 'ach');
    if (pDash) pDash.classList.toggle('active', activeModule === 'dash');

    const btnHeaderEdit = document.getElementById('btnHeaderBulkEdit');
    const btnHeaderEditLabel = document.getElementById('btnHeaderBulkEditLabel');
    const btnHeaderExport = document.getElementById('btnHeaderExportExcel');
    const isDash = activeModule === 'dash';
    if (btnHeaderEdit) {
      btnHeaderEdit.classList.toggle('hidden', isDash);
      const editTitle = activeModule === 'ach' ? 'Edit Achievement' : 'Edit Absensi';
      btnHeaderEdit.title = editTitle;
      if (btnHeaderEditLabel) btnHeaderEditLabel.textContent = editTitle;
    }
    if (btnHeaderExport) {
      btnHeaderExport.classList.toggle('hidden', isDash);
      btnHeaderExport.title = activeModule === 'ach' ? 'Export Excel Achievement' : 'Export Excel Absensi';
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
    activeModule = nextMod;
    updateHeaderUi();
    const playEntrance = Boolean(firstVisitByMod[activeModule]);
    firstVisitByMod[activeModule] = false;
    if (activeModule === 'dash') {
      if (dashController && typeof dashController.onActivated === 'function') {
        dashController.onActivated();
      }
    } else {
      postToFrame(activeModule, { type: 'onTabActivated', playEntrance });
    }

    try {
      const qs = new URLSearchParams(window.location.search);
      qs.set('line', lineCode);
      qs.set('module', activeModule);
      window.history.replaceState(null, '', `${window.location.pathname}?${qs.toString()}`);
    } catch (_e) { /* ignore */ }
  }

  function buildDom() {
    const modeQs = IS_LEADER ? '&mode=leader' : '';

    document.body.innerHTML = `
      <header class="app-header">
        <div class="header-brand">
          <div class="brand-badge" aria-hidden="true">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><polyline points="16 11 18 13 22 9"/></svg>
          </div>
          <div class="brand-titles">
            <h1 class="brand-title">LINE ${C.escapeHtml(canonLine)}</h1>
            <p class="brand-sub" id="lineSubBadge">Attendance Monitoring${IS_LEADER ? ' · View Only' : ''}</p>
          </div>
        </div>

        <div class="header-center">
          <div class="module-switch" role="tablist" aria-label="Pilih Modul">
            <button type="button" class="module-switch-btn active-abs" id="lineModAbs">Absensi</button>
            <button type="button" class="module-switch-btn" id="lineModAch">Achievements</button>
            <button type="button" class="module-switch-btn" id="lineModDash">Dashboard</button>
          </div>

          <nav class="nav-tabs" aria-label="Tampilan" id="lineNavTabs">
            <button type="button" class="nav-tab active" data-view="grid" id="tabBtnGrid">Sheet Grid</button>
            <button type="button" class="nav-tab" data-view="charts" id="tabBtnCharts">Insights &amp; Grafik</button>
            <button type="button" class="nav-tab" data-view="dossier" id="tabBtnDossier">Dossier MP</button>
            <button type="button" class="nav-tab hidden" data-view="target" id="tabBtnTarget">Target Proses</button>
          </nav>
        </div>

        <div class="header-right">
          <button type="button" class="btn btn-sm" id="btnForceRefreshLine" title="Force Refresh: Tarik paksa Master MP (GSheets) &amp; data Absensi + Achievement terbaru dari Supabase (abaikan cache sesi)">
            ${C.ICONS.refresh}
            <span>Force Refresh</span>
          </button>
          <button type="button" class="btn btn-sm" id="btnOpenLineResume" title="Resume Harian, Mingguan &amp; Bulanan + Export PDF/Excel">
            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>
            <span>Resume</span>
          </button>
          ${IS_LEADER
            ? `<span class="badge-viewonly" title="Akses Leader hanya lihat">View Only</span>`
            : `<button type="button" class="btn btn-sm" id="btnOpenMpMgmt">${C.ICONS.users}<span>Manajemen MP</span></button>
               <button type="button" class="btn btn-sm btn-orange" id="btnHeaderBulkEdit" title="Edit Absensi">${C.ICONS.edit}<span id="btnHeaderBulkEditLabel">Edit Absensi</span></button>`
          }
          <button type="button" class="btn btn-sm" id="btnHeaderExportExcel" title="Export Excel">${C.ICONS.excel}<span>Export Excel</span></button>
        </div>
      </header>

      <div class="workspace-stack">
        <iframe id="frameAbs" class="workspace-pane ${activeModule === 'abs' ? 'active' : ''}" src="${C.appUrl(`abs/abs-${lineCode}.html?embedded=1${modeQs}`)}" title="Absensi Line ${C.escapeHtml(canonLine)}"></iframe>
        <iframe id="frameAch" class="workspace-pane ${activeModule === 'ach' ? 'active' : ''}" src="${C.appUrl(`ach/ach-${lineCode}.html?embedded=1${modeQs}`)}" title="Achievements Line ${C.escapeHtml(canonLine)}"></iframe>
        <div id="paneDash" class="workspace-pane dash-workspace-pane ${activeModule === 'dash' ? 'active' : ''}" aria-label="Performance Dashboard Line ${C.escapeHtml(canonLine)}"></div>
      </div>
    `;

    document.getElementById('lineModAbs').addEventListener('click', () => switchModule('abs'));
    document.getElementById('lineModAch').addEventListener('click', () => switchModule('ach'));
    document.getElementById('lineModDash').addEventListener('click', () => switchModule('dash'));

    document.querySelectorAll('.nav-tab').forEach(tab => {
      tab.addEventListener('click', () => {
        const view = tab.dataset.view;
        if (!view || activeModule === 'dash') return;
        viewByModule[activeModule] = view;
        updateHeaderUi();
        postToFrame(activeModule, { type: 'setView', view });
      });
    });

    const btnMp = document.getElementById('btnOpenMpMgmt');
    if (btnMp && !IS_LEADER) {
      btnMp.addEventListener('click', () => {
        if (activeModule === 'dash') {
          switchModule('abs');
          setTimeout(() => postToFrame('abs', { type: 'openMpMgmt' }), 80);
        } else {
          postToFrame(activeModule, { type: 'openMpMgmt' });
        }
      });
    }

    const btnHeaderEdit = document.getElementById('btnHeaderBulkEdit');
    if (btnHeaderEdit && !IS_LEADER) {
      btnHeaderEdit.addEventListener('click', () => {
        if (activeModule === 'dash') return;
        postToFrame(activeModule, { type: 'openBulkEdit' });
      });
    }

    const btnHeaderExport = document.getElementById('btnHeaderExportExcel');
    if (btnHeaderExport) {
      btnHeaderExport.addEventListener('click', () => {
        if (activeModule === 'dash') return;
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

    const btnResume = document.getElementById('btnOpenLineResume');
    if (btnResume) {
      btnResume.addEventListener('click', () => {
        if (window.ResumeReportModule && typeof window.ResumeReportModule.openModal === 'function') {
          window.ResumeReportModule.openModal({ line: canonLine });
        }
      });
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
          C.showToast(
            `Force Refresh selesai (${canonLine} · ${C.MONTH_LABELS[(res.month || 1) - 1]} ${res.year}): ${res.absEntries} absensi & ${res.achEntries} achievement dari Supabase.`
          );
        } catch (err) {
          C.showToast(
            (err && err.message) || `Gagal Force Refresh Supabase untuk Line ${canonLine}. Periksa koneksi atau config.js.`
          );
        } finally {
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
      } else if (msg.type === 'targetConfigUpdated' && msg.targetConfig) {
        C.safeSetItem(`target_proses_${canonLine}`, JSON.stringify(msg.targetConfig));
        refreshDashboard();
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
      } else if (msg.type === 'switchModule' && (msg.module === 'abs' || msg.module === 'ach' || msg.module === 'dash')) {
        switchModule(msg.module);
      } else if (msg.type === 'viewSynced' && msg.module && msg.view) {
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
