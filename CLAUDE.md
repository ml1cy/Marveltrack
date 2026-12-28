# Marvel Tracker — Project Context for Claude

Paste this file into a new Claude / Claude Code session (or save it as `CLAUDE.md` in the repo root). It holds every decision made so far, so nothing needs re-asking.

## What this is

A private web app where five friends track which Marvel movies, shows, One-Shots and specials they've watched, rate and review them, rank them in tier lists, compete on leaderboards, and plan group watches. It replaces a hand-kept emoji list in a group chat.

**Owner / first admin:** Ijaz (🥷🏿). **Members:** Lucas 🥬, Chuck 🏈, Ijaz 🥷🏿, Evan 🌲, Tyler 🐊. Each member's emoji is their avatar fallback and appears in the "who's seen it" matrix. The group may grow; nothing should hard-code five people.

**Status:** Phases 1–6 (Foundation, Catalog & logging, Opinions, Together, Competition & social, Data & polish) built, plus a live multiplayer quiz, an onboarding/UI pass, a year in review, a "what should we watch?" picker, chat, friend groups with a friends system, push notifications, a redesigned app layout (five tabs, platform-aware), and online status with in-app pop-ups. What's next lives in `docs/ROADMAP.md`. Live at marvel.1cy.tech. See "Build notes" at the end for what was decided while building.

## Decisions (settled — don't re-ask)

| Area            | Decision                                                                                                                                                                              |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Hosting         | Cloudflare: one Worker serving the API + static frontend (Workers static assets), D1 database, Cron Triggers, Queues optional                                                         |
| Login           | Invite-only. An admin shares a one-time invite link; the invitee picks a username + password. No email, no OAuth. Admins make password-reset links                                    |
| Admins          | Ijaz + anyone an admin promotes. Admins invite members, edit the catalog, review imports, set the Discord webhook                                                                     |
| Catalog scope   | Everything on the original list: MCU, Fox X-Men, Sony Spider-Man/Venom, Blade trilogy, Elektra, Netflix Defenders shows, One-Shots, specials, plus upcoming titles with release dates |
| Show tracking   | Per season **and** per episode                                                                                                                                                        |
| Rollup          | Checking every episode in a season marks the season watched; marking a season watched shows all its episodes watched. Derived, not duplicated rows (see Watch logic)                  |
| Rewatches       | Logged. Every watch is its own row with an optional date                                                                                                                              |
| Watch dates     | Optional. Imported history has no dates                                                                                                                                               |
| Ratings         | 5 stars in half steps (0.5–5.0), stored as integer 1–10                                                                                                                               |
| Reviews         | Optional text with a rating; spoiler blur (see below)                                                                                                                                 |
| Tier lists      | Both: each person keeps a personal S/A/B/C/D/F tier list; a group tier list averages everyone's placements                                                                            |
| Leaderboards    | Most watched (count + % complete), hours watched, badges & streaks, highest/lowest rated titles                                                                                       |
| Watchlists      | Group queue, personal lists (visible to all), voting polls, watch parties                                                                                                             |
| Watch parties   | Schedule, RSVP; when the host completes the party, everyone marked "attended" gets a watch logged automatically                                                                       |
| Viewing order   | Toggle between release order and in-universe chronological order                                                                                                                      |
| Where to stream | US streaming providers per title, from TMDB's watch-provider data (JustWatch attribution required)                                                                                    |
| Activity feed   | In-app feed of watches, ratings, reviews, badges, parties, polls                                                                                                                      |
| Discord         | Activity posts to a Discord channel via webhook (admin-configurable, per-event toggles)                                                                                               |

## Recommended stack

- **Runtime:** Cloudflare Workers, TypeScript. Prefer the `cf` CLI (Wrangler is fine if already used).
- **API:** Hono.
- **Frontend:** React + Vite SPA (React Router), served as Workers static assets. Tailwind for styling. Mobile-first: the group will mostly use phones. Installable PWA.
- **DB:** D1 (SQLite) with Drizzle ORM + drizzle-kit migrations.
- **Email:** none. Sign-in is username + password via invite links (see Build notes → Auth).
- **Metadata:** TMDB API (titles, posters, runtimes, seasons, episodes, release dates, watch providers). API key in a Worker secret `TMDB_API_KEY`.
- **Jobs:** Cron Trigger daily: refresh TMDB metadata + watch providers, flip upcoming titles to released, evaluate streak badges.
- **Drag-and-drop (tier lists, queues):** dnd-kit.

Secrets: `TMDB_API_KEY`, `SESSION_SECRET`, email provider key if Resend, `DISCORD_WEBHOOK_URL` (or stored in `settings` table, admin-editable). Built: `SETUP_CODE`, `TMDB_API_KEY`, `VAPID_KEY` (push notifications); Discord lives in `settings`.

## Auth flow

> Superseded: the app now uses invite links + username/password, no email. See Build notes → Auth. The original magic-link plan is kept below for reference.

1. Admin creates an invite for an email (optionally linked to an existing placeholder profile like "Lucas 🥬", so imported history carries over).
2. Invitee gets an email with a one-time link (`/auth/verify?token=…`), valid 7 days for invites, 15 minutes for normal sign-in links.
3. Login page: enter email → if the email belongs to a member, send a magic link; otherwise show the same neutral "check your email" message (no account enumeration).
4. Tokens: random 32 bytes, stored only as SHA-256 hashes, single use.
5. Session: random id in an `HttpOnly; Secure; SameSite=Lax` cookie, row in `sessions`, 30-day sliding expiry. Logout deletes the row.
6. Rate-limit magic-link requests per email and per IP (Workers rate limiting binding or a D1 counter).

## Data model (D1)

```
users          id, email (unique, nullable for placeholders), display_name, emoji, avatar_url,
               role ('admin'|'member'), claimed_at, created_at
invites        id, email, token_hash, user_id (placeholder to claim, nullable), invited_by,
               expires_at, used_at
login_tokens   id, user_id, token_hash, expires_at, used_at
sessions       id, user_id, expires_at, created_at

titles         id, tmdb_id, tmdb_type ('movie'|'tv'), kind ('movie'|'show'|'one_shot'|'special'),
               name, short_name, slug, franchise ('MCU'|'Fox'|'Sony'|'Netflix'|'Other'),
               saga, phase, release_date, runtime_min, poster_path, overview,
               release_order, chrono_order, status ('released'|'upcoming'), tracked (bool)
seasons        id, title_id, number, name, release_date, episode_count, list_order, chrono_order
episodes       id, season_id, number, name, air_date, runtime_min

watch_logs     id, user_id, target_type ('title'|'season'|'episode'), target_id,
               watched_on (nullable date), source ('import'|'manual'|'party'), party_id, created_at
ratings        user_id, target_type ('title'|'season'), target_id, stars (1–10),
               review (nullable), has_spoilers (bool), updated_at   PK(user_id,target_type,target_id)
tier_entries   user_id, target_type, target_id, tier ('S'|'A'|'B'|'C'|'D'|'F'), position

lists          id, kind ('group'|'personal'), owner_id (nullable for group), name
list_items     id, list_id, target_type, target_id, added_by, note, position, created_at
polls          id, created_by, question, closes_at, status ('open'|'closed'), winner_item
poll_options   id, poll_id, target_type, target_id
poll_votes     poll_id, user_id, option_id                         PK(poll_id,user_id)
parties        id, host_id, target_type, target_id, scheduled_at, location, notes,
               status ('planned'|'completed'|'cancelled')
party_rsvps    party_id, user_id, status ('going'|'maybe'|'no'|'attended')

badges         id, key, name, description, icon
user_badges    user_id, badge_id, earned_at
activity       id, user_id, type, target_type, target_id, payload (json), created_at
settings       key, value                                            (discord webhook, toggles)
provider_cache title_id, region, providers (json), fetched_at
```

**Watchable units:** a movie, One-Shot or special is a `title`; for shows, the unit you rate, rank and list is a `season`, and you can also log `episode`s. Everywhere a "target" appears it's `(target_type, target_id)`.

## Watch logic

- **Watched?** A title/season counts as watched for a user if any `watch_logs` row exists for it.
- **Episode → season:** a season is watched if a season-level log exists **or** every episode in it has at least one log.
- **Season → episode:** an episode shows as watched if it has a log **or** its season has a season-level log. Don't write episode rows when a season is checked.
- **Unchecking:** unchecking a season deletes that user's season-level logs (after a confirm if any have dates). Unchecking one episode of a season that's watched only via a season log: convert the season log into episode logs for all other episodes, then remove that one.
- **Rewatch:** "Watched again" adds a new row. Watch count = number of rows (season-level, or the minimum episode count across the season for episode-only viewers).
- **Show-level progress:** watched seasons / released seasons.
- **% complete:** watched units / released tracked units (upcoming titles excluded). Filterable by franchise.
- **Hours:** sum of runtimes over every watch row (rewatches count); episode runtimes for episode logs, sum of episode runtimes for season logs, `runtime_min` for titles. Show "first-watch hours" as a secondary number.

## Spoiler blur

A review is blurred for a viewer who hasn't watched that target. Tap to reveal with a warning. Ratings (stars only) are never blurred. Reviewers can also flag `has_spoilers` to keep text blurred for everyone until tapped.

## Tier lists

