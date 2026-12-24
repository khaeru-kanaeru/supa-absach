(function () {
  'use strict';

  const C = window.MonitoringCommon;
  const CFG = window.DISTRIBUSI_CONFIG || {
    scriptUrl: (window.MONITORING_CONFIG && window.MONITORING_CONFIG.supabaseUrl) || ''
  };

  const LAST_SYNC_STORAGE_KEY = 'distribusi_last_gsheet_sync_v1';

  let masterList = [];
  let orphanAlerts = [];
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
            <p class="brand-sub" id="gsheetSyncMeta">Master MP (GSheets) &amp; Database Supabase</p>
          </div>
        </div>

        <div class="header-center">
          <nav class="nav-tabs" aria-label="Menu Distribusi MP">
            <button type="button" class="nav-tab active" data-tab="master" id="tabBtnMaster">Daftar Master MP <span class="master-tab-orphan-count hidden" id="masterTabOrphanCount" title="MP dikeluarkan &amp; belum memiliki line lain"></span></button>
            <button type="button" class="nav-tab" data-tab="audit" id="tabBtnAudit">Audit Log <span class="audit-tab-count hidden" id="auditTabPendingCount"></span></button>
          </nav>
        </div>

        <div class="header-right">
          ${showHomeBtn ? `<a href="${C.appUrl('index.html')}" class="btn btn-sm" title="Kembali ke Portal Utama">${C.ICONS.home}<span>Portal</span></a><span class="header-divider"></span>` : ''}
          <button type="button" class="btn btn-sm" id="btnPullGsheets" title="Tarik ulang Master MP dari Google Sheets &amp; sinkronkan data 8 Line dari Supabase">${C.ICONS.refresh}<span>Tarik MP</span></button>
          <button type="button" class="btn btn-sm btn-success" id="btnSyncAllLines" title="Push &amp; Validasi Roster ke Semua Line">${C.ICONS.refresh}<span>Push Line</span></button>
          <button type="button" class="btn btn-sm" id="btnBatchInputMp" title="Batch Input MP (Copy-Paste / Upload Excel Template Google Sheets)">${C.ICONS.excel}<span>Batch MP</span></button>
          <button type="button" class="btn btn-sm" id="btnMigrateGsheetToSupabase" title="Migrasi data Master MP, Absensi, &amp; Achievements dari Google Sheets ke Supabase">${C.ICONS.save}<span>Migrasi Cloud</span></button>
          <span class="header-divider"></span>
          <button type="button" class="btn btn-sm btn-primary" id="btnAddMp" title="Tambah Manpower Baru">${C.ICONS.plus}<span>Tambah MP</span></button>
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
            <section class="orphan-alert-panel hidden" id="distOrphanAlertPanel" aria-live="polite"></section>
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

      <!-- Modal Batch Input MP (Template Identik Google Sheets Master MP) -->
      <div id="batchInputMpModal" class="modal-backdrop hidden">
        <div class="modal-card modal-xl">
          <div class="modal-header">
            <div>
              <h3 class="modal-title">Batch Input Manpower (Template Google Sheets)</h3>
              <p class="modal-subtitle">Urutan kolom persis dengan Google Sheets: No | Line | NIK | Join Date | Masa Kerja | Nama | Shift | Section | Kategori | Status.</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseBatchInputMp" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="batch-mp-tools-bar">
            <div class="batch-mp-tools-group">
              <button type="button" class="btn btn-xs btn-success" id="btnDownloadMpTemplate">${C.ICONS.excel}<span>Download Template (.xlsx)</span></button>
              <button type="button" class="btn btn-xs" id="btnImportMpFile">${C.ICONS.plus}<span>Upload File (.xlsx / .csv)</span></button>
              <input type="file" id="batchMpFileInput" accept=".xlsx,.csv,.tsv,.txt" class="hidden">
              <button type="button" class="btn btn-xs" id="btnCopyGsheetHeader" title="Salin header 10 kolom GSheet ke clipboard">Salin Header GSheet</button>
            </div>
            <div class="batch-mp-tools-group">
              <button type="button" class="btn btn-xs" id="btnBatchAddRow">+ 1 Baris</button>
              <button type="button" class="btn btn-xs" id="btnBatchAdd5Rows">+ 5 Baris</button>
              <button type="button" class="btn btn-xs" id="btnBatchLoadSample">Muat Contoh</button>
              <button type="button" class="btn btn-xs btn-danger-ghost" id="btnBatchClearRows">${C.ICONS.trash}<span>Bersihkan</span></button>
            </div>
          </div>

          <div class="batch-mp-paste-box">
            <div class="batch-mp-paste-header">
              <span class="batch-mp-paste-title">Tempel Langsung Data dari Google Sheets / Excel</span>
              <span class="batch-mp-paste-hint">Blok baris di Google Sheets lalu Ctrl+C dan Ctrl+V di bawah (dengan atau tanpa baris header).</span>
            </div>
            <textarea id="batchMpPasteArea" class="batch-mp-textarea" placeholder="Tempel (Ctrl+V) baris data dari Google Sheets di sini...&#10;Contoh format GSheet: 409&#9;CUTTING&#9;000611260032&#9;18-Nov-2026&#9;0 Tahun 0 Bulan&#9;Andi Erlangga&#9;Non-shift&#9;Cutting&#9;DIRECT&#9;< 1 BULAN"></textarea>
            <div style="display:flex;justify-content:flex-end;margin-top:6px;">
              <button type="button" class="btn btn-xs btn-primary" id="btnParsePasteArea">Masukkan Teks ke Tabel Input</button>
            </div>
          </div>

          <div class="batch-mp-summary-strip">
            <div class="batch-mp-stat-row" id="batchMpStats">
              <span class="batch-mp-stat">Total: 0</span>
              <span class="batch-mp-stat is-new">Baru: 0</span>
              <span class="batch-mp-stat is-update">Update NIK: 0</span>
              <span class="batch-mp-stat is-err">Error / Duplikat: 0</span>
            </div>
            <label class="check-label">
              <input type="checkbox" id="batchUpdateExisting" checked>
              <span>Update MP jika NIK sudah terdaftar</span>
            </label>
          </div>

          <div class="modal-body flush">
            <div class="batch-mp-grid-wrap custom-scroll">
              <table class="excel-table batch-mp-table">
                <thead>
                  <tr>
                    <th style="width:46px;">No</th>
                    <th style="width:136px;">Line *</th>
                    <th style="width:138px;">NIK *</th>
                    <th style="width:128px;">Join Date</th>
                    <th style="width:122px;">Masa Kerja</th>
                    <th style="min-width:190px;" class="text-left">Nama *</th>
                    <th style="width:108px;">Shift</th>
                    <th style="width:146px;" class="text-left">Section</th>
                    <th style="width:98px;">Kategori</th>
                    <th style="width:118px;">Status</th>
                    <th style="width:112px;">Validasi</th>
                    <th style="width:42px;">Hapus</th>
                  </tr>
                </thead>
                <tbody id="batchInputMpBody"></tbody>
              </table>
              <datalist id="batchInputSectionDatalist"></datalist>
            </div>
          </div>

          <div class="modal-footer">
            <div style="font-size:11.5px;color:#64748b;">Masa Kerja &amp; Status otomatis dihitung dari Join Date. Klik X di kanan atas untuk batal.</div>
            <button type="button" class="btn btn-primary" id="btnSaveBatchInputMp">${C.ICONS.save} <span>Simpan Batch MP (<span id="batchSaveValidCount">0</span>)</span></button>
          </div>
        </div>
      </div>

      <!-- Modal Migrasi Data Google Sheets ke Supabase -->
      <div id="migrateGsheetModal" class="modal-backdrop hidden">
        <div class="modal-card modal-xl">
          <div class="modal-header">
            <div>
              <h3 class="modal-title">Migrasi Data Google Sheets → Supabase</h3>
              <p class="modal-subtitle">Tarik data Master MP, Absensi, &amp; Achievements dari Google Sheets lalu simpan ke tabel PostgreSQL Supabase (Upsert aman).</p>
            </div>
            <button type="button" class="modal-close" id="btnCloseMigrateGsheet" aria-label="Tutup">${C.ICONS.close}</button>
          </div>

          <div class="mig-db-stats-bar">
            <div class="mig-db-pills">
              <span style="font-size:11.5px;font-weight:700;color:#0f172a;">Isi Supabase Saat Ini:</span>
              <span class="mig-db-chip">Manpower: <strong id="migSbCountMp">-</strong></span>
              <span class="mig-db-chip">Absensi: <strong id="migSbCountAtt">-</strong></span>
              <span class="mig-db-chip">Achievements: <strong id="migSbCountAch">-</strong></span>
              <span class="mig-db-chip">Riwayat NIK: <strong id="migSbCountHist">-</strong></span>
            </div>
            <button type="button" class="btn btn-xs" id="btnRefreshMigStats">${C.ICONS.refresh}<span>Cek Jumlah DB</span></button>
          </div>

          <div class="modal-body custom-scroll">
            <div class="mig-config-grid">
              <div class="mig-panel-card">
                <h4 class="mig-panel-title">1. Sumber Google Sheets / Apps Script</h4>
                <div class="form-field">
                  <label for="migMasterUrl">URL Apps Script Master MP &amp; Absensi</label>
                  <input type="text" id="migMasterUrl" class="ctrl-input mono" placeholder="https://script.google.com/macros/s/.../exec">
                  <div class="form-hint">Otomatis terisi dari konfigurasi proyek. Mendukung URL Web App <code>/exec</code> atau link Google Sheet publik.</div>
                </div>
                <div class="form-field">
                  <label for="migAchUrl">URL Apps Script Achievements (Opsional)</label>
                  <input type="text" id="migAchUrl" class="ctrl-input mono" placeholder="https://script.google.com/macros/s/.../exec (jika terpisah)">
                  <div class="form-hint">Isi jika Anda memiliki deployment Web App Google Sheets terpisah untuk data Achievements.</div>
                </div>
              </div>

              <div class="mig-panel-card">
                <h4 class="mig-panel-title">2. Cakupan &amp; Periode Migrasi</h4>
                <div class="mig-check-stack">
                  <label class="check-label">
                    <input type="checkbox" id="migChkMaster" checked>
                    <span>Master Manpower (<code>manpower</code> &amp; <code>mp_nik_history</code>)</span>
                  </label>
                  <label class="check-label">
                    <input type="checkbox" id="migChkAttendance" checked>
                    <span>Data Absensi (<code>attendance_records</code>)</span>
                  </label>
                  <label class="check-label">
                    <input type="checkbox" id="migChkAchievements">
                    <span>Data Achievements (<code>achievement_records</code>)</span>
                  </label>
                </div>

                <div class="form-grid-2">
                  <div class="form-field">
                    <label for="migTargetMonth">Bulan &amp; Tahun Data</label>
                    <input type="month" id="migTargetMonth" class="ctrl-date">
                  </div>
                  <div class="form-field">
                    <label for="migTargetLine">Filter Line</label>
                    <select id="migTargetLine" class="ctrl-select">
                      <option value="ALL">Semua 8 Line</option>
                      ${C.ALL_LINES.map(l => `<option value="${l}">${l}</option>`).join('')}
                    </select>
                  </div>
                </div>

                <label class="check-label" style="margin-top:2px;">
                  <input type="checkbox" id="migReplaceMaster">
                  <span style="font-weight:500;color:#475569;">Hapus MP di Supabase yang tidak ada di Google Sheets (biarkan nonaktif untuk Upsert aman)</span>
                </label>
              </div>
            </div>

            <div class="mig-progress-wrap">
              <div class="mig-progress-head">
                <span id="migProgressText">Langkah 1: Klik "Tarik &amp; Pratinjau Data" untuk mengecek data dari Google Sheets.</span>
                <span class="mono" id="migProgressPct">0%</span>
              </div>
              <div class="mig-progress-track">
                <div class="mig-progress-fill" id="migProgressFill"></div>
              </div>
            </div>

            <div class="mig-preview-grid">
              <div class="mig-preview-card">
                <div class="mig-preview-label">Master MP Siap Migrasi</div>
                <div class="mig-preview-val" id="migPrevMpCount">0</div>
                <div class="mig-preview-sub" id="migPrevMpSub">Belum ditarik</div>
              </div>
              <div class="mig-preview-card">
                <div class="mig-preview-label">Record Absensi Siap Migrasi</div>
                <div class="mig-preview-val" id="migPrevAttCount">0</div>
                <div class="mig-preview-sub" id="migPrevAttSub">Belum ditarik</div>
              </div>
              <div class="mig-preview-card">
                <div class="mig-preview-label">Record Achievement Siap Migrasi</div>
                <div class="mig-preview-val" id="migPrevAchCount">0</div>
                <div class="mig-preview-sub" id="migPrevAchSub">Belum ditarik</div>
              </div>
            </div>

            <div style="font-size:11.5px;font-weight:700;color:#475569;margin-bottom:6px;">Log Proses Migrasi</div>
            <div class="mig-log-box custom-scroll" id="migLogBox">
              <div class="mig-log-line">Siap memeriksa data Google Sheets...</div>
            </div>
          </div>

          <div class="modal-footer">
            <button type="button" class="btn" id="btnMigPreview">${C.ICONS.refresh}<span>1. Tarik &amp; Pratinjau Data</span></button>
            <button type="button" class="btn btn-success" id="btnMigExecute" disabled>${C.ICONS.save}<span>2. Migrasi ke Supabase</span></button>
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
      data: masterList.map((m, idx) => {
        const tenure = C.calculateTenure(m.joinDate);
        return {
          no: String(idx + 1),
          nik: m.nik,
          name: m.name,
          line: m.line,
          section: m.section,
          shift: m.shift,
          proses: m.proses || 'DIRECT',
          kategori: m.proses || 'DIRECT',
          joinDate: m.joinDate || '',
          masaKerja: tenure.valid ? `${tenure.years} Tahun ${tenure.months} Bulan` : (m.masaKerja || ''),
          status: tenure.valid ? String(tenure.bucketLabel || '').toUpperCase() : (m.status || ''),
          oldNik: m.oldNik || '',
          nikChangeDate: m.nikChangeDate || ''
        };
      }),
      nikHistory: reg.byMpId || {}
    };

    const res = await C.gsheetPost('abs', payload, CFG.scriptUrl);
    const ms = Math.round(performance.now() - t0);
    if (res && res.ok) {
      const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
      setApiConnectionState('online', `Tersinkronisasi (${masterList.length} MP)`, ms);
      updateGsheetMetaLabel(`Tersinkronisasi ke Supabase & GSheets · ${nowStr} (${masterList.length} MP)`);
      return res;
    }
    setApiConnectionState('offline', 'Gagal mengirim ke Supabase / GSheets', null);
    updateGsheetMetaLabel(`Tersimpan lokal (${masterList.length} MP) · Cloud offline`);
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
      const pulled = await C.fetchMasterManpowerFromGsheets({ forceGsheet: true, force: true });
      const ms = Math.round(performance.now() - t0);
      if (Array.isArray(pulled) && pulled.length > 0) {
        // Detect Line/Section sync conflicts vs previous master & stored line rosters
        const conflicts = C.queueSyncConflicts(prevMaster, pulled, 'Google Sheets Pull');

        masterList = pulled;
        const changes = C.validateAndMigrateAllLines(masterList);
        if (changes && changes.movedLine && changes.movedLine.length > 0 && typeof C.syncLineTransfersToCloud === 'function') {
          await C.syncLineTransfersToCloud(changes.movedLine, 'gsheet_pull').catch(() => null);
        }
        // Mark auto-migrated line changes from GSheets pull as APPROVED with actual moved counts
        if (conflicts.length > 0 && changes && Array.isArray(changes.movedLine) && changes.movedLine.length > 0) {
          const movedByNik = new Map(changes.movedLine.map(m => [m.nik, m]));
          const auditAll = C.loadMigrationAuditLog();
          const cIds = new Set(conflicts.map(c => c.id));
          const nowIso = new Date().toISOString();
          auditAll.forEach(item => {
            if (cIds.has(item.id) && item.status === 'PENDING' && movedByNik.has(item.nik)) {
              const mv = movedByNik.get(item.nik);
              item.status = 'APPROVED';
              item.reviewedAt = nowIso;
              item.migratedAttDays = Number(mv.movedAttendanceDays || 0);
              item.migratedAchDays = Number(mv.movedAchievementDays || 0);
            }
          });
          C.saveMigrationAuditLog(auditAll);
        }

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

  function getOrphanAlertByNik(nik) {
    const clean = String(nik || '').trim();
    if (!clean || !Array.isArray(orphanAlerts) || orphanAlerts.length === 0) return null;
    const norm = C.normalizeNikKey(clean);
    return orphanAlerts.find(a => a && (a.nik === clean || (norm && C.normalizeNikKey(a.nik) === norm))) || null;
  }

  function renderOrphanAlertsPanel() {
    const panel = document.getElementById('distOrphanAlertPanel');
    const badge = document.getElementById('masterTabOrphanCount');
    const list = Array.isArray(orphanAlerts) ? orphanAlerts : [];

    if (badge) {
      if (list.length > 0) {
        badge.textContent = String(list.length);
        badge.classList.remove('hidden');
      } else {
        badge.textContent = '';
        badge.classList.add('hidden');
      }
    }

    if (!panel) return;
    if (list.length === 0) {
      panel.classList.add('hidden');
      panel.innerHTML = '';
      return;
    }

    panel.classList.remove('hidden');
    panel.innerHTML = `
      <div class="orphan-alert-head">
        <div>
          <h3 class="orphan-alert-title">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3Z"/><path d="M12 9v4"/><path d="M12 17h.01"/></svg>
            <span>Peringatan: ${list.length} MP Dikeluarkan &amp; Tidak Memiliki Line Lain</span>
          </h3>
          <p class="orphan-alert-sub">MP berikut telah dikeluarkan dari Absensi &amp; Achievements di line asalnya dan tidak terdaftar pada line lain. <strong>Himbauan:</strong> segera perbarui / pindahkan ke Line baru atau hapus dari Master Database.</p>
        </div>
      </div>
      <div class="orphan-alert-list custom-scroll">
        ${list.map(al => {
          const ts = al.createdAt
            ? new Date(al.createdAt).toLocaleString('id-ID', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
            : '';
          const existsInMaster = masterList.some(m => m.nik === al.nik || C.normalizeNikKey(m.nik) === C.normalizeNikKey(al.nik));
          return `
            <div class="orphan-alert-item" data-orphan-nik="${C.escapeHtml(al.nik)}">
              <div class="orphan-alert-info">
                <div class="orphan-alert-mp">
                  <span>${C.escapeHtml(al.name)}</span>
                  <span class="mono" style="font-size:11.5px;color:#64748b;">(${C.escapeHtml(al.nik)})</span>
                  <span class="orphan-row-pill">Tanpa Line Lain</span>
                  ${ts ? `<span class="mono" style="font-size:11px;color:#92400e;">· ${C.escapeHtml(ts)}</span>` : ''}
                </div>
                <div class="orphan-alert-msg">
                  Dikeluarkan dari <strong>Line ${C.escapeHtml(al.removedFromLine || '-')}</strong> (${C.escapeHtml(al.section || '-')}) — MP ini tidak memiliki line lain. Segera update Line tujuan atau hapus jika sudah tidak aktif.
                </div>
              </div>
              <div class="orphan-alert-actions">
                ${existsInMaster
                  ? `<button type="button" class="btn btn-xs btn-primary btn-orphan-edit" data-nik="${C.escapeHtml(al.nik)}">Update Line / Edit</button>
                     <button type="button" class="btn btn-xs btn-danger-ghost btn-orphan-delete" data-nik="${C.escapeHtml(al.nik)}">Hapus MP</button>`
                  : ''}
                <button type="button" class="btn btn-xs btn-orphan-dismiss" data-nik="${C.escapeHtml(al.nik)}">Tandai Selesai</button>
              </div>
            </div>
          `;
        }).join('')}
      </div>
    `;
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
      const orphanInfo = getOrphanAlertByNik(mp.nik);
      const initials = String(mp.name || 'MP').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || 'MP';
      const shiftStr = mp.shift || '-';
      const shiftTone = shiftStr === 'Shift A' ? 'color:#1d4ed8;font-weight:600;' : (shiftStr === 'Shift B' ? 'color:#047857;font-weight:600;' : 'color:#b45309;font-weight:600;');
      const rowCls = [
        isChecked ? 'batch-row-selected' : '',
        orphanInfo ? 'orphan-row-highlight' : ''
      ].filter(Boolean).join(' ');

      return `
        <tr class="${rowCls}" data-row-nik="${C.escapeHtml(mp.nik)}">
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
          <td style="font-weight:600;color:#0f172a;">
            ${C.escapeHtml(canonLine)}
            ${orphanInfo ? `<span class="orphan-row-pill" title="Dikeluarkan dari Line ${C.escapeHtml(orphanInfo.removedFromLine || canonLine)} dan tidak memiliki line lain">Tanpa Line · Perlu Update</span>` : ''}
          </td>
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
    if (changes && Array.isArray(changes.movedLine) && changes.movedLine.length > 0 && typeof C.syncLineTransfersToCloud === 'function') {
      await C.syncLineTransfersToCloud(changes.movedLine, 'distribusi_mp').catch(() => null);
    }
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
    renderOrphanAlertsPanel();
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
      const lineMoved = Boolean(prevLine && nextLine && prevLine !== nextLine);
      let migratedChanges = null;
      if (lineMoved) {
        migratedChanges = C.validateAndMigrateAllLines(masterList);
        if (queuedConflicts.length > 0 && migratedChanges && Array.isArray(migratedChanges.movedLine)) {
          const movedByNik = new Map(migratedChanges.movedLine.map(m => [m.nik, m]));
          const auditAll = C.loadMigrationAuditLog();
          const qIds = new Set(queuedConflicts.map(q => q.id));
          const nowIso = new Date().toISOString();
          auditAll.forEach(item => {
            if (qIds.has(item.id) && item.status === 'PENDING' && movedByNik.has(item.nik)) {
              const mv = movedByNik.get(item.nik);
              item.status = 'APPROVED';
              item.reviewedAt = nowIso;
              item.migratedAttDays = Number(mv.movedAttendanceDays || 0);
              item.migratedAchDays = Number(mv.movedAchievementDays || 0);
            }
          });
          C.saveMigrationAuditLog(auditAll);
        }
      } else {
        masterList = C.saveMasterPool(masterList);
      }
      if (nextLine) {
        if (String(updated.proses || 'DIRECT').toUpperCase() === 'INDIRECT') {
          C.unexcludeMpFromModule(nextLine, 'abs', updated);
          C.excludeMpFromModule(nextLine, 'ach', updated);
        } else {
          C.unexcludeMpFromModule(nextLine, 'both', updated);
        }
      }
      if (typeof C.resolveOrphanMpAlert === 'function') {
        await C.resolveOrphanMpAlert(updated.nik, nextLine || line);
        if (nikChanged) await C.resolveOrphanMpAlert(editingNikOriginal, nextLine || line);
        orphanAlerts = C.loadOrphanMpAlerts();
      }
      document.getElementById('mpCrudModal').classList.add('hidden');
      const finalChanges = await pushRealtimeToAllLines(
        lineMoved ? `Pindah Line MP ${name} (${prevLine} → ${nextLine})` : `Realtime Update MP ${name}`,
        migratedChanges || undefined
      );
      populateSectionFilter();
      renderAll();
      await pushOverwriteToGoogleSheets(`Update MP ${name}`);
      if (lineMoved) {
        const mvDays = Number((finalChanges && finalChanges.migratedDays) || 0);
        C.showToast(`${name} dipindahkan (${prevLine} → ${nextLine}) · ${mvDays} hr absensi & achievement ikut dimigrasikan ke line baru.`);
      } else if (queuedConflicts.length > 0) {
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
      const createdLine = C.resolveMpCanonicalLine(created) || line;
      if (createdLine) {
        if (String(created.proses || 'DIRECT').toUpperCase() === 'INDIRECT') {
          C.unexcludeMpFromModule(createdLine, 'abs', created);
          C.excludeMpFromModule(createdLine, 'ach', created);
        } else {
          C.unexcludeMpFromModule(createdLine, 'both', created);
        }
      }
      if (typeof C.resolveOrphanMpAlert === 'function') {
        await C.resolveOrphanMpAlert(created.nik, createdLine);
        orphanAlerts = C.loadOrphanMpAlerts();
      }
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
    const deletedNik = pendingDeleteNik;
    const mp = masterList.find(m => m.nik === deletedNik);
    selectedNiks.delete(deletedNik);
    masterList = masterList.filter(m => m.nik !== deletedNik);
    masterList = C.saveMasterPool(masterList);
    pendingDeleteNik = null;
    if (typeof C.resolveOrphanMpAlert === 'function') {
      await C.resolveOrphanMpAlert(deletedNik, 'DELETED');
      orphanAlerts = C.loadOrphanMpAlerts();
    }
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
      for (const nik of targets) {
        const updatedMp = masterList.find(m => m.nik === nik);
        if (!updatedMp) continue;
        const targetLine = C.resolveMpCanonicalLine(updatedMp);
        if (targetLine) {
          if (newLine || newProses) {
            if (String(updatedMp.proses || 'DIRECT').toUpperCase() === 'INDIRECT') {
              C.unexcludeMpFromModule(targetLine, 'abs', updatedMp);
              C.excludeMpFromModule(targetLine, 'ach', updatedMp);
            } else {
              C.unexcludeMpFromModule(targetLine, 'both', updatedMp);
            }
          }
          if (newLine && typeof C.resolveOrphanMpAlert === 'function') {
            await C.resolveOrphanMpAlert(updatedMp.nik, targetLine);
          }
        }
      }
      if (typeof C.loadOrphanMpAlerts === 'function') {
        orphanAlerts = C.loadOrphanMpAlerts();
      }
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

  /* ================= BATCH INPUT MP (GSHEET TEMPLATE) ================= */
  let batchInputRows = [];

  function createEmptyBatchRow(defaultLine) {
    return {
      no: '',
      line: defaultLine || '',
      nik: '',
      joinDateRaw: '',
      name: '',
      shift: 'Shift A',
      section: '',
      kategori: 'DIRECT'
    };
  }

  function normalizeBatchLine(raw) {
    const val = String(raw || '').trim();
    if (!val) return '';
    const canon = C.canonicalLineName(val);
    return C.ALL_LINES.includes(canon) ? canon : val.toUpperCase();
  }

  function normalizeBatchShift(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (!s) return 'Shift A';
    if (s === 'A' || s === 'SHIFT A' || s === 'SHIFT_A') return 'Shift A';
    if (s === 'B' || s === 'SHIFT B' || s === 'SHIFT_B') return 'Shift B';
    if (s === 'NS' || s.includes('NON')) return 'Non-shift';
    return 'Shift A';
  }

  function normalizeBatchKategori(raw) {
    const s = String(raw || '').trim().toUpperCase();
    if (s === 'INDIRECT' || s === 'ID' || s === 'I') return 'INDIRECT';
    return 'DIRECT';
  }

  function computeBatchTenureInfo(joinDateRaw) {
    const raw = String(joinDateRaw || '').trim();
    if (!raw) {
      return { iso: '', masaKerja: '-', status: '-', validDate: false };
    }
    const parsed = C.parseFlexibleDate(raw);
    if (!parsed) {
      return { iso: '', masaKerja: 'Format tgl salah', status: '-', validDate: false };
    }
    const iso = C.toISODate(parsed);
    const tenure = C.calculateTenure(iso);
    if (!tenure.valid) {
      return { iso, masaKerja: '-', status: '-', validDate: false };
    }
    return {
      iso,
      masaKerja: `${tenure.years} Tahun ${tenure.months} Bulan`,
      status: String(tenure.bucketLabel || '').toUpperCase().replace(/\s*\(DEFAULT\)/, ''),
      validDate: true
    };
  }

  function splitDelimitedTextToMatrix(text) {
    const raw = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = raw.split('\n').filter(l => l.trim() !== '');
    if (lines.length === 0) return [];

    // Detect delimiter (TSV from Google Sheets/Excel copy-paste takes priority)
    const sample = lines[0];
    let delim = '\t';
    if (!sample.includes('\t')) {
      const semiCount = (sample.match(/;/g) || []).length;
      const commaCount = (sample.match(/,/g) || []).length;
      delim = semiCount > commaCount ? ';' : ',';
    }

    if (delim === '\t') {
      return lines.map(line => line.split('\t').map(c => c.trim()));
    }

    return lines.map((line) => {
      const cells = [];
      let cur = '';
      let inQuotes = false;
      for (let i = 0; i < line.length; i++) {
        const ch = line[i];
        if (ch === '"') {
          if (inQuotes && line[i + 1] === '"') {
            cur += '"';
            i++;
          } else {
            inQuotes = !inQuotes;
          }
        } else if (ch === delim && !inQuotes) {
          cells.push(cur.trim());
          cur = '';
        } else {
          cur += ch;
        }
      }
      cells.push(cur.trim());
      return cells;
    });
  }

  function detectBatchColumnMap(headerRow) {
    const norm = headerRow.map(c => String(c || '').trim().toLowerCase().replace(/\s+/g, ' '));
    const idxOf = (patterns) => norm.findIndex(h => patterns.some(p => h === p || h.includes(p)));

    const nikIdx = idxOf(['nik']);
    const nameIdx = idxOf(['nama', 'name', 'karyawan']);
    const lineIdx = idxOf(['line', 'lini']);
    const hasHeader = (nikIdx !== -1 && nameIdx !== -1) || (nikIdx !== -1 && lineIdx !== -1);

    if (!hasHeader) return null;

    return {
      no: idxOf(['no']),
      line: lineIdx,
      nik: nikIdx,
      joinDate: idxOf(['join date', 'join_date', 'joindate', 'tgl masuk', 'tanggal masuk']),
      masaKerja: idxOf(['masa kerja', 'tenure']),
      name: nameIdx,
      shift: idxOf(['shift']),
      section: idxOf(['section', 'bagian', 'proses section']),
      kategori: norm.findIndex(h => h === 'kategori' || h === 'category' || h === 'proses' || h === 'tipe' || h.includes('kategori'))
    };
  }

  function parseGsheetMatrixToBatchRows(matrix) {
    if (!Array.isArray(matrix) || matrix.length === 0) return [];
    const cleanedMatrix = matrix
      .map(row => (Array.isArray(row) ? row.map(c => String(c ?? '').trim()) : []))
      .filter(row => row.some(c => c !== ''));
    if (cleanedMatrix.length === 0) return [];

    let startIdx = 0;
    let colMap = detectBatchColumnMap(cleanedMatrix[0]);
    if (colMap) {
      startIdx = 1;
    } else if (cleanedMatrix.length > 1) {
      const secondMap = detectBatchColumnMap(cleanedMatrix[1]);
      if (secondMap) {
        colMap = secondMap;
        startIdx = 2;
      }
    }

    const activeLineFilter = document.getElementById('distLineFilter')?.value || 'ALL';
    const fallbackLine = activeLineFilter !== 'ALL' ? activeLineFilter : '';
    const parsedRows = [];

    for (let i = startIdx; i < cleanedMatrix.length; i++) {
      const row = cleanedMatrix[i];
      if (colMap) {
        const nik = colMap.nik >= 0 ? (row[colMap.nik] || '') : '';
        const name = colMap.name >= 0 ? (row[colMap.name] || '') : '';
        const line = colMap.line >= 0 ? (row[colMap.line] || '') : fallbackLine;
        const joinDateRaw = colMap.joinDate >= 0 ? (row[colMap.joinDate] || '') : '';
        const shift = colMap.shift >= 0 ? (row[colMap.shift] || '') : 'Shift A';
        const section = colMap.section >= 0 ? (row[colMap.section] || '') : '';
        const kategori = colMap.kategori >= 0 ? (row[colMap.kategori] || '') : 'DIRECT';
        const no = colMap.no >= 0 ? (row[colMap.no] || '') : '';

        if (!nik && !name && !line) continue;
        parsedRows.push({
          no,
          line: normalizeBatchLine(line),
          nik: nik.trim(),
          joinDateRaw: joinDateRaw.trim(),
          name: name.trim(),
          shift: normalizeBatchShift(shift),
          section: section.trim() || '-',
          kategori: normalizeBatchKategori(kategori)
        });
      } else {
        // Exact GSheet positional order: [0:No, 1:Line, 2:NIK, 3:Join Date, 4:Masa Kerja, 5:Nama, 6:Shift, 7:Section, 8:Kategori, 9:Status]
        // Also auto-detect if user copied starting at col B (Line) without col A (No)
        const c0Canon = C.canonicalLineName(row[0] || '');
        const noColZeroOffset = C.ALL_LINES.includes(c0Canon) && row.length >= 5 && /[0-9]{4,}/.test(row[1] || '');
        const offset = noColZeroOffset ? -1 : 0;

        const getCol = (idx) => {
          const target = idx + offset;
          return target >= 0 && target < row.length ? row[target] : '';
        };

        const no = offset === 0 ? getCol(0) : '';
        const line = getCol(1) || fallbackLine;
        const nik = getCol(2);
        const joinDateRaw = getCol(3);
        const name = getCol(5);
        const shift = getCol(6);
        const section = getCol(7);
        const kategori = getCol(8);

        if (!nik && !name && !line) continue;
        parsedRows.push({
          no,
          line: normalizeBatchLine(line),
          nik: nik.trim(),
          joinDateRaw: joinDateRaw.trim(),
          name: name.trim(),
          shift: normalizeBatchShift(shift),
          section: section.trim() || '-',
          kategori: normalizeBatchKategori(kategori)
        });
      }
    }

    return parsedRows;
  }

  function validateBatchRows(rows) {
    const existingNikSet = new Set(masterList.map(m => String(m.nik || '').trim()));
    const allowUpdate = document.getElementById('batchUpdateExisting')?.checked !== false;
    const seenBatch = new Map();

    rows.forEach((r, idx) => {
      const nik = String(r.nik || '').trim();
      if (nik) seenBatch.set(nik, (seenBatch.get(nik) || 0) + 1);
      r._rowIdx = idx;
    });

    let validNew = 0;
    let validUpdate = 0;
    let errorCount = 0;

    const results = rows.map((r) => {
      const nik = String(r.nik || '').trim();
      const name = String(r.name || '').trim();
      const line = normalizeBatchLine(r.line);
      const tenureInfo = computeBatchTenureInfo(r.joinDateRaw);

      let statusType = 'new';
      let statusLabel = 'Baru';
      let valid = true;

      const isBlankRow = !nik && !name && !r.line && !r.joinDateRaw && !r.section;
      if (isBlankRow) {
        return { tenureInfo, statusType: 'empty', statusLabel: 'Kosong', valid: false, isBlankRow: true };
      }

      if (!line || !C.ALL_LINES.includes(line)) {
        statusType = 'error';
        statusLabel = 'Line tidak valid';
        valid = false;
      } else if (!nik) {
        statusType = 'error';
        statusLabel = 'NIK wajib diisi';
        valid = false;
      } else if (!name) {
        statusType = 'error';
        statusLabel = 'Nama wajib diisi';
        valid = false;
      } else if (r.joinDateRaw && !tenureInfo.validDate) {
        statusType = 'error';
        statusLabel = 'Format Join Date';
        valid = false;
      } else if ((seenBatch.get(nik) || 0) > 1) {
        statusType = 'dup';
        statusLabel = 'Duplikat NIK';
        valid = false;
      } else if (existingNikSet.has(nik)) {
        if (allowUpdate) {
          statusType = 'update';
          statusLabel = 'Update MP Ada';
          valid = true;
          validUpdate++;
        } else {
          statusType = 'dup';
          statusLabel = 'NIK Sudah Ada';
          valid = false;
        }
      } else {
        statusType = 'new';
        statusLabel = 'MP Baru';
        valid = true;
        validNew++;
      }

      if (!valid) errorCount++;
      return { tenureInfo, statusType, statusLabel, valid, isBlankRow: false };
    });

    return {
      results,
      totalNonEmpty: results.filter(x => !x.isBlankRow).length,
      validNew,
      validUpdate,
      validTotal: validNew + validUpdate,
      errorCount
    };
  }

  function updateBatchSummaryOnly() {
    const validation = validateBatchRows(batchInputRows);
    const statsEl = document.getElementById('batchMpStats');
    const saveCountEl = document.getElementById('batchSaveValidCount');
    if (statsEl) {
      statsEl.innerHTML = `
        <span class="batch-mp-stat">Terisi: ${validation.totalNonEmpty}</span>
        <span class="batch-mp-stat is-new">Baru: ${validation.validNew}</span>
        <span class="batch-mp-stat is-update">Update NIK: ${validation.validUpdate}</span>
        <span class="batch-mp-stat is-err">Error / Duplikat: ${validation.errorCount}</span>
      `;
    }
    if (saveCountEl) {
      saveCountEl.textContent = String(validation.validTotal);
    }

    const tbody = document.getElementById('batchInputMpBody');
    if (tbody) {
      const trs = tbody.querySelectorAll('tr[data-batch-idx]');
      trs.forEach((tr) => {
        const idx = Number(tr.dataset.batchIdx);
        const v = validation.results[idx];
        const row = batchInputRows[idx];
        if (!v || !row) return;
        tr.classList.toggle('batch-mp-row-error', !v.isBlankRow && !v.valid);
        const mkCell = tr.querySelector('.batch-cell-mk');
        const stCell = tr.querySelector('.batch-cell-status');
        const valCell = tr.querySelector('.batch-cell-valid');
        if (mkCell) mkCell.textContent = v.tenureInfo.masaKerja;
        if (stCell) stCell.textContent = v.tenureInfo.status;
        if (valCell) {
          valCell.innerHTML = v.isBlankRow
            ? '<span style="color:#94a3b8;font-size:11px;">-</span>'
            : `<span class="batch-mp-badge st-${v.statusType}">${C.escapeHtml(v.statusLabel)}</span>`;
        }
      });
    }
    return validation;
  }

  function renderBatchInputGrid() {
    const tbody = document.getElementById('batchInputMpBody');
    if (!tbody) return;
    const validation = validateBatchRows(batchInputRows);

    const lineOptions = (selected) => {
      const canon = normalizeBatchLine(selected);
      return `<option value="">-- Pilih Line --</option>` + C.ALL_LINES.map(l =>
        `<option value="${l}" ${canon === l ? 'selected' : ''}>${l}</option>`
      ).join('');
    };

    const shiftOptions = (selected) => {
      const val = normalizeBatchShift(selected);
      return ['Shift A', 'Shift B', 'Non-shift'].map(s =>
        `<option value="${s}" ${val === s ? 'selected' : ''}>${s}</option>`
      ).join('');
    };

    const katOptions = (selected) => {
      const val = normalizeBatchKategori(selected);
      return ['DIRECT', 'INDIRECT'].map(k =>
        `<option value="${k}" ${val === k ? 'selected' : ''}>${k}</option>`
      ).join('');
    };

    tbody.innerHTML = batchInputRows.map((row, idx) => {
      const v = validation.results[idx];
      const errCls = (!v.isBlankRow && !v.valid) ? 'batch-mp-row-error' : '';
      return `
        <tr data-batch-idx="${idx}" class="${errCls}">
          <td><input type="text" class="batch-mp-cell-input mono" data-field="no" value="${C.escapeHtml(row.no || String(idx + 1))}" style="text-align:center;"></td>
          <td><select class="batch-mp-cell-select" data-field="line">${lineOptions(row.line)}</select></td>
          <td><input type="text" class="batch-mp-cell-input mono" data-field="nik" value="${C.escapeHtml(row.nik)}" placeholder="000611260032"></td>
          <td><input type="text" class="batch-mp-cell-input mono" data-field="joinDateRaw" value="${C.escapeHtml(row.joinDateRaw)}" placeholder="18-Nov-2026"></td>
          <td class="batch-mp-auto-cell batch-cell-mk">${C.escapeHtml(v.tenureInfo.masaKerja)}</td>
          <td><input type="text" class="batch-mp-cell-input" data-field="name" value="${C.escapeHtml(row.name)}" placeholder="Nama lengkap"></td>
          <td><select class="batch-mp-cell-select" data-field="shift">${shiftOptions(row.shift)}</select></td>
          <td><input type="text" class="batch-mp-cell-input" data-field="section" list="batchInputSectionDatalist" value="${C.escapeHtml(row.section)}" placeholder="Section"></td>
          <td><select class="batch-mp-cell-select" data-field="kategori">${katOptions(row.kategori)}</select></td>
          <td class="batch-mp-auto-cell batch-cell-status mono">${C.escapeHtml(v.tenureInfo.status)}</td>
          <td class="batch-cell-valid" style="text-align:center;padding:0 6px;">
            ${v.isBlankRow ? '<span style="color:#94a3b8;font-size:11px;">-</span>' : `<span class="batch-mp-badge st-${v.statusType}">${C.escapeHtml(v.statusLabel)}</span>`}
          </td>
          <td style="text-align:center;">
            <button type="button" class="btn btn-xs btn-danger-ghost btn-batch-remove-row" data-idx="${idx}" title="Hapus baris" style="border:none;height:28px;">${C.ICONS.trash}</button>
          </td>
        </tr>
      `;
    }).join('');

    updateBatchSummaryOnly();
  }

  function appendParsedRowsToBatch(newRows, sourceLabel) {
    if (!Array.isArray(newRows) || newRows.length === 0) {
      return C.showToast('Tidak ditemukan baris data yang dapat diproses.');
    }
    // Remove leading/placeholder completely empty rows before appending imported rows
    const nonBlankExisting = batchInputRows.filter(r => r.nik || r.name || r.joinDateRaw || (r.section && r.section !== '-'));
    batchInputRows = [...nonBlankExisting, ...newRows];
    renderBatchInputGrid();
    C.showToast(`${newRows.length} baris dari ${sourceLabel} dimasukkan ke tabel Batch Input MP.`);
  }

  function openBatchInputMpModal() {
    const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
    const defLine = activeLine !== 'ALL' ? activeLine : '';
    if (batchInputRows.length === 0) {
      batchInputRows = Array.from({ length: 5 }, () => createEmptyBatchRow(defLine));
    }

    const dl = document.getElementById('batchInputSectionDatalist');
    if (dl) {
      const secs = [...new Set(masterList.map(m => m.section).filter(s => s && s !== '-'))].sort();
      dl.innerHTML = secs.map(s => `<option value="${C.escapeHtml(s)}"></option>`).join('');
    }

    const pasteArea = document.getElementById('batchMpPasteArea');
    if (pasteArea) pasteArea.value = '';
    renderBatchInputGrid();
    document.getElementById('batchInputMpModal').classList.remove('hidden');
  }

  function processPasteAreaText() {
    const pasteEl = document.getElementById('batchMpPasteArea');
    const txt = pasteEl ? pasteEl.value : '';
    if (!txt || !txt.trim()) {
      return C.showToast('Tempel (Ctrl+V) data dari Google Sheets / Excel terlebih dahulu.');
    }
    const matrix = splitDelimitedTextToMatrix(txt);
    const parsed = parseGsheetMatrixToBatchRows(matrix);
    appendParsedRowsToBatch(parsed, 'Clipboard / Paste');
    if (parsed.length > 0 && pasteEl) pasteEl.value = '';
  }

  async function handleBatchMpFileUpload(file) {
    if (!file) return;
    const name = String(file.name || '').toLowerCase();
    try {
      if (name.endsWith('.csv') || name.endsWith('.tsv') || name.endsWith('.txt')) {
        const text = await file.text();
        const matrix = splitDelimitedTextToMatrix(text);
        const parsed = parseGsheetMatrixToBatchRows(matrix);
        appendParsedRowsToBatch(parsed, file.name);
        return;
      }

      if (name.endsWith('.xlsx')) {
        const buf = await file.arrayBuffer();
        const bytes = new Uint8Array(buf);
        let binary = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          binary += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        const fileBase64 = btoa(binary);
        const basePrefix = window.location.pathname.includes('/adm/')
          ? window.location.pathname.split('/adm/')[0]
          : '';
        const res = await fetch(`${basePrefix}/api/parse-mp-excel`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ fileBase64, filename: file.name })
        });
        const rawText = await res.text();
        const trimmedText = String(rawText || '').replace(/^\uFEFF/, '').trimStart();
        if (trimmedText.startsWith('<')) {
          throw new Error('Parser .xlsx server tidak tersedia di host ini. Gunakan format .csv / .tsv atau copy-paste langsung dari Google Sheets.');
        }
        let json;
        try {
          json = JSON.parse(trimmedText);
        } catch (_parseErr) {
          throw new Error('Respons server parser .xlsx tidak valid.');
        }
        if (!res.ok || !json.ok) {
          throw new Error(json.error || 'Gagal memproses file .xlsx');
        }
        const parsed = parseGsheetMatrixToBatchRows(json.rows || []);
        appendParsedRowsToBatch(parsed, `${file.name} (${json.sheetName || 'Sheet1'})`);
        return;
      }

      C.showToast('Format file belum didukung. Gunakan .xlsx, .csv, .tsv, atau copy-paste langsung dari Google Sheets.');
    } catch (err) {
      C.showToast(err instanceof Error ? err.message : 'Gagal membaca file.');
    }
  }

  async function saveBatchInputMp() {
    const validation = validateBatchRows(batchInputRows);
    if (validation.totalNonEmpty === 0) {
      return C.showToast('Isi atau tempel minimal 1 baris data MP terlebih dahulu.');
    }
    if (validation.validTotal === 0) {
      return C.showToast('Belum ada baris valid untuk disimpan. Periksa Line, NIK, Nama, dan format tanggal.');
    }
    if (validation.errorCount > 0) {
      return C.showToast(`Masih ada ${validation.errorCount} baris error / duplikat. Perbaiki atau hapus baris yang bermasalah terlebih dahulu.`);
    }

    const btn = document.getElementById('btnSaveBatchInputMp');
    if (btn) btn.disabled = true;

    try {
      const prevMasterSnapshot = masterList.slice();
      const indexByNik = new Map(masterList.map((m, i) => [String(m.nik || '').trim(), i]));
      let addedCount = 0;
      let updatedCount = 0;

      batchInputRows.forEach((row, idx) => {
        const v = validation.results[idx];
        if (!v || !v.valid || v.isBlankRow) return;

        const nik = String(row.nik || '').trim();
        const line = normalizeBatchLine(row.line);
        const shift = normalizeBatchShift(row.shift);
        const kategori = normalizeBatchKategori(row.kategori);
        const section = String(row.section || '-').trim() || '-';
        const joinDate = v.tenureInfo.iso || '';

        const existingIdx = indexByNik.get(nik);
        if (existingIdx !== undefined) {
          const prev = masterList[existingIdx];
          masterList[existingIdx] = C.normalizeMpRecord({
            ...prev,
            nik,
            name: String(row.name || '').trim(),
            line,
            explicitLine: true,
            section,
            shift,
            proses: kategori,
            kategori,
            joinDate: joinDate || prev.joinDate || ''
          });
          updatedCount++;
        } else {
          const created = C.normalizeMpRecord({
            nik,
            name: String(row.name || '').trim(),
            line,
            explicitLine: true,
            section,
            shift,
            proses: kategori,
            kategori,
            joinDate
          });
          indexByNik.set(nik, masterList.length);
          masterList.push(created);
          addedCount++;
        }
      });

      const queuedConflicts = C.queueSyncConflicts(
        prevMasterSnapshot,
        masterList,
        'Batch Input MP'
      );

      masterList = C.saveMasterPool(masterList);
      for (let i = 0; i < batchInputRows.length; i++) {
        const v = validation.results[i];
        if (!v || !v.valid || v.isBlankRow) continue;
        const rowNik = String(batchInputRows[i].nik || '').trim();
        const savedMp = masterList.find(m => m.nik === rowNik);
        if (!savedMp) continue;
        const targetLine = C.resolveMpCanonicalLine(savedMp);
        if (targetLine) {
          if (String(savedMp.proses || 'DIRECT').toUpperCase() === 'INDIRECT') {
            C.unexcludeMpFromModule(targetLine, 'abs', savedMp);
            C.excludeMpFromModule(targetLine, 'ach', savedMp);
          } else {
            C.unexcludeMpFromModule(targetLine, 'both', savedMp);
          }
          if (typeof C.resolveOrphanMpAlert === 'function') {
            await C.resolveOrphanMpAlert(savedMp.nik, targetLine);
          }
        }
      }
      if (typeof C.loadOrphanMpAlerts === 'function') {
        orphanAlerts = C.loadOrphanMpAlerts();
      }
      batchInputRows = [];
      document.getElementById('batchInputMpModal').classList.add('hidden');

      await pushRealtimeToAllLines(`Batch Input MP (+${addedCount} baru, ${updatedCount} update)`);
      populateSectionFilter();
      renderAll();
      await pushOverwriteToGoogleSheets(`Batch Input MP (+${addedCount} baru, ${updatedCount} update)`);

      const extraConflict = queuedConflicts.length > 0 ? ` · ${queuedConflicts.length} mutasi masuk Audit Log` : '';
      C.showToast(`Batch Input MP selesai: ${addedCount} MP baru, ${updatedCount} MP diperbarui & tersimpan ke Supabase + GSheets${extraConflict}.`);
    } finally {
      if (btn) btn.disabled = false;
    }
  }

  /* ================= MIGRASI GOOGLE SHEET -> SUPABASE ================= */
  const MIG_ACH_URL_KEY = 'distribusi_mig_ach_url_v1';
  let migPreviewState = {
    ready: false,
    busy: false,
    masterRows: [],
    attendanceRows: [],
    achievementRows: [],
    attByLine: {},
    achByLine: {},
    attYmByLine: {},
    achYmByLine: {}
  };

  function appendMigLog(message, tone) {
    const box = document.getElementById('migLogBox');
    if (!box) return;
    const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
    const row = document.createElement('div');
    row.className = `mig-log-line${tone === 'ok' ? ' is-ok' : (tone === 'warn' ? ' is-warn' : (tone === 'err' ? ' is-err' : ''))}`;
    row.textContent = `[${nowStr}] ${message}`;
    box.appendChild(row);
    box.scrollTop = box.scrollHeight;
  }

  function setMigProgress(pct, text) {
    const fill = document.getElementById('migProgressFill');
    const pctEl = document.getElementById('migProgressPct');
    const txtEl = document.getElementById('migProgressText');
    const safePct = Math.max(0, Math.min(100, Math.round(pct || 0)));
    if (fill) fill.style.width = `${safePct}%`;
    if (pctEl) pctEl.textContent = `${safePct}%`;
    if (txtEl && text) txtEl.textContent = text;
  }

  async function refreshSupabaseMigrationStats() {
    const sync = window.SupabaseSync;
    const setIds = ['migSbCountMp', 'migSbCountAtt', 'migSbCountAch', 'migSbCountHist'];
    if (!sync || typeof sync.fetchSupabaseMigrationStats !== 'function') {
      setIds.forEach(id => { const el = document.getElementById(id); if (el) el.textContent = '-'; });
      return;
    }
    try {
      const stats = await sync.fetchSupabaseMigrationStats();
      document.getElementById('migSbCountMp').textContent = Number(stats.manpower || 0).toLocaleString('id-ID');
      document.getElementById('migSbCountAtt').textContent = Number(stats.attendance || 0).toLocaleString('id-ID');
      document.getElementById('migSbCountAch').textContent = Number(stats.achievements || 0).toLocaleString('id-ID');
      document.getElementById('migSbCountHist').textContent = Number(stats.nikHistory || 0).toLocaleString('id-ID');
    } catch (err) {
      setIds.forEach(id => { const el = document.getElementById(id); if (el) el.textContent = 'Err'; });
      appendMigLog(`Gagal membaca statistik Supabase: ${err instanceof Error ? err.message : String(err)}`, 'err');
    }
  }

  function resetMigPreviewCards() {
    document.getElementById('migPrevMpCount').textContent = '0';
    document.getElementById('migPrevMpSub').textContent = 'Belum ditarik';
    document.getElementById('migPrevAttCount').textContent = '0';
    document.getElementById('migPrevAttSub').textContent = 'Belum ditarik';
    document.getElementById('migPrevAchCount').textContent = '0';
    document.getElementById('migPrevAchSub').textContent = 'Belum ditarik';
  }

  function openMigrateGsheetModal() {
    const masterUrlInput = document.getElementById('migMasterUrl');
    const achUrlInput = document.getElementById('migAchUrl');
    const monthInput = document.getElementById('migTargetMonth');

    const defaultMasterUrl = (window.MONITORING_CONFIG && window.MONITORING_CONFIG.masterScriptUrl) || '';
    if (masterUrlInput && !masterUrlInput.value) {
      masterUrlInput.value = defaultMasterUrl;
    }

    if (achUrlInput) {
      const savedAch = C.safeGetItem(MIG_ACH_URL_KEY) || '';
      const defaultAchUrl = (window.MONITORING_CONFIG && window.MONITORING_CONFIG.achievementScriptUrl) || '';
      if (!achUrlInput.value) {
        achUrlInput.value = savedAch || defaultAchUrl;
      }
      document.getElementById('migChkAchievements').checked = Boolean(achUrlInput.value.trim());
    }

    if (monthInput && !monthInput.value) {
      const now = new Date();
      monthInput.value = `${now.getFullYear()}-${C.pad2(now.getMonth() + 1)}`;
    }

    migPreviewState = {
      ready: false,
      busy: false,
      masterRows: [],
      attendanceRows: [],
      achievementRows: [],
      attByLine: {},
      achByLine: {},
      attYmByLine: {},
      achYmByLine: {}
    };
    resetMigPreviewCards();
    setMigProgress(0, 'Langkah 1: Klik "Tarik & Pratinjau Data" untuk mengecek data dari Google Sheets.');
    document.getElementById('btnMigExecute').disabled = true;
    const box = document.getElementById('migLogBox');
    if (box) box.innerHTML = '<div class="mig-log-line">Siap menarik data dari Google Sheets untuk pratinjau...</div>';

    document.getElementById('migrateGsheetModal').classList.remove('hidden');
    refreshSupabaseMigrationStats();
  }

  let migDirectFallbackNotified = false;

  function validateAllowedGoogleHttpsUrl(rawUrl) {
    let parsed;
    try {
      parsed = new URL(String(rawUrl || '').trim());
    } catch (_e) {
      return null;
    }
    if (parsed.protocol !== 'https:') return null;
    if (parsed.username || parsed.password) return null;
    if (parsed.port && parsed.port !== '443') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 'script.google.com' && host !== 'script.googleusercontent.com' && host !== 'docs.google.com') {
      return null;
    }
    return parsed;
  }

  function buildGsheetProxyFetchUrl(params, customUrl) {
    const usp = new URLSearchParams();
    Object.keys(params || {}).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        usp.set(k, String(params[k]));
      }
    });
    usp.set('_cb', String(Date.now()));
    const cleanTarget = String(customUrl || '').trim();
    const defaultMasterUrl = (window.MONITORING_CONFIG && window.MONITORING_CONFIG.masterScriptUrl) || '';
    if (cleanTarget && cleanTarget !== defaultMasterUrl) {
      usp.set('targetUrl', cleanTarget);
    }
    const basePrefix = window.location.pathname.includes('/adm/')
      ? window.location.pathname.split('/adm/')[0]
      : '';
    return `${basePrefix}/api/gsheet-proxy?${usp.toString()}`;
  }

  function buildDirectGoogleFetchUrl(params, customUrl) {
    const defaultMasterUrl = (window.MONITORING_CONFIG && window.MONITORING_CONFIG.masterScriptUrl) || '';
    const candidate = String(customUrl || '').trim() || defaultMasterUrl;
    const validated = validateAllowedGoogleHttpsUrl(candidate);
    if (!validated) {
      throw new Error('URL Google Sheets tidak valid. Gunakan link HTTPS dari script.google.com atau docs.google.com.');
    }
    if (validated.hostname.toLowerCase() === 'docs.google.com') {
      const docMatch = validated.pathname.match(/^\/spreadsheets\/d\/([a-zA-Z0-9_-]+)/);
      if (!docMatch) {
        throw new Error('Link Google Sheets tidak valid. Pastikan format https://docs.google.com/spreadsheets/d/...');
      }
      const gid = validated.searchParams.get('gid') || '';
      const csvUrl = new URL(`https://docs.google.com/spreadsheets/d/${docMatch[1]}/export?format=csv`);
      if (gid && /^\d+$/.test(gid)) csvUrl.searchParams.set('gid', gid);
      return csvUrl.toString();
    }
    const targetUrl = new URL(validated.toString());
    Object.keys(params || {}).forEach((k) => {
      if (params[k] !== undefined && params[k] !== null && params[k] !== '') {
        targetUrl.searchParams.set(k, String(params[k]));
      }
    });
    if (!targetUrl.searchParams.get('action')) {
      targetUrl.searchParams.set('action', 'getManpower');
    }
    targetUrl.searchParams.set('_cb', String(Date.now()));
    return targetUrl.toString();
  }

  async function readGsheetHttpResponse(res) {
    const text = await res.text();
    const trimmed = String(text || '').replace(/^\uFEFF/, '').trimStart();
    if (trimmed.startsWith('<')) {
      return { ok: false, isHtml: true, status: res.status, rawText: text };
    }
    if (!trimmed) {
      return { ok: false, isHtml: false, status: res.status, error: 'Google Sheets mengembalikan respons kosong.' };
    }
    if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
      try {
        return { ok: true, isHtml: false, status: res.status, data: JSON.parse(trimmed) };
      } catch (_err) {
        return { ok: false, isHtml: false, status: res.status, error: 'Respons JSON dari Google Sheets tidak dapat dibaca.' };
      }
    }
    return { ok: true, isHtml: false, status: res.status, data: { ok: true, format: 'csv', rawText: text } };
  }

  async function fetchGsheetDataSafe(params, customUrl) {
    const cleanCustom = String(customUrl || '').trim();
    if (cleanCustom && !validateAllowedGoogleHttpsUrl(cleanCustom)) {
      throw new Error('URL Google Sheets tidak valid. Gunakan link HTTPS dari script.google.com atau docs.google.com.');
    }

    const proxyUrl = buildGsheetProxyFetchUrl(params, cleanCustom);
    let proxyUnavailableReason = '';

    try {
      const res = await fetch(proxyUrl, { cache: 'no-store' });
      const parsed = await readGsheetHttpResponse(res);
      if (parsed.ok && parsed.data) {
        if (parsed.data.ok === false) {
          throw new Error(parsed.data.error || `Gagal menghubungi Google Sheets (HTTP ${res.status})`);
        }
        return parsed.data;
      }
      if (parsed.isHtml || res.status === 404 || res.status === 405) {
        proxyUnavailableReason = `Proxy HTTP ${res.status}`;
      } else {
        throw new Error(parsed.error || `Gagal menarik data Google Sheets (HTTP ${res.status})`);
      }
    } catch (err) {
      // Only fall back on transport/proxy-missing errors, not explicit Apps Script JSON errors
      if (err && err.message && !/Failed to fetch|NetworkError|Load failed|Proxy HTTP/i.test(err.message) && !proxyUnavailableReason) {
        throw err;
      }
      proxyUnavailableReason = proxyUnavailableReason || 'Proxy tidak terjangkau';
    }

    // Fallback: direct HTTPS request to Google Apps Script / Google Sheets (works on static/GitHub Pages too)
    if (!migDirectFallbackNotified) {
      migDirectFallbackNotified = true;
      appendMigLog(`Info (${proxyUnavailableReason}): Menggunakan koneksi langsung HTTPS ke Google Sheets...`, 'warn');
    }

    const directUrl = buildDirectGoogleFetchUrl(params, cleanCustom);
    let directRes;
    try {
      directRes = await fetch(directUrl, { method: 'GET', cache: 'no-store' });
    } catch (_netErr) {
      throw new Error('Gagal terhubung langsung ke Google Sheets. Periksa koneksi internet atau akses "Anyone" pada Web App.');
    }
    const directParsed = await readGsheetHttpResponse(directRes);
    if (directParsed.isHtml) {
      throw new Error('Google Sheets / Apps Script mengembalikan halaman HTML (bukan JSON). Pastikan URL berakhiran /exec dan izin akses Web App disetel ke "Anyone".');
    }
    if (!directRes.ok || !directParsed.ok || !directParsed.data) {
      throw new Error(directParsed.error || `Google Sheets mengembalikan HTTP ${directRes.status}`);
    }
    if (directParsed.data.ok === false) {
      throw new Error(directParsed.data.error || 'Google Sheets menolak permintaan data.');
    }
    return directParsed.data;
  }

  function parseMasterPayloadFromGsheet(json) {
    let rawArr = [];
    if (json && json.format === 'csv' && json.rawText) {
      const matrix = splitDelimitedTextToMatrix(json.rawText);
      rawArr = parseGsheetMatrixToBatchRows(matrix).map((r) => ({
        nik: r.nik,
        name: r.name,
        line: r.line,
        section: r.section,
        shift: r.shift,
        proses: r.kategori,
        kategori: r.kategori,
        joinDate: computeBatchTenureInfo(r.joinDateRaw).iso || r.joinDateRaw,
        explicitLine: true
      }));
    } else if (Array.isArray(json)) {
      rawArr = json;
    } else if (json && typeof json === 'object') {
      rawArr = json.manpower || json.data || json.master || json.employees || [];
    }

    const dedupMap = new Map();
    (Array.isArray(rawArr) ? rawArr : []).forEach((item) => {
      const norm = C.normalizeMpRecord(item);
      if (!norm || !norm.nik) return;
      dedupMap.set(norm.nik, { ...norm, explicitLine: true });
    });
    return {
      rawCount: Array.isArray(rawArr) ? rawArr.length : 0,
      uniqueRows: Array.from(dedupMap.values())
    };
  }

  function buildMpLookupIndex(poolRows) {
    const byNik = new Map();
    (poolRows || []).forEach((mp) => {
      if (!mp || !mp.nik) return;
      byNik.set(mp.nik, mp);
      const sn = C.normalizeNikKey(mp.nik);
      if (sn && !byNik.has(sn)) byNik.set(sn, mp);
    });
    return byNik;
  }

  async function previewGsheetMigrationData() {
    if (migPreviewState.busy) return;
    const chkMaster = document.getElementById('migChkMaster').checked;
    const chkAtt = document.getElementById('migChkAttendance').checked;
    const chkAch = document.getElementById('migChkAchievements').checked;

    if (!chkMaster && !chkAtt && !chkAch) {
      return C.showToast('Pilih minimal 1 jenis data yang ingin dimigrasi.');
    }

    const masterUrl = (document.getElementById('migMasterUrl').value || '').trim();
    const achUrl = (document.getElementById('migAchUrl').value || '').trim();
    if (achUrl) C.safeSetItem(MIG_ACH_URL_KEY, achUrl);

    const monthVal = (document.getElementById('migTargetMonth').value || '').trim();
    let reqYear = new Date().getFullYear();
    let reqMonth = new Date().getMonth() + 1;
    if (/^\d{4}-\d{2}$/.test(monthVal)) {
      const [yStr, mStr] = monthVal.split('-');
      reqYear = Number(yStr);
      reqMonth = Number(mStr);
    }

    const lineSel = document.getElementById('migTargetLine').value || 'ALL';
    const targetLines = lineSel === 'ALL' ? C.ALL_LINES.slice() : [lineSel];

    migPreviewState = {
      ready: false,
      busy: true,
      masterRows: [],
      attendanceRows: [],
      achievementRows: [],
      attByLine: {},
      achByLine: {},
      attYmByLine: {},
      achYmByLine: {}
    };

    const btnPrev = document.getElementById('btnMigPreview');
    const btnExec = document.getElementById('btnMigExecute');
    btnPrev.disabled = true;
    btnExec.disabled = true;
    resetMigPreviewCards();
    document.getElementById('migLogBox').innerHTML = '';

    migDirectFallbackNotified = false;

    try {
      const totalSteps = (chkMaster ? 1 : 0) + (chkAtt ? targetLines.length : 0) + (chkAch ? targetLines.length : 0);
      let doneSteps = 0;

      // 1. Pull Master MP
      if (chkMaster) {
        setMigProgress(5, 'Menarik Master Database MP dari Google Sheets...');
        appendMigLog('Menghubungi Google Sheets (getManpower)...');
        const json = await fetchGsheetDataSafe({ action: 'getManpower' }, masterUrl);
        const parsedMaster = parseMasterPayloadFromGsheet(json);
        migPreviewState.masterRows = parsedMaster.uniqueRows;
        doneSteps++;
        setMigProgress((doneSteps / Math.max(1, totalSteps)) * 100, `Master MP termuat: ${parsedMaster.uniqueRows.length} NIK unik`);
        document.getElementById('migPrevMpCount').textContent = parsedMaster.uniqueRows.length.toLocaleString('id-ID');
        document.getElementById('migPrevMpSub').textContent = `${parsedMaster.rawCount} baris mentah · ${parsedMaster.uniqueRows.length} NIK unik`;
        appendMigLog(`Master MP berhasil ditarik: ${parsedMaster.rawCount} baris → ${parsedMaster.uniqueRows.length} NIK unik.`, 'ok');
      } else {
        document.getElementById('migPrevMpSub').textContent = 'Tidak dipilih';
      }

      const mpLookup = buildMpLookupIndex(
        migPreviewState.masterRows.length > 0 ? migPreviewState.masterRows : masterList
      );

      // 2. Pull Attendance per Line
      if (chkAtt) {
        const allAttRecords = [];
        for (let i = 0; i < targetLines.length; i += 2) {
          const chunkLines = targetLines.slice(i, i + 2);
          await Promise.all(chunkLines.map(async (lineName) => {
            try {
              const json = await fetchGsheetDataSafe({
                action: 'getAttendance',
                line: lineName,
                year: reqYear,
                month: reqMonth
              }, masterUrl);
              const parsed = C.parseAttendanceResponse(json);
              const effY = parsed.year || reqYear;
              const effM = parsed.month || reqMonth;
              migPreviewState.attYmByLine[lineName] = { year: effY, month: effM };
              let lineCnt = 0;
              Object.keys(parsed.parsed || {}).forEach((nik) => {
                const daysObj = parsed.parsed[nik] || {};
                const mpMeta = mpLookup.get(nik) || mpLookup.get(C.normalizeNikKey(nik)) || null;
                Object.keys(daysObj).forEach((dStr) => {
                  const day = Number(dStr);
                  const status = String(daysObj[dStr] ?? '').trim();
                  if (!day || !status) return;
                  allAttRecords.push({
                    line: lineName,
                    nik,
                    year: effY,
                    month: effM,
                    day,
                    status,
                    name: mpMeta ? mpMeta.name : null,
                    section: mpMeta ? mpMeta.section : '-',
                    shift: mpMeta ? mpMeta.shift : 'Shift A',
                    mode: 'HKW'
                  });
                  lineCnt++;
                });
              });
              migPreviewState.attByLine[lineName] = lineCnt;
              appendMigLog(`Absensi ${lineName} (${effY}-${C.pad2(effM)}): ${lineCnt} record ditemukan.`, lineCnt > 0 ? 'ok' : 'warn');
            } catch (err) {
              migPreviewState.attByLine[lineName] = 0;
              appendMigLog(`Absensi ${lineName}: error (${err instanceof Error ? err.message : String(err)})`, 'warn');
            } finally {
              doneSteps++;
              setMigProgress((doneSteps / Math.max(1, totalSteps)) * 100, `Memindai Absensi (${lineName})...`);
            }
          }));
        }
        migPreviewState.attendanceRows = allAttRecords;
        document.getElementById('migPrevAttCount').textContent = allAttRecords.length.toLocaleString('id-ID');
        const attBreakdown = targetLines
          .filter(l => (migPreviewState.attByLine[l] || 0) > 0)
          .map(l => `${C.getLineCode(l).toUpperCase()}: ${migPreviewState.attByLine[l]}`)
          .join(' · ');
        document.getElementById('migPrevAttSub').textContent = attBreakdown || 'Tidak ada catatan absensi pada periode ini';
      } else {
        document.getElementById('migPrevAttSub').textContent = 'Tidak dipilih';
      }

      // 3. Pull Achievements per Line (when checked)
      if (chkAch) {
        const achSourceUrl = achUrl || masterUrl;
        if (!achUrl) {
          appendMigLog('URL Achievements terpisah tidak diisi — mencoba endpoint default...', 'warn');
        }
        const allAchRecords = [];
        for (let i = 0; i < targetLines.length; i += 2) {
          const chunkLines = targetLines.slice(i, i + 2);
          await Promise.all(chunkLines.map(async (lineName) => {
            try {
              const json = await fetchGsheetDataSafe({
                action: 'getAchievements',
                line: lineName,
                year: reqYear,
                month: reqMonth
              }, achSourceUrl);
              const parsed = C.parseAchievementResponse(json);
              const effY = parsed.year || reqYear;
              const effM = parsed.month || reqMonth;
              migPreviewState.achYmByLine[lineName] = { year: effY, month: effM };

              const byNikDay = new Map();
              const addMetric = (metricKey, targetField) => {
                const mObj = (parsed.parsed && parsed.parsed[metricKey]) || {};
                Object.keys(mObj).forEach((nik) => {
                  const dObj = mObj[nik] || {};
                  Object.keys(dObj).forEach((dStr) => {
                    const day = Number(dStr);
                    if (!day) return;
                    const key = `${nik}|${day}`;
                    if (!byNikDay.has(key)) {
                      const mpMeta = mpLookup.get(nik) || mpLookup.get(C.normalizeNikKey(nik)) || null;
                      byNikDay.set(key, {
                        line: lineName,
                        nik,
                        year: effY,
                        month: effM,
                        day,
                        output: 0,
                        wos: 0,
                        downtime: 0,
                        status: '',
                        name: mpMeta ? mpMeta.name : null,
                        section: mpMeta ? mpMeta.section : '-',
                        shift: mpMeta ? mpMeta.shift : 'Shift A',
                        mode: 'HKW'
                      });
                    }
                    const rec = byNikDay.get(key);
                    rec[targetField] = targetField === 'status' ? String(dObj[dStr] || '').trim() : Number(dObj[dStr] || 0);
                  });
                });
              };

              addMetric('OUTPUT', 'output');
              addMetric('WOS', 'wos');
              addMetric('DOWNTIME', 'downtime');
              addMetric('STATUS', 'status');

              const lineRecs = Array.from(byNikDay.values());
              lineRecs.forEach(r => allAchRecords.push(r));
              migPreviewState.achByLine[lineName] = lineRecs.length;
              appendMigLog(`Achievements ${lineName} (${effY}-${C.pad2(effM)}): ${lineRecs.length} record ditemukan.`, lineRecs.length > 0 ? 'ok' : 'warn');
            } catch (err) {
              migPreviewState.achByLine[lineName] = 0;
              appendMigLog(`Achievements ${lineName}: error (${err instanceof Error ? err.message : String(err)})`, 'warn');
            } finally {
              doneSteps++;
              setMigProgress((doneSteps / Math.max(1, totalSteps)) * 100, `Memindai Achievements (${lineName})...`);
            }
          }));
        }
        migPreviewState.achievementRows = allAchRecords;
        document.getElementById('migPrevAchCount').textContent = allAchRecords.length.toLocaleString('id-ID');
        const achBreakdown = targetLines
          .filter(l => (migPreviewState.achByLine[l] || 0) > 0)
          .map(l => `${C.getLineCode(l).toUpperCase()}: ${migPreviewState.achByLine[l]}`)
          .join(' · ');
        document.getElementById('migPrevAchSub').textContent = achBreakdown || 'Tidak ada data Achievements (atau butuh URL Web App Achievements terpisah)';
      } else {
        document.getElementById('migPrevAchSub').textContent = 'Tidak dipilih (centang & isi URL jika ada)';
      }

      const totalReady = migPreviewState.masterRows.length + migPreviewState.attendanceRows.length + migPreviewState.achievementRows.length;
      migPreviewState.ready = totalReady > 0;
      btnExec.disabled = !migPreviewState.ready;
      setMigProgress(100, migPreviewState.ready
        ? `Pratinjau selesai (${totalReady.toLocaleString('id-ID')} total record siap dimigrasi ke Supabase).`
        : 'Pratinjau selesai — tidak ada record baru ditemukan.');
    } catch (err) {
      setMigProgress(0, 'Gagal menarik data dari Google Sheets.');
      appendMigLog(`ERROR Pratinjau: ${err instanceof Error ? err.message : String(err)}`, 'err');
      C.showToast(err instanceof Error ? err.message : 'Gagal menarik data pratinjau dari Google Sheets.');
    } finally {
      migPreviewState.busy = false;
      btnPrev.disabled = false;
    }
  }

  async function executeGsheetToSupabaseMigration() {
    if (migPreviewState.busy || !migPreviewState.ready) return;
    const sync = window.SupabaseSync;
    if (!sync || typeof sync.migrateManpowerToSupabase !== 'function') {
      return C.showToast('Klien Supabase belum termuat.');
    }
    if (typeof sync.isSupabaseConfigured === 'function' && !sync.isSupabaseConfigured()) {
      return C.showToast('Kredensial Supabase belum dikonfigurasi di config.js.');
    }

    const chkMaster = document.getElementById('migChkMaster').checked && migPreviewState.masterRows.length > 0;
    const chkAtt = document.getElementById('migChkAttendance').checked && migPreviewState.attendanceRows.length > 0;
    const chkAch = document.getElementById('migChkAchievements').checked && migPreviewState.achievementRows.length > 0;
    const replaceExisting = document.getElementById('migReplaceMaster').checked;

    if (!chkMaster && !chkAtt && !chkAch) {
      return C.showToast('Tidak ada data terpilih untuk dimigrasi.');
    }

    migPreviewState.busy = true;
    const btnPrev = document.getElementById('btnMigPreview');
    const btnExec = document.getElementById('btnMigExecute');
    btnPrev.disabled = true;
    btnExec.disabled = true;

    let migratedMp = 0;
    let migratedAtt = 0;
    let migratedAch = 0;

    try {
      setMigProgress(5, 'Memulai migrasi data ke PostgreSQL Supabase...');
      appendMigLog('--- MEMULAI MIGRASI KE SUPABASE ---');

      if (chkMaster) {
        appendMigLog(`Mengirim ${migPreviewState.masterRows.length} data Manpower ke tabel public.manpower...`);
        const mpRes = await sync.migrateManpowerToSupabase(migPreviewState.masterRows, {
          replaceExisting,
          onProgress: (done, total) => {
            const p = 5 + (done / Math.max(1, total)) * 30;
            setMigProgress(p, `Migrasi Master MP (${done}/${total})...`);
          }
        });
        migratedMp = mpRes.upserted || 0;
        masterList = C.saveMasterPool(migPreviewState.masterRows);
        C.reconcileAllLineRostersFromMaster(masterList);
        appendMigLog(`Selesai migrasi Master MP: ${migratedMp} record upserted${mpRes.deleted ? `, ${mpRes.deleted} dihapus` : ''}.`, 'ok');
      }

      if (chkAtt) {
        appendMigLog(`Mengirim ${migPreviewState.attendanceRows.length} catatan Absensi ke tabel public.attendance_records...`);
        const attRes = await sync.migrateAttendanceRecordsToSupabase(migPreviewState.attendanceRows, (done, total) => {
          const p = 35 + (done / Math.max(1, total)) * 35;
          setMigProgress(p, `Migrasi Absensi (${done}/${total})...`);
        });
        migratedAtt = attRes.upserted || 0;

        // Also update local session month stores cleanly
        const attGrouped = new Map();
        migPreviewState.attendanceRows.forEach((r) => {
          const gk = `${r.line}|${r.year}|${r.month}`;
          if (!attGrouped.has(gk)) attGrouped.set(gk, { line: r.line, year: r.year, month: r.month, map: {} });
          const g = attGrouped.get(gk);
          if (!g.map[r.nik]) g.map[r.nik] = {};
          g.map[r.nik][r.day] = r.status;
        });
        attGrouped.forEach((g) => {
          C.mergeAttendanceStoreIntoLocal(g.line, g.year, g.month, g.map);
          C.setActiveGsheetMonth(g.line, g.year, g.month);
        });

        appendMigLog(`Selesai migrasi Absensi: ${migratedAtt} record tersimpan di Supabase.`, 'ok');
      }

      if (chkAch) {
        appendMigLog(`Mengirim ${migPreviewState.achievementRows.length} catatan Achievements ke tabel public.achievement_records...`);
        const achRes = await sync.migrateAchievementRecordsToSupabase(migPreviewState.achievementRows, (done, total) => {
          const p = 70 + (done / Math.max(1, total)) * 25;
          setMigProgress(p, `Migrasi Achievements (${done}/${total})...`);
        });
        migratedAch = achRes.upserted || 0;

        const achGrouped = new Map();
        migPreviewState.achievementRows.forEach((r) => {
          const gk = `${r.line}|${r.year}|${r.month}`;
          if (!achGrouped.has(gk)) {
            achGrouped.set(gk, {
              line: r.line,
              year: r.year,
              month: r.month,
              parsed: { OUTPUT: {}, WOS: {}, DOWNTIME: {}, STATUS: {} }
            });
          }
          const g = achGrouped.get(gk);
          if (r.output !== undefined && r.output !== null) {
            if (!g.parsed.OUTPUT[r.nik]) g.parsed.OUTPUT[r.nik] = {};
            g.parsed.OUTPUT[r.nik][r.day] = r.output;
          }
          if (r.wos !== undefined && r.wos !== null) {
            if (!g.parsed.WOS[r.nik]) g.parsed.WOS[r.nik] = {};
            g.parsed.WOS[r.nik][r.day] = r.wos;
          }
          if (r.downtime !== undefined && r.downtime !== null) {
            if (!g.parsed.DOWNTIME[r.nik]) g.parsed.DOWNTIME[r.nik] = {};
            g.parsed.DOWNTIME[r.nik][r.day] = r.downtime;
          }
          if (r.status) {
            if (!g.parsed.STATUS[r.nik]) g.parsed.STATUS[r.nik] = {};
            g.parsed.STATUS[r.nik][r.day] = r.status;
          }
        });
        achGrouped.forEach((g) => {
          C.mergeAchievementStoreIntoLocal(g.line, g.year, g.month, g.parsed);
        });

        appendMigLog(`Selesai migrasi Achievements: ${migratedAch} record tersimpan di Supabase.`, 'ok');
      }

      setMigProgress(100, `Migrasi selesai! MP: ${migratedMp} · Absensi: ${migratedAtt} · Achievements: ${migratedAch}`);
      appendMigLog('Menyegarkan tampilan & menyiarkan sinyal sinkronisasi ke semua tab aktif...', 'ok');

      populateSectionFilter();
      renderAll();
      await refreshSupabaseMigrationStats();
      await C.broadcastSyncSignal({
        triggeredBy: 'Migrasi GSheet -> Supabase',
        totalMp: masterList.length,
        changes: { fullResync: true, migratedMp, migratedAtt, migratedAch }
      }).catch(() => {});

      setApiConnectionState('online', `Migrasi ke Supabase berhasil (${masterList.length} MP)`, null);
      C.showToast(`Migrasi selesai: ${migratedMp} MP, ${migratedAtt} Absensi, ${migratedAch} Achievements tersimpan di Supabase.`);
    } catch (err) {
      setMigProgress(0, 'Migrasi ke Supabase terhenti karena error.');
      appendMigLog(`ERROR Migrasi: ${err instanceof Error ? err.message : String(err)}`, 'err');
      C.showToast(err instanceof Error ? err.message : 'Gagal menyelesaikan migrasi ke Supabase.');
    } finally {
      migPreviewState.busy = false;
      btnPrev.disabled = false;
      btnExec.disabled = !migPreviewState.ready;
    }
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
    document.getElementById('btnMigrateGsheetToSupabase').addEventListener('click', openMigrateGsheetModal);
    document.getElementById('btnCloseMigrateGsheet').addEventListener('click', () => {
      document.getElementById('migrateGsheetModal').classList.add('hidden');
    });
    document.getElementById('btnRefreshMigStats').addEventListener('click', refreshSupabaseMigrationStats);
    document.getElementById('migAchUrl').addEventListener('input', (e) => {
      const hasUrl = Boolean((e.target.value || '').trim());
      document.getElementById('migChkAchievements').checked = hasUrl;
    });
    document.getElementById('btnMigPreview').addEventListener('click', previewGsheetMigrationData);
    document.getElementById('btnMigExecute').addEventListener('click', executeGsheetToSupabaseMigration);
    document.getElementById('btnBatchInputMp').addEventListener('click', openBatchInputMpModal);
    document.getElementById('btnCloseBatchInputMp').addEventListener('click', () => {
      document.getElementById('batchInputMpModal').classList.add('hidden');
    });
    document.getElementById('btnDownloadMpTemplate').addEventListener('click', () => {
      window.location.href = '/api/download-mp-template';
    });
    document.getElementById('btnCopyGsheetHeader').addEventListener('click', async () => {
      const hdr = 'No\tLine\tNIK\tJoin Date\tMasa Kerja\tNama\tShift\tSection\tKategori\tStatus';
      try {
        await navigator.clipboard.writeText(hdr);
        C.showToast('Header 10 kolom GSheet berhasil disalin ke clipboard.');
      } catch (_e) {
        C.showToast('Gagal menyalin otomatis. Gunakan kolom: No, Line, NIK, Join Date, Masa Kerja, Nama, Shift, Section, Kategori, Status.');
      }
    });
    document.getElementById('btnImportMpFile').addEventListener('click', () => {
      const inp = document.getElementById('batchMpFileInput');
      if (inp) {
        inp.value = '';
        inp.click();
      }
    });
    document.getElementById('batchMpFileInput').addEventListener('change', (e) => {
      const file = e.target.files && e.target.files[0];
      if (file) handleBatchMpFileUpload(file);
    });
    document.getElementById('btnBatchAddRow').addEventListener('click', () => {
      const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
      batchInputRows.push(createEmptyBatchRow(activeLine !== 'ALL' ? activeLine : ''));
      renderBatchInputGrid();
    });
    document.getElementById('btnBatchAdd5Rows').addEventListener('click', () => {
      const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
      const defLine = activeLine !== 'ALL' ? activeLine : '';
      for (let i = 0; i < 5; i++) batchInputRows.push(createEmptyBatchRow(defLine));
      renderBatchInputGrid();
    });
    document.getElementById('btnBatchLoadSample').addEventListener('click', () => {
      const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
      const line1 = activeLine !== 'ALL' ? activeLine : 'CUTTING';
      const line2 = activeLine !== 'ALL' ? activeLine : 'CRIMPING';
      appendParsedRowsToBatch([
        { no: '1', line: line1, nik: '000611269901', joinDateRaw: '18-Nov-2026', name: 'Contoh Operator Baru 1', shift: 'Shift A', section: 'Cutting', kategori: 'DIRECT' },
        { no: '2', line: line2, nik: '000608259902', joinDateRaw: '16/02/2026', name: 'Contoh Operator Baru 2', shift: 'Shift B', section: 'Crimp Semi-Auto', kategori: 'INDIRECT' }
      ], 'Contoh Template GSheet');
    });
    document.getElementById('btnBatchClearRows').addEventListener('click', () => {
      const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
      batchInputRows = [createEmptyBatchRow(activeLine !== 'ALL' ? activeLine : '')];
      const pasteArea = document.getElementById('batchMpPasteArea');
      if (pasteArea) pasteArea.value = '';
      renderBatchInputGrid();
    });
    document.getElementById('btnParsePasteArea').addEventListener('click', processPasteAreaText);
    document.getElementById('batchMpPasteArea').addEventListener('paste', () => {
      setTimeout(() => {
        const val = document.getElementById('batchMpPasteArea')?.value || '';
        if (val.trim()) processPasteAreaText();
      }, 20);
    });
    document.getElementById('batchUpdateExisting').addEventListener('change', updateBatchSummaryOnly);
    document.getElementById('btnSaveBatchInputMp').addEventListener('click', saveBatchInputMp);

    const batchTbody = document.getElementById('batchInputMpBody');
    batchTbody.addEventListener('input', (e) => {
      const el = e.target.closest('[data-field]');
      const tr = e.target.closest('tr[data-batch-idx]');
      if (!el || !tr) return;
      const idx = Number(tr.dataset.batchIdx);
      const field = el.dataset.field;
      if (!batchInputRows[idx]) return;
      batchInputRows[idx][field] = el.value;
      updateBatchSummaryOnly();
    });
    batchTbody.addEventListener('change', (e) => {
      const el = e.target.closest('[data-field]');
      const tr = e.target.closest('tr[data-batch-idx]');
      if (!el || !tr) return;
      const idx = Number(tr.dataset.batchIdx);
      const field = el.dataset.field;
      if (!batchInputRows[idx]) return;
      batchInputRows[idx][field] = el.value;
      updateBatchSummaryOnly();
    });
    batchTbody.addEventListener('click', (e) => {
      const delBtn = e.target.closest('.btn-batch-remove-row');
      if (!delBtn) return;
      const idx = Number(delBtn.dataset.idx);
      batchInputRows.splice(idx, 1);
      if (batchInputRows.length === 0) {
        const activeLine = document.getElementById('distLineFilter')?.value || 'ALL';
        batchInputRows.push(createEmptyBatchRow(activeLine !== 'ALL' ? activeLine : ''));
      }
      renderBatchInputGrid();
    });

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

    const orphanPanel = document.getElementById('distOrphanAlertPanel');
    if (orphanPanel) {
      orphanPanel.addEventListener('click', async (e) => {
        const editBtn = e.target.closest('.btn-orphan-edit');
        if (editBtn) {
          return openCrudModal(editBtn.dataset.nik);
        }
        const delBtn = e.target.closest('.btn-orphan-delete');
        if (delBtn) {
          return openDeleteModal(delBtn.dataset.nik);
        }
        const dismissBtn = e.target.closest('.btn-orphan-dismiss');
        if (dismissBtn) {
          const nik = dismissBtn.dataset.nik;
          if (typeof C.resolveOrphanMpAlert === 'function') {
            await C.resolveOrphanMpAlert(nik, 'DISMISSED');
            orphanAlerts = C.loadOrphanMpAlerts();
            renderOrphanAlertsPanel();
            renderTable();
            C.showToast(`Pemberitahuan MP (${nik}) ditandai selesai.`);
          }
        }
      });
    }
  }

  function bindRealtimeSync() {
    if (typeof C.subscribeSyncSignal !== 'function') return;
    C.subscribeSyncSignal((ev) => {
      if (!ev) return;
      const changes = ev.changes || {};
      const orphanAlertObj = ev.orphanAlert || changes.orphanAlert || null;
      const orphanChanged = Boolean(ev.orphanAlertsChanged || changes.orphanAlertsChanged || orphanAlertObj || ev.resolvedOrphanNik || changes.resolvedOrphanNik);
      const hasMasterUpdate = Boolean(
        ev.masterChanged ||
        Array.isArray(ev.masterPool) ||
        changes.madeIndirectNik ||
        changes.fullResync
      );

      if (hasMasterUpdate) {
        if (Array.isArray(ev.masterPool) && ev.masterPool.length > 0 && !ev.masterChanged) {
          C.saveMasterPool(ev.masterPool);
        }
        masterList = C.getMasterPool();
        const validNiks = new Set(masterList.map(m => m.nik));
        selectedNiks.forEach(n => { if (!validNiks.has(n)) selectedNiks.delete(n); });
        if (typeof C.loadOrphanMpAlerts === 'function') {
          orphanAlerts = C.loadOrphanMpAlerts();
        }
        const nowStr = new Date().toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit', second: '2-digit' });
        setApiConnectionState('online', `Terhubung (${masterList.length} MP) · Live`, apiConnState.latencyMs);
        updateGsheetMetaLabel(`Tersinkron realtime (${masterList.length} MP) · ${nowStr}`);
        populateSectionFilter();
        renderAll();
        if (ev.source === 'smart-cloud-sync' && ev.masterChanged) {
          C.showToast(`Perubahan Google Sheets Database MP otomatis diterapkan realtime (${masterList.length} MP).`);
        }
      }

      if (orphanChanged) {
        if (Array.isArray(ev.orphanAlerts)) {
          orphanAlerts = ev.orphanAlerts;
        } else if (typeof C.loadOrphanMpAlerts === 'function') {
          orphanAlerts = C.loadOrphanMpAlerts();
        }
        renderOrphanAlertsPanel();
        renderTable();
        if (orphanAlertObj && orphanAlertObj.name) {
          C.showToast(`Peringatan: ${orphanAlertObj.name} dikeluarkan dari Line ${orphanAlertObj.removedFromLine || '-'} & tidak memiliki line lain. Segera update di Distribusi MP.`);
        }
      }
    }, {
      mode: 'master',
      intervalMs: 180000,
      forceCloudPoll: true
    });
  }

  function init() {
    buildDom();
    renderApiStatusWidget();
    masterList = C.getMasterPool();
    orphanAlerts = typeof C.loadOrphanMpAlerts === 'function' ? C.loadOrphanMpAlerts() : [];
    populateSectionFilter();
    bindEvents();
    renderAll();
    bindRealtimeSync();
    if (typeof C.syncOrphanMpAlertsFromCloud === 'function') {
      C.syncOrphanMpAlertsFromCloud().then((list) => {
        orphanAlerts = Array.isArray(list) ? list : [];
        renderOrphanAlertsPanel();
        renderTable();
      }).catch(() => {});
    }
    pullFromGoogleSheets(false);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
