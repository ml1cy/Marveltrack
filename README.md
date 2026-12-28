# Marvel Tracker

A private web app where a group of friends track which Marvel movies, shows, One-Shots and specials they've watched, rate them, rank them, and plan group watches. See [CLAUDE.md](CLAUDE.md) for the full product spec and build plan.

**Status:** Phases 1–6 are done: invite links with username + password accounts, admin members & invites, import of the original list with a TMDB review screen, the catalog (grid + who's-seen-it matrix, release/timeline order, filters), title pages with watch logging, rewatches, dates and per-episode checklists, profiles with % complete and hours, half-star ratings and reviews with spoiler blur, personal and group tier lists (drag-and-drop or tap to place), a shared group queue and personal watchlists, polls, watch parties with RSVPs that log a watch for everyone who came, leaderboards (most watched, hours, badges, ratings; all time / this year / this month), emoji badges and weekly streaks, an activity feed, Discord posts via webhook with per-event toggles and party reminders, a TMDB-backed catalog that refreshes itself (posters, runtimes, new seasons and episodes, upcoming → released) with where-to-stream info, an admin catalog editor, an installable phone app (PWA), and live multiplayer trivia (1v1, 2v2… or free-for-all) with its own leaderboard, badges and Discord posts. Since then: a year in review, a "what should we watch?" picker, chat, and friend groups with a friends system.

## Stack

Cloudflare Workers (one Worker serves the API and the SPA) · Hono · D1 + Drizzle · React + React Router + Tailwind (Vite) · the `cf` CLI with a typed `cloudflare.config.ts`.

```
src/worker/   API (Hono), auth, D1 schema, import pipeline, cron handler, quiz Durable Object
src/client/   React SPA
src/shared/   response types + constants (api.ts) and zod request schemas (schemas.ts)
migrations/   SQL migrations (drizzle-kit) + member seed
test/         Workers-runtime tests (Vitest + @cloudflare/vitest-plugin)
```

## How sign-in works

- No email is involved. An admin opens **Admin** (or anyone who runs a group opens that group's page), makes an invite link, and sends it however they like (text, group chat). New people who join through a group's link land in that group; someone who already has an account just joins it.
- The link works once and lasts 7 days. Opening it asks for a username and password; after that the member signs in with those.
- After joining, a short welcome tour lets them pick their name and emoji and tick off everything else they've already seen (**Catch up**, also reachable later from Home and the tier list). Home then shows a Get started checklist until they've tried each part of the app.
- Forgotten password: an admin makes a **Password reset link** (one use, 24 hours). Using it signs the member out everywhere else.
- The very first admin account is made at `/setup`, which asks for the `SETUP_CODE` secret. The page stops working once an admin has a username.

## Finding your way around

Five tabs along the bottom of a phone (a sidebar on a computer):

- **Home**: what to watch next, and anything your group needs from you (a party to reply to, a poll to vote on).
- **Browse**: every movie and show. Search, filter, tick things off, rate them, see who's seen what.
- **Crew**: your group. What should we watch, the queue, polls, watch parties, the quiz, leaderboards, the group tier list, activity and the year in review.
- **Chat**: the group room, direct messages and discussions.
- **You**: your profile, tier list, watchlist, friends, groups, settings and (for admins) Admin.

The app follows the phone it's on: iPhone-style bars and back button on iPhone and iPad, Android-style ones on Android. In the installed app, pull down at the top of a page to refresh it. On a computer, press `/` to search.

## Groups and friends

Everyone can be in several friend groups (up to 10). The group button at the top of the screen (the sidebar on a computer) switches between them; each group has its own queue, polls, parties, leaderboards, activity feed, group tier list, quiz lobby, picker, chat room and year in review. Watches, ratings and personal tier lists go with you everywhere. Start a group from **Groups** (you run it: invite links, adding friends, promoting other admins, its Discord channel).

Friends are separate from groups: find someone by their exact username on **Friends** and send a request. Friends see each other's profiles, watches, ratings and tier lists, can message each other, show up in each other's friends feed, and can be added straight to a group (they accept). People who share no group and aren't friends can't see each other at all.

## Connecting Discord

Each group posts to its own channel. In Discord, open the channel's settings → Integrations → Webhooks → New Webhook → Copy Webhook URL. In the app, open the group's page (Groups → the group), paste it under Discord, pick which events to post, Save, then "Send test message". Only activity after that point is posted. Review text is never sent. Party reminders go out about an hour before the start (the cron runs every 15 minutes).

## TMDB (posters, runtimes, episodes, where to stream)

1. On themoviedb.org: Settings → API → copy the **API Read Access Token** (or the v3 API key).
2. Set it on the Worker: `cf workers secrets update TMDB_API_KEY` and paste it.
3. In the app, **Admin → Catalog**: press **Auto-match**. Confident matches link straight away; the rest (One-Shots, specials, recent titles) show "needs a match": open each, pick a candidate or search, and press **Use**.
4. Press **Sync now** to fetch everything once. After that the cron refreshes a few titles every 15 minutes, so each linked title is refreshed about once a day: posters, dates, runtimes, new seasons and episodes, and US streaming providers. Upcoming titles flip to released on their release date (and post to the feed and Discord).

Admin → Catalog is also where you add a new title (search TMDB, pick franchise and kind) or edit names, franchise, status, dates and release/timeline order.

## Year in review

Every profile links to that member's year in review: a page-by-page story of what they logged, rated, earned and won, ending in an image to share in the group chat. `/review/<year>` has the crew's awards. During December and January it's also on Home. A watch counts toward a year when it's dated in that year, or was logged by hand during it with no date; the imported list and Catch up count as history, not as that year's watching.

## Chat

The **Chat** tab opens chat, with a count of anything unread.

- **Crew room:** one conversation for everyone. Share a movie or season card with 🎬, and tap 🙈 to blur a spoiler until people tap it.
- **Messages:** direct messages between two members. Only those two can see them; not even an admin can delete someone else's DM.
- **Discussions:** every movie, One-Shot, special and season page has its own thread. It stays blurred for anyone who hasn't logged it yet. Posting in one, or tapping Follow, makes its new messages count toward unread.

Tap ⋯ on a message to react, edit or delete it. Admins can delete messages in the crew room and discussions. Messages arrive live; if the connection drops, the app reconnects and catches up on its own.

## What should we watch?

Lists → Pick (or "What should we watch?" on Home). Tick who's watching and it ranks what's new to the most of you, nudged by the crew's ratings, the group queue and your own lists, and warns when a season would lose someone who missed the one before. Switch to Rewatch for things you've all seen, ranked by your own ratings. "Surprise me" spins through the best few; ticked picks become a poll in one tap, and any pick can become a party or join the queue.

## Quiz

Open **Quiz**, pick a mode (Teams or Free-for-all), how many questions, how long to answer and what the questions are about, then **Create game** and share the 5-letter code (or everyone just taps **Join** on the Quiz page). Teams must be even to start: 1v1, 2v2, up to 5v5. Questions come from the catalog and TMDB cast lists, the crew's own watches and ratings, a bank of Marvel lore, and questions admins write in **Admin → Quiz**. Faster right answers score more. Results go to the feed, the Quiz leaderboard tab and Discord.

Cast questions ("Who plays …?") need cast lists, which arrive with each title's next TMDB refresh (or press **Refresh everything** in Admin → Catalog).

## Notifications

Account → **Notifications** → **Turn on notifications** (or "Get notified" on Home). Each device is turned on separately; what you're told about applies to all of them:

- Direct messages, new posts in discussions you follow (never the text, so nothing gets spoiled), and, if you turn it on, every message in your groups' rooms.
- Watch parties: when one is planned, and a reminder about an hour before ones you're going to (or maybe going to, or hosting).
- Polls opening and closing, someone opening a quiz lobby, something on the list coming out, friend requests and invitations to a group.

Android (Chrome, Edge, Firefox, Samsung Internet) and desktop browsers work straight away. On iPhone and iPad, add the app to the Home Screen first (iOS 16.4 or later), open it from there, then turn them on. Signing out turns them off for that device.

To turn notifications on for the server, set a VAPID key once (it identifies the server to the push services). This makes a new key and sends it straight to the secret, so it isn't saved anywhere else:

```sh
npm run --silent vapid | cf workers secrets update VAPID_KEY
```

Until it's set, the Notifications section says push isn't set up. Replacing the key later turns notifications off on every device until each person turns them on again.

While the app is open, the same things pop up on screen instead, along with friends opening the app and badges you earn, as small banners that slide in from the left. That works with push off too. Each kind can be turned off under Account → Notifications.

## Online status

A green dot shows who in your groups and friends has the app open, and "Active 5m ago" when they don't. Account → **Online status** hides yours; hiding it also hides everyone else's from you.

## Installing on a phone

Open the site, then: iPhone Safari → Share → **Add to Home Screen**; Android Chrome → menu → **Install app** (or the "Get the app" card on Home). It opens full-screen like an app. Offline it still opens, but lists and logging need a connection.

## Local development

```sh
npm install
cp .dev.vars.example .dev.vars     # set SETUP_CODE; TMDB_API_KEY is optional
npm run db:migrate:local
npm run dev
```

Open the app, follow **First-time setup** on the sign-in page, enter your `SETUP_CODE`, and pick the admin's username and password (this claims the Ijaz profile).

Then in **Admin → Import review**, either match the list on TMDB (needs `TMDB_API_KEY`) or choose **Import without TMDB**, then **Import titles**.

| Command                           | What it does                                                 |
| --------------------------------- | ------------------------------------------------------------ |
| `npm test`                        | Run the test suite in the Workers runtime                    |
| `npm run typecheck`               | Regenerate binding types and type-check Worker + client      |
| `npm run lint` / `npm run format` | Oxlint (Cloudflare preset) / formatter                       |
| `npm run db:generate`             | Generate a migration after editing `src/worker/db/schema.ts` |
| `npm run build`                   | Build Worker + SPA                                           |

## Deploying to your own domain

The domain must be a zone on the same Cloudflare account (status Active). The app goes on a subdomain such as `marvel.example.com`; Cloudflare creates the DNS record and certificate for it.

1. Sign in: `cf auth login` (add `--no-browser` on a remote machine).
2. Create the database: `cf d1 create --name marveltrack`. Copy the `uuid` it prints into `PRODUCTION_D1_ID` at the top of `cloudflare.config.ts`.
3. Set `CUSTOM_DOMAIN` at the top of `cloudflare.config.ts`, e.g. `"marvel.example.com"`.
4. Create the tables and seed the members: `npm run db:migrate:remote -- <database-uuid>`
5. Deploy: `npm run deploy`
6. Set the secrets (each prompts for the value):
   - `cf workers secrets update SETUP_CODE`: a long random string only you know, e.g. from `openssl rand -base64 24`.
   - `cf workers secrets update TMDB_API_KEY`: optional, a TMDB "API Read Access Token" (v4) or v3 key from themoviedb.org → Settings → API.
   - `npm run --silent vapid | cf workers secrets update VAPID_KEY`: optional, turns on push notifications (see Notifications above).
7. Open `https://<your domain>/setup`, enter the setup code, and choose your username and password.
8. **Admin → Import review**: match on TMDB (or import without it), check the flagged rows, then **Import titles**.
9. **Admin → Members & invites**: make an invite link for each person and send it to them.

To ship changes later: run `npm run db:migrate:remote -- <database-uuid>` if there are new migrations, then `npm run deploy`.

Passwords are hashed with PBKDF2-SHA256 (`PBKDF2_ITERATIONS` in `src/worker/lib/password.ts`, 50,000 by default) so a sign-in fits the Workers Free plan's 10 ms CPU limit. On the Paid plan you can raise it; existing passwords are upgraded the next time each person signs in.

TMDB data and images are provided by TMDB; this product uses the TMDB API but is not endorsed or certified by TMDB. Streaming availability comes from JustWatch via TMDB.
