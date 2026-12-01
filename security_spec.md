# Security Specification — PowerFlex Firestore Rules

## Data Invariants
1. A user profile at `/users/{userId}` can only be created for the authenticated user's own `uid`, and non-bootstrap users can only initialize themselves as `reviewer` (preventing self-assigned `planner` or `administrator` escalation).
2. A `/scenarios/{scenarioId}` document must have `ownerId == request.auth.uid`, bounded arrays (`jobs.size() <= 8`, `mandatoryJobIds.size() <= 8`), and valid numeric constraints.
3. A `/runs/{runId}` snapshot can only be created by a `planner` or `administrator`, must reference an existing `/scenarios/{scenarioId}` via `exists()`, and is immutable once created.
4. A `/reviews/{reviewId}` decision can only be created by a `planner` or `administrator`, must reference an existing `/runs/{runId}` via `exists()`, must assert `advisoryOnlyConfirmed == true`, and is immutable once recorded.

## Adversarial Payloads ("Dirty Dozen")
1. Unauthenticated read on `/scenarios/s1` -> PERMISSION_DENIED
2. Self-elevation on `/users/{uid}` create with `role: "administrator"` by non-bootstrap user -> PERMISSION_DENIED
3. Unverified email user creating `/scenarios/s1` -> PERMISSION_DENIED
4. Read-only `reviewer` user creating `/scenarios/s1` -> PERMISSION_DENIED
5. Read-only `reviewer` user creating `/reviews/r1` -> PERMISSION_DENIED
6. Shadow field injection (`isAdmin: true`) in `/scenarios/s1` create -> PERMISSION_DENIED
7. Oversized `id` (> 128 chars) or invalid path characters (`../`) -> PERMISSION_DENIED
8. Spoofing `ownerId` to another user's UID on `/scenarios/s1` create -> PERMISSION_DENIED
9. Mutating immutable `ownerId` or `createdAt` on `/scenarios/s1` update -> PERMISSION_DENIED
10. Creating `/runs/run1` referencing a non-existent `scenarioId` -> PERMISSION_DENIED
11. Creating `/reviews/rev1` with `advisoryOnlyConfirmed: false` -> PERMISSION_DENIED
12. Client-supplied fake timestamp (`createdAt != request.time`) -> PERMISSION_DENIED
