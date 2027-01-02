# Changelog

Notable changes to Wick, newest first. The iOS version number is the App Store
version. The web game and server ship from `main` and follow the same feature
numbers.

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased] (3.9)

### Added

- **The dive (web).** A solo round now flies through a sky of words toward
  Wick: a warmer guess dashes in, a colder one drops back out. Tap a floating
  word to guess it, or one of the two questions floating beside him. The
  floating words are everyday things, never a daily or practice answer, and
  never cover each other or the controls. Pale ones carry no heat: they drift by
  for ideas before the first guess and once it gets warm. Always dark, and
  Reduce Motion shows still frames.
- **Links to one puzzle (web).** `guesswick.com/1483` opens puzzle #1483
  directly, for a video or a bio link. Today's number works too; a puzzle that
  is not out yet opens the site as usual. When a past puzzle is over, the first
  button is now today's puzzle, and every finished daily links to the iPhone
  app. The home tagline leads with finding the word instead of racing, and the
  page no longer scrolls sideways on phones.
- **Wick's race clues.** Live races (Quick Match and friend invites, web and
  iOS) no longer leave two stuck players staring at the clock. From 1:30,
  every 20 seconds both players get the same kind of clue at the same moment,
  each in the language they hunt in. First one warmer word, about halfway from
  the leader's best rank to the answer (never closer than #15), with a one-tap
  Guess it button. Then, or right away once anyone reaches the top 30, four
  big written clues from Gemini: the first says what kind of thing it is, the
  last almost gives it away, and none ever spells it. Simple everyday words,
  with a line in the player's menu language when the round is in another one.
  Clues are leak-checked like the Keeper and saved per word and language, so
  Gemini writes them once. If Gemini is down, races keep the warmer word.
  Diagnostic: `/debug/clues?secret=pelican&help=zh`.
- **Give up in live races.** After the first 30 seconds a quiet Give up
  button shows under the guess box (web and iOS). The first tap turns it into
  "Tap again to give up"; a second tap within 3 seconds ends the race, the
  other player wins, and both end screens show the word with "You gave up" or
  "Your opponent gave up". The server refuses it before 30 seconds. The result
  keeps the reason "forfeit" and adds `gaveUp`, so older apps still read it.
- **Wick's flame moves with the heat.** The two flame tips sway on their own
  waves, wider and faster as the hunt heats up (calm when cold, wild when
  boiling), and the hot core trails the outside by a third of a beat. At Hot
  and above, a third tip now and then splits off the main tip and melts back
  in, built into the one flame outline (no extra shape on top). Same math on
  web and iOS. Reduce Motion keeps him calm with no split.
- **Wick's hair is real fire.** The lighter inner flame on his head is now
  four tongues of fire animated the way effects animators draw flames: each
  tongue grows, bends as a wave runs up it from base to tip, then its top
  pinches off as a wisp that rises and burns out while the stem recoils and
  grows again. Each tongue runs its own cycle and every cycle picks a new
  height, lean and place, so it never loops visibly and his "part" never sits
  still. Every mood burns like real fire: calm purple Wick is brisk, Hot is
  fierce and Boiling is wild. Built as melted distance fields
  traced each frame (wickhair.ts, KeeperHair.swift), so tongues truly merge
  and break apart. Reduce Motion shows one still frame.
- **Clues on the race end screen.** Under the answer, the clues Wick gave
  that race, so a learner sees how each one pointed at the word.
- **Semantic Arena.** The hidden strategy of a round is now visible, on web
  and iOS. All of it is worked out by pure, deterministic code with shared test
  cases (route.ts, RouteAnalysis.swift, HunchTests/RouteFixtures.json). No
  rankings and no change to the live race protocol.
- **Strategic guess signals.** One small line under an accepted guess in a
  solo round: Breakthrough, Warmer, Sideways, Same neighborhood, Backtrack or
  New direction, with a glyph so it never relies on color. Breakthrough gets one
  gold pulse, or a still gold state with Reduce Motion. Without similarity data
  only Breakthrough, Warmer and Backtrack can fire.
- **Your Path.** The post-round map is now a short debrief: the result, the
  route through every guess in order, a gold halo on the best jump, then
  Efficiency, Best Jump and Exploration, one coach line, and Share Path. About
  1.2 seconds, a tap skips it, and Reduce Motion shows it finished. If the map
  call fails, the stats still show.
