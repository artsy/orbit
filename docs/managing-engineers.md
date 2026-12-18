---
title: Managing engineers & rotations
---

# Managing engineers & rotations

There are two distinct concepts:

- An **engineer** is a person record (name + email).
- A **rotation member** is an engineer placed at a specific position in a
  rotation's on-call order.

Adding an engineer to the app does **not** put them on-call — you also add them
to a rotation's ordered membership.

All write actions require being signed in with the Gravity `team` role. The API
examples below assume you pass your authenticated session cookie; the easiest
way to get one is to sign in through the app in your browser.

## Add an engineer

**In the UI:** go to **`/engineers`**, enter the person's name, email, and
(optionally) their Slack user ID, and submit.

**Via the API:**

```sh
curl -X POST http://localhost:3000/api/engineers \
  -H "Content-Type: application/json" \
  -H "Cookie: <your-session-cookie>" \
  -d '{
    "name": "Ada Lovelace",
    "email": "ada@artsymail.com",
    "slackUserId": "U01427GSPK9"
  }'
```

`slackUserId` (the Slack **user ID**, used by Slack bots to `@mention` the
engineer — stable even if they change their handle) is optional and can be
updated later via `PATCH /api/engineers/[id]`.

**Finding someone's Slack user ID:** in Slack, open their profile, click the
**⋮** (more) button, then **Copy member ID**.

## Edit an engineer

**In the UI:** on **`/engineers`**, click **Edit** next to the person to open a
form for their name, email, Slack user ID, and **Active** state. Save applies
the change immediately.

**Via the API:**

```sh
curl -X PATCH http://localhost:3000/api/engineers/<engineerId> \
  -H "Content-Type: application/json" \
  -H "Cookie: <your-session-cookie>" \
  -d '{ "name": "Ada K. Lovelace", "slackUserId": "U01427GSPK9" }'
```

Only the fields you send are changed — omit a field to leave it as-is.

### Deactivate vs. delete

Unchecking **Active** is usually the better choice over deleting: an inactive
engineer is **skipped in the schedule** of every scheduled rotation they're a
member of, from the next period on (see
[Changes take effect next period](#changes-take-effect-next-period)). Their
record, history, and past event log entries are kept. Deleting is
**permanent** — see below.

## Delete an engineer

Deleting an engineer **permanently removes** them and their team and rotation
memberships. Overrides and swaps they were part of stay in place, and keep
showing the name they had (an override stores the names of its engineers).

**In the UI:** on **`/engineers`**, click **Delete** next to the person (you'll
be asked to confirm; the dialog says they leave their current rotations).

If the engineer appears in the schedule history or the overrides of any
rotation, the app warns you which rotations list them and asks **Delete
anyway?** Deleting keeps that history: past weeks and the overrides they
covered show them as **Deleted engineer (their name)**. From the next period
on, they're no longer in the rotation's order, as for any removal.

**Via the API:**

```sh
curl -X DELETE http://localhost:3000/api/engineers/<engineerId> \
  -H "Cookie: <your-session-cookie>"
```

For an engineer in a rotation's history or overrides this returns `409` with
`{ "error": "...", "rotations": [{ "id": "...", "name": "..." }] }` and deletes
nothing. Repeat the request with `?force=true` to delete anyway.

## Create a rotation

**In the UI:** click **New rotation** on the home page (`/rotations/new`). Choose:

- **Name**.
- **Cadence** — Weekly or Biweekly.
- **Start date**, **start hour**, and **timezone** — together these set the
  rotation's anchor. The start hour is the weekly (or biweekly) **handoff time**
  in the chosen timezone: the rotation rolls to the next engineer at that local
  hour, and it stays at that local hour across daylight-saving changes.

**Via the API:**

```sh
curl -X POST http://localhost:3000/api/rotations \
  -H "Content-Type: application/json" \
  -H "Cookie: <your-session-cookie>" \
  -d '{
    "name": "Platform on-call",
    "cadenceDays": 7,
    "anchorDate": "2026-07-20T10:00:00.000Z"
  }'
```

- `cadenceDays` is `7` for weekly or `14` for biweekly (defaults to `7`).
- `anchorDate` is the start of period 0, **including the handoff hour** — the
  schedule cycles forward and backward from this instant.

## Add or remove an engineer in a rotation's on-call order

**In the UI:** open the rotation at **`/rotations/<rotationId>`** and use the
**On-call order** section to add an engineer, reorder with the ↑/↓ buttons, or
remove one. Changes save immediately and the schedule updates.

**Via the API:** membership is set as a **complete ordered list** — position in
the array is the position in the round-robin. To add someone, send the full list
including them; to remove someone, send the full list without them.

Get the current members first:

```sh
curl http://localhost:3000/api/rotations/<rotationId>/members \
  -H "Cookie: <your-session-cookie>"
```

Then replace the ordered set:

```sh
curl -X PUT http://localhost:3000/api/rotations/<rotationId>/members \
  -H "Content-Type: application/json" \
  -H "Cookie: <your-session-cookie>" \
  -d '{ "engineerIds": ["<eng-1>", "<eng-2>", "<eng-3>"] }'
```

The order of `engineerIds` **is** the on-call order. Reordering the array
reorders the rotation.

### Changes take effect next period

On a scheduled rotation, a change to the on-call order (adding, removing,
reordering) or to an engineer's **Active** state applies from the **end of the
period in progress**. The period in progress and every past period keep the
engineers they had. Each change adds a membership version (`RotationMembership`)
instead of editing the old one, so the on-call order for any past date stays
recoverable.

The engineer who was next up stays next up. Adding someone at the end of a list
of A, B, C with B on call puts C next, then D, then A. If you remove the engineer
who was next up, the next engineer after them in the old order takes the slot.

The very first list on a new rotation applies from its anchor date, since there
is nothing earlier to keep. Rotations created before membership versions existed
start with one version made from their list at the time of the upgrade, so
earlier edits are not reflected in their past weeks.

On a turn-based rotation, editing the member list keeps whoever is next up: if
that engineer is still in the list they stay next, and if you removed them the
next engineer after them in the old order takes the turn. A turn-based rotation
has no overrides or swaps; to skip someone, mark them inactive or remove them.
