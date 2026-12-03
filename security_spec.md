# Security Specification — Firestore Line Targets

## 1. Data Invariants
1. `line_targets/{lineId}` may ONLY exist for the 8 canonical production line document IDs (`ACCESSORIES`, `CAT`, `CRIMPING`, `CUTTING`, `JOINTING`, `MVVS`, `SMV`, `WIRE_COLLECT`).
2. Every `line_targets` document MUST include `line`, `main`, `matrix`, `updatedAt`, and `version`, with no unallowlisted shadow fields.
3. `line` MUST match the canonical line name corresponding to `{lineId}` and is immutable after creation.
4. `updatedAt` MUST equal `request.time` (server timestamp) on both `create` and `update`.
5. `main` and `matrix` MUST be maps bounded to at most 100 sections to prevent resource exhaustion / oversized document writes.
6. Collection-wide `list` queries and `delete` operations on `line_targets` are explicitly denied (`allow list: if false; allow delete: if false;`).
7. `/test/connection` supports single-document `get` only for startup connectivity validation.

## 2. "Dirty Dozen" Rejection Payloads
1. Invalid `lineId` (e.g. `UNKNOWN_LINE` or 1.5KB junk string) -> `PERMISSION_DENIED`.
2. Shadow/ghost field injection (`{ ..., isAdmin: true }`) on `create` or `update` -> `PERMISSION_DENIED`.
3. Spoofed `line` mismatch (`lineId = 'CUTTING'`, `line = 'SMV'`) -> `PERMISSION_DENIED`.
4. Mutating `line` field during `update` -> `PERMISSION_DENIED`.
5. Client-forged `updatedAt` timestamp (`new Date('2020-01-01')` instead of `serverTimestamp()`) -> `PERMISSION_DENIED`.
6. Wrong type for `main` (array/string instead of map) -> `PERMISSION_DENIED`.
7. Wrong type for `matrix` (array/string instead of map) -> `PERMISSION_DENIED`.
8. Oversized `updatedBy` string (> 80 chars) -> `PERMISSION_DENIED`.
9. Invalid `version` (`0`, negative, or string) -> `PERMISSION_DENIED`.
10. Missing required field (`main` or `matrix` omitted on `create`) -> `PERMISSION_DENIED`.
11. Collection-wide `list` query on `/line_targets` -> `PERMISSION_DENIED`.
12. `delete` attempt on `/line_targets/CUTTING` -> `PERMISSION_DENIED`.