- **Path Card.** The square share card now shows "SOLVED IN N", an unlabeled
  route, Efficiency and the best jump's size. Numbers only: it has no field for
  a word. If the image fails, the same facts share as text. A race share
  attaches your own card too.
- **Race comparison.** Two miniature routes and one neutral sentence under the
  race recap, built only from public progress, so never an opponent's words.
  Efficiency shows only for a local seat that solved: the protocol hides an
  opponent's colder guesses. Hidden when this client did not see every guess.
- **Category chip.** One broad label (ANIMAL, PLACE, and so on) on Your Path,
  after the round only, and left off when the word has no reliable tag.
- **A game reward look.** Your Path, the Path Card and the race comparison use
  chunky raised plates, heavy rounded type and quick bounces. Reduce Motion
  shows them still.
- **Big hit moments.** In a solo round, a big jump now lands: the gain flies up
  off the board, the board bounces, and the biggest jumps throw gold sparks and
  land harder. Reduce Motion keeps the gain on the signal line.
- **Wick talks back.** Short hand-written lines for each signal, in every
  language, acted out with his faces and clips. Teasing on cold moves, rattled on
  big jumps. A line never repeats in a round. No AI text.

### Removed

- **Leave a Word (web).** Old `/w/` links open the game instead. The server
  deletes the saved words, names and results the next time it starts.

### Changed

- **The daily comes first (web).** `guesswick.com` opens today's puzzle until it
  is solved or given up; Home is one tap back. Live races unlock once it is
  over. A friend's invite link still opens the race directly.
- **Wick looks like fire, not an egg.** His mascot silhouette now has an
  asymmetric licking crown, a soft side wisp, a second high tongue and a
  sharper inner flame, with a wider heat glow. The two crown licks waver in
  counter-motion while his face and base stay planted. The same curves render
  in the web game, iOS, share cards and replay videos.
- **wick-api.** `/reveal` also returns the guesses' pairwise similarity, and
  `/warmth` takes an optional `near` list of the player's own last guesses. Both
  rescale Gemini's cosine onto the 0 to 1 scale the clients share. Older
  clients are unaffected.

### Fixed

- **Wick finishes his sentences.** An answer Gemini cut off at its length cap
  is no longer shown or saved; Wick gives just the Yes, No or Sort of. His
  answers to questions also get the dry voice his guess reactions have.
- **Race clues could stop after the warmer word.** If Gemini's clue list came
  back unreadable, the race had nothing left to give. The server now reads
  plain lines or a wrapped list too, asks again (up to three times) before the
  next drop, and reports clue writing on `/healthz` under `clues` (counts and
  the last failure reason, never a word). A warmer word now shows the same #
  the board gives when you guess it.
- **Live races ignored the hunt language.** The server dropped the `lang` field
  of the queue frame, so every live race was scored in English whatever the
  web or iOS client asked for. It now keeps it (and the new `help` field).

## [Unreleased] (3.8)

### Changed

- **Race Showdown.** A live race is now a head to head: both Wicks side by
  side (YOU and OPPONENT, painted by heat band only), a live lead (YOU LEAD,
  THEY LEAD, TIED) from best warmth, and the clock. A 3, 2, 1, GUESS face-off
  plays over the first three seconds of the real clock with input live.
  Momentum lines (YOU'RE HOTTER, THEY'RE CLOSING IN, DEAD HEAT, SUDDEN HEAT,
  FINAL MINUTE, 15 SECONDS), at most one every two seconds. The final 15
  seconds grow the timer and count 5 to 1. The recap shows guess counts,
  best heat, lead changes and heat trails, with REMATCH or RACE SOMEONE NEW
  and a share line. A dropped race gets its own network screen. Same state
  and tests on web (raceshow.ts) and iOS (RaceShowdown.swift). No protocol
  change.
- **New Wick look.** Sharper dark purple brows with a smirk, a new app icon
  (App Store, website favicons, and the README), and two more faces, Warm
  and Hot, between Sly and Flustered.
