#!/usr/bin/env node
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import esbuild from 'esbuild';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT_DIR = path.resolve(__dirname, '..');

function parseDotEnvFile(filePath) {
  const out = {};
  try {
    if (!fs.existsSync(filePath)) return out;
    const content = fs.readFileSync(filePath, 'utf8');
    for (const rawLine of content.split(/\r?\n/)) {
      const line = rawLine.trim();
      if (!line || line.startsWith('#')) continue;
      const eqIdx = line.indexOf('=');
      if (eqIdx <= 0) continue;
      const key = line.slice(0, eqIdx).trim();
      let val = line.slice(eqIdx + 1).trim();
      if ((val.startsWith('"') && val.endsWith('"')) || (val.startsWith("'") && val.endsWith("'"))) {
        val = val.slice(1, -1);
      }
      out[key] = val;
    }
  } catch (_e) { /* ignore */ }
  return out;
}

export function loadFirebaseBuildEnv() {
  const fromEnv = parseDotEnvFile(path.join(ROOT_DIR, '.env'));
  const fromLocal = parseDotEnvFile(path.join(ROOT_DIR, '.env.local'));
  const keys = [
    'VITE_FIREBASE_API_KEY',
    'VITE_FIREBASE_AUTH_DOMAIN',
    'VITE_FIREBASE_PROJECT_ID',
    'VITE_FIREBASE_STORAGE_BUCKET',
    'VITE_FIREBASE_MESSAGING_SENDER_ID',
    'VITE_FIREBASE_APP_ID',
    'VITE_FIREBASE_DATABASE_ID'
  ];
  const resolved = {};
  for (const k of keys) {
    resolved[k] = String(process.env[k] ?? fromLocal[k] ?? fromEnv[k] ?? '').trim();
  }
  return resolved;
}

export function createEsbuildEnvDefine() {
  const env = loadFirebaseBuildEnv();
  const define = {};
  for (const [k, v] of Object.entries(env)) {
    define[`import.meta.env.${k}`] = JSON.stringify(v);
  }
  return define;
}

async function runBuild() {
  fs.mkdirSync(path.join(ROOT_DIR, 'assets', 'js'), { recursive: true });

  const excelSrc = path.join(ROOT_DIR, 'node_modules', 'exceljs', 'dist', 'exceljs.min.js');
  const excelDst = path.join(ROOT_DIR, 'assets', 'js', 'exceljs.min.js');
  if (fs.existsSync(excelSrc)) {
    fs.copyFileSync(excelSrc, excelDst);
  }

  const define = createEsbuildEnvDefine();

  await Promise.all([
    esbuild.build({
      entryPoints: [path.join(ROOT_DIR, 'src', 'resume-charts.jsx')],
      bundle: true,
      minify: true,
      format: 'iife',
      outfile: path.join(ROOT_DIR, 'assets', 'js', 'resume-charts.bundle.js')
    }),
    esbuild.build({
      entryPoints: [path.join(ROOT_DIR, 'src', 'firebase-sync.js')],
      bundle: true,
      minify: true,
      format: 'iife',
      define,
      outfile: path.join(ROOT_DIR, 'assets', 'js', 'firebase-sync.bundle.js')
    })
  ]);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  runBuild().catch((err) => {
    console.error('Build failed:', err);
    process.exit(1);
  });
}
