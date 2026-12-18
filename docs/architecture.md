---
title: Architecture
---

# Architecture

Orbit mirrors Artsy's `forque` internal-tools stack, with one deliberate
difference: it owns its data, so it uses Prisma + Postgres instead of forque's
Relay/Metaphysics layer.

## Stack

- **Next.js** (Pages Router, `.page.tsx` convention), TypeScript.
- **@artsy/palette** for UI; styled-components for SSR styling; **FullCalendar** for the month on-call overview.
- **next-auth** with a custom Artsy/Gravity OAuth provider.
- **Prisma + Postgres** for persistence; **SWR** for client data fetching.
- **Jest** + Testing Library for unit tests; **Playwright** for end-to-end tests.
- **Hokusai** (Docker + Kubernetes) for deployment — see [Deployment](./deployment.md).

## Where things live

| Path | Responsibility |
|---|---|
| `src/rotations/types.ts` | The shared type contract used by every layer. |
| `src/rotations/logic/` | Pure schedule computation — round-robin, overrides, swaps. No DB/UI. Fully unit-tested. |
| `src/pages/api/` | REST endpoints (see the [API contract](./api-contract.md)), backed by Prisma. |
| `src/system/` | RBAC (`Role`, `isPermitted`, `assertPermitted`) and app boot. |
| `src/components/` | Palette UI — the schedule view and the override/swap forms. |
| `src/pages/` | Routes: home, `/rotations/[id]`, `/engineers`, `/teams`, `/teams/[id]`, `/events`. |
| `prisma/schema.prisma` | Data model: `Engineer`, `Rotation`, `RotationMember`, `RotationMembership`, `Override`, `Event`, `Team`, `TeamMember`. |

## The rotation model

- A `Rotation` has `cadenceDays` (7 = weekly, 14 = biweekly) and an `anchorDate`.
  The anchor includes a **handoff hour** — the rotation rolls to the next
  engineer at that time of day. `RotationMember` rows give the ordered on-call
  list (by `position`). A `Rotation` also has an optional free-text
  `description`, and its `timezone` is restricted to `Europe/Berlin`,
  `Europe/London`, or `America/New_York` (see
  [`src/rotations/timezones.ts`](../src/rotations/timezones.ts)).
- The base on-call engineer for an instant is
  `entries[(periodIndex + indexOffset) mod entryCount]`, using the membership
  version in force when the period started. Period boundaries are computed in
  the rotation's **timezone** (via `@date-fns/tz`), so the handoff stays at the
  same local wall-clock hour across daylight-saving changes rather than drifting.
- `RotationMembership` rows are an append-only history of a scheduled rotation's
  on-call order. Each version holds `effectiveFrom`, an `indexOffset`, and
  `entries` (`{ engineerId, name }` for the active engineers, in order). `entries`
  is a snapshot with no foreign key to `Engineer`, so history survives an engineer
  being deleted. A rotation's first version applies from its `anchorDate`; later
  versions apply from the end of the period in progress when the list changed,
  and replace any version dated after that.
  `PUT /api/rotations/[id]/members` and an engineer's `active` flag changing each
  write a version (`recordMembershipVersion` in `src/utils/api/membership.ts`).
  `RotationMember` stays the editable current list.
- An `Override` replaces the base engineer for an inclusive `[startDate, endDate]`
  range. A swap is two overrides sharing a `swapGroupId`. An override stores the
  names of its engineers and has no foreign key to `Engineer`, so it outlives
  them.
- The schedule is **computed on read** (`getScheduleForRange`) — overrides are
  the only mutable schedule state.
- Every mutation across the app (rotations, membership, engineers, overrides,
  swaps) is recorded as an `Event` (see [Event log](./event-log.md)).
  Deliberately **not** related to `Rotation`/`Engineer`/`Override` via a
  foreign key — those all cascade-delete, and history should survive the
  thing it describes being deleted. `Event` instead carries a denormalized
  `rotationId`/`rotationName` snapshot.

### Turn-based rotations

A `Rotation` has a `kind`, either `scheduled` (the weekly model above) or `turn`.
A `turn` rotation has no periods or schedule. Its `nextPosition` points at the
member whose turn comes next, and each claim (`POST /api/rotations/[id]/claim`)
advances it. The pick logic lives in
[`src/rotations/logic/turns.ts`](../src/rotations/logic/turns.ts), which has no
DB or clock access, so the server and the browser's "Next up" marker share one
implementation. The claim runs in a transaction that locks the `Rotation` row
(`SELECT ... FOR UPDATE`), so concurrent claims take turns instead of picking the
same engineer. Replacing the member list takes the same lock. A `turn` rotation
has no overrides or swaps, so the pick is the next active member at or after
`nextPosition`, wrapping to the start of the order.

## Auth & permissions

Sign-in is Artsy/Gravity OAuth via next-auth. Reads and writes both require the
Gravity `team` role; the check lives in `src/system/index.ts` and is enforced in
each API route via `assertPermitted`. The login screen renders a button per
configured provider, so you can authenticate against a different OAuth/OIDC
provider — see
[Authenticating with a different provider](getting-started.md#authenticating-with-a-different-provider).

The sign-in gate (`signIn` callback in `[...nextauth].page.ts`) requires
exactly the `team` role — the same bar `PERMISSIONS` uses everywhere else, so
nobody can sign in only to be blocked on every subsequent action. A user
without `team` is redirected to a custom error page (`/auth/error`) showing
which account was denied and a sign-out control, rather than next-auth's
generic error screen.

Roles are captured once, at initial sign-in — a role granted (or revoked) in
Gravity afterward doesn't take effect until the user signs out and back in.

**Signing out is federated.** next-auth's `signOut()` alone only clears
Orbit's own session — Gravity has no `end_session` endpoint wired into the
custom `"artsy"` provider, so signing in again would just silently
re-authenticate the same Artsy account (Gravity has no account picker).
`src/utils/federatedSignOut.ts` clears Orbit's session, then redirects through
Gravity's `/api/v1/sessions/destroy` (a GET-able endpoint Rails' CSRF
protection doesn't guard) with a `redirect_uri` back into Orbit, so both
sessions actually end.

## Theming

The UI is built with [@artsy/palette](https://github.com/artsy/palette).
`src/system/Boot.tsx` wraps the app in palette's `Theme` fixed to `"light"` —
Orbit intentionally ships **light mode only**, no toggle.
