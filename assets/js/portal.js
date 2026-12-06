(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const appUrl = (p) => (C && typeof C.appUrl === 'function') ? C.appUrl(p) : p;

  const ADMIN_PAGES = [
    {
      code: 'distribusi',
      name: 'Distribusi MP (Master DB)',
      short: 'ADMIN',
      cardType: 'ach',
      iconClass: 'icon-dist',
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>`,
      cta: 'Kelola Database MP',
      desc: 'Kelola master MP, batch mutasi Line/Section, audit log sinkronisasi, dan push validasi ke semua line.',
      url: 'adm/distribusi.html'
    },
    {
      code: 'dossier',
      name: 'Dossier Terpadu (360°)',
      short: '360°',
      cardType: 'abs',
      iconClass: 'icon-dossier',
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M3 3v18h18"/><path d="m19 9-5 5-4-4-3 3"/></svg>`,
      cta: 'Buka Analitik Per MP',
      desc: 'Pantau kronologi harian gabungan Absensi & Achievement per manpower beserta ekspor laporan Excel.',
      url: 'adm/dossier.html'
    },
    {
      code: 'resume',
      name: 'Resume Laporan (Harian / Mingguan / Bulanan)',
      short: 'LAPORAN',
      cardType: 'leader',
      iconClass: 'icon-leader',
      iconSvg: `<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.1" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/><polyline points="10 9 9 9 8 9"/></svg>`,
      cta: 'Buka Resume & Export',
      desc: 'Rekap harian, mingguan, dan bulanan lengkap: total absensi, daftar ketidakhadiran MP, achievements, serta ekspor PDF ringkas & Excel multi-sheet.',
      url: 'adm/resume.html'
    }
  ];

  const LINES = [
    { code: 'acc', name: 'ACCESSORIES', short: 'ACC' },
    { code: 'cat', name: 'CAT', short: 'CAT' },
    { code: 'crimping', name: 'CRIMPING', short: 'CRMP' },
    { code: 'cutting', name: 'CUTTING', short: 'CUT' },
    { code: 'jointing', name: 'JOINTING', short: 'JNT' },
    { code: 'mvvs', name: 'MVVS', short: 'MVVS' },
    { code: 'smv', name: 'SMV', short: 'SMV' },
    { code: 'wc', name: 'WIRE COLLECT', short: 'WC' }
  ];

  const MODULES = {
    adm: {
      label: 'Manajemen & Laporan',
      prefix: 'adm/'
    },
    line: {
      label: 'Monitoring Line (Abs & Ach)',
      prefix: 'abs/abs-'
    },
    abs: {
      label: 'Attendance Monitoring',
      prefix: 'abs/abs-'
    },
    ach: {
      label: 'Achievement Monitoring',
      prefix: 'ach/ach-'
    }
  };

  let activeSelection = null; // { type: 'adm'|'line'|'abs'|'ach', code: string }

  const sidebar = document.getElementById('portalSidebar');
  const sidebarAdmList = document.getElementById('sidebarAdmList');
  const sidebarLineList = document.getElementById('sidebarLineList');
  const gridAdm = document.getElementById('gridAdm');
  const gridLine = document.getElementById('gridLine');
  const launcherView = document.getElementById('launcherView');
  const frameWrap = document.getElementById('frameWrap');
  const appFrame = document.getElementById('appFrame');
  const breadcrumb = document.getElementById('portalBreadcrumb');
  const btnBackLauncher = document.getElementById('btnBackLauncher');
  const btnOpenDirect = document.getElementById('btnOpenDirect');
  const launcherSearch = document.getElementById('launcherSearch');
  const btnPortalSyncGsheets = document.getElementById('btnPortalSyncGsheets');
  const portalSyncLabel = document.getElementById('portalSyncLabel');
  let portalSyncBusy = false;

  function getTargetUrl(type, code) {
    if (type === 'adm') {
      const p = ADMIN_PAGES.find(x => x.code === code);
      return appUrl(p ? p.url : 'adm/distribusi.html');
    }
    if (type === 'ach') return appUrl(`line.html?line=${code}&module=ach`);
    if (type === 'abs') return appUrl(`line.html?line=${code}&module=abs`);
    return appUrl(`line.html?line=${code}`);
  }

  function updatePortalSyncVisibility() {
    if (!btnPortalSyncGsheets) return;
    const hideForRestricted = Boolean(
      activeSelection && (
        activeSelection.type === 'line' ||
        activeSelection.type === 'abs' ||
        activeSelection.type === 'ach' ||
        (activeSelection.type === 'adm' && activeSelection.code === 'leader')
      )
    );
    btnPortalSyncGsheets.classList.toggle('hidden', hideForRestricted);
  }

  function renderSidebar() {
    sidebarAdmList.innerHTML = '';
    sidebarLineList.innerHTML = '';

    const orphanCount = (C && typeof C.loadOrphanMpAlerts === 'function')
      ? C.loadOrphanMpAlerts().length
      : 0;

    ADMIN_PAGES.forEach(page => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn';
      if (activeSelection && activeSelection.type === 'adm' && activeSelection.code === page.code) {
        btn.classList.add(page.code === 'resume' ? 'active-leader' : 'active-adm');
      }
      const alertHtml = (page.code === 'distribusi' && orphanCount > 0)
        ? `<span class="nav-btn-alert-badge" title="${orphanCount} MP dikeluarkan &amp; tidak memiliki line lain">${orphanCount}</span>`
        : `<span class="nav-btn-code">${page.short}</span>`;
      btn.innerHTML = `
        <span>${page.name}</span>
        ${alertHtml}
      `;
      btn.addEventListener('click', () => openModule('adm', page.code));
      li.appendChild(btn);
      sidebarAdmList.appendChild(li);
    });

    LINES.forEach((line, idx) => {
      const li = document.createElement('li');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'nav-btn';
      btn.style.setProperty('--card-i', String(idx + ADMIN_PAGES.length));
      btn.dataset.type = 'line';
      btn.dataset.code = line.code;

      if (activeSelection && (activeSelection.type === 'line' || activeSelection.type === 'abs' || activeSelection.type === 'ach') && activeSelection.code === line.code) {
        btn.classList.add('active-line');
      }

      btn.innerHTML = `
        <span>${line.name}</span>
        <span class="nav-btn-code">${line.short}</span>
      `;
      btn.addEventListener('click', () => openModule('line', line.code));
      li.appendChild(btn);
      sidebarLineList.appendChild(li);
    });
  }

  function renderLauncherCards(query) {
    const q = (query || '').trim().toLowerCase();
    gridAdm.innerHTML = '';
    gridLine.innerHTML = '';

    const arrowSvg = `<svg class="line-card-arrow" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M5 12h14"/><path d="m12 5 7 7-7 7"/></svg>`;
    const totalMp = (window.MonitoringCommon && typeof window.MonitoringCommon.getMasterPool === 'function')
      ? window.MonitoringCommon.getMasterPool().length
      : 0;

    const filteredAdm = ADMIN_PAGES.filter(p =>
      !q || p.name.toLowerCase().includes(q) || p.desc.toLowerCase().includes(q) || p.code.includes(q)
    );

    const orphanCount = (C && typeof C.loadOrphanMpAlerts === 'function')
      ? C.loadOrphanMpAlerts().length
      : 0;

    filteredAdm.forEach((page, idx) => {
      const statText = page.code === 'resume'
        ? 'PDF & Excel · Rekap'
        : (totalMp > 0 ? `${totalMp} MP Aktif` : '8 Line Terpadu');
      const badgeHtml = (page.code === 'distribusi' && orphanCount > 0)
        ? `<span class="adm-card-alert-badge" title="Ada MP yang dikeluarkan dan belum memiliki line lain">⚠ ${orphanCount} MP Tanpa Line</span>`
        : `<span class="adm-card-role">${statText}</span>`;
      const card = document.createElement('button');
      card.type = 'button';
      card.className = `line-card adm-card type-${page.cardType || 'ach'}`;
      card.style.setProperty('--card-i', String(idx));
      card.innerHTML = `
        <div class="adm-card-head">
          <span class="adm-card-icon ${page.iconClass || ''}" aria-hidden="true">${page.iconSvg || ''}</span>
          ${badgeHtml}
        </div>
        <div>
          <div class="line-card-name">${page.name}</div>
          <p class="adm-card-desc">${page.desc}</p>
        </div>
        <div class="adm-card-foot">
          <span>${page.cta || 'Buka Modul'}</span>
          ${arrowSvg}
        </div>
      `;
      card.addEventListener('click', () => openModule('adm', page.code));
      gridAdm.appendChild(card);
    });

    const filtered = LINES.filter(l =>
      !q || l.name.toLowerCase().includes(q) || l.code.includes(q) || l.short.toLowerCase().includes(q)
    );

    filtered.forEach((line, idx) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'line-card type-line';
      card.style.setProperty('--card-i', String(filteredAdm.length + idx));
      card.innerHTML = `
        <div class="line-card-top">
          <span class="line-card-name">${line.name}</span>
          ${arrowSvg}
        </div>
        <div style="font-size:12px;color:#475569;">Absensi &amp; Achievements (${line.short})</div>
      `;
      card.addEventListener('click', () => openModule('line', line.code));
      gridLine.appendChild(card);
    });
  }

  function openModule(type, code, pushHash = true) {
    let titleLabel = '';
    if (type === 'adm') {
      const page = ADMIN_PAGES.find(p => p.code === code);
      if (!page) return;
      titleLabel = page.name;
    } else {
      const line = LINES.find(l => l.code === code);
      if (!line || !MODULES[type]) return;
      titleLabel = `Line ${line.name}`;
    }

    activeSelection = { type, code };
    const url = getTargetUrl(type, code);

    launcherView.classList.add('hidden');
    frameWrap.classList.add('visible');
    appFrame.src = url;

    breadcrumb.innerHTML = `
      <span>${MODULES[type].label}</span>
      <span>/</span>
      <span class="breadcrumb-active">${titleLabel}</span>
    `;

    btnBackLauncher.classList.remove('hidden');
    btnOpenDirect.classList.remove('hidden');
    btnOpenDirect.href = url;

    updatePortalSyncVisibility();
    renderSidebar();

    if (pushHash) {
      const targetHash = `#${type}/${code}`;
      if (window.location.hash !== targetHash) {
        window.history.pushState(null, '', targetHash);
      }
    }
  }

  function showLauncher(pushHash = true) {
    activeSelection = null;
    appFrame.src = 'about:blank';
    frameWrap.classList.remove('visible');
    launcherView.classList.remove('hidden');
    breadcrumb.innerHTML = `<span class="breadcrumb-active">Beranda Portal</span>`;
    btnBackLauncher.classList.add('hidden');
    btnOpenDirect.classList.add('hidden');
    updatePortalSyncVisibility();
    renderSidebar();

    if (pushHash && window.location.hash) {
      window.history.pushState(null, '', window.location.pathname);
    }
  }

  function syncFromHash() {
    const raw = (window.location.hash || '').replace(/^#/, '');
    const parts = raw.split('/');
    if (parts.length === 2 && parts[0] === 'adm' && ADMIN_PAGES.some(p => p.code === parts[1])) {
      openModule('adm', parts[1], false);
    } else if (parts.length === 2 && MODULES[parts[0]] && LINES.some(l => l.code === parts[1])) {
      openModule(parts[0], parts[1], false);
    } else {
      showLauncher(false);
    }
  }

  async function runPortalFullGsheetsSync(reloadFrame) {
    const C = window.MonitoringCommon;
    if (!C || typeof C.syncAllLinesFromGsheets !== 'function' || portalSyncBusy) return;
    portalSyncBusy = true;
    if (btnPortalSyncGsheets) btnPortalSyncGsheets.disabled = true;
    if (portalSyncLabel) portalSyncLabel.textContent = 'Menyinkronkan Cloud...';

    try {
      const res = await C.syncAllLinesFromGsheets((p) => {
        if (!portalSyncLabel) return;
        if (p && p.phase === 'line') {
          portalSyncLabel.textContent = `Sync ${p.step - 1}/${C.ALL_LINES.length} (${p.line})...`;
        } else if (p && p.phase === 'master_done') {
          portalSyncLabel.textContent = `${p.masterCount} MP · Sync Supabase...`;
        }
      });
      if (portalSyncLabel) {
        portalSyncLabel.textContent = `Tersinkron (${res.masterCount} MP)`;
      }
      if (reloadFrame && activeSelection && appFrame && appFrame.src && appFrame.src !== 'about:blank') {
        const url = getTargetUrl(activeSelection.type, activeSelection.code);
        const sep = url.includes('?') ? '&' : '?';
        appFrame.src = `${url}${sep}sync=${Date.now()}`;
      }
      setTimeout(() => {
        if (portalSyncLabel && !portalSyncBusy) portalSyncLabel.textContent = 'Sync Cloud';
      }, 4000);
    } catch (_err) {
      if (portalSyncLabel) portalSyncLabel.textContent = 'Gagal Sync — Coba Lagi';
      setTimeout(() => {
        if (portalSyncLabel && !portalSyncBusy) portalSyncLabel.textContent = 'Sync Cloud';
      }, 4000);
    } finally {
      portalSyncBusy = false;
      if (btnPortalSyncGsheets) btnPortalSyncGsheets.disabled = false;
    }
  }

  document.getElementById('btnToggleSidebar').addEventListener('click', () => {
    sidebar.classList.toggle('collapsed');
  });

  if (btnPortalSyncGsheets) {
    btnPortalSyncGsheets.addEventListener('click', () => runPortalFullGsheetsSync(true));
  }

  document.getElementById('btnHomeLogo').addEventListener('click', () => showLauncher(true));
  btnBackLauncher.addEventListener('click', () => showLauncher(true));
  launcherSearch.addEventListener('input', (e) => renderLauncherCards(e.target.value));
  window.addEventListener('hashchange', syncFromHash);

  document.body.classList.add('portal-anim-enter');
  renderSidebar();
  renderLauncherCards('');
  syncFromHash();
  setTimeout(() => document.body.classList.remove('portal-anim-enter'), 720);

  // Auto-sync all 8 lines cleanly in background if no active GSheets month has been synced yet
  if (window.MonitoringCommon && typeof window.MonitoringCommon.syncAllLineTargetsFromCloud === 'function') {
    window.MonitoringCommon.syncAllLineTargetsFromCloud();
  }
  if (window.MonitoringCommon && typeof window.MonitoringCommon.syncOrphanMpAlertsFromCloud === 'function') {
    window.MonitoringCommon.syncOrphanMpAlertsFromCloud().then(() => {
      renderSidebar();
      renderLauncherCards(launcherSearch ? launcherSearch.value : '');
    }).catch(() => {});
  }
  if (window.MonitoringCommon && typeof window.MonitoringCommon.subscribeSyncSignal === 'function') {
    window.MonitoringCommon.subscribeSyncSignal((ev) => {
      if (!ev) return;
      const changes = ev.changes || {};
      if (ev.masterChanged || Array.isArray(ev.masterPool) || ev.orphanAlertsChanged || changes.orphanAlertsChanged || ev.orphanAlert || changes.orphanAlert) {
        renderSidebar();
        renderLauncherCards(launcherSearch ? launcherSearch.value : '');
      }
    }, {
      mode: 'master',
      intervalMs: 180000,
      forceCloudPoll: true
    });
  }
  if (window.MonitoringCommon && !window.MonitoringCommon.getActiveGsheetMonth()) {
    runPortalFullGsheetsSync(false);
  }
})();
