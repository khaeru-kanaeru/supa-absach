/**
 * Entry point bundle sinkronisasi data & Realtime menuju Supabase (PostgreSQL).
 * Mengekspor seluruh modul dari `./supabaseClient.js` ke `window.SupabaseSync`.
 */
import SupabaseSyncApi from './supabaseClient.js';

export default SupabaseSyncApi;
