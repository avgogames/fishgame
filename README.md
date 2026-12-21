# FishTank — draw a fish, watch it swim with everyone else's

An MVP of a "draw-a-fish shared aquarium" game: players draw a fish on a canvas,
submit it, and it instantly joins a live, shared tank that every visitor sees.
Players can like fish (the most-liked grow a little bigger and earn a crown)
and report bad drawings (auto-hidden after a threshold).

```bash
npm install
npm run seed         # optional: add 20 sample sea creatures (safe to re-run)
npm start            # http://localhost:3000
npm test             # API tests (node:test, no extra deps)
```

Requires Node 22+ (uses the built-in `node:sqlite`, so there are no native builds).

---

## 1. Architecture

```
 Browser (vanilla ES modules, no build step)
 ┌──────────────────────────────────────────────┐
 │  DrawPad (canvas)   Tank (canvas + rAF loop)  │
 │        │                 ▲          ▲         │
 │        ▼ REST (fetch)    │ REST     │ WS push │
 └────────┼─────────────────┼──────────┼─────────┘
          ▼                 │          │
 ┌──────────────────────────────────────────────┐
 │ Node.js  (Express 5 + ws)                    │
 │  middleware: security headers · identity     │
 │              cookie · rate limit · errors    │
 │  routes/      HTTP ↔ validation only         │
 │  services/    business rules (moderation,    │
 │               like toggling, events)         │
 │  repositories/ SQL only                      │
 │  storage/     image blobs (local disk)       │
 │  realtime/    event bus → WebSocket fan-out  │
 └───────┬───────────────────────┬──────────────┘
         ▼                       ▼
   SQLite (WAL)            data/images/*.png
```

**Design decisions**

| Concern | MVP choice | How it scales |
|---|---|---|
| Database | SQLite (WAL), one repository module | Repositories are the only SQL; swap to Postgres by reimplementing `fishRepo.js` |
| Images | PNG files on local disk behind a `storage` interface | Implement the same `save/read` interface for S3/R2 + CDN |
| Realtime | `ws` with an in-process event bus | Replace bus with Redis pub/sub so N app instances all broadcast |
| Rate limiting | In-memory token buckets | Redis-backed limiter behind the same middleware |
| Identity | Anonymous signed device cookie (no signup friction) | Add OAuth later; `users` table already exists, fish keep their `user_id` |
| Moderation | Report threshold auto-hides + admin token endpoint | Plug a classifier ("is this a fish?") into `fishService.create` |
| Frontend | Static vanilla JS, served by Express | Put `public/` on a CDN; the API is already JSON-only |

The tank is a *client-side simulation*: the server only sends fish records;
each browser animates them. That keeps server load proportional to
submissions, not to viewers × frames.

## 2. File structure

```
fishtank/
├── package.json
├── Dockerfile
├── .env.example
├── server/
│   ├── index.js              # bootstrap: http server + ws + graceful shutdown
│   ├── app.js                # express app factory (used by tests too)
│   ├── config.js             # env-driven config
│   ├── db.js                 # connection + versioned migrations
│   ├── events.js             # in-process event bus
│   ├── realtime.js           # WebSocket fan-out
│   ├── storage.js            # image storage adapter (disk)
│   ├── validation.js         # input validation + PNG checks
│   ├── middleware/
│   │   ├── identity.js       # signed anonymous user cookie
│   │   ├── rateLimit.js      # token bucket
│   │   └── errors.js         # HttpError + JSON error handler
│   ├── repositories/
│   │   └── fishRepo.js       # all SQL
│   ├── services/
│   │   └── fishService.js    # business logic
│   └── routes/
│       └── fish.js           # REST endpoints
├── public/
│   ├── index.html
│   ├── styles.css
│   └── js/
│       ├── app.js            # wiring + state
│       ├── api.js            # fetch wrapper
│       ├── realtime.js       # ws client w/ reconnect
│       ├── drawPad.js        # drawing canvas, undo, colors
│       ├── tank.js           # aquarium renderer + loop
│       └── fishSprite.js     # per-fish movement behaviour
└── test/
    └── api.test.js
```

## 3. Database schema

```sql
CREATE TABLE users (
  id          TEXT PRIMARY KEY,          -- uuid from signed cookie
  created_at  INTEGER NOT NULL
);

CREATE TABLE fish (
  id            TEXT PRIMARY KEY,        -- uuid
  user_id       TEXT NOT NULL REFERENCES users(id),
  name          TEXT NOT NULL,           -- 1..24 chars
  artist        TEXT NOT NULL,           -- 1..24 chars, default 'Anonymous'
  image_key     TEXT NOT NULL,           -- storage key
  likes_count   INTEGER NOT NULL DEFAULT 0,   -- denormalized counter
  reports_count INTEGER NOT NULL DEFAULT 0,
  status        TEXT NOT NULL DEFAULT 'visible' CHECK (status IN ('visible','hidden')),
  created_at    INTEGER NOT NULL
);
CREATE INDEX idx_fish_status_created ON fish(status, created_at DESC);
CREATE INDEX idx_fish_status_likes   ON fish(status, likes_count DESC);
CREATE INDEX idx_fish_user           ON fish(user_id, created_at DESC);

CREATE TABLE likes (
  fish_id    TEXT NOT NULL REFERENCES fish(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  created_at INTEGER NOT NULL,
  PRIMARY KEY (fish_id, user_id)       -- one like per user per fish
);

CREATE TABLE reports (
  fish_id    TEXT NOT NULL REFERENCES fish(id) ON DELETE CASCADE,
  user_id    TEXT NOT NULL REFERENCES users(id),
  reason     TEXT,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (fish_id, user_id)
);
```

