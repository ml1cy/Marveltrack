# Roadmap

What to build next, roughly in priority order. Sizes: **S** is an evening, **M** a few sessions, **L** a phase of its own. Nothing here is settled until it moves into CLAUDE.md's build notes.

## Done: onboarding and UI pass

From an audit of the live app on a phone (December 2026):

| Problem                                                                                                                            | Fix                                                                                                                                                                                                   |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A new member lands on the same Home as everyone, with nothing saying what was carried over from the group-chat list                | Welcome flow after joining: confirm your name and emoji, see what's already on your profile, then catch up                                                                                            |
| The original list only tracked first seasons, so every later season starts unwatched (it's why Loki S2 never shows in a tier list) | **Catch up** screen: a poster grid of everything you haven't logged, later seasons of shows you've seen first; tap what you've seen and save in one go. One feed post ("caught up on 12"), not twelve |
| Nothing tells people what to do next                                                                                               | A **Get started** checklist on Home (catch up, rate 3, start a tier list, add to a list, play a quiz) that ticks itself off and can be hidden                                                         |
| Home is mostly empty boxes ("Nothing planned", "The queue is empty")                                                               | **Up next** on Home: the next thing you haven't seen, in release or timeline order, with one-tap "Watched it". Party, poll and queue fold into one "With the crew" card that only shows what exists   |
| Catalog filters fill the first phone screen                                                                                        | Filters move into a sheet behind a button; active filters show as removable chips                                                                                                                     |
| On title pages the main action sits below a stray date picker and the streaming box                                                | Watch actions move up next to the poster; the date becomes an "Add a date" option on the action itself                                                                                                |
| All-caps grey section labels everywhere                                                                                            | Sentence-case section headings                                                                                                                                                                        |
| Members can't change their own name or emoji                                                                                       | Editable on the Account page and in the welcome flow                                                                                                                                                  |

## Done: year in review

Each member's year plays as a full-screen story with a shareable image, and `/review/:year` has the crew's awards. Catch-ups and the imported list count as history, not as watching in a given year.

## Done: what should we watch?

`/lists/pick`: tick who's watching and get ranked picks (new to the group, or a rewatch everyone has seen), with the reasons for each, a "Surprise me" spin, and one tap to a poll, a party or the queue.

## Done: chat

A live crew room, direct messages, and a discussion on every movie and season (blurred until you've watched it), with emoji reactions and unread badges. Party chat was left out for now; the "Live watch-party room" below would build on it.

## Done: friend groups and friends

Separate friend groups (each with its own queue, polls, parties, leaderboards, feed, chat, quiz lobby, picker and year in review), group admins with invite links, and friends found by exact username who can see each other, message, follow a friends feed and add each other to groups. Strangers can't see each other. The existing crew became the first group.

## Done: push notifications

Web Push on every device a member turns it on for: direct messages, followed discussions (no text, so no spoilers), group rooms (off by default), parties planned and an hour-before reminder, polls opening and closing, quiz lobbies, new releases, friend requests and group invitations. Each kind can be turned off, and the time in a reminder shows in the phone's own time zone. No libraries: encryption and VAPID signing use WebCrypto.

## Done: app layout redesign

Five tabs (Home, Browse, Crew, Chat, You) instead of seven, with a Crew page and a You page that list everything in one place, a back button on every inner page, and a sidebar on computers. The app detects iPhone, Android and desktop and follows each one's conventions, fixes the installed iPhone app's header under the status bar and fields that zoomed when tapped, and adds pull-to-refresh to the installed app.

## Done: online status and pop-ups

Green dots and "last active" for your groups and friends (with a switch to hide yours), and small banners in the app for everything push covers, friends opening the app and badges you earn. Everyone's tier lists are one tap away from the tier list pages again.

## Next up

| Feature                              | Why                                                                                                            | Size |
| ------------------------------------ | -------------------------------------------------------------------------------------------------------------- | ---- |
| **Release calendar**                 | Upcoming titles with countdowns (Secret Wars) and a "remind me" that turns into a party                        | S    |
| **Tier list: unwatched in the tray** | Show unwatched items faded with "Mark watched", so ranking and logging happen in one place                     | S    |
| **Head to head**                     | Compare two members: overlap, what one has seen that the other hasn't, rating agreement, tier list differences | S    |

## Later

| Feature                   | Why                                                                                       | Size |
| ------------------------- | ----------------------------------------------------------------------------------------- | ---- |
| **Live watch-party room** | A party thread for planning and reacting while it's on, on top of the chat hub            | S    |
| **Marathon planner**      | Pick a stretch of the timeline (say, the Infinity Saga) and spread it over weekly parties | M    |
| **Daily question**        | One quiz question a day for everyone, answered on your own time, with a streak            | S    |
| **Quiz on profiles**      | Each member's games, win rate, best score and favourite question source                   | S    |
| **More quiz questions**   | Directors, box office, famous lines, "which came first in the timeline", episode titles   | S    |
| **Reactions on the feed** | Emoji reactions to watches, reviews and badges                                            | S    |
| **Export**                | Download your history and ratings as CSV                                                  | S    |

## Housekeeping

- Turn on D1 Time Travel restores as the backup plan, and note the steps in the README.
- Error reporting for the Worker (Workers Logs is already on; add an alert for 5xx spikes).
- Bump `VERSION` in `public/sw.js` with each UI release so phones pick up the new version.
