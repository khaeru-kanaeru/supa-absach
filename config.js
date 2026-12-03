/**
 * ============================================================================
 * KONFIGURASI TERPUSAT SUPABASE (config.js)
 * ============================================================================
 * Satu-satunya titik konfigurasi kredensial Supabase (PostgreSQL & Realtime)
 * untuk seluruh modul aplikasi:
 *   - Portal Utama, Distribusi MP, Dossier Terpadu, Resume Laporan
 *   - Monitoring Line (Absensi & Achievements) untuk 8 Line Produksi
 *
 * CARA MENGHUBUNGKAN KE PROJECT SUPABASE ANDA:
 * 1. Buat project baru di https://supabase.com/dashboard
 * 2. Buka SQL Editor di Supabase Dashboard, lalu jalankan isi file `schema.sql`.
 * 3. Buka Project Settings -> API, lalu salin Project URL dan anon/public key.
 * 4. Ganti kedua nilai placeholder di bawah ini (`SUPABASE_URL` & `SUPABASE_ANON_KEY`).
 * ============================================================================
 */
(function (global) {
  'use strict';

  const SUPABASE_URL = "https://atgabmuutsuwxvvopvfe.supabase.co";
  const SUPABASE_ANON_KEY = "sb_publishable_rOwS3mLTMXSRXDJxy-M2Rg_0WUmXUnl";

  // Endpoint Google Apps Script khusus untuk Master Database Manpower (MP)
  const GSHEET_MASTER_MP_URL = "https://script.google.com/macros/s/AKfycbxdIgLtZN8YZyozcQrZ481IbnfiwvW1XRXKzirxBdTYbbQpCnrukdRADEU8y0K3B3or9A/exec";

  function normalizeSupabaseBaseUrl(rawUrl) {
    return String(rawUrl || '')
      .trim()
      .replace(/\/rest\/v1\/?$/i, '')
      .replace(/\/+$/, '');
  }

  const NORMALIZED_SUPABASE_URL = normalizeSupabaseBaseUrl(SUPABASE_URL);

  const SUPABASE_TABLES = Object.freeze({
    manpower: 'manpower',
    nikHistory: 'mp_nik_history',
    attendance: 'attendance_records',
    achievements: 'achievement_records',
    lineTargets: 'line_targets',
    transferLogs: 'mp_transfer_logs'
  });

  function isConfiguredUrl(url) {
    const clean = normalizeSupabaseBaseUrl(url);
    if (!clean || clean === 'YOUR_SUPABASE_PROJECT_URL') return false;
    return /^https?:\/\/[a-z0-9.-]+/i.test(clean);
  }

  function isConfiguredKey(key) {
    const clean = String(key || '').trim();
    return Boolean(clean && clean !== 'YOUR_SUPABASE_ANON_KEY' && clean.length > 20);
  }

  const MONITORING_CONFIG = {
    supabaseUrl: NORMALIZED_SUPABASE_URL,
    supabaseAnonKey: SUPABASE_ANON_KEY,
    masterScriptUrl: GSHEET_MASTER_MP_URL,
    tables: SUPABASE_TABLES,

    isConfigured: function () {
      return isConfiguredUrl(this.supabaseUrl) && isConfiguredKey(this.supabaseAnonKey);
    },

    inspect: function () {
      return {
        supabaseUrl: normalizeSupabaseBaseUrl(this.supabaseUrl),
        supabaseKeyConfigured: isConfiguredKey(this.supabaseAnonKey),
        masterScriptUrl: this.masterScriptUrl,
        isReady: this.isConfigured(),
        tables: this.tables,
        checkedAt: new Date().toISOString()
      };
    }
  };

  global.SUPABASE_URL = NORMALIZED_SUPABASE_URL;
  global.SUPABASE_ANON_KEY = SUPABASE_ANON_KEY;
  global.GSHEET_MASTER_MP_URL = GSHEET_MASTER_MP_URL;
  global.MONITORING_CONFIG = MONITORING_CONFIG;
})(typeof window !== 'undefined' ? window : globalThis);