Migrations are versioned via `PRAGMA user_version` in `server/db.js`.

## 4. API endpoints

All JSON. Errors: `{ "error": { "code": "...", "message": "..." } }`.

| Method | Path | Description |
|---|---|---|
| GET  | `/api/health` | Liveness + DB check |
| GET  | `/api/tank?limit=40` | Fish to put in the tank: recent + top mix, deduplicated |
| GET  | `/api/fish?sort=recent\|top&limit=20&cursor=` | Paginated gallery (cursor-based) |
| GET  | `/api/fish/mine` | Fish created by the current device |
| GET  | `/api/fish/:id` | One fish |
| POST | `/api/fish` | `{ name, artist, image: "data:image/png;base64,..." }` → 201 fish. Rate limited (5/min) |
| POST | `/api/fish/:id/like` | Toggle like → `{ liked, likes }` |
| POST | `/api/fish/:id/report` | `{ reason? }` → `{ reported: true }`; hidden at N reports |
| DELETE | `/api/fish/:id` | Owner or admin (`Authorization: Bearer $ADMIN_TOKEN`) hides a fish |
| GET  | `/images/:key.png` | Fish image (immutable, long cache) |
| WS   | `/ws` | Server → client: `fish.created`, `fish.updated`, `fish.removed`, `tank.fed`. Client → server: `{type:"feed", payload:{x,y}}` (fractions 0..1, rate-limited to 4/s) |

Every item has a `kind`: `fish` (swims), or `plant` / `branch` / `decor`, which stand on the
sand (migration v2). `POST /api/fish` takes `kind`; `GET /api/fish?kind=` filters; `/api/tank`
returns `items` (fish) and `decor` separately. Decorations are positioned from a hash of their id,
so every viewer sees the same layout. `crab` and `starfish` crawl along the sand (`/api/tank`
returns them as `crawlers`) and eat food that sinks. Fish also have `speed` (`slow` | `normal` |
`fast`) and `predator` (true/false, fish only), added in migration v3.

**Ecosystem (client-side simulation, per viewer):** every fish has a stomach that fills as it eats
and slowly digests; past 1.0 it swells and slows (🤢), past 1.6 (about 20 pellets in a row) it dies,
floats up belly-first, and swims back in 40 s later. Predators are bigger, and when hungry hunt the
nearest smaller fish; any non-predator within 240 px of a predator flees (😱), so fast fish escape
more often. An eaten fish returns after 30 s. Nothing is deleted on the server: deaths and meals
only happen on that viewer's screen. Idle fish visit plants and decorations and loop around them;
plants sway harder when fish swim through them. Clicking the water (or 🍤 Feed) drops food; fish within
sight chase the nearest pellet, and everyone watching sees the same food fall.

Fish shape returned by the API:

```json
{ "id": "…", "name": "Bubbles", "artist": "Ana", "imageUrl": "/images/….png",
  "likes": 3, "likedByMe": false, "mine": true, "createdAt": 1766200000000 }
```

## 5. UI architecture

Single page, three views toggled by app state (no framework needed at this size):

- **Tank view** (default): full-screen canvas. `Tank` owns a `requestAnimationFrame`
  loop, background (gradient, light rays, sand, plants, bubbles) and a list of
  `FishSprite`s. Each sprite wanders with smoothed random steering, flips to face
  its direction, bobs, and scales with likes. Click a fish → info card
  (like / report). New fish from WebSocket splash in from the side.
- **Draw view**: modal with `DrawPad` — colors, brush sizes, eraser, undo, clear;
  a dashed outline hints "fish faces right". On submit the drawing is auto-cropped
  to its bounding box, exported as PNG and POSTed.
- **Gallery view**: grid of recent / top fish with infinite "load more" (cursor).

Modules talk through small explicit calls from `app.js` (the composition root):
`api.js` (HTTP), `realtime.js` (WS with backoff reconnect), `tank.js`, `drawPad.js`.

## Scaling roadmap

1. Postgres + S3/CDN for images; images get content-hash keys (already immutable).
2. Run multiple app instances behind a load balancer; Redis pub/sub for the event bus,
   Redis for rate limits.
3. Multiple tanks / rooms (`tank_id` column, WS channels per tank).
4. Accounts (OAuth) merging the anonymous `user_id`.
5. Moderation queue + image classifier; admin UI.

## Embedding

Click **</> Embed** in the tank to get a ready-to-paste snippet, or use:

```html
<iframe src="https://YOUR-DOMAIN/embed" title="FishTank — a live shared aquarium"
        width="100%" height="500" style="border:0;border-radius:12px;max-width:100%"
        loading="lazy" allow="autoplay" referrerpolicy="strict-origin-when-cross-origin"></iframe>
```

| Option | Effect |
|---|---|
| `/embed?controls=0` | View-only: hides the buttons (clicking the water still feeds) |
| `/embed?music=1` | Starts with background music (embeds are quiet by default) |

- Only `/embed` may be framed; every other page sends `frame-ancestors 'none'` and `X-Frame-Options: DENY`.
  Restrict which sites can embed with `EMBED_ALLOWED_ORIGINS="https://a.com https://b.org"` (default `*`).
- Embeds on other domains need the app served over **HTTPS** in production, because the identity cookie
  is `SameSite=None; Secure` there (otherwise likes and "Mine" can't be remembered inside the iframe).
- CSRF: all API writes must be `application/json`; cross-site JSON needs a CORS preflight, which the API never grants.