- **Wick reacts to what you guess.** A short face beat on a big jump in
  warmth, a new topic (food, animals, space and so on), a repeat, or a cold
  streak. It clears on its own and the warmth face stays in charge. Same
  rules on iPhone and web.
- **Motion director pass.** Wick now watches, anticipates, acts and
  settles instead of bobbing on a formula. Five channels (solve, face and
  colour change, reaction, dance, idle) with a fixed priority and soft
  hand-offs; a rapid second guess starts from the pose on screen. Quiet idle
  (breath, tip drift, small seeded glances, brow lifts and slow blinks), one
  entrance clip per temperature (deflate, cold-shoulder, inspect, interest,
  caught, hide-panic) and physical clips for the personality beats. Face
  changes blink once while the colour travels up the flame. Groove, swagger
  and hype are re-authored with planted holds; the 360 degree drop spin is
  gone. No more endless shaking. Reduced Motion keeps the face and drops all
  movement. The Motion Studio (dance.html) can review every clip. Same tables
  on web (wickmotion.ts) and iOS (WickMotion.swift), checked by golden tests.
- **"You got me": the solved moment.** A five beat sequence (1.8 seconds):
  a freeze and a shock, Wick turns solved green, one squash and rebound
  with a violet to green ring and three gold sparks, then the reluctant
  impressed smirk. He stays green. A tap skips to the end. Reduced Motion
  gets a crossfade. One line from a small pool lands after the shock.
- **New share card.** Square, dark violet: "WICK DAILY #n", the guess
  count, a heat trail of your real guesses ending in green (size and a
  ring mark the bands, not only color), and the green Wick head. Never
  the word.
- **Rare reactions, one per guess at most.** Exact repeat, big warmth
  jump, near solve, a cold guess after a warm one, and a long stall, each
  with its own cooldown and a three guess gap between beats. Lines show
  less often than faces. Same rules on iPhone and web.
- **Race dance.** Wick's dance in a live race is now three authored moves
  (Groove, Swagger, Hype) with a crouch before the drop and the flame tip
  swaying against the body. Same numbers on iPhone and web.

- **Replay videos show the new Wick (iOS).** The share replay drew the old
  round-eyed Wick. It now uses the same flame and faces as the game (new
  KeeperFaceCG.swift): Sly when cold, Flustered when warm to boiling, Focus
  while he answers, Shocked on the solve, Calm on a give-up. The web replay
  got the same change after 3.7 shipped.
- **Old race links on a cold launch (iOS).** An old ghost-race link tapped
  while the app is closed waits a moment for launch to settle, so it opens
  its round instead of landing on Home.

## [3.7] - October 2026

### Changed

- **Smarter Keeper.** Gemini answers every question (the automatic answers
  from word tags are gone), with a small thinking budget, the round's
  earlier questions, and "answer for the typical case". Answers are saved
  per word, so a repeat is instant and the same for everyone, and the daily
  word's common questions are answered before players arrive. iPhone solo
  asks the server too, with Apple Intelligence as the offline fallback.
- **Six faces.** Sly, Flustered, Shocked, Calm, Serious and Focus on both
  platforms, picked from the game state with a blink between them; Home and
  the welcome card show them all off.
- **100% free.** No coins, shop, purchases or cosmetics. Three free hints a
  day, then none until tomorrow.
- **Ghost Race removed.** Friends race live with an invite link or code. Old
  race links open the same word as a normal round.
- **Bigger iPad Home**, the Sly app icon, PNG favicons and link previews,
  "swings" scored like "swing", and no em dashes anywhere Wick speaks.

## [3.6] - October 2026

### Added

- **Web landing header.** guesswick.com now says what it is before anything
  starts: under the Wick title, a one-line description, Apple's "Download on
  the App Store" badge (a plain black button if the badge can't load) and
  "made by Jason Page". A browser that has never played also sees a three-line
  how to play and a "Try the 1-minute tutorial" button. On the web a first
  visit lands on this Home screen instead of auto-starting the tutorial, from
  streamer feedback that dropping a cold visitor straight into a game read as
  sketchy. All six languages.
