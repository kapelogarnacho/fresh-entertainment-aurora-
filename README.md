# Fresh Entertainment — Aurora

**One file. Seventy-one apps. Zero dead buttons.**

`Fresh-Entertainment-Fixed (4).html` is the whole product: a 21 MB single-page
operating layer for entertainment, money, creativity, faith, wellbeing and
commerce, with 44 complete sub-apps embedded inside it. Open it in a browser and
it runs — no build step, no server, no install, no "please allow cookies first".

> Status: **ready and finished.** Every stage of the upgrade pipeline is green,
> seven automated suites pass, and the live audit taps all 71 tiles and all 13
> room controls to prove nothing on screen is a lie.

---

## What you actually get

### Six rooms, one crown

The shell is organised as rooms, reachable from the sidebar, the bottom bar and
the profile button:

| Room | What lives there |
|---|---|
| **Home** | The feed — stories, trends, moods, Pulse stats, suggestions |
| **Market** | Shops, categories, orders, selling, tracking, recruiting, real-time GPS nearby |
| **Pix** | Photos, Shorts, rooms, the creative firehose |
| **Apps** | The Treasury — every app, once, in one consistent style |
| **Inbox** | Mail, messages, notifications |
| **You** | Profile, achievements, plans, referral earnings, settings |

Each room has its own entrance animation, its own colour temperature and its own
frame glow. Nothing fades in generically; everything *arrives*.

### The Treasury — 71 tiles, no duplicates

The original build had the same app rendered four different ways in four
different containers. Stage 1 collapsed all of that: one card style (the
16-Treasury look), one launch path, one search index, deduplication by key, by
embedded file, by URL and by destination room. The audit now asserts
**duplicate KEYS: none · duplicate FILES: none** on every build.

### 45 apps are free forever

Aura Player OS, Fresh Music, Pix, Shorts, the whole connection layer (Free.com,
Chat MD, Village Hub, Directory, Contacts), News, the entire self-help shelf
(journal, habits, breath, focus, gratitude, goals, mood, sleep, study), Games,
Arcade, Cinema, Roomlight, Quick Note — **free, permanently, no trial, no card.**

See `PRICING.md` for what sits behind Pro / Master / Elite / Billionaire.

### Money that works

- **Fresh Plans** — four tiers, 26 currencies, prices auto-fitted to the device
  language and time zone (KES, NGN, ZAR, INR, PHP, JPY, BRL, RWF, TZS…).
- **3 free tries a day** on any gated app, plus a **7-day Elite trial** — the
  sample is real and it is counted, so the paywall is a decision, not a wall.
- **Redeem codes** — `TIER.EXPIRY.CHECKSUM`, verified offline with a djb2
  checksum so a code works even with no network. The signing key lives in the
  Cloudflare Worker (`DEPLOY.md`), never in the page.
- **Checkout** — you paste your own Stripe / Paystack / M-Pesa link once and the
  Buy buttons go live. No link yet? The button says so, honestly, instead of
  doing nothing.

### Refer & earn

The operator of this build cannot be handed money, so the product carries its
own affiliate programme instead:

- Your own code (`FRXXXXXX`) and link (`…?ref=FRXXXXXX`), copyable and shareable
- Inbound `?ref=` visits attributed automatically (and never to yourself)
- **20% recurring commission** on every plan your people buy
- Visits / sign-ups / buyers / earned — four tiles, live
- Payouts requested from inside the profile button, with a $10 floor and an
  honest refusal below it

### GPS nearby

`navigator.geolocation.watchPosition` + Haversine distance, repainted every
5 seconds, merged with the Market shop list, the Fresh Stores list and any pins
the user has dropped in `localStorage`. Directions hand straight off to
`google.com/maps/dir`. The floating radar button only appears in the Market room,
so it never haunts the rest of the app.

### Aura Player never stops

Close the player and the music does not die — the frame collapses into a dock
(spinning ♪, four-bar EQ, play/pause, ✕) that survives navigation across every
room of Fresh. A real close button exists. Playback after play is fixed.

### Vivid, healthy engagement

`FE_VIVID_FEED` sweeps the hero, pops the like, twinkles the names, bursts on
interaction and staggers the stats — all of it gated behind
`prefers-reduced-motion`. The tap layer gives every control a 60 ms press
response and a cyan focus ring, so the interface answers at human reaction time.
The intent is dopamine with a direction: passion, ambition, and a next move —
not an infinite slot machine.

---

## Proof, not vibes

```
stage1  de-duplicate + unify cards            ok
stage2  rooms, profile-menu rooms, Stream TV  ok
stage3  vivid feed animations                 ok
stage4  per-app visuals (Roomlight)           ok
stage5  player dock across all of Fresh       ok
stage6  plans, redeem, GPS nearby, tap layer  ok
stage8  Refer & earn affiliate programme      ok
stage7  blob re-encode + comment/whitespace   -754k chars, 44/44 blobs byte-identical
check   28 inline scripts parse               OK
test_apps      71 tiles · no duplicates       PASS
test_rooms     26 assertions                  PASS
test_visuals   23 assertions                  PASS
test_stage45   24 assertions                  PASS
test_commerce  34 assertions                  PASS
test_affiliate 25 assertions                  PASS
test_audit     10 assertions                  PASS
```

`test_audit` is the one that matters for "no broken buttons": it clicks **every
tile** and **every room control** in the live DOM and requires a real reaction —
an app viewer opening, the plans sheet opening, a room changing, a native app
running, or a toast appearing. Silence is a failure.

---

## Running it

Double-click the file, or:

```bash
python3 -m http.server 8080 --directory .
# then open http://localhost:8080/
```

A static server is recommended: some browsers restrict `blob:` URLs and
geolocation on `file://`.

---

## Repository layout

| Path | Purpose |
|---|---|
| `Fresh-Entertainment-Fixed (4).html` | **The product. Ship this.** |
| `README.md` | This file |
| `PRICING.md` | Tiers, currencies, what is free |
| `PRIVACY.md` | What is collected, where it lives, what is not |
| `TERMS.md` | The agreement |
| `DEPLOY.md` | GitHub → Cloudflare Pages, plus the redeem-code Worker |

---

## A word on the internals

Two things are deliberately not published in full: the detail of the
recommendation/engagement algorithm, and the exact reward-eligibility maths.
That is normal proprietary code, like a search ranking. **Nothing about data
collection is hidden** — `PRIVACY.md` states plainly what is stored, on which
device, and what is never taken.

---

*Built as an upgrade-only pass: every original function, feature and style is
still there. Nothing was deleted to make the file smaller; the size came out of
redundant escaping and comments, verified byte-for-byte.*
