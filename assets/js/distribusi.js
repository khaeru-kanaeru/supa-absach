(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const CFG = window.DISTRIBUSI_CONFIG || {
    scriptUrl: (window.MONITORING_CONFIG && window.MONITORING_CONFIG.supabaseUrl) || ''
  };

  const LAST_SYNC_STORAGE_KEY = 'distribusi_last_gsheet_sync_v1';

  let masterList = [];
  let selectedNiks = new Set();
  let activeTab = 'master'; // 'master' | 'audit'
  let auditStatusFilter = 'ALL'; // 'ALL' | 'PENDING' | 'APPROVED' | 'REJECTED'
  let editingNikOriginal = null;
  let pendingDeleteNik = null;
  let nikChangeTargetNik = null;
  let apiConnState = {
    status: 'syncing', // 'online' | 'syncing' | 'offline'
    lastSyncAt: loadLastSyncTimestamp(),
    latencyMs: null,
    detail: 'Memeriksa koneksi API Google Sheets...'
  };

  function loadLastSyncTimestamp() {
    try {
      return C.safeGetItem(LAST_SYNC_STORAGE_KEY) || '';
    } catch (_e) {
      return '';
    }
  }

  function saveLastSyncTimestamp(isoStr) {
    try {
      C.safeSetItem(LAST_SYNC_STORAGE_KEY, isoStr);
    } catch (_e) { /* ignore */ }
  }

  function formatSyncTimestamp(isoStr) {
    if (!isoStr) return 'Belum pernah sinkron';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return 'Belum pernah sinkron';
    return d.toLocaleString('id-ID', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit'
    });
  }

  function renderApiStatusWidget() {
    const dot = document.getElementById('apiStatusDot');
    const titleEl = document.getElementById('apiStatusTitle');
    const timeEl = document.getElementById('apiStatusTime');
    if (!dot || !titleEl || !timeEl) return;

    dot.classList.remove('is-online', 'is-syncing', 'is-offline');
    if (apiConnState.status === 'online') {
      dot.classList.add('is-online');
      const latTxt = apiConnState.latencyMs !== null ? ` (${apiConnState.latencyMs}ms)` : '';
      titleEl.textContent = `GSheets MP & Supabase Terhubung${latTxt}`;
    } else if (apiConnState.status === 'syncing') {
      dot.classList.add('is-syncing');
      titleEl.textContent = 'Menyinkronkan GSheets & Supabase...';
    } else {
      dot.classList.add('is-offline');
      titleEl.textContent = 'Koneksi Cloud Terputus (Mode Lokal)';
    }

    timeEl.textContent = `Sync terakhir: ${formatSyncTimestamp(apiConnState.lastSyncAt)}`;
  }

  function setApiConnectionState(status, detailMsg, latencyMs) {
    apiConnState.status = status;
    if (detailMsg) apiConnState.detail = detailMsg;
    if (latencyMs !== undefined) apiConnState.latencyMs = latencyMs;
    if (status === 'online') {
      const nowIso = new Date().toISOString();
      apiConnState.lastSyncAt = nowIso;
      saveLastSyncTimestamp(nowIso);
    }
    renderApiStatusWidget();
  }

  function buildDom() {
    const showHomeBtn = !C.isInIframe();
    document.body.innerHTML = `
      <header class="app-header">
        <div class="header-brand">
          <div class="brand-badge">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.87"/><path d="M16 3.13a4 4 0 0 1 0 7.75"/></svg>
          </div>
          <div class="brand-titles">
            <h1 class="brand-title">Distribusi MP (Master Database)</h1>
            <p class="brand-sub" id="gsheetSyncMeta">Master MP (Google Sheets) &amp; Database Operasional Supabase</p>
          </div>
        </div>

        <nav class="nav-tabs" aria-label="Menu Distribusi MP">
          <button type="button" class="nav-tab active" data-tab="master" id="tabBtnMaster">Daftar Master MP</button>
          <button type="button" class="nav-tab" data-tab="audit" id="tabBtnAudit">Audit Log <span class="audit-tab-count hidden" id="auditTabPendingCount"></span></button>
        </nav>

        <div class="header-right">
          ${showHomeBtn ? `<a href="${C.appUrl('index.html')}" class="btn">${C.ICONS.home}<span>Portal</span></a>` : ''}
          <button type="button" class="btn" id="btnPullGsheets" title="Tarik ulang Master MP dari Google Sheets &amp; sinkronkan data 8 Line dari Supabase">${C.ICONS.refresh}<span>Tarik MP (GSheets)</span></button>
          <button type="button" class="btn btn-success" id="btnSyncAllLines" title="Push &amp; Validasi Roster ke Semua Line">${C.ICONS.refresh}<span>Push Line</span></button>
          <button type="button" class="btn btn-primary" id="btnAddMp" title="Tambah Manpower Baru">${C.ICONS.plus}<span>Tambah MP</span></button>
        </div>
      </header>

      <!-- Toolbar Tab 1: Master MP -->
      <div class="dist-line-tabs-bar" id="distLineTabsBar" role="tablist" aria-label="Filter Berdasarkan Line"></div>

      <div class="app-toolbar" id="distMasterToolbar">
        <div class="toolbar-group">
          <div class="search-box">
            ${C.ICONS.search}
            <input type="text" id="distSearch" class="ctrl-input" placeholder="Cari Nama / NIK / Section..." title="Cari Nama, NIK, atau NIK lama">
          </div>
          <select id="distLineFilter" class="ctrl-select hidden" aria-hidden="true">
            <option value="ALL">Semua Line</option>
            ${C.ALL_LINES.map(l => `<option value="${l}">Line ${l}</option>`).join('')}
          </select>
          <select id="distSectionFilter" class="ctrl-select">
            <option value="ALL">Semua Section</option>
          </select>
          <select id="distShiftFilter" class="ctrl-select">
            <option value="ALL">Semua Shift</option>
            <option value="Shift A">Shift A</option>
            <option value="Shift B">Shift B</option>
            <option value="Non-shift">Non-shift</option>
          </select>
          <button type="button" class="btn" id="btnResetDistFilter" title="Reset semua filter pencarian">Reset</button>
        </div>

        <div class="toolbar-group toolbar-actions">
          <button type="button" class="btn btn-icon-only" id="btnExportDistExcel" title="Export Excel Master MP" aria-label="Export Excel">${C.ICONS.excel}</button>
          <button type="button" class="btn hidden" id="btnSeedDemoDist" title="Muat contoh database MP &amp; data 45 hari untuk simulasi">Data Contoh</button>
        </div>
      </div>

      <!-- Toolbar Tab 2: Audit Log & Konflik Sinkronisasi -->
      <div class="app-toolbar hidden" id="distAuditToolbar">
        <div class="toolbar-group">
          <div class="search-box">
            ${C.ICONS.search}
            <input type="text" id="auditSearch" class="ctrl-input" placeholder="Cari log konflik..." title="Cari NIK, Nama, Line, atau Section">
          </div>
          <select id="auditStatusSelect" class="ctrl-select">
            <option value="ALL">Semua Status</option>
            <option value="PENDING">Menunggu Persetujuan</option>
            <option value="APPROVED">Disetujui &amp; Dimigrasi</option>
            <option value="REJECTED">Ditolak</option>
          </select>
        </div>

        <div class="toolbar-group toolbar-actions">
          <button type="button" class="btn" id="btnScanConflictsGsheets" title="Pindai konflik perubahan Line/Section vs GSheets">${C.ICONS.refresh}<span>Pindai Konflik</span></button>
          <button type="button" class="btn btn-success" id="btnApproveAllPending">${C.ICONS.save}<span>Setujui Semua</span></button>
          <button type="button" class="btn btn-icon-only" id="btnExportAuditExcel" title="Export Audit Log Excel" aria-label="Export Audit Log">${C.ICONS.excel}</button>
        </div>
      </div>

      <main class="dist-workspace custom-scroll">
        <div class="dist-container">
          <div class="dist-top-row dist-hero-strip">
            <div class="dist-hero-copy">
              <div class="dist-hero-title" id="distWorkspaceHeading">Master Database Manpower &amp; Distribusi Line</div>
              <div class="dist-hero-sub" id="distWorkspaceSub">Setiap perubahan data MP, mutasi Line/Section, atau Batch Update langsung tersinkronisasi realtime ke halaman Absensi &amp; Achievements masing-masing line.</div>
            </div>
            <button type="button" class="api-status-widget" id="apiStatusWidget" title="Klik untuk cek koneksi &amp; tarik ulang Master MP (GSheets) + data Supabase">
              <span class="api-status-dot is-syncing" id="apiStatusDot"></span>
              <span class="api-status-body">
                <span class="api-status-line" id="apiStatusTitle">Memeriksa GSheets &amp; Supabase...</span>
                <span class="api-status-sub" id="apiStatusTime">Sync terakhir: -</span>
              </span>
            </button>
          </div>

          <!-- VIEW 1: DAFTAR MASTER MP -->
          <div id="distMasterView" style="display:flex;flex-direction:column;gap:16px;">
            <section class="dist-kpi-strip" id="distKpiStrip"></section>

            <section class="dist-card dist-card-elevated">
              <div class="dist-card-header">
                <div>
                  <h2 class="dist-card-title" id="distTableTitle">Daftar Master Manpower — Semua Line</h2>
                  <p class="dist-card-sub" id="distTableSub">Centang beberapa MP untuk Batch Update sekaligus. Perubahan langsung memperbarui roster di section line secara realtime.</p>
                </div>
                <div class="dist-count-meta" id="distCountLabel">0 MP</div>
              </div>

              <div class="batch-action-bar hidden" id="batchActionBar">
                <div class="batch-action-left">
                  <span id="batchSelCount">0 MP dipilih</span>
                </div>
                <div class="batch-action-right">
                  <button type="button" class="btn btn-xs btn-primary" id="btnOpenBatchUpdate">${C.ICONS.edit} Batch Update Line / Section</button>
                  <button type="button" class="btn btn-xs" id="btnClearBatchSelection">Bersihkan Pilihan</button>
                </div>
              </div>

              <div class="dist-table-scroll custom-scroll">
                <table class="chrono-table">
                  <thead>
                    <tr>
                      <th style="width:38px;text-align:center;">
                        <input type="checkbox" id="distSelectAll" class="dist-checkbox" title="Pilih semua MP yang tampil">
                      </th>
                      <th style="width:48px;">No</th>
                      <th>NIK Aktif</th>
                      <th>Nama Manpower</th>
                      <th>Line</th>
                      <th>Section</th>
                      <th>Shift</th>
                      <th>Proses</th>
                      <th>Join Date</th>
                      <th>Masa Kerja</th>
                      <th>Riwayat NIK</th>
                      <th style="text-align:right;">Aksi</th>
                    </tr>
                  </thead>
                  <tbody id="distTableBody"></tbody>
                </table>
              </div>
            </section>
          </div>

          <!-- VIEW 2: AUDIT LOG & KONFLIK MIGRASI -->
          <div id="distAuditView" class="hidden" style="display:flex;flex-direction:column;gap:16px;">
            <section class="audit-kpi-strip" id="auditKpiStrip"></section>

            <section class="dist-card">
              <div class="dist-card-header">
                <div>
                  <h2 class="dist-card-title">Antrean Konflik Sync &amp; Persetujuan Migrasi Data Historis</h2>
                  <p class="dist-card-sub">Menampilkan setiap perubahan Line/Section MP yang terdeteksi saat sinkronisasi GSheets, edit manual, atau Batch Update. Menyetujui item akan memindahkan catatan absensi &amp; achievement historis tanpa menimpa data yang sudah ada.</p>
                </div>
                <div style="font-size:12px;color:#475569;" id="auditCountLabel">0 Konflik</div>
              </div>

              <div class="dist-table-scroll custom-scroll">
                <table class="chrono-table">
                  <thead>
                    <tr>
                      <th>Waktu Terdeteksi</th>
                      <th>MP (NIK &amp; Nama)</th>
                      <th>Jenis Perubahan</th>
                      <th>Asal (Line / Section)</th>
                      <th>Tujuan (Line / Section)</th>
                      <th>Dampak Data Historis</th>
                      <th>Sumber</th>
                      <th>Status</th>
                      <th style="text-align:right;">Aksi Review</th>
                    </tr>
                  </thead>
                  <tbody id="auditTableBody"></tbody>
                </table>
              </div>
            </section>

            <section class="dist-card">
              <div class="dist-card-header">
                <div>
                  <h2 class="dist-card-title">Log Validasi Mutasi Line / Section &amp; Broadcast Sync</h2>
                  <p class="dist-card-sub">Riwayat lengkap perpindahan MP antar Line, pergantian NIK kontrak, dan pengiriman sinyal refresh lintas tab.</p>
                </div>
                <button type="button" class="btn btn-xs" id="btnPushOverwriteManual">Push Overwrite Master</button>
              </div>
              <div class="sync-log-list custom-scroll" id="distTransferLogList"></div>
            </section>
          </div>
        </div>
      </main>

      <!-- Modal Tambah / Edit MP (tanpa tombol Batal di footer, hanya X di kanan atas) -->
      <div id="mpCrudModal" class="modal-backdrop hidden">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <h3 class="modal-title" id="mpCrudTitle">Tambah Manpower Baru</h3>
              <p class="modal-subtitle" id="mpCrudSub">Data akan tersimpan ke Master DB (Supabase &amp; Google Sheets).</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseMpCrud" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-body custom-scroll">
            <div class="form-grid-2">
              <div class="form-field">
                <label for="fNik">NIK</label>
                <input type="text" id="fNik" class="ctrl-input mono" placeholder="Contoh: EMP240101">
                <div class="form-hint" id="fNikHint">Masukkan NIK aktif karyawan.</div>
              </div>
              <div class="form-field">
                <label for="fName">Nama Lengkap</label>
                <input type="text" id="fName" class="ctrl-input" placeholder="Nama lengkap karyawan">
              </div>
              <div class="form-field">
                <label for="fLine">Line Produksi</label>
                <select id="fLine" class="ctrl-select">
                  ${C.ALL_LINES.map(l => `<option value="${l}">${l}</option>`).join('')}
                </select>
              </div>
              <div class="form-field">
                <label for="fSection">Section / Proses</label>
                <input type="text" id="fSection" class="ctrl-input" placeholder="Contoh: Cutting Komax">
              </div>
              <div class="form-field">
                <label for="fShift">Shift</label>
                <select id="fShift" class="ctrl-select">
                  <option value="Shift A">Shift A</option>
                  <option value="Shift B">Shift B</option>
                  <option value="Non-shift">Non-shift</option>
                </select>
              </div>
              <div class="form-field">
                <label for="fProses">Tipe Proses</label>
                <select id="fProses" class="ctrl-select">
                  <option value="DIRECT">DIRECT</option>
                  <option value="INDIRECT">INDIRECT</option>
                </select>
              </div>
              <div class="form-field">
                <label for="fJoinDate">Join Date</label>
                <input type="date" id="fJoinDate" class="ctrl-date">
              </div>
              <div class="form-field hidden" id="fNikChangeDateWrap">
                <label for="fNikChangeDate">Tanggal Perubahan NIK</label>
                <input type="date" id="fNikChangeDate" class="ctrl-date">
                <div class="form-hint">Terdeteksi NIK diubah — riwayat NIK lama otomatis disimpan.</div>
              </div>
            </div>
          </div>
          <div class="modal-footer">
            <div style="font-size:11.5px;color:#64748b;">Klik X di kanan atas untuk menutup tanpa menyimpan.</div>
            <button type="button" class="btn btn-primary" id="btnSaveMpCrud">${C.ICONS.save} Simpan Master MP</button>
          </div>
        </div>
      </div>

      <!-- Modal Khusus Ganti NIK (Perpanjangan Kontrak dengan Riwayat) -->
      <div id="nikChangeModal" class="modal-backdrop hidden">
        <div class="modal-card modal-sm">
          <div class="modal-header">
            <div>
              <h3 class="modal-title">Ganti NIK (Catat Riwayat Kontrak)</h3>
              <p class="modal-subtitle" id="nikChangeMpLabel">-</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseNikChange" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-body">
            <div class="form-field" style="margin-bottom:12px;">
              <label>NIK Sebelumnya</label>
              <input type="text" id="ncOldNik" class="ctrl-input mono" readonly style="background:#f1f5f9;">
            </div>
            <div class="form-field" style="margin-bottom:12px;">
              <label for="ncNewNik">NIK Baru</label>
              <input type="text" id="ncNewNik" class="ctrl-input mono" placeholder="Masukkan NIK baru">
            </div>
            <div class="form-field" style="margin-bottom:12px;">
              <label for="ncDate">Tanggal Perubahan NIK</label>
              <input type="date" id="ncDate" class="ctrl-date">
            </div>
            <div class="form-field">
              <label for="ncReason">Keterangan / Alasan</label>
              <input type="text" id="ncReason" class="ctrl-input" value="Perpanjangan / Perubahan Kontrak">
              <div class="form-hint">Identitas MP tetap sama sehingga seluruh data absensi &amp; achievement NIK lama tetap terdeteksi otomatis.</div>
            </div>
          </div>
          <div class="modal-footer">
            <div style="font-size:11.5px;color:#64748b;">Riwayat NIK lama tidak akan dihapus.</div>
            <button type="button" class="btn btn-primary" id="btnConfirmNikChange">${C.ICONS.save} Simpan Perubahan NIK</button>
          </div>
        </div>
      </div>

      <!-- Modal Konfirmasi Hapus MP -->
      <div id="deleteMpModal" class="modal-backdrop hidden">
        <div class="modal-card modal-sm">
          <div class="modal-header">
            <div>
              <h3 class="modal-title">Hapus MP dari Master Database</h3>
              <p class="modal-subtitle" id="deleteMpLabel">-</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseDeleteMp" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-body" style="font-size:12.5px;color:#475569;line-height:1.55;">
            MP akan dihapus dari daftar aktif Master Database dan perubahan akan dikirim ke Google Sheets. Data historis absensi &amp; achievement yang sudah pernah tercatat tetap aman tersimpan.
          </div>
          <div class="modal-footer">
            <div style="font-size:11.5px;color:#64748b;">Tutup dengan X untuk membatalkan.</div>
            <button type="button" class="btn" id="btnConfirmDeleteMp" style="background:#dc2626;border-color:#dc2626;color:#fff;">Hapus MP</button>
          </div>
        </div>
      </div>

      <!-- Modal Batch Update Line / Section / Shift (tanpa tombol Batal, tutup lewat X di kanan atas) -->
      <div id="batchUpdateModal" class="modal-backdrop hidden">
        <div class="modal-card">
          <div class="modal-header">
            <div>
              <h3 class="modal-title" id="batchModalTitle">Batch Update Distribusi MP</h3>
              <p class="modal-subtitle" id="batchModalSub">Ubah Line, Section, atau Shift untuk beberapa MP sekaligus.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseBatchModal" aria-label="Tutup">${C.ICONS.close}</button>
          </div>
          <div class="modal-body custom-scroll">
            <div style="font-size:11.5px;font-weight:700;color:#475569;margin-bottom:6px;">Daftar MP Terpilih (<span id="batchPreviewCount">0</span> MP)</div>
            <div class="batch-selected-preview custom-scroll" id="batchSelectedPreview"></div>

            <div class="form-grid-2">
              <div class="form-field">
                <label for="bLine">Ubah Line Produksi</label>
                <select id="bLine" class="ctrl-select">
                  <option value="">— Jangan Ubah Line —</option>
                  ${C.ALL_LINES.map(l => `<option value="${l}">Line ${l}</option>`).join('')}
                </select>
                <div class="form-hint">Biarkan kosong jika tidak ingin memindahkan Line.</div>
              </div>
              <div class="form-field">
                <label for="bSection">Ubah Section / Proses</label>
                <input type="text" id="bSection" class="ctrl-input" list="batchSectionDatalist" placeholder="Kosongkan jika tidak diubah">
                <datalist id="batchSectionDatalist"></datalist>
                <div class="form-hint">Pilih dari daftar Section atau ketik Section baru.</div>
              </div>
              <div class="form-field">
                <label for="bShift">Ubah Shift (Opsional)</label>
                <select id="bShift" class="ctrl-select">
                  <option value="">— Jangan Ubah Shift —</option>
                  <option value="Shift A">Shift A</option>
                  <option value="Shift B">Shift B</option>
                  <option value="Non-shift">Non-shift</option>
                </select>
              </div>
              <div class="form-field">
                <label for="bProses">Ubah Tipe Proses (Opsional)</label>
                <select id="bProses" class="ctrl-select">
                  <option value="">— Jangan Ubah Proses —</option>
                  <option value="DIRECT">DIRECT</option>
                  <option value="INDIRECT">INDIRECT</option>
                </select>
              </div>
            </div>

            <label class="batch-auto-sync-row">
              <input type="checkbox" id="bAutoSyncAll" class="dist-checkbox" checked>
              <span>
                <strong>Otomatis Sync Semua Line &amp; Pindahkan Data Historis</strong><br>
                Data absensi &amp; achievement MP yang berpindah Line otomatis dipindahkan tanpa menimpa data yang sudah ada, dan peringatan refresh dikirim ke semua tab terbuka.
              </span>
            </label>
          </div>
          <div class="modal-footer">
            <div style="font-size:11.5px;color:#64748b;">Klik X di kanan atas untuk menutup tanpa menyimpan.</div>
            <button type="button" class="btn btn-primary" id="btnConfirmBatchUpdate">${C.ICONS.save} Terapkan Batch Update</button>
          </div>
        </div>
      </div>
    `;
  }

  function updateGsheetMetaLabel(msg) {
    const el = document.getElementById('gsheetSyncMeta');
    if (el) el.textContent = msg;
  }

  async function pushOverwriteToGoogleSheets(reasonLabel) {
    const sync = window.SupabaseSync;
    if (!sync || typeof sync.isSupabaseConfigured !== 'function' || !sync.isSupabaseConfigured()) {
      setApiConnectionState('offline', 'Kredensial Supabase belum dikonfigurasi di config.js', null);
      updateGsheetMetaLabel(`Tersimpan lokal (${masterList.length} MP) · Supabase belum dikonfigurasi`);
      return { ok: false, unconfigured: true, note: 'Kredensial Supabase belum diatur di config.js' };
    }
    const t0 = performance.now();
    setApiConnectionState('syncing', `Mengirim overwrite (${reasonLabel})...`, null);
    updateGsheetMetaLabel(`Mengirim overwrite ke Supabase (${reasonLabel})...`);

    let reg = {};
    try {
      reg = JSON.parse(C.safeGetItem('mp_identity_registry_v2') || '{}');
    } catch (_e) { reg = {}; }
    const payload = {
      action: 'overwriteMaster',
      source: 'distribusi_mp',
      reason: reasonLabel,
      timestamp: new Date().toISOString(),
      data: masterList.map(m => ({
        nik: m.nik,
        name: m.name,
        line: m.line,
        section: m.section,
        shift: m.shift,
        proses: m.proses || 'DIRECT',
        joinDate: m.joinDate || '',
        oldNik: m.oldNik || '',
        nikChangeDate: m.nikChangeDate || ''
      })),
      nikHistory: reg.byMpId || {}
    };

    const res = await C.gsheetPost('abs', payload, CFG.scriptUrl);
    const ms = Math.round(performance.now() - t0);
    if (res && res.ok) {
      const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setApiConnectionState('online', `Tersinkronisasi (${masterList.length} MP)`, ms);
      updateGsheetMetaLabel(`Tersinkronisasi ke Supabase · ${nowStr} (${masterList.length} MP)`);
      return res;
    }
    setApiConnectionState('offline', 'Gagal mengirim ke Supabase', null);
    updateGsheetMetaLabel(`Tersimpan lokal (${masterList.length} MP) · Supabase offline`);
    return { ok: false, error: res?.error || 'Offline' };
  }

  async function pullFromGoogleSheets(showNotification, fullLineSheets) {
    const t0 = performance.now();
    const prevMaster = masterList.slice();
    const pullBtn = document.getElementById('btnPullGsheets');
    if (pullBtn) pullBtn.disabled = true;

    setApiConnectionState('syncing', 'Menarik Master DB dari GSheets...', null);
    updateGsheetMetaLabel('Menarik Master Database MP dari Google Sheets...');
    try {
      const pulled = await C.fetchMasterManpowerFromGsheets();
      const ms = Math.round(performance.now() - t0);
      if (Array.isArray(pulled) && pulled.length > 0) {
        // Detect Line/Section sync conflicts vs previous master & stored line rosters
        const conflicts = C.queueSyncConflicts(prevMaster, pulled, 'Google Sheets Pull');

        masterList = pulled;
        C.reconcileAllLineRostersFromMaster(masterList);

        // Prune selectedNiks that no longer exist
        const validNiks = new Set(masterList.map(m => m.nik));
        selectedNiks.forEach(n => { if (!validNiks.has(n)) selectedNiks.delete(n); });

        populateSectionFilter();
        renderAll();

        // Also pull all 8 lines' Attendance & Achievement sheets when requested or when no cached active month exists yet
        const shouldPullAllSheets = Boolean(fullLineSheets) || !C.getActiveGsheetMonth();
        if (shouldPullAllSheets) {
          setApiConnectionState('syncing', `Master ${masterList.length} MP — sinkron 8 line...`, ms);
          const fullRes = await C.syncAllLinesFromGsheets((p) => {
            if (p && p.message) updateGsheetMetaLabel(p.message);
          });
          const totalMs = Math.round(performance.now() - t0);
          const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
          setApiConnectionState('online', `Terhubung (${fullRes.masterCount} MP · 8 Line)`, totalMs);
          updateGsheetMetaLabel(`Tersinkronisasi: ${fullRes.masterCount} MP · ${fullRes.totalAbsEntries.toLocaleString()} absensi · ${fullRes.totalAchEntries.toLocaleString()} achievement · ${nowStr}`);
          renderAll();
          if (conflicts.length > 0) {
            C.showToast(`Sync selesai (${fullRes.masterCount} MP dari GSheets, ${fullRes.totalAbsEntries.toLocaleString()} abs & ${fullRes.totalAchEntries.toLocaleString()} ach dari Supabase) · ${conflicts.length} konflik masuk Audit Log.`);
          } else if (showNotification) {
            C.showToast(`Sync selesai: ${fullRes.masterCount} MP (GSheets) · ${fullRes.totalAbsEntries.toLocaleString()} absensi & ${fullRes.totalAchEntries.toLocaleString()} achievement (Supabase).`);
          }
          return true;
        }

        const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setApiConnectionState('online', `Terhubung (${masterList.length} MP)`, ms);
        updateGsheetMetaLabel(`Master MP GSheets termuat (${masterList.length} MP) & disinkron ke Supabase · ${nowStr}`);
        if (conflicts.length > 0) {
          C.showToast(`Terdeteksi ${conflicts.length} konflik perubahan Line/Section — buka tab Audit Log untuk tinjau & setujui migrasi.`);
        } else if (showNotification) {
          C.showToast(`Berhasil menarik ${masterList.length} data MP dari Google Sheets & menyinkronkan ke Supabase.`);
        }
        return true;
      }
      throw new Error('Data kosong dari Google Sheets');
    } catch (err) {
      const isHtmlErr = Boolean(err && err.htmlError);
      setApiConnectionState('offline', isHtmlErr ? 'Izin/Web App GSheets bermasalah' : 'Gagal menghubungi API GSheets', null);
      updateGsheetMetaLabel(`Mode sesi (${masterList.length} MP) · ${isHtmlErr ? 'Error Web App HTML' : 'Gagal mengambil dari GSheets'}`);
      if (isHtmlErr || showNotification) {
        C.showToast(isHtmlErr && err.message ? err.message : 'Gagal menarik dari GSheets. Menampilkan data sesi tersimpan.');
      }
      return false;
    } finally {
      if (pullBtn) pullBtn.disabled = false;
    }
  }

  async function scanConflictsAgainstGsheets() {
    const btn = document.getElementById('btnScanConflictsGsheets');
    if (btn) btn.disabled = true;
    const t0 = performance.now();
    setApiConnectionState('syncing', 'Memindai konflik vs GSheets...', null);
    try {
      const pulled = await C.fetchMasterManpowerFromGsheets();
      const ms = Math.round(performance.now() - t0);
      if (!Array.isArray(pulled) || pulled.length === 0) {
        throw new Error('Data GSheets kosong');
      }
      setApiConnectionState('online', `Terhubung (${pulled.length} MP)`, ms);
      // Compare stored line rosters directly against live GSheets
      const fromRosters = C.queueSyncConflicts([], pulled, 'Pindai Konflik vs GSheets');
      const fromMaster = C.queueSyncConflicts(masterList, pulled, 'Pindai Konflik vs GSheets');
      const totalNew = fromRosters.length + fromMaster.length;
      masterList = pulled;
      populateSectionFilter();
      renderAll();
      if (totalNew > 0) {
        C.showToast(`Pemindaian menemukan ${totalNew} konflik baru Line/Section untuk ditinjau.`);
      } else {
        C.showToast('Pemindaian selesai — tidak ditemukan konflik Line/Section baru.');
      }
    } catch (err) {
      const isHtmlErr = Boolean(err && err.htmlError);
      setApiConnectionState('offline', isHtmlErr ? 'Izin/Web App GSheets bermasalah' : 'Gagal memindai GSheets', null);
      C.showToast(isHtmlErr && err.message ? err.message : 'Gagal menghubungi Google Sheets untuk pemindaian konflik.');
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  function populateSectionFilter() {
    const sel = document.getElementById('distSectionFilter');
    const prev = sel.value || 'ALL';
    const lineFilter = document.getElementById('distLineFilter').value;
    const secs = [...new Set(
      masterList
        .filter(m => lineFilter === 'ALL' || C.resolveMpCanonicalLine(m) === lineFilter)
        .map(m => m.section || '-')
    )].sort();

    sel.innerHTML = `<option value="ALL">Semua Section</option>` +
      secs.map(s => `<option value="${C.escapeHtml(s)}">${C.escapeHtml(s)}</option>`).join('');
    if (secs.includes(prev)) sel.value = prev;
  }

  function getFilteredMaster() {
    const q = (document.getElementById('distSearch').value || '').trim().toLowerCase();
    const lineF = document.getElementById('distLineFilter').value;
    const secF = document.getElementById('distSectionFilter').value;
    const shiftF = document.getElementById('distShiftFilter').value;

    return masterList.filter(mp => {
      if (lineF !== 'ALL' && C.resolveMpCanonicalLine(mp) !== lineF) return false;
      if (secF !== 'ALL' && (mp.section || '-') !== secF) return false;
      if (shiftF !== 'ALL' && (mp.shift || '') !== shiftF) return false;
      if (q) {
        const allNiks = C.getAllNiksForMp(mp).join(' ').toLowerCase();
        const hay = `${mp.name} ${mp.nik} ${allNiks} ${mp.line} ${C.resolveMpCanonicalLine(mp)} ${mp.section}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    }).sort((a, b) =>
      C.resolveMpCanonicalLine(a).localeCompare(C.resolveMpCanonicalLine(b)) ||
      (a.section || '').localeCompare(b.section || '') ||
      (a.name || '').localeCompare(b.name || '')
    );
  }

  function renderLineTabs() {
    const bar = document.getElementById('distLineTabsBar');
    if (!bar) return;
    const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
    const counts = { ALL: masterList.length };
    C.ALL_LINES.forEach(l => { counts[l] = 0; });
    masterList.forEach(mp => {
      const cl = C.resolveMpCanonicalLine(mp);
      if (cl && counts[cl] !== undefined) counts[cl]++;
    });

    const tabs = [
      { key: 'ALL', label: 'Semua Line', count: counts.ALL },
      ...C.ALL_LINES.map(l => ({ key: l, label: l, count: counts[l] || 0 }))
    ];

    bar.innerHTML = tabs.map(t => `
      <button type="button" class="dist-line-tab ${activeLine === t.key ? 'active' : ''}" data-line-tab="${C.escapeHtml(t.key)}" role="tab" aria-selected="${activeLine === t.key ? 'true' : 'false'}">
        <span>${C.escapeHtml(t.label)}</span>
        <span class="dist-line-tab-count mono">${t.count}</span>
      </button>
    `).join('');
  }

  function renderKpis() {
    const strip = document.getElementById('distKpiStrip');
    const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
    const scoped = activeLine === 'ALL'
      ? masterList
      : masterList.filter(m => C.resolveMpCanonicalLine(m) === activeLine);
    const total = scoped.length;
    const shiftA = scoped.filter(m => (m.shift || '').toLowerCase() === 'shift a').length;
    const shiftB = scoped.filter(m => (m.shift || '').toLowerCase() === 'shift b').length;
    const shiftNs = Math.max(0, total - shiftA - shiftB);
    const directCnt = scoped.filter(m => String(m.proses || 'DIRECT').toUpperCase() === 'DIRECT').length;
    const indirectCnt = Math.max(0, total - directCnt);
    const activeSections = new Set(scoped.map(m => `${C.resolveMpCanonicalLine(m)}::${m.section}`).filter(Boolean)).size;
    const totalTransfers = C.loadTransferLog().length;
    const pA = total > 0 ? Math.round((shiftA / total) * 100) : 0;
    const pB = total > 0 ? Math.round((shiftB / total) * 100) : 0;
    const pNs = Math.max(0, 100 - pA - pB);

    strip.innerHTML = `
      <div class="kpi-card dist-kpi-card">
        <div class="kpi-label">${activeLine === 'ALL' ? 'Total Manpower Aktif' : `Manpower Line ${C.escapeHtml(activeLine)}`}</div>
        <div class="kpi-value mono">${total}</div>
        <div class="kpi-sub">${activeLine === 'ALL' ? `Tersebar di ${C.ALL_LINES.length} Line · ${activeSections} Section` : `${activeSections} Section aktif · Total Global ${masterList.length} MP`}</div>
      </div>
      <div class="kpi-card dist-kpi-card">
        <div class="kpi-label">Sebaran Shift</div>
        <div class="dist-shift-inline mono">
          <span>A: <strong>${shiftA}</strong></span>
          <span class="meta-sep">·</span>
          <span>B: <strong>${shiftB}</strong></span>
          <span class="meta-sep">·</span>
          <span>NS: <strong>${shiftNs}</strong></span>
        </div>
        <div class="dist-split-bar" aria-hidden="true">
          <span class="seg-a" style="width:${pA}%"></span>
          <span class="seg-b" style="width:${pB}%"></span>
          <span class="seg-ns" style="width:${pNs}%"></span>
        </div>
      </div>
      <div class="kpi-card dist-kpi-card">
        <div class="kpi-label">Komposisi Proses</div>
        <div class="kpi-value mono">${directCnt} <span style="font-size:13px;font-weight:500;color:#64748b;">/ ${indirectCnt}</span></div>
        <div class="kpi-sub">Direct · Indirect Manpower</div>
      </div>
      <div class="kpi-card dist-kpi-card">
        <div class="kpi-label">Riwayat Mutasi &amp; Sync</div>
        <div class="kpi-value mono">${totalTransfers}</div>
        <div class="kpi-sub">Auto-sync realtime ke section line</div>
      </div>
    `;
  }

  function updateBatchActionBar(visibleRows) {
    const bar = document.getElementById('batchActionBar');
    const countEl = document.getElementById('batchSelCount');
    const selectAllEl = document.getElementById('distSelectAll');
    if (!bar || !countEl || !selectAllEl) return;

    const totalSel = selectedNiks.size;
    bar.classList.toggle('hidden', totalSel === 0);
    countEl.textContent = `${totalSel} MP dipilih`;

    const rows = visibleRows || getFilteredMaster();
    if (rows.length === 0) {
      selectAllEl.checked = false;
      selectAllEl.indeterminate = false;
    } else {
      const selectedInView = rows.filter(m => selectedNiks.has(m.nik)).length;
      selectAllEl.checked = selectedInView === rows.length;
      selectAllEl.indeterminate = selectedInView > 0 && selectedInView < rows.length;
    }
  }

  function renderTable() {
    const tbody = document.getElementById('distTableBody');
    const rows = getFilteredMaster();
    const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
    const titleEl = document.getElementById('distTableTitle');
    if (titleEl) {
      titleEl.textContent = activeLine === 'ALL'
        ? 'Daftar Master Manpower — Semua Line'
        : `Daftar Master Manpower — Line ${activeLine}`;
    }
    document.getElementById('distCountLabel').textContent = `${rows.length} dari ${masterList.length} MP`;

    if (rows.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="12" style="text-align:center;padding:36px 16px;color:#64748b;">
            ${masterList.length === 0
              ? 'Database Master MP masih kosong. Klik <strong>Sync GSheets</strong> atau <strong>Tambah MP</strong>.'
              : 'Tidak ada MP yang cocok dengan filter pencarian.'}
          </td>
        </tr>
      `;
      updateBatchActionBar(rows);
      return;
    }

    tbody.innerHTML = rows.map((mp, idx) => {
      const tenure = C.calculateTenure(mp.joinDate);
      const idInfo = C.getIdentityInfo(mp);
      const histCount = (idInfo.history || []).length;
      const canonLine = C.resolveMpCanonicalLine(mp) || mp.line || '-';
      const isChecked = selectedNiks.has(mp.nik);
      const initials = String(mp.name || 'MP').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || 'MP';
      const shiftStr = mp.shift || '-';
      const shiftTone = shiftStr === 'Shift A' ? 'color:#1d4ed8;font-weight:600;' : (shiftStr === 'Shift B' ? 'color:#047857;font-weight:600;' : 'color:#b45309;font-weight:600;');

      return `
        <tr class="${isChecked ? 'batch-row-selected' : ''}" data-row-nik="${C.escapeHtml(mp.nik)}">
          <td style="text-align:center;">
            <input type="checkbox" class="dist-checkbox dist-row-check" data-nik="${C.escapeHtml(mp.nik)}" ${isChecked ? 'checked' : ''} aria-label="Pilih ${C.escapeHtml(mp.name)}">
          </td>
          <td class="mono" style="color:#64748b;">${idx + 1}</td>
          <td class="mono hover-nik-cell" data-nik="${C.escapeHtml(mp.nik)}" style="font-weight:700;cursor:help;color:#0f172a;">
            ${C.escapeHtml(mp.nik)}
          </td>
          <td class="hover-name-cell" data-nik="${C.escapeHtml(mp.nik)}" style="cursor:help;">
            <div class="dist-mp-cell">
              <span class="dist-mp-avatar" aria-hidden="true">${C.escapeHtml(initials)}</span>
              <span class="dist-mp-name">${C.escapeHtml(mp.name)}</span>
            </div>
          </td>
          <td style="font-weight:600;color:#0f172a;">${C.escapeHtml(canonLine)}</td>
          <td style="color:#334155;">${C.escapeHtml(mp.section || '-')}</td>
          <td style="${shiftTone}">${C.escapeHtml(shiftStr)}</td>
          <td style="color:#475569;">${C.escapeHtml(mp.proses || 'DIRECT')}</td>
          <td class="mono" style="color:#475569;">${mp.joinDate ? C.formatDisplayDate(mp.joinDate) : '-'}</td>
          <td style="color:#475569;">${C.escapeHtml(tenure.formatted)}</td>
          <td class="mono" style="color:${histCount > 0 ? '#2563eb' : '#94a3b8'};font-weight:${histCount > 0 ? '700' : '500'};">
            ${histCount > 0 ? `${histCount}x (${C.escapeHtml(idInfo.history[histCount - 1].oldNik)})` : 'Tetap'}
          </td>
          <td style="text-align:right;">
            <div class="dist-actions-cell">
              <button type="button" class="btn btn-xs btn-edit-mp" data-nik="${C.escapeHtml(mp.nik)}">Edit</button>
              <button type="button" class="btn btn-xs btn-nik-mp" data-nik="${C.escapeHtml(mp.nik)}">Ganti NIK</button>
              <button type="button" class="btn btn-xs btn-danger-ghost btn-del-mp" data-nik="${C.escapeHtml(mp.nik)}" title="Hapus MP">${C.ICONS.trash}</button>
            </div>
          </td>
        </tr>
      `;
    }).join('');
    updateBatchActionBar(rows);
  }

  function renderTransferLog() {
    const container = document.getElementById('distTransferLogList');
    const logs = C.loadTransferLog().slice().reverse().slice(0, 30);

    if (logs.length === 0) {
      container.innerHTML = `<div style="color:#64748b;padding:8px 0;">Belum ada riwayat mutasi Line/Section atau sinkronisasi. Edit Line/Section MP lalu klik <strong>Sync Semua Line</strong> untuk memvalidasi &amp; memindahkan data tanpa overwrite.</div>`;
      return;
    }

    container.innerHTML = logs.map(log => {
      const ts = new Date(log.timestamp).toLocaleString('id-ID', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      let desc = '';
      if (log.type === 'LINE_TRANSFER') {
        desc = `<strong>${C.escapeHtml(log.name)}</strong> (${C.escapeHtml(log.nik)}) pindah Line <strong>${C.escapeHtml(log.fromLine)} → ${C.escapeHtml(log.toLine)}</strong> (Section: ${C.escapeHtml(log.toSection || '-')}) · ${Number(log.movedAttendanceDays || 0)} hr absensi &amp; ${Number(log.movedAchievementDays || 0)} hr achievement dipindahkan aman.`;
      } else if (log.type === 'SECTION_TRANSFER') {
        desc = `<strong>${C.escapeHtml(log.name)}</strong> (${C.escapeHtml(log.nik)}) di Line ${C.escapeHtml(log.line)} ganti Section <strong>${C.escapeHtml(log.fromSection)} → ${C.escapeHtml(log.toSection)}</strong>.`;
      } else if (log.type === 'NIK_CHANGE') {
        desc = `<strong>${C.escapeHtml(log.name)}</strong> ganti NIK <strong>${C.escapeHtml(log.oldNik)} → ${C.escapeHtml(log.newNik)}</strong> (Tgl: ${C.formatDisplayDate(log.changeDate)}). Identitas &amp; data historis tetap terhubung.`;
      } else {
        desc = C.escapeHtml(log.message || 'Sinkronisasi Master DB');
      }
      return `
        <div class="sync-log-row">
          <div>${desc}</div>
          <div class="mono" style="font-size:11px;color:#64748b;flex-shrink:0;">${ts}</div>
        </div>
      `;
    }).join('');
  }

  function updateAuditTabBadge() {
    const el = document.getElementById('auditTabPendingCount');
    if (!el) return;
    const pending = C.loadMigrationAuditLog().filter(a => a.status === 'PENDING').length;
    if (pending > 0) {
      el.textContent = `(${pending})`;
      el.classList.remove('hidden');
    } else {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function switchTab(tabName) {
    activeTab = tabName === 'audit' ? 'audit' : 'master';
    const isAudit = activeTab === 'audit';

    document.getElementById('tabBtnMaster')?.classList.toggle('active', !isAudit);
    document.getElementById('tabBtnAudit')?.classList.toggle('active', isAudit);

    document.getElementById('distLineTabsBar')?.classList.toggle('hidden', isAudit);
    document.getElementById('distMasterToolbar')?.classList.toggle('hidden', isAudit);
    document.getElementById('distAuditToolbar')?.classList.toggle('hidden', !isAudit);

    const masterView = document.getElementById('distMasterView');
    const auditView = document.getElementById('distAuditView');
    if (masterView) masterView.classList.toggle('hidden', isAudit);
    if (auditView) auditView.classList.toggle('hidden', !isAudit);

    const heading = document.getElementById('distWorkspaceHeading');
    const sub = document.getElementById('distWorkspaceSub');
    if (heading && sub) {
      if (isAudit) {
        heading.textContent = 'Audit Log Konflik Sinkronisasi & Migrasi Data Historis';
        sub.textContent = 'Tinjau perubahan Line atau Section MP sebelum memindahkan catatan absensi & achievement historis antar Line.';
      } else {
        heading.textContent = 'Ringkasan Distribusi & Status Sinkronisasi';
        sub.textContent = 'Centang beberapa baris MP di tabel untuk melakukan Batch Update Line atau Section sekaligus.';
      }
    }

    if (isAudit) {
      renderAuditLogView();
      renderTransferLog();
    } else {
      renderKpis();
      renderTable();
    }
  }

  function conflictTypeLabel(type) {
    if (type === 'LINE_AND_SECTION') return { text: 'Pindah Line & Section', cls: 'type-both' };
    if (type === 'LINE_CHANGE') return { text: 'Pindah Line', cls: 'type-line' };
    return { text: 'Ganti Section', cls: 'type-sec' };
  }

  function renderAuditLogView() {
    const allLogs = C.loadMigrationAuditLog().slice().reverse();
    const pendingCount = allLogs.filter(a => a.status === 'PENDING').length;
    const approvedCount = allLogs.filter(a => a.status === 'APPROVED').length;
    const rejectedCount = allLogs.filter(a => a.status === 'REJECTED').length;
    const totalMigratedDays = allLogs.reduce((acc, a) => acc + Number(a.migratedAttDays || 0) + Number(a.migratedAchDays || 0), 0);

    const kpiStrip = document.getElementById('auditKpiStrip');
    if (kpiStrip) {
      kpiStrip.innerHTML = `
        <div class="kpi-card">
          <div class="kpi-label">Menunggu Persetujuan</div>
          <div class="kpi-value mono" style="color:${pendingCount > 0 ? '#b45309' : '#0f172a'};">${pendingCount}</div>
          <div class="kpi-sub">Konflik perlu tinjauan manajer</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Disetujui &amp; Dimigrasi</div>
          <div class="kpi-value mono" style="color:#059669;">${approvedCount}</div>
          <div class="kpi-sub">Migrasi historis selesai aman</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Ditolak</div>
          <div class="kpi-value mono" style="color:#64748b;">${rejectedCount}</div>
          <div class="kpi-sub">Data historis tetap di posisi asal</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Hari Historis Dimigrasi</div>
          <div class="kpi-value mono" style="color:#2563eb;">${totalMigratedDays}</div>
          <div class="kpi-sub">Absensi + Achievement tanpa overwrite</div>
        </div>
      `;
    }

    const q = (document.getElementById('auditSearch')?.value || '').trim().toLowerCase();
    const filtered = allLogs.filter(item => {
      if (auditStatusFilter !== 'ALL' && item.status !== auditStatusFilter) return false;
      if (q) {
        const hay = `${item.nik} ${item.name} ${item.fromLine} ${item.toLine} ${item.fromSection} ${item.toSection} ${item.source || ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const countEl = document.getElementById('auditCountLabel');
    if (countEl) countEl.textContent = `Menampilkan ${filtered.length} dari ${allLogs.length} catatan konflik`;

    const approveAllBtn = document.getElementById('btnApproveAllPending');
    if (approveAllBtn) approveAllBtn.disabled = pendingCount === 0;

    const tbody = document.getElementById('auditTableBody');
    if (!tbody) return;

    if (filtered.length === 0) {
      tbody.innerHTML = `
        <tr>
          <td colspan="9" style="text-align:center;padding:36px 16px;color:#64748b;">
            ${allLogs.length === 0
              ? 'Belum ada konflik perubahan Line/Section. Klik <strong>Pindai Konflik vs GSheets</strong> atau ubah Line/Section MP di Daftar Master MP.'
              : 'Tidak ada item Audit Log yang cocok dengan filter.'}
          </td>
        </tr>
      `;
      return;
    }

    tbody.innerHTML = filtered.map(item => {
      const ts = new Date(item.createdAt).toLocaleString('id-ID', {
        day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit'
      });
      const tInfo = conflictTypeLabel(item.conflictType);
      const stCls = item.status === 'APPROVED' ? 'st-approved' : (item.status === 'REJECTED' ? 'st-rejected' : 'st-pending');
      const stText = item.status === 'APPROVED' ? 'DISETUJUI' : (item.status === 'REJECTED' ? 'DITOLAK' : 'MENUNGGU');

      const impactHtml = item.status === 'APPROVED'
        ? `<span class="mono" style="color:#059669;font-weight:700;">${Number(item.migratedAttDays || 0)} hr Abs · ${Number(item.migratedAchDays || 0)} hr Ach</span><div style="font-size:10.5px;color:#64748b;">Dimigrasi aman</div>`
        : `<span class="mono" style="font-weight:600;">${Number(item.estimatedAttDays || 0)} hr Abs · ${Number(item.estimatedAchDays || 0)} hr Ach</span><div style="font-size:10.5px;color:#64748b;">Estimasi di ${C.escapeHtml(item.fromLine || '-')}</div>`;

      let actionHtml = '';
      if (item.status === 'PENDING') {
        actionHtml = `
          <div class="dist-actions-cell">
            <button type="button" class="btn btn-xs btn-success btn-audit-approve" data-audit-id="${C.escapeHtml(item.id)}">Approve &amp; Migrasi</button>
            <button type="button" class="btn btn-xs btn-danger-ghost btn-audit-reject" data-audit-id="${C.escapeHtml(item.id)}">Tolak</button>
          </div>
        `;
      } else {
        const revStr = item.reviewedAt
          ? new Date(item.reviewedAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
          : '-';
        actionHtml = `<span class="mono" style="font-size:11px;color:#64748b;">Ditinjau ${revStr}</span>`;
      }

      return `
        <tr>
          <td class="mono" style="font-size:11px;color:#475569;">${ts}</td>
          <td>
            <div style="font-weight:700;color:#0f172a;">${C.escapeHtml(item.name)}</div>
            <div class="mono" style="font-size:11px;color:#64748b;">${C.escapeHtml(item.nik)} · ${C.escapeHtml(item.shift || '-')}</div>
          </td>
          <td><span class="audit-type-label ${tInfo.cls}">${tInfo.text}</span></td>
          <td>
            <div class="audit-diff-cell">
              <span class="audit-diff-line">${C.escapeHtml(item.fromLine || '-')}</span>
              <span class="audit-diff-sec">${C.escapeHtml(item.fromSection || '-')}</span>
            </div>
          </td>
          <td>
            <div class="audit-diff-cell">
              <span class="audit-diff-line" style="color:#1d4ed8;">${C.escapeHtml(item.toLine || '-')}</span>
              <span class="audit-diff-sec">${C.escapeHtml(item.toSection || '-')}</span>
            </div>
          </td>
          <td>${impactHtml}</td>
          <td style="font-size:11.5px;color:#475569;">${C.escapeHtml(item.source || '-')}</td>
          <td><span class="audit-status-txt ${stCls}">${stText}</span></td>
          <td style="text-align:right;">${actionHtml}</td>
        </tr>
      `;
    }).join('');
  }

  async function handleApproveAuditItem(auditId) {
    const approved = C.approveMigrationAuditItem(auditId);
    if (!approved) return C.showToast('Item konflik sudah diproses atau tidak ditemukan.');

    masterList = C.getMasterPool();
    await C.broadcastSyncSignal({
      triggeredBy: 'Distribusi MP (Audit Log Approval)',
      totalMp: masterList.length,
      changes: {
        movedLine: approved.fromLine !== approved.toLine ? [approved] : [],
        movedSection: approved.fromLine === approved.toLine && approved.fromSection !== approved.toSection ? [approved] : [],
        migratedDays: Number(approved.migratedAttDays || 0) + Number(approved.migratedAchDays || 0)
      }
    });

    populateSectionFilter();
    renderAll();
    const totalMoved = Number(approved.migratedAttDays || 0) + Number(approved.migratedAchDays || 0);
    C.showToast(`Migrasi ${approved.name} (${approved.fromLine} → ${approved.toLine}) disetujui · ${totalMoved} hr data historis aman dipindahkan.`);
  }

  function handleRejectAuditItem(auditId) {
    const rejected = C.rejectMigrationAuditItem(auditId);
    if (!rejected) return C.showToast('Item konflik sudah diproses atau tidak ditemukan.');
    renderAll();
    C.showToast(`Konflik ${rejected.name} ditolak — data historis tetap dipertahankan di ${rejected.fromLine}.`);
  }

  async function handleApproveAllPending() {
    const pending = C.loadMigrationAuditLog().filter(a => a.status === 'PENDING');
    if (pending.length === 0) return C.showToast('Tidak ada konflik menunggu persetujuan.');

    let approvedCnt = 0;
    let totalDays = 0;
    const movedLine = [];
    const movedSection = [];

    pending.forEach(item => {
      const res = C.approveMigrationAuditItem(item.id);
      if (res) {
        approvedCnt++;
        totalDays += Number(res.migratedAttDays || 0) + Number(res.migratedAchDays || 0);
        if (res.fromLine !== res.toLine) movedLine.push(res);
        else if (res.fromSection !== res.toSection) movedSection.push(res);
      }
    });

    masterList = C.getMasterPool();
    await C.broadcastSyncSignal({
      triggeredBy: 'Distribusi MP (Approve All Audit Log)',
      totalMp: masterList.length,
      changes: { movedLine, movedSection, migratedDays: totalDays }
    });

    populateSectionFilter();
    renderAll();
    C.showToast(`${approvedCnt} konflik disetujui & ${totalDays} hari data historis berhasil dimigrasi tanpa overwrite.`);
  }

  function exportAuditLogExcel() {
    const logs = C.loadMigrationAuditLog().slice().reverse();
    if (logs.length === 0) return C.showToast('Belum ada data Audit Log untuk diexport.');
    let html = `<table><thead><tr>
      <th>No</th><th>Waktu</th><th>NIK</th><th>Nama</th><th>Jenis Konflik</th>
      <th>Line Asal</th><th>Section Asal</th><th>Line Tujuan</th><th>Section Tujuan</th>
      <th>Sumber</th><th>Status</th><th>Absensi Dimigrasi (Hr)</th><th>Achievement Dimigrasi (Hr)</th><th>Waktu Review</th>
    </tr></thead><tbody>`;
    logs.forEach((item, idx) => {
      html += `<tr>
        <td>${idx + 1}</td>
        <td>${C.escapeHtml(item.createdAt || '')}</td>
        <td>${C.escapeHtml(item.nik)}</td>
        <td>${C.escapeHtml(item.name)}</td>
        <td>${C.escapeHtml(conflictTypeLabel(item.conflictType).text)}</td>
        <td>${C.escapeHtml(item.fromLine || '-')}</td>
        <td>${C.escapeHtml(item.fromSection || '-')}</td>
        <td>${C.escapeHtml(item.toLine || '-')}</td>
        <td>${C.escapeHtml(item.toSection || '-')}</td>
        <td>${C.escapeHtml(item.source || '-')}</td>
        <td>${C.escapeHtml(item.status)}</td>
        <td>${item.status === 'APPROVED' ? Number(item.migratedAttDays || 0) : Number(item.estimatedAttDays || 0)}</td>
        <td>${item.status === 'APPROVED' ? Number(item.migratedAchDays || 0) : Number(item.estimatedAchDays || 0)}</td>
        <td>${C.escapeHtml(item.reviewedAt || '-')}</td>
      </tr>`;
    });
    html += `</tbody></table>`;
    C.exportHtmlTableToExcel(
      `Audit Log Konflik Migrasi MP (${C.formatDisplayDate(new Date())})`,
      html,
      `Audit_Log_Distribusi_MP_${C.toISODate(new Date())}.xls`
    );
  }

  async function pushRealtimeToAllLines(triggerLabel, precomputedChanges) {
    const changes = precomputedChanges || C.validateAndMigrateAllLines(masterList);
    await C.broadcastSyncSignal({
      triggeredBy: triggerLabel || 'Distribusi MP (Realtime)',
      totalMp: masterList.length,
      changes,
      masterPool: masterList
    });
    return changes;
  }

  function renderAll() {
    updateAuditTabBadge();
    renderLineTabs();
    renderKpis();
    renderTable();
    renderAuditLogView();
    renderTransferLog();
  }

  /* ================= MODAL HANDLERS ================= */
  function openCrudModal(nikToEdit) {
    editingNikOriginal = nikToEdit || null;
    const modal = document.getElementById('mpCrudModal');
    const title = document.getElementById('mpCrudTitle');
    const nikInput = document.getElementById('fNik');
    const changeDateWrap = document.getElementById('fNikChangeDateWrap');

    if (editingNikOriginal) {
      const mp = masterList.find(m => m.nik === editingNikOriginal);
      if (!mp) return;
      title.textContent = `Edit Data MP — ${mp.name}`;
      nikInput.value = mp.nik;
      document.getElementById('fName').value = mp.name;
      document.getElementById('fLine').value = C.resolveMpCanonicalLine(mp) || C.ALL_LINES[0];
      document.getElementById('fSection').value = mp.section || '';
      document.getElementById('fShift').value = mp.shift || 'Shift A';
      document.getElementById('fProses').value = mp.proses || 'DIRECT';
      document.getElementById('fJoinDate').value = mp.joinDate || '';
      document.getElementById('fNikChangeDate').value = C.toISODate(new Date());
      changeDateWrap.classList.add('hidden');
      document.getElementById('fNikHint').textContent = 'Jika NIK diubah, sistem otomatis mencatat riwayat NIK lama.';
    } else {
      const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
      title.textContent = activeLine !== 'ALL' ? `Tambah Manpower Baru — Line ${activeLine}` : 'Tambah Manpower Baru';
      nikInput.value = '';
      document.getElementById('fName').value = '';
      document.getElementById('fLine').value = activeLine !== 'ALL' ? activeLine : C.ALL_LINES[0];
      document.getElementById('fSection').value = '';
      document.getElementById('fShift').value = 'Shift A';
      document.getElementById('fProses').value = 'DIRECT';
      document.getElementById('fJoinDate').value = C.toISODate(new Date());
      changeDateWrap.classList.add('hidden');
      document.getElementById('fNikHint').textContent = 'Masukkan NIK aktif karyawan baru.';
    }

    modal.classList.remove('hidden');
    nikInput.focus();
  }

  async function saveCrudModal() {
    const nik = (document.getElementById('fNik').value || '').trim();
    const name = (document.getElementById('fName').value || '').trim();
    const line = document.getElementById('fLine').value;
    const section = (document.getElementById('fSection').value || '-').trim() || '-';
    const shift = document.getElementById('fShift').value;
    const proses = document.getElementById('fProses').value;
    const joinDate = document.getElementById('fJoinDate').value;
    const nikChangeDate = document.getElementById('fNikChangeDate').value || C.toISODate(new Date());

    if (!nik || !name) {
      return C.showToast('NIK dan Nama wajib diisi.');
    }

    if (editingNikOriginal) {
      const idx = masterList.findIndex(m => m.nik === editingNikOriginal);
      if (idx === -1) return;

      const nikChanged = nik !== editingNikOriginal;
      if (nikChanged && masterList.some(m => m.nik === nik)) {
        return C.showToast(`NIK ${nik} sudah digunakan oleh MP lain.`);
      }

      const prev = masterList[idx];
      const updated = C.normalizeMpRecord({
        ...prev,
        nik,
        name,
        line,
        explicitLine: true,
        section,
        shift,
        proses,
        joinDate,
        oldNik: nikChanged ? editingNikOriginal : (prev.oldNik || ''),
        nikChangeDate: nikChanged ? nikChangeDate : (prev.nikChangeDate || '')
      });

      if (nikChanged) {
        C.registerManualNikChange(editingNikOriginal, nik, nikChangeDate, name);
        C.recordTransfer({
          type: 'NIK_CHANGE',
          oldNik: editingNikOriginal,
          newNik: nik,
          name,
          changeDate: nikChangeDate
        });
      }

      const prevLine = C.resolveMpCanonicalLine(prev);
      const nextLine = C.resolveMpCanonicalLine(updated);
      const queuedConflicts = (prevLine !== nextLine || (prev.section || '-') !== (updated.section || '-'))
        ? C.queueSyncConflicts([prev], [updated], 'Edit Manual Distribusi MP')
        : [];

      masterList[idx] = updated;
      masterList = C.saveMasterPool(masterList);
      document.getElementById('mpCrudModal').classList.add('hidden');
      await pushRealtimeToAllLines(`Realtime Update MP ${name}`);
      populateSectionFilter();
      renderAll();
      await pushOverwriteToGoogleSheets(`Update MP ${name}`);
      if (queuedConflicts.length > 0) {
        C.showToast(`Perubahan ${name} langsung sinkron realtime ke section Line & tercatat di Audit Log.`);
      } else {
        C.showToast(nikChanged
          ? `Data ${name} diperbarui realtime (${editingNikOriginal} → ${nik}) & dikirim ke GSheets.`
          : `Data ${name} langsung sinkron realtime ke section Line ${nextLine} & GSheets.`);
      }
    } else {
      if (masterList.some(m => m.nik === nik)) {
        return C.showToast(`NIK ${nik} sudah terdaftar di Master DB.`);
      }
      const created = C.normalizeMpRecord({ nik, name, line, explicitLine: true, section, shift, proses, joinDate });
      masterList.push(created);
      masterList = C.saveMasterPool(masterList);
      document.getElementById('mpCrudModal').classList.add('hidden');
      await pushRealtimeToAllLines(`Realtime Tambah MP ${name}`);
      populateSectionFilter();
      renderAll();
      await pushOverwriteToGoogleSheets(`Tambah MP ${name}`);
      C.showToast(`${name} berhasil ditambahkan & langsung sinkron realtime ke Line ${line}.`);
    }
  }

  function openNikChangeModal(nik) {
    const mp = masterList.find(m => m.nik === nik);
    if (!mp) return;
    nikChangeTargetNik = nik;
    document.getElementById('nikChangeMpLabel').textContent = `${mp.name} · Line ${C.canonicalLineName(mp.line)} · ${mp.section}`;
    document.getElementById('ncOldNik').value = mp.nik;
    document.getElementById('ncNewNik').value = '';
    document.getElementById('ncDate').value = C.toISODate(new Date());
    document.getElementById('ncReason').value = 'Perpanjangan / Perubahan Kontrak';
    document.getElementById('nikChangeModal').classList.remove('hidden');
    document.getElementById('ncNewNik').focus();
  }

  async function confirmNikChange() {
    const oldNik = nikChangeTargetNik;
    const newNik = (document.getElementById('ncNewNik').value || '').trim();
    const dt = document.getElementById('ncDate').value || C.toISODate(new Date());
    const reason = (document.getElementById('ncReason').value || 'Perpanjangan Kontrak').trim();

    if (!oldNik || !newNik) return C.showToast('Masukkan NIK baru terlebih dahulu.');
    if (oldNik === newNik) return C.showToast('NIK baru harus berbeda dari NIK lama.');
    if (masterList.some(m => m.nik === newNik)) return C.showToast(`NIK ${newNik} sudah terdaftar.`);

    const idx = masterList.findIndex(m => m.nik === oldNik);
    if (idx === -1) return;

    const mp = masterList[idx];
    C.registerManualNikChange(oldNik, newNik, dt, mp.name);
    C.recordTransfer({
      type: 'NIK_CHANGE',
      mpId: mp.mpId,
      oldNik,
      newNik,
      name: mp.name,
      changeDate: dt,
      reason
    });

    masterList[idx] = C.normalizeMpRecord({
      ...mp,
      nik: newNik,
      oldNik,
      nikChangeDate: dt
    });
    masterList = C.saveMasterPool(masterList);

    document.getElementById('nikChangeModal').classList.add('hidden');
    await pushRealtimeToAllLines(`Realtime Ganti NIK ${oldNik} -> ${newNik}`);
    renderAll();
    await pushOverwriteToGoogleSheets(`Ganti NIK ${oldNik} -> ${newNik}`);
    C.showToast(`NIK ${mp.name} diubah (${oldNik} → ${newNik}) & langsung sinkron realtime ke section Line.`);
  }

  function openDeleteModal(nik) {
    const mp = masterList.find(m => m.nik === nik);
    if (!mp) return;
    pendingDeleteNik = nik;
    document.getElementById('deleteMpLabel').textContent = `${mp.name} (${mp.nik}) — Line ${C.canonicalLineName(mp.line)}`;
    document.getElementById('deleteMpModal').classList.remove('hidden');
  }

  async function confirmDeleteMp() {
    if (!pendingDeleteNik) return;
    const mp = masterList.find(m => m.nik === pendingDeleteNik);
    selectedNiks.delete(pendingDeleteNik);
    masterList = masterList.filter(m => m.nik !== pendingDeleteNik);
    masterList = C.saveMasterPool(masterList);
    pendingDeleteNik = null;
    document.getElementById('deleteMpModal').classList.add('hidden');
    await pushRealtimeToAllLines(`Realtime Hapus MP ${mp ? mp.name : ''}`);
    populateSectionFilter();
    renderAll();
    await pushOverwriteToGoogleSheets(`Hapus MP ${mp ? mp.name : ''}`);
    C.showToast(`MP ${mp ? mp.name : ''} dihapus & langsung sinkron realtime ke section Line.`);
  }

  /* ================= BATCH UPDATE MODAL HANDLERS ================= */
  function populateBatchSectionDatalist(targetLine) {
    const dl = document.getElementById('batchSectionDatalist');
    if (!dl) return;
    const secs = [...new Set(
      masterList
        .filter(m => !targetLine || C.resolveMpCanonicalLine(m) === targetLine)
        .map(m => m.section)
        .filter(s => s && s !== '-')
    )].sort();
    dl.innerHTML = secs.map(s => `<option value="${C.escapeHtml(s)}"></option>`).join('');
  }

  function openBatchUpdateModal() {
    const selectedMps = masterList.filter(m => selectedNiks.has(m.nik));
    if (selectedMps.length === 0) {
      return C.showToast('Pilih minimal 1 MP terlebih dahulu.');
    }

    document.getElementById('batchModalTitle').textContent = `Batch Update (${selectedMps.length} MP Terpilih)`;
    document.getElementById('batchPreviewCount').textContent = String(selectedMps.length);
    document.getElementById('batchSelectedPreview').innerHTML = selectedMps.map(mp => `
      <div class="batch-preview-item">
        <span><strong class="mono">${C.escapeHtml(mp.nik)}</strong> · ${C.escapeHtml(mp.name)}</span>
        <span style="color:#64748b;">${C.escapeHtml(C.resolveMpCanonicalLine(mp) || mp.line)} / ${C.escapeHtml(mp.section || '-')}</span>
      </div>
    `).join('');

    document.getElementById('bLine').value = '';
    document.getElementById('bSection').value = '';
    document.getElementById('bShift').value = '';
    document.getElementById('bProses').value = '';
    document.getElementById('bAutoSyncAll').checked = true;
    populateBatchSectionDatalist('');

    document.getElementById('batchUpdateModal').classList.remove('hidden');
  }

  async function confirmBatchUpdate() {
    const newLine = document.getElementById('bLine').value;
    const newSection = (document.getElementById('bSection').value || '').trim();
    const newShift = document.getElementById('bShift').value;
    const newProses = document.getElementById('bProses').value;
    const autoSync = document.getElementById('bAutoSyncAll').checked;

    if (!newLine && !newSection && !newShift && !newProses) {
      return C.showToast('Pilih minimal satu perubahan (Line, Section, Shift, atau Proses).');
    }

    const targets = new Set(selectedNiks);
    const prevMasterSnapshot = masterList.slice();
    let updatedCount = 0;

    masterList = masterList.map(mp => {
      if (!targets.has(mp.nik)) return mp;
      updatedCount++;
      return C.normalizeMpRecord({
        ...mp,
        line: newLine || mp.line,
        explicitLine: newLine ? true : Boolean(mp.explicitLine),
        section: newSection || mp.section,
        shift: newShift || mp.shift,
        proses: newProses || mp.proses
      });
    });

    if (updatedCount === 0) return;

    const btn = document.getElementById('btnConfirmBatchUpdate');
    btn.disabled = true;

    try {
      const queued = C.queueSyncConflicts(
        prevMasterSnapshot,
        masterList,
        autoSync ? 'Batch Update (Auto-Sync)' : 'Batch Update Distribusi MP'
      );

      masterList = C.saveMasterPool(masterList);
      selectedNiks.clear();
      document.getElementById('batchUpdateModal').classList.add('hidden');
      populateSectionFilter();
      renderAll();

      const changeSummary = [];
      if (newLine) changeSummary.push(`Line → ${newLine}`);
      if (newSection) changeSummary.push(`Section → ${newSection}`);
      if (newShift) changeSummary.push(`Shift → ${newShift}`);
      if (newProses) changeSummary.push(`Proses → ${newProses}`);

      await pushOverwriteToGoogleSheets(`Batch Update ${updatedCount} MP (${changeSummary.join(', ')})`);

      if (autoSync) {
        const changes = C.validateAndMigrateAllLines(masterList);
        // Mark auto-synced batch conflicts as APPROVED in Audit Log with actual migrated day counts
        if (queued.length > 0) {
          const movedByNik = new Map((changes.movedLine || []).map(m => [m.nik, m]));
          const auditAll = C.loadMigrationAuditLog();
          const qIds = new Set(queued.map(q => q.id));
          const nowIso = new Date().toISOString();
          auditAll.forEach(item => {
            if (qIds.has(item.id) && item.status === 'PENDING') {
              const mv = movedByNik.get(item.nik);
              item.status = 'APPROVED';
              item.reviewedAt = nowIso;
              item.migratedAttDays = mv ? Number(mv.movedAttendanceDays || 0) : 0;
              item.migratedAchDays = mv ? Number(mv.movedAchievementDays || 0) : 0;
            }
          });
          C.saveMigrationAuditLog(auditAll);
        }

        await pushRealtimeToAllLines('Distribusi MP (Batch Update)', changes);
        renderAll();
        const extra = changes.movedLine.length > 0
          ? ` · ${changes.movedLine.length} pindah Line (${changes.migratedDays} hr data historis aman dipindahkan)`
          : '';
        C.showToast(`Batch Update ${updatedCount} MP berhasil & sinkron realtime (${changeSummary.join(', ')})${extra}.`);
      } else {
        await pushRealtimeToAllLines('Distribusi MP (Batch Update)');
        const extra = queued.length > 0 ? ` · ${queued.length} konflik masuk Audit Log.` : '';
        C.showToast(`Batch Update ${updatedCount} MP berhasil & sinkron realtime (${changeSummary.join(', ')})${extra}`);
      }
    } finally {
      btn.disabled = false;
    }
  }

  async function triggerGlobalSyncAllLines() {
    if (masterList.length === 0) {
      return C.showToast('Master Database MP masih kosong. Tarik dari GSheets atau muat data terlebih dahulu.');
    }

    const btn = document.getElementById('btnSyncAllLines');
    btn.disabled = true;

    try {
      // 1. Overwrite latest master to Google Sheets
      await pushOverwriteToGoogleSheets('Global Sync Semua Line');

      // 2. Validate ALL 8 Lines & safely migrate + broadcast realtime (with masterPool)
      const changes = await pushRealtimeToAllLines('Distribusi MP (Push All Line)');

      renderAll();

      const parts = [];
      if (changes.movedLine.length > 0) parts.push(`${changes.movedLine.length} pindah Line (${changes.migratedDays} hr data dipindah aman)`);
      if (changes.movedSection.length > 0) parts.push(`${changes.movedSection.length} ganti Section`);
      if (changes.added.length > 0) parts.push(`${changes.added.length} MP masuk`);
      if (changes.removed.length > 0) parts.push(`${changes.removed.length} MP keluar`);

      const summaryMsg = parts.length > 0 ? parts.join(' · ') : 'Semua 8 Line tervalidasi sinkron';
      C.showToast(`Sync dikirim ke semua tab aktif! ${summaryMsg}`);
    } finally {
      btn.disabled = false;
    }
  }

  function exportMasterExcel() {
    const rows = getFilteredMaster();
    if (rows.length === 0) return C.showToast('Tidak ada data untuk diexport.');
    let html = `<table><thead><tr>
      <th>No</th><th>NIK</th><th>Nama</th><th>Line</th><th>Section</th><th>Shift</th><th>Proses</th><th>Join Date</th><th>Masa Kerja</th><th>Riwayat NIK Lama</th>
    </tr></thead><tbody>`;
    rows.forEach((mp, idx) => {
      const tenure = C.calculateTenure(mp.joinDate);
      const idInfo = C.getIdentityInfo(mp);
      const histStr = (idInfo.history || []).map(h => `${h.oldNik} -> ${h.newNik} (${h.changeDate})`).join('; ');
      html += `<tr>
        <td>${idx + 1}</td>
        <td>${C.escapeHtml(mp.nik)}</td>
        <td>${C.escapeHtml(mp.name)}</td>
        <td>${C.escapeHtml(C.canonicalLineName(mp.line))}</td>
        <td>${C.escapeHtml(mp.section || '-')}</td>
        <td>${C.escapeHtml(mp.shift || '-')}</td>
        <td>${C.escapeHtml(mp.proses || 'DIRECT')}</td>
        <td>${C.escapeHtml(mp.joinDate || '-')}</td>
        <td>${C.escapeHtml(tenure.formatted)}</td>
        <td>${C.escapeHtml(histStr || '-')}</td>
      </tr>`;
    });
    html += `</tbody></table>`;
    C.exportHtmlTableToExcel(
      `Distribusi Master MP (${C.formatDisplayDate(new Date())})`,
      html,
      `Distribusi_Master_MP_${C.toISODate(new Date())}.xls`
    );
  }

  function bindEvents() {
    // Tab switching (Master MP vs Audit Log)
    document.getElementById('tabBtnMaster').addEventListener('click', () => switchTab('master'));
    document.getElementById('tabBtnAudit').addEventListener('click', () => switchTab('audit'));

    // Audit Log toolbar & table actions
    document.getElementById('auditSearch').addEventListener('input', renderAuditLogView);
    document.getElementById('auditStatusSelect').addEventListener('change', (e) => {
      auditStatusFilter = e.target.value;
      renderAuditLogView();
    });
    document.getElementById('btnScanConflictsGsheets').addEventListener('click', scanConflictsAgainstGsheets);
    document.getElementById('btnApproveAllPending').addEventListener('click', handleApproveAllPending);
    document.getElementById('btnExportAuditExcel').addEventListener('click', exportAuditLogExcel);

    document.getElementById('auditTableBody').addEventListener('click', (e) => {
      const appBtn = e.target.closest('.btn-audit-approve');
      if (appBtn) return handleApproveAuditItem(appBtn.dataset.auditId);
      const rejBtn = e.target.closest('.btn-audit-reject');
      if (rejBtn) return handleRejectAuditItem(rejBtn.dataset.auditId);
    });

    document.getElementById('distSearch').addEventListener('input', renderTable);
    document.getElementById('distLineTabsBar').addEventListener('click', (e) => {
      const btn = e.target.closest('.dist-line-tab');
      if (!btn) return;
      const val = btn.dataset.lineTab || 'ALL';
      const sel = document.getElementById('distLineFilter');
      if (sel) sel.value = val;
      populateSectionFilter();
      renderLineTabs();
      renderKpis();
      renderTable();
    });
    document.getElementById('distLineFilter').addEventListener('change', () => {
      populateSectionFilter();
      renderLineTabs();
      renderKpis();
      renderTable();
    });
    document.getElementById('distSectionFilter').addEventListener('change', renderTable);
    document.getElementById('distShiftFilter').addEventListener('change', renderTable);
    const btnResetDistFilter = document.getElementById('btnResetDistFilter');
    if (btnResetDistFilter) {
      btnResetDistFilter.addEventListener('click', () => {
        document.getElementById('distSearch').value = '';
        document.getElementById('distLineFilter').value = 'ALL';
        populateSectionFilter();
        document.getElementById('distSectionFilter').value = 'ALL';
        document.getElementById('distShiftFilter').value = 'ALL';
        renderLineTabs();
        renderKpis();
        renderTable();
      });
    }

    document.getElementById('btnAddMp').addEventListener('click', () => openCrudModal(null));
    document.getElementById('btnCloseMpCrud').addEventListener('click', () => document.getElementById('mpCrudModal').classList.add('hidden'));
    document.getElementById('btnSaveMpCrud').addEventListener('click', saveCrudModal);

    document.getElementById('fNik').addEventListener('input', (e) => {
      if (editingNikOriginal) {
        const changed = e.target.value.trim() !== editingNikOriginal;
        document.getElementById('fNikChangeDateWrap').classList.toggle('hidden', !changed);
      }
    });

    document.getElementById('btnCloseNikChange').addEventListener('click', () => document.getElementById('nikChangeModal').classList.add('hidden'));
    document.getElementById('btnConfirmNikChange').addEventListener('click', confirmNikChange);

    document.getElementById('btnCloseDeleteMp').addEventListener('click', () => document.getElementById('deleteMpModal').classList.add('hidden'));
    document.getElementById('btnConfirmDeleteMp').addEventListener('click', confirmDeleteMp);

    // Corner API Status Widget click -> re-check & full pull latest from GSheets
    document.getElementById('apiStatusWidget').addEventListener('click', () => pullFromGoogleSheets(true, true));

    // Batch Update controls
    document.getElementById('distSelectAll').addEventListener('change', (e) => {
      const rows = getFilteredMaster();
      if (e.target.checked) {
        rows.forEach(mp => selectedNiks.add(mp.nik));
      } else {
        rows.forEach(mp => selectedNiks.delete(mp.nik));
      }
      renderTable();
    });
    document.getElementById('btnOpenBatchUpdate').addEventListener('click', openBatchUpdateModal);
    document.getElementById('btnClearBatchSelection').addEventListener('click', () => {
      selectedNiks.clear();
      renderTable();
    });
    document.getElementById('btnCloseBatchModal').addEventListener('click', () => {
      document.getElementById('batchUpdateModal').classList.add('hidden');
    });
    document.getElementById('bLine').addEventListener('change', (e) => {
      populateBatchSectionDatalist(e.target.value);
    });
    document.getElementById('btnConfirmBatchUpdate').addEventListener('click', confirmBatchUpdate);

    document.getElementById('btnPullGsheets').addEventListener('click', () => pullFromGoogleSheets(true, true));
    document.getElementById('btnSyncAllLines').addEventListener('click', triggerGlobalSyncAllLines);
    document.getElementById('btnPushOverwriteManual').addEventListener('click', async () => {
      await pushOverwriteToGoogleSheets('Manual Overwrite');
      C.showToast('Payload overwrite dikirim ke Google Sheets.');
    });
    document.getElementById('btnExportDistExcel').addEventListener('click', exportMasterExcel);
    document.getElementById('btnSeedDemoDist').addEventListener('click', () => {
      masterList = C.seedUnifiedDemoData(null);
      selectedNiks.clear();
      populateSectionFilter();
      renderAll();
      C.showToast(`Data contoh berhasil dimuat (${masterList.length} MP + 45 hari Absensi & Achievement).`);
    });

    // Delegated table clicks, checkboxes & hover popovers
    const tbody = document.getElementById('distTableBody');
    tbody.addEventListener('change', (e) => {
      const cb = e.target.closest('.dist-row-check');
      if (!cb) return;
      const nik = cb.dataset.nik;
      if (cb.checked) selectedNiks.add(nik);
      else selectedNiks.delete(nik);
      const tr = cb.closest('tr');
      if (tr) tr.classList.toggle('batch-row-selected', cb.checked);
      updateBatchActionBar();
    });

    tbody.addEventListener('click', (e) => {
      const editBtn = e.target.closest('.btn-edit-mp');
      if (editBtn) return openCrudModal(editBtn.dataset.nik);
      const nikBtn = e.target.closest('.btn-nik-mp');
      if (nikBtn) return openNikChangeModal(nikBtn.dataset.nik);
      const delBtn = e.target.closest('.btn-del-mp');
      if (delBtn) return openDeleteModal(delBtn.dataset.nik);
    });

    tbody.addEventListener('mouseover', (e) => {
      const nameCell = e.target.closest('.hover-name-cell');
      if (nameCell) {
        const mp = masterList.find(m => m.nik === nameCell.dataset.nik);
        if (mp) C.showHoverPopover(e, C.buildNamePopoverHtml(mp, mp.line));
        return;
      }
      const nikCell = e.target.closest('.hover-nik-cell');
      if (nikCell) {
        const mp = masterList.find(m => m.nik === nikCell.dataset.nik);
        if (mp) C.showHoverPopover(e, C.buildNikPopoverHtml(mp));
      }
    });

    tbody.addEventListener('mouseout', (e) => {
      if (e.target.closest('.hover-name-cell') || e.target.closest('.hover-nik-cell')) {
        C.hideHoverPopover();
      }
    });
  }

  function init() {
    buildDom();
    renderApiStatusWidget();
    masterList = C.getMasterPool();
    populateSectionFilter();
    bindEvents();
    renderAll();
    pullFromGoogleSheets(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