- **Tutorial level.** A brand-new player opens straight into a hands-on
  level instead of a How to play sheet. The secret word is one of ten simple
  animals, and every step waits for the player to do the thing: guess any
  word (the heat bar shows where it landed), guess a warmer one, ask Wick a
  yes or no question ("Is it alive?" types itself into the real field, the
  player presses send), use a free hint, then solve it. Wick coaches each
  step in one short line; the rest of the board is dimmed and the control to
  touch next pulses. Haptics, sounds and a big "Warmer!" pop on every step.
  Finding the animal early gets a "Lucky!" and a bonus animal so the lessons
  still happen. The solve step is close to a giveaway: it starts with "it's an
  animal", and every wrong guess unlocks a stronger clue (where it lives, its
  sound, then its first letter, its last letter and its length). The word
  is never spelled out.
  Skippable any time; replay it from How to play or Settings. Players from
  before 3.6 are not forced through it. The web game gets the same level in
  all six languages, in four steps (the web game has no hints, so there is
  no hint step). The tutorial never touches the
  daily, stats, streak, coins, achievements, round history, the weekly word
  stats or the race board.
- How to play is now a glance: a big "Play the tutorial" button, the heat
  bar, a real question with Wick's answer, and two one-line rules.
- Server: `tutorial_start`, `tutorial_done` and `tutorial_skip` (with the
  step it was skipped on) on the `/event` allowlist, to see where new players
  drop off.
