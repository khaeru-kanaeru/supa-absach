/**
 * Entry point bundle sinkronisasi data menuju Supabase & backup bucketing Firebase Firestore.
 * Mengekspor `./supabaseClient.js` ke `window.SupabaseSync` dan `./firestoreBackup.js` ke `window.FirebaseBucketSync`.
 */
import SupabaseSyncApi from './supabaseClient.js';
import FirebaseBucketSync from './firestoreBackup.js';

if (SupabaseSyncApi && typeof SupabaseSyncApi === 'object') {
  SupabaseSyncApi.firebaseBackup = FirebaseBucketSync;
}

export { FirebaseBucketSync };
export default SupabaseSyncApi;