- Personal: drag watched targets into S–F rows. Only watched items can be placed. Unplaced items sit in a tray.
- Group: map S=6 … F=1, average across members who placed the item, round to the nearest tier, show the average and a spread indicator. Minimum 2 placements to appear.

## Leaderboards

Tabs: **Most watched** (count, % complete, franchise filter), **Hours**, **Badges** (count + streak), **Ratings** (group-average highest and lowest, minimum 2 ratings; also "most divisive" by rating spread). Time filters: all time / this year / this month (watches with dates only for time filters).

## Badges (starter set, add more freely)

- Infinity Saga Complete — every MCU title from Iron Man through Spider-Man: Far From Home
- Fox X-Men Completionist; Defenders Assemble (all Netflix shows on the list); Spider-Verse; Venom Trilogy; Blade Runner (Blade 1–3)
- One-Shot Collector (all One-Shots)
- Day One — logged a watch on the release date
- Party Animal — attended 5 watch parties
- Critic — 25 written reviews
- Streaks: 4 / 12 / 52 weeks in a row with at least one dated watch

Badges are evaluated on each new watch/review and nightly by cron; award once, post to activity.

## Watchlists, polls, parties

- **Group queue:** ordered, anyone can add or reorder; shows who has/hasn't seen each item.
- **Personal lists:** one per member ("My watchlist"), visible to everyone.
- **Polls:** create from queue items, one vote per person, auto-close at `closes_at`, winner can be turned into a party in one tap.
- **Parties:** pick a target, time, place. Members RSVP going/maybe/no. Host marks completion and ticks who actually attended (prefilled with "going"); attendees get a `watch_logs` row with `source='party'` and the party date. Optional: post a reminder to Discord an hour before.

## Activity & Discord

Every notable event writes an `activity` row: watched, rewatched, rated, reviewed, badge earned, party scheduled/completed, poll opened/closed, joined. The feed is paginated. If a Discord webhook is set, post a compact embed for each enabled event type (never include review text flagged as spoilers).

## Where to stream

Fetch TMDB `watch/providers` per title/show for region US, cache in `provider_cache`, refresh daily. Show flatrate (subscription) first, then rent/buy. Display "Streaming data from JustWatch" as TMDB's terms require.

## Pages