- **Today's race board.** Everyone plays the same daily word, so every solver
  is now ranked against everyone else: fewest guesses wins, each hint counts
  as one more, ties go to the faster time. Shown on the solved card ("You're
  #3 of 41 today") and in Stats, on iOS and on the web, with flags for the
  language each player solved in. Nothing is posted on its own: the solved
  and give-up screens offer one big Submit button, and only the first
  finished round of the day can be submitted. Give-ups go at the bottom.
- Auto names like "Violet Otter" from a safe word list, with a New name
  button. Nothing is typed, so there is nothing to moderate.
- Server: `POST /board`, `POST /board/name`, `GET /board?n=&me=`. One entry
  per player per day (the first solve counts), impossible times rejected,
  yesterday's puzzle still accepted all of the next UTC day so offline solves count, the last
  week kept in `board.json` on the Render disk.
- **Everyone's week on the Stats page.** iOS Stats now shows "Top guesses this
  week" and "Most asked questions" across all players, below your own stats.
  Weekly window, resets Monday 00:00 UTC. The app caches the lists for 30
  minutes so opening Stats does not hit the server each time.
- Server: `POST /tally` (iOS solo reports a word or a typed question, with no
  id) and `GET /stats/weekly?lang=` (counts only). Web solo and live races are
  counted where the text already reaches the server. Counts are kept on the
  Render disk in `tally.json`.
- Spoiler and privacy rules: only guesses that read Cool or colder are
  counted, never the answer or a question that names it; a row shows once
  three different senders have sent it; questions with numbers, links,
  emails or crude words are dropped. Senders are told apart only by a salted
  hash held in memory for the week.
- iOS Settings: "Add my words to weekly stats", on by default. The privacy
  policy and privacy manifest describe it.
- Race alert reliability: the app registers for pushes again on every
  foreground, registrations are kept on a Render disk, and the TestFlight
  launch crash is fixed.
- Dance page: a whole-race section (5 minutes with the riser and kiai where
  the race puts them) and an option to export the video silent.


### Changed

- **Cleaner end of round (iOS).** The solved and gave-up cards now have one
  big button (the race board), a row of three share tiles (Result as the
  emoji grid, Map as the picture, Video as the replay), and two quiet buttons
  (See the map, Play a random word). The open "Race a friend" button is gone
  from the end cards on iOS and web; "Race them back" still shows after a
  round that came from a friend's race link.
- **Streamer friendly web game.** A music switch sits in the top right
  corner of every screen (and M toggles it), and race music is quieter and
  swells in over 4 seconds so it can never jump-scare anyone. The Race tile
  on Home pulses a red LIVE dot with the real queue count, and one click (or
  R) puts you straight into Quick Match. Enter on the result screen races
  again, and a race found while the tab is in the background flashes the tab
  title. The live race screens are now in all six languages.
- **Race a friend (web)** is now live only: invite with a link and a code, or
  join with a code, reachable from the Quick Match screen. The web no longer
  makes ghost-race links; it still opens ones made on iOS.
- **Prettier map (iOS).** The Reveal map draws one glowing trail through
  each new closest guess into the word instead of a dashed line through
  every guess, the heat bands are soft tinted rings with their names off to
  the side, word labels never overlap, and the word sits on a solid disc.

## [3.5]

### Added

- **Reminder offer.** After the first daily solve, iOS asks once whether the
  player wants a reminder when the next word is ready. It uses the time set in
  Settings (9 AM unless changed).
- **Queue alert.** The server can push the maintainer's phone through ntfy when
  a real person starts waiting for a live race, with a louder alert when the
  queue is busy, so a first race can be against a human instead of the bot. Off
  unless `WICK_NTFY_TOPIC` is set.
- **Challenge line.** A solved daily replay's end card now reads "Can you beat
  14? Play free at guesswick.com", on iOS and on the web.
- **Race music.** Live races have their own soundtrack, made in GarageBand: a
  chill loop, then a two bar riser into an intense "kiai" loop that drops
  right around the last minute, on the beat. The screen moves with it: the
  background and Wick pulse on every beat, and heat up when kiai drops. It has its own Race music switch in
  Settings, on by default, on iOS and on the web.
- **Install on Android.** The web game can be installed as an app from Chrome.
  An Install button replaces the App Store link when Chrome offers it, and a
  small offline page shows when there is no connection.
- **Wick dances.** In live races Wick dances to the race music, locked to the
  beat: a hop on each beat, a step to alternating sides, a bigger move on beat
  1 of each bar, and a jump and spin when kiai drops. On iOS and on the web.
- **Web Wick comes alive.** The web mascot is now built once and moved from
  the clock like the iOS one: he bobs, leans, breathes, blinks at random,
  eases between moods, and squashes when poked. He no longer snaps back every
  time a live race updates. Boiling is a hard shake on both platforms.
- **Race alerts.** Players can turn on pushes in Settings for when someone is
  waiting for a live race, when the queue is busy, or when unusually many
  people are playing for that time of week. Delivered through Apple push; off
  on the server unless the `WICK_APNS_*` settings are set.
- A developer page (`wick-web/dance.html`) renders Wick dancing to the real
  race music and exports green screen video or a transparent PNG sequence for
  TikTok templates.

### Changed

- iOS daily reminders are now queued one day at a time for the next two weeks,
  so a day whose puzzle is already solved is skipped, and each one names the
  puzzle number.

## [3.4] - 2026-10-14

### Added

- **Solve Replay.** Turn a finished round into a short vertical video and save
  it to Photos or download it. Available on iOS and on the web, where it is
  saved as MP4 when the browser can encode it.
- Replays show each guessed word and each question asked. On the daily puzzle
  the answer and the closest guesses (ranks 2 to 11) stay hidden; practice
  replays show everything, including the answer.
- **Play in your language.** A round can be played and scored in Spanish,
  French, Italian or German, on iOS and on the web.
- **Cross-language races.** Two players in different languages can race the
  same concept, each scored in their own language.
- A Race word pool of 504 words in six languages, including playable
  Simplified Chinese.
- Web: Simplified Chinese menus and short Chinese meanings for players who are
  learning English.
- Web: short meanings next to each guess in Spanish, French, Italian and
  German.
- Web: a language hint in settings and dictionary overrides.

### Changed

- New app icon: Wick, the purple flame, with gold sparks, used everywhere.
- The web Wick now moves by mood, like the iOS app.
- Marketing pages use the app icon and the Wick violet accent.

## [3.3] - October 2026

The source code was published on GitHub under the Mozilla Public License 2.0
on 2026-10-08, ahead of this release.

### Added

- Quick Match uses shared start times: players count down to the same
  start slot.
- Three free hints a day.
- Anonymous play counts (puzzle started, solved or given up), described in
  [PRIVACY.md](PRIVACY.md).
- The website links to the source code.

### Changed

- The Race screen leads with live racing.
- The rating prompt appears earlier.

### Removed

- The Dare mode, so Race and the daily puzzle get the attention.
- Ready-made starter questions on the web board.

[Unreleased]: https://github.com/jasonepage/Wick/compare/v3.4...main
[3.4]: https://github.com/jasonepage/Wick/releases/tag/v3.4
[3.3]: https://apps.apple.com/app/id6777743483
