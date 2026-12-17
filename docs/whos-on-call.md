---
title: Who's on call
---

# Who's on call

To see who is on call — the computed rotation with overrides and swaps already
applied — call the schedule endpoint for a rotation and a date window:

```sh
curl "http://localhost:3000/api/rotations/<rotationId>/schedule?start=2026-07-27T00:00:00.000Z&end=2026-08-24T00:00:00.000Z" \
  -H "Cookie: <your-session-cookie>"
```

The response has one entry per on-call period. `effectiveEngineerId` is who is
actually on call for that period (after overrides/swaps); `override` is set when
the period was changed:

```json
{
  "rotation": { "id": "...", "name": "Platform on-call", "cadenceDays": 7 },
  "entries": [
    {
      "periodStart": "2026-07-27T00:00:00.000Z",
      "periodEnd": "2026-08-03T00:00:00.000Z",
      "baseEngineerId": "eng-ada",
      "effectiveEngineerId": "eng-ada",
      "override": null
    },
    {
      "periodStart": "2026-08-03T00:00:00.000Z",
      "periodEnd": "2026-08-10T00:00:00.000Z",
      "baseEngineerId": "eng-grace",
      "effectiveEngineerId": "eng-alan",
      "override": { "id": "...", "swapGroupId": null, "reason": "covering" }
    }
  ]
}
```

The period containing today tells you who's on call right now.

## Just the current + next on-call

If you only need who's on call **now and next** (e.g. a Slack bot), use the
convenience endpoint instead of computing it from the schedule:

```sh
curl "http://localhost:3000/api/rotations/<rotationId>/on-call" \
  -H "Cookie: <your-session-cookie>"
```

It returns `{ current, next }`, each `{ engineer, periodStart, periodEnd }`
(or `null`) with overrides/swaps already applied — so `current.engineer` is who
to page right now, and `current.engineer.slackUserId` is what a Slack bot needs
to `@mention` them.

## Turn-based rotations

A turn-based rotation has no on-call schedule, so `/on-call` and `/schedule`
return `400`. The rotation page and the home card show **Next up** instead: the
engineer who gets the next claimed turn. A turn-based rotation has no overrides
or swaps, so this is always the next active member in order.

## In the app

The `/rotations/[id]` page renders this data two ways: a **calendar** overview
(each on-call period is a colored bar) that you can page through and switch
between a **2 weeks** and a **Month** view, and a **schedule list** below it. Times are shown in the rotation's timezone. Every
engineer has a **stable color** used consistently across the calendar bars, the
schedule-list dots, and the home-page preview, so the same person always reads
as the same color. On the calendar, an overridden or swapped period keeps the
covering engineer's color with an `(override)` / `(swap)` suffix, and stacks a
separate muted, struck-through bar for the originally scheduled engineer **above**
it — so overrides read separately from who is really on call. Tapping the on-call
(main person) bar opens the same pre-filled **Swap shifts** dialog as clicking a
row in the schedule list.

Following the Opsgenie / incident.io convention, the schedule list surfaces
overrides **separately** from who is really on call. Each On-call cell shows the
engineer actually on call (`effectiveEngineerId`) as the prominent line, with a
color dot; when an override or swap changed the assignment, the originally
scheduled engineer (`baseEngineerId`) appears struck-through in gray *above* it.
A period with no override shows just the single on-call name. Clicking a row
opens a pre-filled **Swap shifts** dialog suggesting a trade between that shift's
engineer and you.

You can edit a rotation's settings — name, description, cadence, handoff time,
and timezone — via the **Edit rotation** button on its page, or the **Edit**
button on its card on the home page (both save via `PATCH /api/rotations/[id]`).

The home page (`/`) lists rotations as **cards**, each showing the rotation's
cadence as a caption (e.g. **Weekly rotation**, **Biweekly rotation**, or
**Every N days rotation**) plus a compact **"… is on call until …"** preview
(shown as **"You are on call until …"** when you are the one on call). Full
schedule details — the calendar and this table — live on the rotation's own
`/rotations/[id]` page, not on the home page.

## My schedule

**My Schedule** in the nav (`/my-schedule`) shows your own shifts from every
scheduled rotation on one calendar, so you don't have to open each rotation.
It uses the same **2 weeks** and **Month** views as the rotation page, opening
on the current month. It is read-only.

- A bar is one on-call period you are effectively on call for, after overrides
  and swaps. It shows the rotation's name in a color per rotation. Shifts from
  different rotations on the same day stack in the day cell.
- A shift lands on the day it starts in its own rotation's timezone.
- Clicking a bar opens that rotation's `/rotations/[id]` page, where you can
  swap or override.
- A rotation appears if you are a member of it, or if you cover one of its
  overrides in the visible range. Turn-based rotations have no periods, so they
  never appear.
- Orbit finds you by matching your sign-in email to an engineer's email, ignoring
  case. With no match, or with a deactivated engineer, the page explains this and
  links to **Engineers** instead of showing the calendar.

A shift is a whole period, decided by who is on call on the day the period
starts. An override that starts partway through a period does not change that
period, which is also how the rotation page behaves. For example, if Grace
covers Ada on Thursday and Friday only, Ada still owns the full week on both
pages, and the shift does not appear for Grace.

The page reads from `GET /api/me/schedule`, described in the
[API contract](./api-contract.md).