| Route                    | Contents                                                                                                                                                                                            |
| ------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `/login`, `/auth/verify` | Magic-link sign-in                                                                                                                                                                                  |
| `/`                      | Greeting with your progress, **Up next** (your next unseen thing in release/timeline order, one-tap log), the Get started checklist, With the crew (party, poll, queue), activity, the crew         |
| `/crew`                  | The Crew tab: what's coming up (quiz lobby, party, polls to vote on), then every group page with a line of status, and the people (built)                                                           |
| `/me`                    | The You tab: profile card, your tier list / watchlist / catch up / year, friends, groups, settings, admin, sign out (built)                                                                         |
| `/catalog`               | Grid and **matrix view** (rows = titles, columns = members' emojis — recreates the original list). Toggle release/chrono order. Filters: franchise, kind, watched/unwatched by any member, upcoming |
| `/t/:slug`               | Poster, details, where to stream, who's seen it, log watch / rewatch, rating + review, reviews (blurred), episodes checklist per season, add to list                                                |
| `/leaderboards`          | Tabs above                                                                                                                                                                                          |
| `/tiers`                 | Personal tier editor; `/tiers/group` group tier list; `/tiers/:user` someone else's (built)                                                                                                         |
| `/lists`                 | Group queue; `/lists/polls` polls; `/lists/pick` what should we watch; `/lists/:user` someone's personal list (built)                                                                               |
| `/parties`               | Upcoming + past parties, RSVP, complete                                                                                                                                                             |
| `/u/:user`               | Profile: emoji, stats, badges, recent watches, reviews, tier list link                                                                                                                              |
| `/welcome`               | First-run tour after joining: name and emoji, catch up, where everything lives                                                                                                                      |
| `/catch-up`              | Poster grid of everything you haven't logged; tick what you've seen and save in one go                                                                                                              |
| `/chat`                  | Crew room; `/chat/messages` DMs, `/chat/messages/:user` one DM; `/chat/threads` discussions; `/chat/t/:ref` one discussion (also on each title page)                                                |
| `/review/:year`          | The crew's year: totals, awards (superlatives), what the crew watched most, everyone's year                                                                                                         |
| `/review/:year/:user`    | One member's year as a full-screen story (comic panels), ending in a shareable image                                                                                                                |
| `/quiz`, `/quiz/:code`   | Live trivia: open games, new game, recent results; the game screen (lobby, questions, results, rematch)                                                                                             |
| `/groups`, `/groups/:id` | Your groups and requests to join, start a group; one group's people, roles, invite links, add friends, name/emoji, Discord, leave/delete                                                            |
| `/friends`               | Find someone by exact username, friend requests, your friends (message, unfriend), what friends are up to                                                                                           |
| `/account`               | Name and emoji, install the app, notifications (this device, what to be told about, other devices), password, sign out                                                                              |
| `/admin`                 | Invites & roles, catalog editor (add/edit titles, orders, TMDB match), import review, quiz questions                                                                                                |

## Importing the original list

1. Seed the catalog from the table below in `release_order` = row number. Match each row to TMDB (search by name + year; the `kind` column tells movie vs TV). Rows the matcher isn't sure about (One-Shots, the Marvel Studios "Special Presentation"-style titles, shorts, recent titles) go to an **Admin → Import review** screen to confirm or fix before seeding.
2. Create placeholder users with no email: Lucas 🥬 (L), Chuck 🏈 (C), Ijaz 🥷🏿 (I), Evan 🌲 (E), Tyler 🐊 (T). Ijaz is admin.
3. For each letter in "Seen by", insert a `watch_logs` row with `watched_on = NULL`, `source = 'import'`.
4. Shows listed without a season number are imported as Season 1 (the list's position matches each show's first season). Later seasons are added to the catalog unwatched. Members can fix this themselves.
5. Chronological order: fill `chrono_order` during import review (admin can drag to reorder); default to release order until set.
6. When a real member accepts an invite tied to a placeholder, they take over that profile and its history.

Notes on the source list: 🥷🏾 and 🥷🏿 both mean Ijaz (typo). "Seen by" shows the state as of Dec 2026. Avengers: Secret Wars is upcoming. Abbreviations were expanded (TFA, TWS, ITSV, ATSV, AFTHOTWTTH, Doctor Strange 2).

### Seed table

| #   | Title                                                        | Kind             | Seen by |
| --- | ------------------------------------------------------------ | ---------------- | ------- |
| 1   | Blade                                                        | movie            | L       |
| 2   | X-Men                                                        | movie            | LCIE    |
| 3   | Blade 2                                                      | movie            | L       |
| 4   | Spider-Man                                                   | movie            | LCIE    |
| 5   | Daredevil                                                    | movie            | LCIE    |
| 6   | X2: X-Men United                                             | movie            | LCIE    |
| 7   | Spider-Man 2                                                 | movie            | LCIE    |
| 8   | Blade: Trinity                                               | movie            | L       |
| 9   | Elektra                                                      | movie            | L       |
| 10  | Fantastic Four                                               | movie            | LCIE    |
| 11  | X-Men: The Last Stand                                        | movie            | LCE     |
| 12  | Fantastic Four: Rise of Silver Surfer                        | movie            | LCE     |
| 13  | Spider-Man 3                                                 | movie            | LCIE    |
| 14  | Iron Man                                                     | movie            | LCIE    |
| 15  | The Incredible Hulk                                          | movie            | LC      |
| 16  | X-Men Origins: Wolverine                                     | movie            | LCE     |
| 17  | Iron Man 2                                                   | movie            | LCIE    |
| 18  | Thor                                                         | movie            | LCIE    |
| 19  | X-Men: First Class                                           | movie            | LCE     |
| 20  | One-Shot: The Consultant                                     | one-shot         | LCI     |
| 21  | Captain America: The First Avenger                           | movie            | LCI     |
| 22  | One-Shot: A Funny Thing Happened on the Way to Thor's Hammer | one-shot         | LCI     |
| 23  | The Avengers                                                 | movie            | LCIE    |
| 24  | The Amazing Spider-Man                                       | movie            | LCIE    |
| 25  | One-Shot: Item 47                                            | one-shot         | LCI     |
| 26  | Iron Man 3                                                   | movie            | LCIE    |
| 27  | One-Shot: Agent Carter                                       | one-shot         | LCI     |
| 28  | Thor: The Dark World                                         | movie            | LCIE    |
| 29  | The Wolverine                                                | movie            | LCIE    |
| 30  | One-Shot: All Hail The King                                  | one-shot         | LCI     |
| 31  | Captain America: The Winter Soldier                          | movie            | LCIE    |
| 32  | The Amazing Spider-Man 2                                     | movie            | LCIE    |
| 33  | X-Men: Days of Future Past                                   | movie            | LCE     |
| 34  | Guardians of the Galaxy                                      | movie            | LCIE    |
| 35  | Daredevil (Netflix)                                          | show S1          | LIE     |
| 36  | Avengers: Age Of Ultron                                      | movie            | LCIE    |
| 37  | Ant-Man                                                      | movie            | LCIE    |
| 38  | Jessica Jones                                                | show S1          | LI      |
| 39  | Deadpool                                                     | movie            | LCIE    |
| 40  | Captain America: Civil War                                   | movie            | LCIE    |
| 41  | X-Men: Apocalypse                                            | movie            | LCE     |
| 42  | One-Shot: Team Thor                                          | one-shot         | LCI     |
| 43  | Luke Cage                                                    | show S1          | LI      |
| 44  | Doctor Strange                                               | movie            | LCIE    |
| 45  | One-Shot: Team Thor 2                                        | one-shot         | LCI     |
| 46  | Logan                                                        | movie            | LCIE    |
| 47  | Iron Fist                                                    | show S1          | LI      |
| 48  | Guardians of the Galaxy Vol.2                                | movie            | LCIE    |
| 49  | Spider-man: Homecoming                                       | movie            | LCIE    |
| 50  | The Defenders                                                | show S1          | LI      |
| 51  | Thor: Ragnarok                                               | movie            | LCIE    |
| 52  | The Punisher (Netflix)                                       | show S1          | LCI     |
| 53  | Black Panther                                                | movie            | LCIE    |
| 54  | One-Shot: Team Darryl                                        | one-shot         | LCI     |
| 55  | Avengers: Infinity War                                       | movie            | LCIET   |
| 56  | Deadpool 2                                                   | movie            | LCIE    |
| 57  | Ant-Man and the Wasp                                         | movie            | LCIE    |
| 58  | Venom                                                        | movie            | LCIET   |
| 59  | Spider-Man: Into the Spider-Verse                            | movie            | LCIE    |
| 60  | Captain Marvel                                               | movie            | LCIE    |
| 61  | Avengers: Endgame                                            | movie            | LCIET   |
| 62  | X-Men: Dark Phoenix                                          | movie            | LCE     |
| 63  | Spider-man: Far From Home                                    | movie            | LCIE    |
| 64  | The New Mutants                                              | movie            | —       |
| 65  | WandaVision                                                  | show S1          | LCIE    |
| 66  | The Falcon and the Winter Soldier                            | show S1          | LCIE    |
| 67  | Loki                                                         | show S1          | LCIE    |
| 68  | Black Widow                                                  | movie            | LCIE    |
| 69  | What If...?                                                  | show S1          | LCIE    |
| 70  | Shang-Chi                                                    | movie            | LCIE    |
| 71  | Venom: Let There Be Carnage                                  | movie            | LCIT    |
| 72  | Eternals                                                     | movie            | —       |
| 73  | Hawkeye                                                      | show S1          | LCE     |
| 74  | Spider-man: No Way Home                                      | movie            | LCIE    |
| 75  | Moon Knight                                                  | show S1          | LCIET   |
| 76  | Doctor Strange in the Multiverse of Madness                  | movie            | LCIE    |
| 77  | Ms. Marvel                                                   | show S1          | L       |
| 78  | Thor: Love and Thunder                                       | movie            | LCIE    |
| 79  | I Am Groot                                                   | show S1          | LCI     |
| 80  | She-Hulk: Attorney at Law                                    | show S1          | —       |
| 81  | Werewolf By Night                                            | special          | —       |
| 82  | Black Panther: Wakanda Forever                               | movie            | LI      |
| 83  | Guardians of the Galaxy Holiday Special                      | special          | LIE     |
| 84  | Ant-Man: Quantumania                                         | movie            | LCI     |
| 85  | Guardians of the Galaxy Vol.3                                | movie            | IE      |
| 86  | Spider-Man: Across the Spider-Verse                          | movie            | LCIE    |
| 87  | Secret Invasion                                              | show S1          | —       |
| 88  | The Marvels                                                  | movie            | —       |
| 89  | Echo                                                         | show S1          | —       |
| 90  | Deadpool & Wolverine                                         | movie            | LCIET   |
| 91  | Agatha All Along                                             | show S1          | LI      |
| 92  | Venom: The Last Dance                                        | movie            | LCIET   |
| 93  | Captain America: Brave New World                             | movie            | C       |
| 94  | Daredevil: Born Again                                        | show S1          | —       |
| 95  | Thunderbolts*                                                | movie            | LCIT    |
| 96  | Ironheart                                                    | show S1          | LI      |
| 97  | The Fantastic Four: First Steps                              | movie            | LCIET   |
| 98  | Eyes of Wakanda                                              | show S1          | —       |
| 99  | Marvel Zombies                                               | show S1          | LI      |
| 100 | Wonder Man                                                   | show S1          | L       |
| 101 | The Punisher: One Last Kill                                  | special          | LCI     |
| 102 | Spider-man: Brand New Day                                    | movie            | LCIT    |
| 103 | Vision Quest                                                 | show S1          | LCI     |
| 104 | Avengers: Doomsday                                           | movie            | LCI     |
| 105 | Avengers: Secret Wars                                        | movie (upcoming) | —       |

## Build phases

1. **Foundation** — scaffold Worker + Vite React + Hono + Drizzle/D1, migrations, invite + magic-link auth, sessions, admin invite screen, seed + import script with import review.
2. **Catalog & logging** — catalog grid + matrix view, order toggle, title page, log/rewatch/unlog, seasons + episodes with rollup, profiles.
3. **Opinions** — ratings, reviews, spoiler blur, personal + group tier lists.
4. **Together** — group queue, personal lists, polls, watch parties with auto-logging.
5. **Competition & social** — leaderboards, badges + streaks, activity feed, Discord webhook.
6. **Data & polish** — TMDB nightly sync, watch providers, upcoming → released, PWA install, empty/loading states, accessibility pass.

Each phase ends deployable. Write tests for watch logic (rollup, unchecking, % complete, hours) and badge rules first, since those are where bugs hide.

## Conventions

- TypeScript strict. Validate every request body with zod.
- All times stored UTC; display in the viewer's local time.
- Every mutating endpoint checks the session; admin endpoints check `role='admin'`.
- No PII in logs. Never send review text with spoilers to Discord.
- Keep the UI fun: member emojis everywhere, Marvel-ish dark theme, but don't use Marvel logos or studio artwork beyond TMDB posters.

## Open questions to settle while building

- Site name and domain (a subdomain on a domain Ijaz already has on Cloudflare?).
- Should hours count rewatches by default, or first watches? (Built: hours count rewatches; first-watch hours shown alongside.)
- Badge art: settled in Phase 5 — emoji.

## Build notes (decided while building — keep up to date)

**Tooling**

- Cloudflare CLI is `cf` with a typed `cloudflare.config.ts`. There is no Wrangler config; don't add one. Use `cf cli search "<task>"` to find commands.
- Library majors in use: Hono 5, React Router 8 (data router, `createBrowserRouter`), zod 4, Tailwind 4, Drizzle 0.45, Vite+ (`vp`) toolchain, TypeScript 7.
- Two tsconfigs: `tsconfig.json` (Worker + shared + tests, Workers types) and `tsconfig.client.json` (SPA, DOM types). `src/shared` must stay runtime-neutral.
- Lint is the Cloudflare oxlint preset; client/test relaxations live in `vite.config.ts`. Run `npm run lint`, `npm run typecheck`, `npm test` before committing.

**Database**

- Schema in `src/worker/db/schema.ts`; generate migrations with `npm run db:generate`. `0001_seed_members.sql` seeds the five placeholder profiles and the group queue list.
- Timestamps are integer ms (UTC); calendar dates are `YYYY-MM-DD` text.
- Additions to the planned model: `users.import_code` (L/C/I/E/T), `invites.display_name/emoji/revoked_at/created_at`, `rate_limits`, and `import_rows` (staging table for import review).
- D1 allows 100 bound parameters per statement and Drizzle binds literal defaults, so multi-row inserts are chunked (`insertChunked`).
- Local D1 uses a fixed id (`LOCAL_D1_ID` in `cloudflare.config.ts`) because `cf d1 migrations apply` needs a UUID.
- The catalog is cached in memory: `loadTitles` / `loadSeasons` (`watch/load.ts`) keep each Worker instance's last copy and check one row, `settings.catalog_version`, per load instead of re-reading several hundred (they were half of all D1 rows read). Migration `0012_catalog_version` adds triggers on titles, seasons and episodes that give it a new random value whenever a column those queries read actually changes (sync bookkeeping and identical rewrites don't count), so no write path needs to remember. The triggers use a plain UPDATE: an outer upsert overrides a trigger's OR REPLACE. No row means no caching; tests re-create it in `apply-migrations.ts`. Cached records are frozen and shared, so never modify one; each call gets its own array.

**Auth**

