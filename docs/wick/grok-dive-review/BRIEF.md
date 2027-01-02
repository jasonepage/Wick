# Review request: Wick's "dive" look for solo rounds

Wick is a web word game. You guess a secret word, and each guess gets a real closeness rank (#1 is the secret) and a heat label from Freezing to Boiling. You can also ask Wick, the flame, yes/no questions.

We rebuilt the solo round to look like our promo video. Wick sits on the secret, and the camera flies toward him as guesses get warmer. It is a prototype behind a `?dive` switch: off by default, not committed, not live.

## Screenshots

1. `1-phone-mid-round.png` (390x844): one cold guess, "pizza". The small words flying by are scenery, and so are the tiny yellow "???" marks. Some also pass behind the puzzle number at the top.
2. `2-desktop-mid-round.png` (1440x900): "bathroom", rank #14. Each "?" group is one of the 12 words still closer than that guess. The number of question marks is not the word's length.
3. `3-phone-solved.png` (390x844): solved.

The guesses and ranks are real, from past puzzle #1483.

## The main question: can the scenery mislead players?

**What is true in the picture:** the camera distance, the guess tile, the player's own words, and how many "?" groups there are at rank #25 or closer.

**What is not:** the scenery words. The browser does not know their real ranks, and sending the close ones would give the answer away. So they are ordinary words at made-up distances. Today they are blue or teal, the game's own colors for cold guesses, so a player could read "this word is cold" when it is really close.

**Already done:** scenery never includes a daily or practice answer, disappears once the player is close, and is skipped if the player has guessed that word. Most words really are far from any secret, but not all.

**Proposed fix (not built yet):**
1. **Take heat colors off scenery.** Draw it in one dim grey-violet. Blue, teal, yellow, orange and red would then only ever mean a real score.
2. **Make real words look different.** Only the player's own guesses get color, full brightness and large type.
3. **Do not filter scenery to "far words only" in the browser.** That needs the secret's ranks, and a word that is missing would itself be a clue. If we want truthful distances, the server could send a few words it has checked are far away (past rank #1,200, say). That reveals a little about the secret, so it is a second step, only if color is not enough.

## Please answer

1. Is the grey-violet fix enough, or should scenery stop being readable words?
2. Is the "?" group idea clear without an explanation?
3. The dive is always dark, even for players who chose the light theme. Acceptable, or does it need a light version?
4. Is anything hard to read or too busy on the phone?
5. Verdict: approve, approve with changes (list them), or reject.

## Known gaps

- Web solo rounds only. Live races, the tutorial, Home and the iPhone app are unchanged.
- On a small phone in German, the title wraps to three lines and touches the flame.
- Tested in desktop Chrome at phone sizes, not on a real phone.
- Reduced-motion players get still frames.
