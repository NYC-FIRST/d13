# Arcade — auto-freeze student game links

Replaces the manual "import the `.mkcd` into the D13 MakeCode account, re-share,
paste `d13_url`" step. Since summer only a handful of games were re-hosted that
way; the rest of `d13_url` was blank or a copy of the student's live link.

## Problem

Student links come in two kinds:

| Link | Kind | Changes? |
|------|------|----------|
| `makecode.com/_3a81pJ6t1dHX` | snapshot | Never — immutable |
| `arcade.makecode.com/S90092-02518-82431-57794` | persistent share | Follows every later edit; student can unpublish |

An `S…` link in the gallery means the game can change or vanish under us. The
D13 re-host existed to freeze it.

## Fix

MakeCode's public API resolves any share — including an `S…` link — to the
immutable snapshot it currently points at:

```
GET https://makecode.com/api/S90092-02518-82431-57794
→ { "shortid": "_Uy1FEsApCEDY", ... }
```

`https://arcade.makecode.com/_Uy1FEsApCEDY` is a frozen copy: same guarantee as
the D13 re-host, no account, no sign-in, no publishing. Read-only GET, no key.

Verified 2026-12-01 against the live sheet: 48 / 48 links resolved.

## Implementation — `submit.gs`

- `freezeUrl(url)` — regex out the share id (`_xxxx` or `S#####-…`), GET
  `/api/<id>`, return `https://arcade.makecode.com/<shortid>`. Returns `''` on a
  non-MakeCode link or API failure (gallery then falls back to `student_url`).
- `doPost` — new submissions get `d13_url = freezeUrl(student_url)` at submit
  time, so the frozen version is exactly what the student submitted.
- `freezeAll()` — one-time backfill, run from the Apps Script editor. Fills every
  `d13_url` that is blank or still an `S…` link; skips rows already on a
  snapshot. Idempotent. Unresolvable rows are logged (View → Logs).

No change to `app.js` — it already plays `d13_url`.

## Rollout (staff, ~2 min, as `d13-internal@`)

1. Sheet → Extensions → Apps Script → paste the new `submit.gs`.
2. Select `freezeAll` → ▶ Run. Approve the new "connect to an external
   service" (UrlFetchApp) permission.
3. Deploy → Manage deployments → Edit → New version, so `doPost` picks up the
   change. Skipping this leaves new submissions unfrozen.
4. Spot-check a few rows: `d13_url` should be `arcade.makecode.com/_…`.

Staff workflow after rollout: assign `id`, tick `active`. That's it.

## Trade-offs

- Frozen games don't appear in the D13 MakeCode account's project list. The
  `.mkcd` archive in Drive (`mkcd_url`) remains the D13-owned copy.
- Snapshots are hosted by Microsoft. Same as the D13 re-host — that was also a
  public MakeCode share.
- A student who improves their game after submitting must resubmit, or staff
  clear `d13_url` and re-run `freezeAll`.

## Later, if needed

- Snapshot of an unpublished `S…` link disappearing → `POST /api/scripts` with
  the project text to mint an independent copy. Not needed so far.