- Changed after Phase 1: username + password instead of email magic links. No email is sent anywhere; the "Auth flow" section above is superseded by this.
- Invite links (`/join?token=…`, 7 days) and password-reset links (24 h) are rows in `invites` (`kind` = invite | reset), single use, token stored as SHA-256. Making a new link revokes the user's older live link of the same kind. Admins copy/share links themselves.
- `/join` is an SPA page that POSTs the token, so link scanners that prefetch URLs can't burn it.
- Usernames: lowercase, 3–24 chars `[a-z0-9_.-]`, unique. Passwords: 8–128 chars, PBKDF2-SHA256 via WebCrypto, 50k iterations (fits the Free plan CPU limit); the iteration count is stored per hash and lower counts are re-hashed on login.
- First admin: `/setup` with the `SETUP_CODE` secret claims the unclaimed admin placeholder (Ijaz), only while no admin has a username.
- Password change or reset deletes the user's other sessions. Login errors don't reveal whether a username exists.
- Sessions: 32 random bytes in `mt_session`, only the SHA-256 stored (`sessions.id`), 30-day sliding expiry. `SESSION_SECRET` isn't used.
- Rate limits (D1 fixed-window, keys hashed, per 15 min): login 10 per username / 30 per IP, setup 10 per IP, invite preview/accept 30 per IP.
- CSRF: Hono `csrf()` on `/api/*` plus `SameSite=Lax` cookies.
- Deploy config: `CUSTOM_DOMAIN` and `PRODUCTION_D1_ID` constants at the top of `cloudflare.config.ts`.

**Catalog & logging (Phase 2)**

- Watch rules live in `src/worker/watch/stats.ts` (pure, unit-tested in `test/stats.test.ts`); `load.ts` aggregates D1 rows into them; `service.ts` does the mutations. API in `src/worker/routes/catalog.ts`, mounted at the API root with `requireUser` on each route (a wildcard `use` there would catch every `/api` path).
- Endpoints: `GET /api/catalog`, `GET /api/titles/:slug`, `POST /api/watch` (log or rewatch), `POST /api/watch/remove` (uncheck), `PATCH|DELETE /api/watch/:id` (own logs only), `GET /api/users/:user` (username, or id for unclaimed placeholders).
- Shows are logged by season or episode only; title-level logs for shows are rejected. Upcoming titles and seasons with a future release date can't be logged. Watch dates may be at most UTC tomorrow (viewers ahead of UTC).
- Unchecking a season deletes the user's season-level logs **and** their logs of its episodes (otherwise an episode-complete season would stay checked). Unchecking an episode converts each season-level log into logs of the other episodes (same date/source/party), in one D1 batch.
- Season watch count = season-level logs + complete passes through the episodes (fewest logs on any episode). Season released = title released and (no season date or date ≤ today UTC).
- Seasons with no episode rows (imported without TMDB) can only be logged as a whole season and add 0 minutes to hours.
- Title and season logs write `watched` / `rewatched` activity rows; episode logs don't (too noisy).
- Catalog UI: view (grid/matrix) and order (release/timeline) persist in localStorage; filters live in the URL. In the matrix, your own column toggles movies/One-Shots/specials; show cells link to the title page.

**Opinions (Phase 3)**

- Pure rules in `src/worker/opinions/tiers.ts` (group averaging S=6…F=1, nearest tier with halves rounding up, spread = population std dev, min 2 placements; average stars), tested in `test/tiers.test.ts`. Mutations/loaders in `opinions/service.ts`; routes in `routes/opinions.ts`.
- Endpoints: `PUT /api/ratings` (upsert), `POST /api/ratings/remove`, `PUT /api/tiers` (replaces the whole list; order within a tier = array order), `GET /api/tiers/:user` (tray only for your own list), `GET /api/group-tiers` (not under `/tiers/` so it can't collide with a username).
- You can only rate or place things you've watched (titles that aren't shows, or seasons). Items already placed stay placed if their watches are later removed. Ratings persist after unwatching too.
- An empty review is stored as null and can't carry the spoiler flag. Activity: `rated` on a first rating, `reviewed` when review text first appears; payloads never include review text.
- Spoiler blur is client-side: the API sends review text plus `viewerWatched`; text is blurred when the viewer hasn't watched the target or `has_spoilers` is set, until tapped.
- Tier editor uses dnd-kit (core + sortable, multi-container) with mouse, touch (press-and-hold) and keyboard sensors, plus tap-to-place via a bottom sheet. Saves the whole list 500 ms after each change.

**Together (Phase 4)**

