# Security Specification (`firestore.rules`)

## 1. Data Invariants
1. Every document in `/matches/{matchId}` belongs to a single verified Firebase Auth user (`ownerId == request.auth.uid`). No cross-user read, list, update, or delete is permitted.
2. Every document ID (`matchId`, `jobId`) must match strict safe ID regex and length bounds (`<= 80` for matches, `<= 68` and `sim-` prefix for simulations) and must equal the body ID field (`id` / `jobId`).
3. No PII (`email`, `phone`, `address`) is stored in `/matches` or `/simulations`.
4. All writes require verified email (`request.auth.token.email_verified == true`), strict field allowlists (`hasAll` + `hasOnly` on create, `affectedKeys().hasOnly(...)` on update), bounded array lengths (`players`: 1..16, `logs`: 0..800), and server-generated timestamps (`createdAt == request.time`, `updatedAt == request.time`).
5. `ownerId`, `id`/`jobId`, and `createdAt` are immutable after creation.
6. Every `allow list` enforces `resource.data.ownerId == request.auth.uid` on the rule side rather than delegating filtering to the client.
7. Terminal simulation status (`completed`, `cancelled`, `failed`) blocks subsequent status regressions or arbitrary mutations.
8. Unknown paths are denied by the global catch-all rule.

## 2. The "Dirty Dozen" Adversarial Payloads
1. **Unauthenticated read/write**: Request without `request.auth` to `/matches/m1` -> DENIED.
2. **Unverified email spoof**: Authenticated request with `email_verified: false` creating `/matches/m1` -> DENIED.
3. **Cross-user ownerId spoofing**: User A creates `/matches/m1` with `ownerId: "userB"` -> DENIED.
4. **Mismatched doc ID**: Creating `/matches/m1` with body `id: "m2"` -> DENIED.
5. **Poisoned ID string**: Creating `/matches/../../evil` or 200-char ID -> DENIED.
6. **Shadow ghost field**: Creating `/matches/m1` with extra key `isAdmin: true` -> DENIED.
7. **Unbounded array DoW**: Creating `/matches/m1` with `players` of size 20 or `logs` of size 900 -> DENIED.
8. **Type poisoning on update**: Updating `winner` to boolean `true` or 1MB string -> DENIED.
9. **Immutable ownerId hijack**: Updating `/matches/m1` to change `ownerId` -> DENIED.
10. **Forged client timestamp**: Creating `/matches/m1` with `createdAt: "2020-01-01T00:00:00Z"` instead of `request.time` -> DENIED.
11. **Unscoped list scraping**: User A running `collection('matches')` without `where('ownerId', '==', uid)` -> DENIED.
12. **Terminal simulation overwrite**: Updating `/simulations/sim-1` after `status == 'completed'` -> DENIED.
