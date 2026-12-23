/**
 * Centralized Firebase App & Firestore Instance
 * ---------------------------------------------------------------------------
 * Reads credentials from Vite-standard environment variables (`import.meta.env.VITE_FIREBASE_*`),
 * with optional runtime override (`window.MONITORING_CONFIG.firebase`) and fallback to the
 * standalone Firebase Web App config so static GitHub Pages builds work out of the box.
 */
import { initializeApp, getApps, getApp, type FirebaseApp, type FirebaseOptions } from 'firebase/app';
import {
  getFirestore,
  initializeFirestore,
  memoryLocalCache,
  type Firestore
} from 'firebase/firestore';

interface RuntimeFirebaseOverride {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
  databaseId?: string;
}

const DEFAULT_PUBLIC_WEB_CONFIG: Required<RuntimeFirebaseOverride> = {
  apiKey: 'AIzaSyDfBLwj7FQrWHqGWhwygnarrM43kGjrFKY',
  authDomain: 'absach.firebaseapp.com',
  projectId: 'absach',
  storageBucket: 'absach.firebasestorage.app',
  messagingSenderId: '558422027815',
  appId: '1:558422027815:web:6e1a56e1990cfd4f44e802',
  databaseId: 'default'
};

function readRuntimeOverride(): RuntimeFirebaseOverride {
  try {
    const g = (typeof window !== 'undefined' ? window : globalThis) as unknown as {
      MONITORING_CONFIG?: { firebase?: RuntimeFirebaseOverride };
    };
    const fb = g?.MONITORING_CONFIG?.firebase;
    return fb && typeof fb === 'object' ? fb : {};
  } catch {
    return {};
  }
}

function cleanStr(val: unknown): string {
  return typeof val === 'string' ? val.trim() : '';
}

const runtimeOverride = readRuntimeOverride();

// Direct Vite env lookups (replaced at compile time by Vite or esbuild define)
const ENV_API_KEY: string = cleanStr(import.meta.env.VITE_FIREBASE_API_KEY);
const ENV_AUTH_DOMAIN: string = cleanStr(import.meta.env.VITE_FIREBASE_AUTH_DOMAIN);
const ENV_PROJECT_ID: string = cleanStr(import.meta.env.VITE_FIREBASE_PROJECT_ID);
const ENV_STORAGE_BUCKET: string = cleanStr(import.meta.env.VITE_FIREBASE_STORAGE_BUCKET);
const ENV_MESSAGING_SENDER_ID: string = cleanStr(import.meta.env.VITE_FIREBASE_MESSAGING_SENDER_ID);
const ENV_APP_ID: string = cleanStr(import.meta.env.VITE_FIREBASE_APP_ID);
const ENV_DATABASE_ID: string = cleanStr(import.meta.env.VITE_FIREBASE_DATABASE_ID);

export const firebaseConfig: FirebaseOptions & {
  apiKey: string;
  authDomain: string;
  projectId: string;
  storageBucket: string;
  messagingSenderId: string;
  appId: string;
} = {
  apiKey: ENV_API_KEY || cleanStr(runtimeOverride.apiKey) || DEFAULT_PUBLIC_WEB_CONFIG.apiKey,
  authDomain: ENV_AUTH_DOMAIN || cleanStr(runtimeOverride.authDomain) || DEFAULT_PUBLIC_WEB_CONFIG.authDomain,
  projectId: ENV_PROJECT_ID || cleanStr(runtimeOverride.projectId) || DEFAULT_PUBLIC_WEB_CONFIG.projectId,
  storageBucket: ENV_STORAGE_BUCKET || cleanStr(runtimeOverride.storageBucket) || DEFAULT_PUBLIC_WEB_CONFIG.storageBucket,
  messagingSenderId: ENV_MESSAGING_SENDER_ID || cleanStr(runtimeOverride.messagingSenderId) || DEFAULT_PUBLIC_WEB_CONFIG.messagingSenderId,
  appId: ENV_APP_ID || cleanStr(runtimeOverride.appId) || DEFAULT_PUBLIC_WEB_CONFIG.appId
};

export const firebaseDatabaseId: string =
  ENV_DATABASE_ID || cleanStr(runtimeOverride.databaseId) || 'default';

export const app: FirebaseApp = getApps().length > 0 ? getApp() : initializeApp(firebaseConfig);

function createFirestoreInstance(firebaseApp: FirebaseApp, databaseId: string): Firestore {
  try {
    return initializeFirestore(
      firebaseApp,
      {
        experimentalForceLongPolling: true,
        localCache: memoryLocalCache()
      },
      databaseId
    );
  } catch {
    return getFirestore(firebaseApp, databaseId);
  }
}

export const db: Firestore = createFirestoreInstance(app, firebaseDatabaseId);

export function getFirestoreDocResourceName(collectionName: string, docId: string): string {
  return `projects/${firebaseConfig.projectId}/databases/${firebaseDatabaseId}/documents/${collectionName}/${docId}`;
}

export function getFirestoreDocRestUrl(collectionName: string, docId: string): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents/${encodeURIComponent(collectionName)}/${encodeURIComponent(docId)}?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
}

export function getFirestoreCommitRestUrl(): string {
  return `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(firebaseConfig.projectId)}/databases/${encodeURIComponent(firebaseDatabaseId)}/documents:commit?key=${encodeURIComponent(firebaseConfig.apiKey)}`;
}
