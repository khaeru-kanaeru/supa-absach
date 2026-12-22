# Security Specification — Firestore Bucketing & Line Targets

## 1. Data Invariants
1. Global default-deny safety net blocks all unallowlisted paths (`match /{document=**} { allow read, write: if false; }`).
2. **Strict 1-Read Single-Document Policy**: Every collection sets `allow list: if false;` and `allow delete: if false;`. Clients may only read exact deterministic document IDs via `getDoc()`, preventing collection scans or accidental wipes.
3. All document IDs are hardened via strict regex/allowlist guards (`isValidLineId`, `isValidLineMonthBucketId`, `isValidYmId`, or fixed singleton IDs `manifest`, `current`, `all`, `connection`).
4. Every write validates exact required + allowed keys (`hasAll` + `hasOnly`), types, bounded string/map sizes, and `incoming().updatedAt == request.time`.
5. Immutable identity fields (`line`, `year`, `month`, `schemaVersion`) cannot be modified during `update`.
6. All `update` rules invoke their `isValid*` helper first and enforce `incoming().diff(existing()).affectedKeys().hasOnly(...)`.

## 2. "Dirty Dozen" Rejection Payloads
1. Collection-wide `list` query on `/buckets_attendance`, `/buckets_achievements`, `/buckets_master`, `/buckets_month_bundle`, or `/line_targets` -> `PERMISSION_DENIED`.
2. Invalid `bucketId` (e.g., `UNKNOWN_2026_11`, `CUTTING_2026_13`, or oversized junk string) -> `PERMISSION_DENIED`.
3. Invalid singleton ID (e.g., `/meta/other`, `/buckets_master/evil`, `/buckets_targets/x`, `/buckets_logs/y`) -> `PERMISSION_DENIED`.
4. Shadow/ghost field injection (`{ ..., isAdmin: true }`) on any bucket `create` or `update` -> `PERMISSION_DENIED`.
5. Spoofed `line` / `year` / `month` mismatch vs. document ID (`CUTTING_2026_11` with `month: 12` or `line: 'SMV'`) -> `PERMISSION_DENIED`.
6. Mutating immutable identity fields (`line`, `year`, `month`, `schemaVersion`) during `update` -> `PERMISSION_DENIED`.
7. Client-forged `updatedAt` timestamp (anything other than server `request.time`) -> `PERMISSION_DENIED`.
8. Wrong field type (`records` or `data` passed as array/string instead of map) -> `PERMISSION_DENIED`.
9. Oversized `updatedBy` (> 80 chars) or `source` (> 40 chars) -> `PERMISSION_DENIED`.
10. Invalid numeric range (`year: 1999`, `month: 13`, `version: -1`, `count: -5`) -> `PERMISSION_DENIED`.
11. Missing required fields on `create` -> `PERMISSION_DENIED`.
12. `delete` attempt on any document across all collections -> `PERMISSION_DENIED`.