- Pure rules in `src/worker/together/rules.ts` (poll winner, reorder check, time windows), tested in `test/together.test.ts`; loaders and mutations in `together/service.ts`; routes in `routes/together.ts`. Migration `0002_together` adds `parties.poll_id`, `parties.completed_at`, a unique (list, target) index on `list_items` and a partial unique index giving each member one personal list.
- Endpoints: `GET /api/items` (everything listable, with who's seen it), `GET /api/home`, `GET /api/lists`, `POST /api/lists/items` (`list`: group | mine), `PATCH|DELETE /api/lists/items/:id`, `PUT /api/lists/:id/order` (the full id list; 409 if the list changed), `GET|POST /api/polls`, `POST|DELETE /api/polls/:id/vote`, `POST /api/polls/:id/close`, `DELETE /api/polls/:id`, `GET|POST /api/parties`, `PATCH /api/parties/:id`, `POST /api/parties/:id/{rsvp,cancel,complete}`.
- Lists, polls and parties take movies / One-Shots / specials or show seasons (not whole shows, not episodes). Upcoming titles can be queued, polled and partied, but a party can't be completed until its target is released. No duplicates on a list.
- Anyone edits the group queue; personal lists are created on first add and only their owner edits them. Each list item records who added it and an optional note (200 chars).
- Polls: 2–10 options, one vote per person (changeable, retractable), optional deadline up to 30 days. Due polls close lazily whenever polls are loaded or voted on, and in the daily cron. Winner = most votes, ties go to the option listed first (`tied` flag shown). No votes = no winner. The creator or an admin can close early or delete. `closes_at` becomes the actual close time.
- Parties: host (or any admin) edits, cancels or completes; the host is RSVP'd "going" on creation. Times can be up to a month back (to record one after the fact) and a year ahead. Wrap-up opens 3 hours before the start. Completion takes attendees (any member, placeholders included) and the party date in the host's time zone, then in one guarded batch logs `source='party'` watches, sets their RSVP to `attended`, posts `party_completed`, and marks the party completed, so it can't run twice.
- Activity rows: `poll_opened`, `poll_closed`, `party_scheduled`, `party_completed` (no per-attendee `watched` rows). Discord reminders wait for Phase 5.
- UI: `/lists` (queue), `/lists/polls`, `/lists/:user`, `/parties` (`?new=title:12&poll=3` prefills the form, `#party-<id>` anchors). Reorder by dragging the ⠿ handle (pointer + keyboard) or "Move to top/bottom" in the ⋯ sheet. Title pages have queue / my-list toggles and "Plan a party". (Navigation since redesigned: see "App layout and platforms".)

**Competition & social (Phase 5)**

- Badge definitions (key, name, description, emoji) live in `src/shared/badges.ts` so the SPA can show locked badges. Pure rules in `src/worker/social/rules.ts` (collections, streaks, `earnedBadges`, leaderboard periods, rating ranking), tested in `test/social.test.ts`; `social/service.ts` loads facts, awards badges and builds leaderboards and the feed; `social/discord.ts` formats and posts; routes in `routes/social.ts`. Migration `0003_social` adds `parties.reminded_at`.
- Collection badges name rows of the original list (`seed-list.ts` row numbers, joined through `import_rows.title_id`); a show row means its first season. Added beyond the starter set: Perfectly Balanced (half of all released units) and Whatever It Takes (all of them). Streaks are Monday-based UTC weeks with at least one dated watch (any kind, episodes too); a current streak survives until the end of the week after the last watch; streak badges use the longest streak.
- Badges are awarded once and never revoked. They're checked for the touched users after each successful watch, watch-date edit, rating and party completion (an app middleware reads `c.var.touched` and runs `afterMutation` in `waitUntil`), and for everyone in the daily cron. The very first run (no `badges_initialized` setting) awards silently with no activity rows, so imported history doesn't flood the feed or Discord.
- Endpoints: `GET /api/leaderboards?period=all|year|month&franchise=`, `GET /api/activity?before=&limit=&user=` (≤ 50 per page, newest first), admin `GET|PUT /api/admin/discord`, `POST /api/admin/discord/test`.
- Leaderboards: all time uses the watch rules (% complete, hours with first-watch hours). Year/month count only dated watches by UTC calendar: title/season watches and episode watches separately, minutes from every dated log. Franchise filter applies to watched and hours. Ratings boards need 2+ ratings: highest/lowest by average, most divisive by population std dev (in stars); ratings aren't time-filtered. Ties share a place; members with nothing yet show "–", not a medal.
- Activity payloads never hold review text. The feed resolves items, poll questions and winners at read time.
- Discord: webhook URL stored in `settings` (`discord_webhook_url`), validated against discord.com webhook URLs, never returned (the API shows only the webhook id). Event toggles in `discord_events` (default all), including `party_reminder`. Setting a new webhook moves the cursor (`discord_cursor`) to the latest activity, so history isn't posted. Flushes claim the cursor with a compare-and-set before posting (no double posts; a failed post is dropped, not retried), up to 50 events, 10 embeds per message, `allowed_mentions: none`, user text Markdown-escaped. Reviews post stars only. Network errors are caught (test message → 502).
- Cron: daily `17 9 * * *` (cleanup + badges for all) and `*/15 * * * *`; every run closes due polls, sends party reminders (planned parties starting within 75 minutes, once, via `reminded_at`) and flushes Discord.
- UI: `/leaderboards` (tabs and filters in the URL), `/activity` (Load more), feed on Home and on profiles, profile badge grid (locked badges faded) and streak, Admin → Discord. (Navigation since redesigned: see "App layout and platforms".)

**Data & polish (Phase 6)**

- Migration `0004_catalog_sync` adds `titles.synced_at` / `titles.sync_error` and `tmdb_matches` (auto-match candidates for titles left unlinked). Pure parsing/merge rules in `src/worker/catalog/rules.ts` (tested in `test/catalog.test.ts`); `catalog/sync.ts` (sync + released flip), `catalog/match.ts` (auto-match, link/unlink, admin list); routes in `routes/catalog-admin.ts` under `/api/admin/catalog`.
- Sync: one TMDB call per movie (`append_to_response=watch/providers`), two per show (details + providers, then up to 20 `season/N` appends). Writes are one D1 batch: seasons upsert on (title_id, number), episodes on (season_id, number), so ids and watch logs survive. Sync never blanks stored data (TMDB nulls keep the old value) and never deletes seasons or episodes. Status follows the release date, except a released title that someone has logged never goes back to upcoming.
- Cron: every run (daily and every 15 min) flips due upcoming titles to released (`released` activity with no user; Discord "🎬 … is out now"), then syncs up to 6 titles: never-synced first, then any not synced in 20 h. 404s and other errors mark the title (`sync_error`, retried after 20 h); a 429 or network failure stops the batch without marking anything. Admin "Sync now" runs batches of 4; "Refresh everything" marks all as due first.
- Auto-match reuses the importer's matcher (`decide`): confident movie/show matches link; everything else stores candidates for review. Linking checks kind ↔ TMDB type and that no other title has that TMDB id, then syncs right away. Unlinking keeps the data and drops cached providers. Adding a title creates it (release and timeline order = last + 1), links and syncs it; a link conflict deletes it again (409). `PATCH /api/admin/catalog/:id` edits name, franchise, status, release date and both orders.
- Providers (`provider_cache`, region US): stream (flatrate), free (free + ads), rent, buy, by TMDB display priority. The title page shows "Where to watch" with the JustWatch credit and TMDB's link; the Account page has the TMDB attribution.
- `TMDB_API_BASE` is a dev-only secret (empty text in production) so local E2E can point at a fake TMDB; `.dev.vars` can't override text bindings. Call `fetch` through a wrapper (`(i, init) => fetch(i, init)`): calling it as a method of another object throws "Illegal invocation" in workerd.
- `src/shared/schemas.ts` holds the zod request schemas (Worker only); `api.ts` holds types and constants. Keep zod out of anything the SPA imports at runtime, or the whole of zod lands in the bundle. Tier lists, lists and admin pages are lazy routes (dnd-kit is its own chunk); `ListTabs` lives in `components/` so Polls doesn't pull in Lists.
- PWA: `public/manifest.webmanifest`, icons, and `public/sw.js` (registered in production builds only): navigations network-first with the cached shell as offline fallback, `/assets/` and TMDB images cache-first (images capped at 400), other same-origin files stale-while-revalidate, `/api/` never cached. Bump `VERSION` in `sw.js` to drop old caches. Home shows a dismissible "Get the app" card (install prompt on Android/desktop Chrome, Share → Add to Home Screen steps on iOS); Account always shows it. An offline banner sits under the header.
- Accessibility (axe-clean on every page, WCAG 2.1 AA): `hero` (#d02c30) is the button/background red; use `hero-light` for red text on dark. Faded "not seen"/locked states fade the emoji only, never the text. A skip link, focus moves to `<main>` on route changes, tab titles follow each page's `h1`, `Sheet` traps focus and restores it to the opener, and `prefers-reduced-motion` turns off animations.

**Live quiz (added after Phase 6)**

- Live 1v1, 2v2… (two teams, Red and Blue, which must be even to start) or free-for-all trivia, 2–10 players. One Durable Object per game (`QuizRoom` in `src/worker/quiz/room.ts`, SQLite-backed so it runs on the Free plan, declared in `cloudflare.config.ts` `exports`, re-exported from `src/worker/index.ts`), addressed by the 5-letter game code. Players connect over WebSockets with the Hibernation API; alarms drive the clock. Room state is one `room` key in DO storage.
- D1 keeps the record: migration `0005_quiz` adds `quiz_games` (code, settings, sources, status lobby | playing | finished | abandoned, team scores, winning team), `quiz_players` (team, score, correct, place), `quiz_questions` (admin-written) and `titles.cast` (top 12 billed cast from TMDB credits, JSON). `cast` is an SQL keyword: always quote it as `"cast"`.
- Flow: `POST /api/quiz/games` creates the D1 row and inits the room → everyone opens `/quiz/:code`, which connects to `GET /api/quiz/games/:code/ws` (session checked, same-origin `Origin` required; the Worker passes the member to the room in the `X-Quiz-Member` header, URI-encoded JSON because header values must be ASCII). Lobby: join a team (new players go to the smaller one), the host starts or shuffles teams. Game: 3 s countdown, each question open for 10/15/20 s, 5 s reveal, 5/10/15 questions. Points = 500 for a right answer + up to 500 for speed. The reveal comes early once every connected player has answered; answers up to 500 ms past the deadline still count.
- Disconnects: a player who drops out of the lobby is removed after 15 s (the host passes to the next player); an empty lobby is abandoned after 10 minutes, an idle one after 2 hours. Mid-game, players keep their place and rejoin with their score. Spectators (late joiners, full games) watch. Messages are zod-validated (`quizClientMessageSchema`), 1 KB max.
- Finish: one D1 batch writes the results and a `quiz_finished` activity row (user = top scorer, payload `quiz`, no user text), then `afterMutation` runs badges for every player and flushes Discord. The room deletes itself an hour later; finished games are read from D1 (`GET /api/quiz/games/:code`). Rematch makes a new game with the same settings; the host is taken there, others get a link.
- Questions (`quiz/generate.ts`, pure, tested in `test/quiz.test.ts`), four sources the host picks from: **Movies & shows** (release years, which came first/last, runtimes, posters, episode counts, who plays whom, from catalog + cast data), **The crew** (who's watched most, hours, who hasn't seen X, ratings; a question only appears when its answer is clear-cut), **Marvel lore** (240 hand-written questions in `quiz/lore.ts`, fact-checked), **Admin questions** (Admin → Quiz, 2–4 choices, off by default in the new-game form). Sources take turns; one that runs dry hands its turn to the others. Questions from the last 20 finished games are avoided when possible. Every question has 4 choices (2–4 for admin ones), shuffled.
- Rewards: Quiz leaderboard tab (wins, then win rate, then points; period filter applies, franchise doesn't). A team win = on the winning team; a free-for-all win = 1st place with points. Badges Worthy 🔨 (first win), Quizmaster 🧠 (10 wins), Perfect Recall 🎯 (every question right in a game of 5+). Discord event `quiz_finished` ("Quiz results").
- Endpoints: `GET /api/quiz` (members, open/live games, 10 recent results, which sources have enough data), `POST /api/quiz/games`, `GET /api/quiz/games/:code`, `GET /api/quiz/games/:code/ws`, admin `GET|POST /api/admin/quiz/questions`, `PATCH|DELETE /api/admin/quiz/questions/:id`.
- Tests drive real WebSockets through `app.request` (`res.webSocket`) and fire alarms with `runDurableObjectAlarm`.

**Onboarding and UI pass (added after the quiz)**

- Migration `0006_onboarding` adds `users.caught_up_at` and `users.checklist_hidden_at`. Rules and mutations in `src/worker/onboarding/service.ts`, routes in `routes/onboarding.ts` (mounted before the catalog routes), tested in `test/onboarding.test.ts`.
- Joining with an invite goes to `/welcome` (resets go to `/`). The invite preview says how many watches a placeholder carries over (`carriedOver`, non-episode logs). The tour: confirm name and emoji → catch up → where everything lives.
- Catch up (`POST /api/watch/catch-up`, up to 300 targets, titles that aren't shows or seasons, released only): logs every pick not already seen with no date and `source='manual'`, in one batch, plus one `caught_up` activity row (payload `count` and the first 6 target keys) instead of one `watched` row each. The picker lists later seasons of shows you've started first. The tier tray links to it.
- Get started checklist (`GET|PUT /api/onboarding`, also in `/api/home`): catch up, rate 3 (`RATE_GOAL`), start a tier list, add to a list, play a quiz. Each step is derived from data; the checklist hides itself when all are done or when hidden.
- `PATCH /api/me` edits your display name (1–40) and emoji (one emoji sequence, validated in `profileSchema`). Emojis are unique per member (409 names who has it), since they tell people apart in the matrix. Editable on Account and in the welcome tour.
- `/api/home` also returns `unseen` (released things the viewer hasn't seen) and `upcoming` (next unreleased non-show title). Home's **Up next** sorts `unseen` by the stored catalog order (`mt.order`, shared via `src/client/stored.ts`); "Not now" skips locally. `TierItem` gained `chronoOrder` and `year`.
- UI conventions now: section headings are sentence case (`text-base font-semibold`), no all-caps grey labels. Catalog filters live in a sheet behind a Filters button, active ones show as removable chips (URL changes chain through a ref so quick changes don't overwrite each other). Title pages put watch actions under the poster with the date folded into "New watches are logged … Change"; ratings come next, then lists, then where to watch. Poster links next to a text link are `aria-hidden` with `tabIndex={-1}`.
- Discord event `caught_up` ("Caught up on several at once"). `sw.js` VERSION is bumped with each UI release.

**Year in review (added after onboarding)**

- What counts toward a year: a watch dated in it, or an undated watch logged by hand during it (`created_at`, UTC). Imported history and catch-ups (`source` `import` / `catch_up`) belong to no year. Migration `0007_catch_up_source` adds no columns; it relabels earlier catch-up logs (matched to their `caught_up` activity row by user and timestamp). Catch-ups now write `source='catch_up'`, which also keeps them out of a profile's recent watches; the title page labels them "caught up".
- First watch vs rewatch: logs of the same target ordered undated history first, then by day, then id. Ratings, badges, quiz games and parties count by when they happened (`updated_at`, `earned_at`, `finished_at`, `completed_at`).
- Pure rules in `src/worker/review/rules.ts` (year watches, rating summary, twin = highest Jaccard overlap of watched units with mean star gap on co-rated items, "only you", "missing" = seen by ≥2 and ≥60% of the others, hot take = ≥1.5 stars from the average of ≥2 others, superlatives with ties), tested in `test/review.test.ts`. `review/service.ts` loads everyone at once; routes in `routes/review.ts`.
- Endpoints: `GET /api/review/:year` (crew) and `GET /api/review/:year/:user` (member, username or placeholder id). Years from 1990 to the current UTC year; anything else is 404. `years` lists years with data plus the current one.
- UI: `pages/Review.tsx` (lazy). The story route sits outside `Layout` (full screen, like `/welcome`): halftone tones red/gold/blue/ink, gold caption boxes, a page that has nothing to show is skipped. Tap the left third to go back and anywhere else to go on; arrow keys and Back/Next buttons work too; each page's `h1` takes focus. The last page draws a 1080×1350 PNG on a canvas (`review/shareCard.ts`, text and emoji only, since cross-origin posters would taint the canvas) and shares it with the Web Share API, or downloads it.
- Entry points: `components/ReviewBanner.tsx` on every profile (always) and on Home during December and January; in January it shows the previous year.

**What should we watch? (added after year in review)**

- Pure ranking in `src/worker/together/pick.ts` (tested in `test/pick.test.ts`), loaded by `together/pick-load.ts`; `surprise()` (weighted draw from the top 5) is in `src/shared/pick.ts` so the page uses it too. `GET /api/pick?with=1,2&mode=fresh|rewatch&kind=movies|seasons|any&franchise=&max=` (query validated by `pickQuerySchema` via `parseQuery`), up to 24 results. Released only; things with an unknown length pass a length filter.
- New to us: at least one of them hasn't seen it. Score = 3 × share of them seeing it fresh + (crew average shrunk toward the overall average with 2 prior ratings, minus that average) / 2 + 0.6 on the group queue + 0.4 per present member's own list (max 2) + 0.5 for the next season of a show they're all on − 2 × share who'd be lost (haven't seen the season before). Rewatch: all of them have seen it; ranked by their own ratings (shrunk crew average if none), plus small nudges.
- UI `pages/Pick.tsx` (lazy): who's watching, mode, kind, franchise and "Under 2½ hours" all live in the URL. Each pick lists its reasons; "Surprise me" slows down over 14 flips (instant with reduced motion). The top 3 are ticked for "Poll the crew" (2–10), which creates a poll titled "What should we watch?". Linked from Home's With the crew, the queue heading, and a Pick tab in `ListTabs`.
- `group`, `pick` and `polls` are reserved usernames (`RESERVED_USERNAMES` in `schemas.ts`), since they're pages under `/lists/` and `/tiers/`.
- `ListTabs` is `relative`: its `sr-only` labels are absolutely positioned and would otherwise stretch the page past a phone's width.

**Chat (added after the picker)**

- Three kinds of thread, named by a key in `chat_messages.thread`: `crew` (everyone), `title:<id>` / `season:<id>` (the discussion on a movie, One-Shot, special or season; not whole shows, not episodes) and `dm:<low id>:<high id>`. Pages ask by ref (`crew`, `title:12`, `season:5`, `dm:<other member id>`); `chat/rules.ts` maps refs ↔ keys (tested in `test/chat.test.ts`). Migration `0008_chat` adds `chat_messages` (body ≤ 1000, `spoiler`, an optional title/season card, `edited_at`, `deleted_at`), `chat_reactions` (PK message, user, emoji; six emoji in `CHAT_REACTIONS`) and `chat_reads` (per user and thread: `last_read_id`).
- Rules: DMs only with members who've joined (placeholders can't sign in), never with yourself; anyone outside a DM gets 404 for it and its messages. Edit your own messages; delete your own, or as an admin anything outside DMs. Deleting keeps the row with the body, card and reactions cleared. Spoiler flags apply in the crew room and DMs; title threads ignore the flag and blur instead for viewers who haven't watched (client-side, like reviews). Sending is limited to 30 messages a minute per member (`LIMITS.chatPerUser`).
- Unread: messages after your `last_read_id` that aren't yours or deleted. The crew room and DMs always count; a title thread counts only once followed: posting in it, or Follow (`PUT|DELETE /api/chat/threads/:ref/follow`). Reading a title thread moves an existing marker but never creates one, so reading doesn't follow. Markers only move forward and never past the newest message.
- Live delivery: one `ChatHub` Durable Object for the whole app (`chat/hub.ts`, SQLite-backed, no stored state, declared in `cloudflare.config.ts` `exports`). Each browser holds one WebSocket (`GET /api/chat/ws`, same-origin `Origin`, member id passed in `X-Chat-Member`), tagged `u:<id>`. After each write the route calls `broadcast(event, audience)` in `waitUntil` (DMs to the two members, everything else to all); a failed push never fails the request. Events: `message`, `update` (edit, delete, reaction) and `read` (to yourself, so other tabs clear their badges). D1 stays the record: clients refetch after a reconnect.
- Endpoints: `GET /api/chat` (inbox: crew, DMs, up to 30 title threads by latest message, unread counts, previews hidden for spoilers and unwatched threads), `GET /api/chat/threads/:ref?before=` (50 per page, oldest first), `POST /api/chat/threads/:ref/messages`, `POST /api/chat/threads/:ref/read`, `PATCH|DELETE /api/chat/messages/:id`, `POST /api/chat/messages/:id/reactions` (`{ emoji, on }`).
- Client: `chat/live.tsx` (`ChatProvider` in `Layout`: the socket with ping, backoff and reconnect-on-visible, plus the shared inbox that the Chat tab's badge and the chat tabs read), `chat/Thread.tsx` (messages grouped by author within 5 minutes, day dividers, plain text with http(s) links, ⋯ sheet for reactions/edit/delete, composer where Enter sends with a keyboard and inserts a new line on touch), `pages/Chat.tsx` (lazy) and `chat/Discussion.tsx`, lazy-loaded on title pages (shows pick a season). Chat pages fill the screen between the app bars (`--bar-top` / `--bar-bottom`) so only the messages scroll. No activity rows and no Discord posts for chat.

**Friend groups and friends (added after chat)**

- Migration `0009_groups` adds `groups` (name, emoji, created_by), `group_members` (role admin | member, PK group+user), `group_requests` (a group admin asked a friend to join) and `friendships` (one row per pair, `user_low` < `user_high`, `requested_by`, pending | accepted), plus `group_id` on `invites`, `lists` (one group list per group: partial unique index), `polls`, `parties`, `activity` and `quiz_games`, all `ON DELETE cascade` (Drizzle drops that from ADD COLUMN, so the SQL is edited by hand). The data part makes the existing crew group 1 "The Crew" 🍿 with everyone in it (site roles become group roles), moves the queue, polls, parties, quiz games, invites and group activity into it, renames chat threads (`crew` → `crew:1`, `title:12` → `title:1:12`) and suffixes the Discord settings keys with `:1`. Tests re-create group 1 in `test/apply-migrations.ts`, since only the seed migration reruns before each test.
- Everything shared lives in a group: queue, polls, parties, leaderboards, the feed, group tier list, quiz lobby and question data, the picker, crew room and title/season discussions, year in review (crew page), the catalog matrix and a title page's "who's seen it", ratings and reviews. Watches, ratings, personal tier lists and personal lists stay with the person.
- The SPA sends the active group in an `X-Group` header (`api.ts`, localStorage `mt.group`). Middleware `loadGroup` (`groups/scope.ts`) sets `c.var.groups` (by join date) and `c.var.group` (the header's group if you're in it, else your first, else null). `activeGroup(c)` gives 409 "You're not in a group yet…" for group-only endpoints; `groupAudience(c)` falls back to just you. Switching remounts the page outlet (`key={group.id}`), so every page reloads for the new group.
- Audiences (`Audience` = `{group}` | `{circle}` | `{ids}` | `{everyone}`, SQL via `audienceSql`): your **circle** is you, everyone in any of your groups and your accepted friends. Profiles, tier lists, personal lists (`/api/lists?user=`), a member's feed and year in review, and DMs are circle-only; strangers get 404. A stranger can only be found by exact username (`GET /api/friends/find`, rate limited 30 per 15 min; requests 20 an hour).
- Objects by id (polls, parties, lists, quiz games, chat threads) 404 unless they're in one of your groups. `canManage` = site admin, the owner, or an admin of the object's group. Party attendees must be in the party's group.
- Activity: group events (joined, poll_opened/closed, party_scheduled/completed, quiz_finished) carry `group_id`; personal ones (watched, rewatched, rated, reviewed, badge, caught_up) have none and show in every group the person is in, in their profile feed and in friends' feeds; `released` has no user and shows everywhere. `loadActivity` takes a `FeedScope`: `{group}`, `{user, viewerGroups}` (their personal events plus group events of groups you share) or `{friendsOf}` (`/api/activity?scope=friends`).
- Chat thread keys: `crew:<g>`, `title:<g>:<id>`, `season:<g>:<id>`, `dm:<low>:<high>`. Pages still ask by `crew`, `title:12`, `season:5`, `dm:<id>`, resolved within the active group. The inbox shows the active group's room and discussions plus all DMs; `groups` gives each group's unread count (the switcher's dot), and the Chat tab badge counts DMs plus every group. Group admins (and site admins) can delete messages in their group's room and discussions, never DMs.
- Discord is per group: settings keys `discord_webhook_url:<g>`, `discord_events:<g>`, `discord_cursor:<g>` (`site_url` and `badges_initialized` stay global). Each flush posts each group's feed to its own webhook; party reminders go to the party's group. Managed on the group page by its admins (`/api/groups/:id/discord`); Admin → Discord is gone.
- Groups (`groups/service.ts`, routes in `routes/groups.ts`): anyone can start one (they become its admin) and be in up to 10 (`GROUP_LIMIT`); a group holds up to 30 (`GROUP_SIZE_MAX`); names up to 40. Group admins rename, delete, promote/demote, remove members (removing another admin takes a site admin or a demotion first), make invite links (`POST /api/groups/:id/invites`, 7 days, single use; Admin → Members invites for new people join the admin's active group) and ask friends to join (`group_requests`; the friend accepts or declines on `/groups`). A group always keeps an admin: the last one can't step down or leave while others remain; the last member out deletes it. Deleting removes its lists, polls, parties, quiz games, activity, invites, chat (messages, reactions, read markers) and Discord settings; watches logged at its parties stay.
- Invite links: new people sign up through them and land in the link's group (`joined` activity there; display name defaults to the username). Someone already signed in uses `POST /api/auth/invite/join` to join the group (the Join page shows "Join <group>?"). The preview includes `group`.
- Emoji uniqueness only applies among people who share a group with you. `friends` is a reserved username.
- UI: `components/groups.tsx` has the header `GroupSwitcher` (emoji, plus the name from `sm`; its sheet is portalled to `body` because the header's backdrop blur traps fixed children) and `NoGroup`, shown in place of group-only pages (`needsGroup`) and at the top of Home for someone in no group. `pages/Groups.tsx` (lazy: `/groups`, `/groups/:id`) and `pages/Friends.tsx` (lazy: `/friends`); `components/DiscordSettings.tsx` is the per-group Discord panel. Profiles show Add friend / Accept / Friends (`Profile.relation`). On phones the brand shortens to "Marvel" under 400 px.

**Push notifications (added after groups)**

- Web Push with no library: `push/webpush.ts` does VAPID (ES256 JWT, `aud` = the push service's origin, `sub` = the `site_url` setting) and aes128gcm encryption (RFC 8291) with WebCrypto. Checked against `http_ece` and a JWT verifier once; `test/push.test.ts` decrypts every message the way a browser would. workers-types calls the ECDH peer key `$public`; the runtime wants `public` (`ecdhWith`).
- The key is the `VAPID_KEY` secret: a P-256 private JWK, made by `npm run --silent vapid | cf workers secrets update VAPID_KEY`. Without it push is off (`GET /api/push` says `enabled: false`, the outbox is emptied). Replacing it orphans every device.
- Migration `0010_push` adds `push_subscriptions` (one row per browser: endpoint unique, p256dh, auth, a label guessed from the user agent, `last_ok_at`; 10 per member, newest kept; an endpoint that signs in as someone else moves to them), `push_outbox` (one row per member and message: payload JSON, `expires_at`, `claimed_at`) and `users.push_prefs` (JSON; null = `PUSH_DEFAULTS`).
- Kinds (`PUSH_KINDS` in `api.ts`): dms, threads, crew (off by default), parties, polls, quiz, releases, friends. `notify(d1, kind, userIds, notice, { ttl, urgency, topic })` (`push/service.ts`) only queues, for recipients with a device and that kind on, in one INSERT…SELECT; it never throws. The actor is left out by the caller.
- Where they come from: group events already in the feed (party_scheduled, poll_opened, poll_closed, released) via a global cursor `push_cursor` claimed with compare-and-set like Discord (`collectFeed`; the first run starts at the latest event). Straight from routes (`push/events.ts`): DMs (text, or "Sent a spoiler"), the group room, followed title/season discussions (never the text: it could spoil), quiz lobbies (`ttl` 10 min), friend requests (only when a new request row is made) and accepts, group requests. Party reminders: `sendPartyReminders` claims each party once (`reminded_at`, with or without Discord) and `notifyReminders` tells the host and RSVPs going/maybe.
- Sending: `flushPush` claims outbox rows (stale claims after 2 min), fans out to each device, and sends up to a budget of fetches (20 after a request, 25 in the cron; the Free plan allows 50 subrequests), handing the rest back for next time. One VAPID token per push service per flush. 2xx updates `last_ok_at`, 404/410 deletes the device, anything else is dropped (logged by status only). Expired rows are deleted. It runs in `afterMutation` (`sendPush`: collect, then flush) and at the end of every cron run. `POST /api/push/test` (10 per 15 min) sends to your own devices straight away.
- Endpoints: `GET /api/push` (enabled, public key, prefs, devices incl. endpoints), `POST /api/push/subscriptions` (only https endpoints on FCM, Mozilla, Apple or Windows push hosts; records `site_url`), `POST /api/push/subscriptions/remove` (by endpoint: this device), `DELETE /api/push/subscriptions/:id` (own only), `PUT /api/push/prefs` (partial), `POST /api/push/test`.
- What a device gets (`PushMessage`): kind, title, body, url, tag, optional `when`. `public/sw.js` replaces `{when}` in the body with the time in the device's own zone ("today at 8:00 PM", "Sat at …"), always shows a notification (Safari drops subscriptions that push silently), uses the tag (renotify on), icon and a monochrome `badge-96.png`, and on tap focuses an open window and navigates, or opens one. `pushsubscriptionchange` re-sends the new subscription. Links carry `?g=<group>`; `Layout` switches to that group if you're in it and drops the parameter.
- Client: `src/client/push.ts` (support: needs the production service worker, and on iOS the installed app; `turnOn` asks permission from a tap and subscribes, replacing a subscription made with another key; `turnOff`; a once-a-day re-send of the current subscription; signing out forgets the device first, with a 3 s cap). `components/Notifications.tsx`: the Account section (state line, Turn on / Send a test / Turn off, kind checkboxes for all devices, other devices with Remove) and Home's dismissible "Get notified" card (only when the permission is still undecided).
- Browser checks need full Chromium (`chromium.launch({ channel: "chromium" })`): the headless shell always reports notifications as denied. Push can't subscribe headless; stub `PushManager` and deliver to the worker with CDP `ServiceWorker.deliverPushMessage`. `vp preview` serves the production build (its local D1 is a different file from `cf dev`'s).

**App layout and platforms (redesign after push notifications)**

- Five sections, the same on every device: **Home** (`/`), **Browse** (`/catalog`, title pages), **Crew** (`/crew` hub; queue, polls, picker, parties, quiz, leaderboards, group tier list, activity, crew year, one group's page, other people's profiles and lists), **Chat** (`/chat…`), **You** (`/me` hub; your profile, tier list, watchlist, year, friends, the groups list, account, admin). `src/shared/nav.ts` maps a path to its section (`sectionFor`) and to where its back button goes without history (`parentFor`); tested in `test/nav.test.ts`. A new page needs a line there.
- Phones and tablets (below `lg`, 1024 px): a sticky top bar (`.top-bar`: brand on section roots, a back button elsewhere, the page's `h1` once it scrolls under the bar, the group switcher) and a fixed five-tab bar (`.tab-bar`; Chat shows unread, You shows your emoji). The back button goes back in history if this visit has any (React Router's `history.state.idx`), otherwise to `parentFor`. Tapping the tab you're on at its root scrolls to the top. From `lg`: a fixed sidebar (`w-64`) with every section and its pages, the group switcher, and no top or tab bar.
- Platform detection: `src/shared/platform.ts` (`detectPlatform`, pure, tested in `test/platform.test.ts`) reads the user agent plus `maxTouchPoints` (iPads asking for desktop sites report a Mac) and `navigator.userAgentData`. `src/client/platform.ts` runs it once before the first render and sets `data-shell` (ios | android | desktop), `data-os`, `data-device`, `data-browser`, `data-touch` and `data-standalone` (installed; updated if that changes) on `<html>`. Tailwind variants `ios:`, `android:`, `desktop:`, `touch:`, `standalone:` (in `styles.css`). Layout follows width; styling follows the platform. `isIos`, `isStandalone` and `haptic` live there now (`pwa.ts` and `push.ts` import them).
- iOS: 44 pt top bar, 49 pt tab bar with 10 pt labels and a translucent blur, chevron + label back button, centred collapsed title, 20 px sheet corners with a grab handle, form fields at least 16 px (iOS zooms into smaller ones on tap). Android: 64 dp app bar, 80 dp navigation bar with the selected icon in a pill, arrow back button with the title beside it, underlined tabs, 28 dp sheet corners, a 12 ms vibration (`haptic()`) when a watch, catch-up or rating saves. Desktop: sidebar, and "/" opens Browse with the search box focused (`#catalog-search`, or `{ focusSearch }` in the navigation state).
- Bar sizes are CSS variables, `--bar-top` and `--bar-bottom` (safe areas included; 0 from `lg`). Use them for anything that fills the screen (chat) or is pinned above the tab bar (the picker's poll bar, catch-up's save bar). On touch devices the tab bar hides while a text field has focus (CSS `:has`), and `--bar-bottom` drops to the safe area with it; the viewport has `interactive-widget=resizes-content` so Android shrinks the page for the keyboard.
- Installed touch apps get pull-to-refresh (browsers don't offer one in standalone mode, iOS never): pull 72 px from the top to remount the page (the outlet's key), except on chat, a quiz game and the tier editor. Links with a hash (`/account#notifications`) wait for the element and scroll to it. The root route has a `hydrateFallbackElement` so a lazy page shows a spinner, not a blank screen, on first load.
- Shared pieces in `components/ui.tsx`: `SectionTitle`, `RowGroup` / `LinkRow` / `RowIcon` / `rowClass` (grouped rows like a settings list), `tabsClass` / `tabClass` (page tabs: a segmented control, Material tabs on Android). Chrome icons are line SVGs in `components/icons.tsx`; content keeps its emoji. Page tabs: the queue, polls and picker share `ListTabs` (personal lists aren't tabs any more: reach them from You or a profile); tier lists are "My tier list | Group average" with a row of everyone else's lists under the tabs (group members who've joined; friends' from their profiles). Sheet titles and in-card headings are sentence case; Bebas is for page titles and big numbers.

**Online status and pop-ups (added after the redesign)**

- Migration `0011_presence` adds `users.last_seen_at` and `users.presence_hidden`. Rules in `presence/service.ts` (`presenceMessages` pure, tested in `test/presence.test.ts`), routes in `routes/presence.ts`: `GET /api/presence` (your circle, minus placeholders and anyone hiding: id, name, emoji, online, `lastSeenAt`) and `PUT /api/presence` `{ hidden }`.
- The `ChatHub` Durable Object (now "the live hub") tracks it. Each socket carries an attachment `{ id, here, since }`; the page sends `here` / `away` on open and on every visibility change, and a member is online while any of their sockets is `here`. Leaving starts a 45 s grace period (`away:<id>` in DO storage, `AWAY_GRACE_MS`) so app switching doesn't flicker; the alarm then shows them offline and writes `last_seen_at`. The alarm also closes sockets with no ping for 80 s (`getWebSocketAutoResponseTimestamp`) and runs every minute while anyone is here. `settle(now)` is the alarm's work, callable from tests with a later clock.
- Status only goes to your circle, never to people who hide their own (hiding is reciprocal), and comes with `announce: true` (the "is online" pop-up) every time someone opens the app (comes online after the grace period; flicking away and back within 45 s doesn't count) to viewers who want that kind. Hiding or showing calls `statusChanged`, which sends `{ online: false, at: null }` (hidden) or their current state.
- Pop-ups: `notify()` now does both. It finds the recipients who want that kind (`push_prefs`, no device needed), sends `{ type: "notice", notice }` over the hub, then queues pushes for those with a device. Kinds are `NOTICE_KINDS` = `PUSH_KINDS` + pop-up-only `online` and `badges` (`TOAST_ONLY_KINDS`, never pushed; same prefs JSON and endpoint). Loops (the feed, party reminders, badges) collect pop-ups in a `LiveBatch` and send them in one `deliver` call. Badges awarded after a change pop up for the earner (`noticeBadges`); the cron's silent first run doesn't. Releases now pop up for everyone signed up, not only people with a device.
- DM notices link to `/chat/messages/<username>`. The service worker skips the system notification while a focused window is open on Chromium (the pop-up shows instead); Safari and Firefox always show one, since they penalise silent pushes.
- Client: `chat/live.tsx` sends `here`/`away` and passes `notice` and `presence` events to subscribers (only message/update/read refetch the inbox). `presence.tsx`: `PresenceProvider` (snapshot refetched on each reconnect, or when an unknown person comes online), `usePerson`, `Avatar` (emoji with a green dot), `OnlineDot`, `StatusLine` ("Online" / "Active 5m ago", `lastSeenText` in `shared/when.ts`), `PresenceSettings` (Account → Online status). `components/Toasts.tsx`: small one-line banners that slide in from the left edge (`.banner-in` / `.banner-out` in `styles.css`), under the top bar on phones and beside the sidebar from `lg`; up to 3, 5 s each (paused on hover/focus), tap to open, ✕ or swipe left to dismiss, one polite live region; skipped when the page is hidden or you're already on the notice's page. Dots on Crew people (online first, "N online"), Friends, a group's members, DM inbox and header, profiles. Account's notification choices show even when push isn't set up.
- The chat composer's Send and spoiler buttons keep the focus in the message box (`keepTyping`, preventDefault on pointerdown): otherwise the tab bar, hidden while typing, came back mid-tap and the tap missed.

**Pranks (added after online status)**

- The **site owner** is the person who set the site up: `settings.site_owner`, written by `/setup` (`claimFirstAdmin`) and filled in for existing sites by migration `0013_site_owner` (the first admin to claim). `Me.owner` is `true` only for them (session and `getMe` read it). Being an admin isn't enough: other admins get 404 from the prank endpoints and never see the page.
- `/pranks` (`pages/Pranks.tsx`, lazy; linked from You and the sidebar for the owner only): pick people (you first, to try one on yourself on every device you have open, with "Just me"; then everyone who's joined; on screen, then in the background, then the rest, refreshed every 15 s; anyone hiding their status shows "Status hidden" and the result never says whether they were in), then send. Endpoints `GET /api/pranks` and `POST /api/pranks` `{ to, prank }` (`prankSendSchema`, `routes/pranks.ts`). Pranks go out over the live hub as `{ type: "prank", prank }` and are never stored, pushed or put in the feed. The hub's `connected` / `reach` report who has a socket right now, on screen or in the background (no grace period, unlike presence), so the result (`PrankResult`: delivered, waiting, offline, unknown) is what actually got there.
- Kinds (`shared/pranks.ts`): `ad` (one of `AD_PRESETS`, a random one each time, or your own words; once or every 30/60 s for 2–30 minutes), `toast` (your own pop-up through `Toasts`; links only to pages in the app), `snap` (the app crumbles to dust and comes back, about 6 s, with "Mr. Stark… I don't feel so good."), `flip` (upside down for 10/30/60 s), `paywall` (a fake upgrade screen; "Unlock Endgame" plays a sad trombone made with WebAudio and says "Gotcha… nothing was charged"), `stop` (ends repeating ads and a flip, closes any ad or paywall).
- Receiving end: `components/Pranks.tsx` (`PrankLayer` in `Layout`, portalled to `body`). The ad's ✕ jumps to another corner on the first pointer press (a ref swallows that click); the keyboard and Escape always close it. Prank dialogs share one stack: only the top one answers Escape and Tab, and focus goes back to where it was before the first opened (also when one ad replaces another). Repeating ads only show while the page is visible; a snap, flip or prank pop-up that arrives in the background waits until the page is shown. Reloading ends everything.
- The snap (`components/snap.ts`) uses the Web Animations API, not CSS, so the global reduced-motion rule can't cut it to nothing: visible text, pictures and controls fade and blur in a random wave, then the panels they sit on, while specks in their colours and light ash drift right in a fixed overlay; the whole `#root` fades out after, everything is put back while it's hidden, and it fades back in. Pieces and specks are capped for phones. With reduced motion it's a plain fade out and in. Stop or a second snap undoes it at once.
- Flip: a transformed `<html>` holds fixed elements like an ordinary box, so `html.prank-flip` makes the page exactly one screen tall and lets `body` scroll; the scroll position moves to the body and back. Window scroll listeners don't fire while flipped.

**Import**

- `src/worker/import/seed-list.ts` is the source of truth for the original list (names cleaned up, e.g. "Blade II", "VisionQuest", "Shang-Chi and the Legend of the Ten Rings"; release years, franchise, TMDB search overrides, MCU phase where certain).
- Matcher auto-accepts only confident, unambiguous movies/shows; One-Shots, specials, 2025+ and upcoming titles always go to review. Matching and committing run in small batches (8 / 4 rows per request) to stay under subrequest limits; the UI loops.
- Without a TMDB key, "Import without TMDB" imports every row from the list alone (shows get an empty Season 1).

**Testing**

- Tests call the Hono app directly (`app.request(..., env)`) in the Workers runtime. Storage is not isolated per test in this plugin version, so `test/apply-migrations.ts` wipes and re-seeds D1 before each test.
