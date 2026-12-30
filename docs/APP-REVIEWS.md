<!-- Generated from site/reviews.json by `python3 scripts/app_reviews.py docs`. Edit that file, not this one. -->
# Polished results for developers

We checked the 160 apps in the store against the criteria of the [Polished badge](POLISHED.md) between 23 and 28 December 2026. This page is for developers who want to know what to fix.

> [!IMPORTANT]
> **AI did these tests, in a simulator, and it can be wrong.** It did not use real phones, and nobody has checked every finding by hand.
> If something is wrong, or you have released a new version, [open an issue](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml) and we will look at your app again.

The badge asks for a lot. An app without it is a normal app, and many of the apps below work well. This is not a ranking.

- **Almost** means that no rule (a point on the badge's checklist) is clearly missed, but some are not fully met.
- **Not yet** means that at least one rule is not met.
- **Quick check** means we stopped after finding a rule that is not met, so there may be more to fix than listed.

Alice, Ben, Cleo and Dan are our made-up test members. Sizes are width x height in CSS pixels. Text needs a contrast of about 4.5 (4.5:1), large text 3.

<details><summary>What each rule asks for</summary>

- **Works offline**: Loads and is usable with no network access. No scripts, fonts or images from other servers.
- **Shares state properly**: An app that is meant to be shared sends updates and replays past ones, so people who join later see the same state.
- **Knows who you are**: Where it shows people, it uses the name from the messenger instead of asking for one.
- **Dark mode**: Follows the device's dark mode, is dark anyway, or has a dark theme in its settings. Games don't need one.
- **Phone width**: No sideways scrolling at 360 px, and a proper viewport meta tag.
- **Complete manifest**: manifest.toml has a name and a source_code_url, and the app has an icon.
- **Small enough**: Up to 5 MB passes automatically. For bigger apps a reviewer decides whether the size makes sense for what the app does.
- **Does what you'd expect in a chat**: Going by the type of app and how it presents itself, the chat integration you'd expect is there and works between members. Tools that make sense alone don't need any.
- **No big bugs in state sync**: Everyone ends up with the same state. No changes get lost when two people edit at once or one was offline, nothing is applied twice, and reopening the app or joining late gives the same result.
- **Clear about who sees what**: Synced data goes to the whole chat, so the app says so before you enter something private. Sharing secrets can be the point of an app, but then it has to state that clearly.
- **Doesn't spam the chat**: Leaves only lines in the chat that the others want to know, like "game over", not one for every move. Several messages in a row from one person's app count as one, because Delta Chat shows only the last, so ticking off a list is fine. An app may post each entry when the entry itself is the news, like a baby tracker saying the baby was just fed, or a dice roll. "Your turn" is fine when it only notifies the player whose turn it is.
- **Works right away**: Send it to a chat, open it and it works, with no special steps first. A "Before you start" note in the store normally rules the badge out; a reviewer can make an exception when the step makes sense for what the app does.
- **Good on a phone**: Works one-handed and fits the whole upright screen. Nothing is cut off at the bottom or hidden by the keyboard or notch.
- **Works on Android, iOS and desktop**: With touch as well as mouse and keyboard.
- **Readable**: Body text of at least 14 px, with enough contrast in light and dark.
- **Easy to tap**: Touch targets of at least 44 px.
- **Clear first screen**: You understand what to do without a manual.
- **Nothing broken or unfinished**: No placeholder screens, debug output or console errors in normal use.
- **Keeps your data**: Reloading or reopening the app keeps your state.

</details>

| Result | Apps |
| --- | --- |
| Has the badge | 4 |
| Almost | 51 |
| Not yet | 105 |

**Has the badge:** [DOG SPINNER](#arcanecircle-dogspinner), [MD-Docs](#md-docs), [Rain Soundscape](#durian-rain), [StackUp!](#arcanecircle-stackup)

**Almost:** [2048](#arcanecircle-2048), [3D Dice Box](#sbkaf-dice-box), [Arcane Dungeon](#arcanecircle-pixel-dungeon), [Back Read](#arcanecircle-backread), [Calendario](#calendario), [Checkers](#davidsm10-checkers), [Chess](#arcanecircle-chess), [Color Lines](#arcanecircle-color-lines), [Crab.Fit](#alr86-crab-fit), [Crashdown](#arcanecircle-crashdown), [Data Dealer](#data-dealer-casual), [Data Dealer HQ](#data-dealer-hq), [dclogin:// generator](#dc09-dclogin), [Don't Miss The Lyrics!](#alr86-dont-miss-the-lyrics), [Four in a Row](#arcanecircle-c4), [Hextris](#r10s-hextris), [Knight Arena](#arcanecircle-knight-arena), [Live Chat](#arcanecircle-livechat), [Mahjong](#arcanecircle-mah), [MARL](#s427-marl), [MD-XDC](#alr86-md-xdc), [Necrotic Commander](#arcanecircle-necroticcommander), [Pac-1D](#r10s-pac-1d), [PixelSocial](#arcanecircle-pixelsocial), [Poll (DavidSM100)](#davidsm10-poll), [Quiet Bible Reader](#maplediss-quiet-bible-reader), [Quiet Checklists](#maplediss-quiet-checklists), [Radio Station](#amzd-radio-station), [Rainbow](#arcanecircle-rainbow), [Realtime Editor](#durian-realtime-editor), [Ricochlime](#arcanecircle-ricochlime), [SECTOR 13](#arcanecircle-sector13), [Sharer](#davidsm10-sharer), [Snake](#arcanecircle-snake), [So Many Colors!](#durian-colors), [Sondaggio](#freddi301-sondaggio), [Spirit Dungeons](#arcanecircle-spirit-dungeons), [Spoiler App](#useroqqq-spoilerapp), [Stolen Sword](#arcanecircle-stolen-sword), [Sudoku](#arcanecircle-sudoku), [The Cube](#arcanecircle-the-cube), [Tic Tac Toe](#arcanecircle-tictactoe), [Tiny Moments](#durian-moments), [Tower Builder](#r10s-tower-builder), [Treasure Island](#arcanecircle-justgostraight), [Triska Reloaded](#arcanecircle-triska), [Webxdc Creator Studio](#yosvanyalain-creator-studio), [webxdcfishing](#pea-webxdcfishing), [What Time?](#durian-time), [Where Are You All?](#alr86-where-are-you-all), [Wonster](#arcanecircle-wonster)

**Not yet:** [.asc to VCard](#r10s-asc-to-vcard), [AmazingTrack](#arcanecircle-amazingtrack), [Audio Dash](#arcanecircle-audiodash), [Baby Tracker](#baby-tracker), [Bakht](#alr86-bakht), [Balance Fish](#arcanecircle-balancefish), [BetterList](#breisa-betterlist), [Birthday order](#anedroid-birthday-order), [Black Cat on a Hot Tin Roof](#arcanecircle-blackcat), [Breakout 71](#arcanecircle-breakout71), [Brick Bounce](#arcanecircle-arkanoid), [Calc](#webxdc-calc), [Calculator](#nelson9608-calculator-xdc), [Calendar](#webxdc-calendar), [Categories](#alr86-categories), [Checklist](#webxdc-checklist), [Color Pixel](#arcanecircle-pixel), [Coloron](#arcanecircle-coloron), [Congrats!](#r10s-congrats), [Conviu](#bespinas-conviu), [Coup Ahoo](#arcanecircle-coupahoo), [D21 Poll](#jooray-d21poll), [DarticPhone](#alr86-dartic-phone), [Decker](#rtn-decker), [Delta Sudoku](#alr86-sudoku), [DeltaTiddly](#wginolas-deltatiddly), [Divvy Bill](#bespinas-divvy-bill), [Docs browser](#davidsm10-docs-browser), [Draw](#arcanecircle-draw), [Editor](#webxdc-editor), [Event Countdown](#webratte-event-countdown), [Event Planner](#simon-event-planner), [Excalidraw](#excalidraw), [FeatherWiki](#featherwiki), [File Sync](#arcanecircle-filesync), [fSpider](#arcanecircle-fspider), [Fund It!](#grzgrz-fundit), [Get Back Up](#arcanecircle-back-up), [Grocery Board](#ordered-shopping-list), [Guile Hoot Metacircular REPL](#guile-hoot-meta-repl), [Halvsies](#halvsies), [I got time](#webratte-i-got-time), [Idle Necromancer](#arcanecircle-idlenecromancer), [Ignota](#befrost-ignota), [Image Album](#image-album), [Image compressor](#alr86-image-compressor), [IT-Tools](#zalexanninev15-ittools), [KleptoKitty](#arcanecircle-kleptokitty), [meet up](#stbaeumer-meet-up), [Meme Editor](#alr8-meme-editor), [Memory Blocks](#memory-blocks), [Mirkutin](#jloima-mirkutin), [Musa's Quest](#arcanecircle-musasquest), [Muslim Prayer Times](#muslim-prayer-times), [My Swap](#lil5-myswap), [My Wishlist](#sbkaf-wishlist), [Next-Tools](#zalexanninev15-nexttools), [Nowhere](#jooray-nowhere), [Number Knight](#arcanecircle-numberknight), [o mu](#o-mu), [Packabunchas](#r10s-packabunchas), [Pixel](#webxdc-pixel), [Planner](#omidz4t-planner), [Poll (webxdc)](#webxdc-poll), [Pomodoros](#maphouse-pomodoros), [Pong](#webxdc-pong), [Power Crisis](#arcanecircle-power-crisis), [Quake III Arena](#wofwca-quake3), [Quiet Journal](#maplediss-quiet-journal), [Realtime Chat](#realtime-chat), [Realtime Check](#webxdc-realtime-check), [Reversi](#arcanecircle-othello), [River Soundscape](#durian-river), [Ruffle](#arcanecircle-ruffle), [Runekeeper](#arcanecircle-runekeeper), [Scientific Calculator](#mestermim-scientific-calculator), [Scramble](#acbnnick-scramble), [Shared Memo](#webratte-shared-memo), [ShareList](#alr86-share-list), [Shopping List](#hupf-shopping-list), [Skedz](#link2xt-skedz), [Snakes And Ladders](#arcanecircle-snakesandladders), [Split Bill](#durian-splitbill), [Strudel](#strudel-webxdc), [SUB13](#arcanecircle-sub13), [Super Bunny](#arcanecircle-super-bunny), [Super Castle](#arcanecircle-super-castle), [Takuzu](#arcanecircle-takuzu), [Templar's Final Stand](#arcanecircle-templarsfinalstand), [Terraformers](#arcanecircle-terraformers), [Test Webxdc](#webxdc-test), [Text Cards](#arcanecircle-textcards), [The Wandering Wraith](#sbkaf-the-wandering-wraith), [TIC-80](#arcanecircle-tic80), [TimeTracking](#simon-timetracking), [Tiny Yurts](#arcanecircle-tiny-yurts), [To-do list](#durian-todolist), [TOTP](#rtn-totp), [Traero](#ms702-traero), [v86Emu](#ms702-v86emu), [Webxdc Playground](#davidsm10-webxdc-code-playground), [Whack-A-Ninja](#arcanecircle-whack-a-ninja), [Work-Life Balance](#arcanecircle-balance), [Workout Tracker](#tamnguyen-workout-tracker), [Zero-sum Table](#zerosum-table)

## All apps

<a id="r10s-asc-to-vcard"></a>

### .asc to VCard

**Not yet** · 1.0.1, quick check · [source](https://codeberg.org/r10s/asc-to-vcard) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20.asc%20to%20VCard&app=.asc%20to%20VCard)

The screen stays bright white in dark mode, with small help text and low buttons.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white to pale grey.
- **Rules not fully met:**
  - **Readable:** The help and key text is 12 px, and the placeholder (#D8D8D8) is barely visible on white.
  - **Easy to tap:** Inputs and buttons are 32 px high.
  - **Nothing broken or unfinished:** An error message stayed at the top after a later message was sent successfully.
  - **Keeps your data:** The fields are empty after reopening.
- **Start with:**
  - Add a dark colour scheme
  - Make help text at least 14 px
  - Make inputs and buttons 44 px high
  - Show errors next to the send button and clear them after success
  - Keep the typed fields on reopen

<a id="arcanecircle-2048"></a>

### 2048

**Almost** · v2.4.0 · [source](https://github.com/ArcaneCircle/2048) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%202048&app=2048)

Works well with shared highscores; only small buttons and faint scoreboard text.

- **Rules not fully met:**
  - **Readable:** Your own scoreboard row and the score box have a contrast of 2.2, Restart 3.8.
  - **Easy to tap:** Restart is 84x40 px and Try again 108x40.
- **Start with:**
  - Make Restart and Try again 44 px high
  - Darken the scoreboard and score text
  - Ask before Restart

<a id="sbkaf-dice-box"></a>

### 3D Dice Box

**Almost** · v2.0.1 · [source](https://codeberg.org/strawsack/3dDiceBox) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%203D%20Dice%20Box&app=3D%20Dice%20Box)

Shared dice rolls work well; small controls, and a mistyped dice code stops rolling until the app is reopened.

- **Rules not fully met:**
  - **Easy to tap:** The button that closes the notice is 21x21 px, tabs are 42 px and fields 38 px high.
  - **Nothing broken or unfinished:** After the dice code 'hello' there is an alert, and then no roll works until you reopen the app, even with a correct code.
- **Start with:**
  - Allow rolling again after a dice code that contains no valid dice
  - Make the toast close button and tabs 44 px
  - Add a visible Roll button

<a id="arcanecircle-amazingtrack"></a>

### AmazingTrack

**Not yet** · v0.1.0, quick check · [source](https://github.com/ArcaneCircle/AmazingTrack) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20AmazingTrack&app=AmazingTrack)

A fixed 960x600 desktop page shrunk on phones: tiny letterboxed game, buttons about 29 px.

- **Rules not met:**
  - **Phone width:** There is no viewport meta tag, so the page is laid out 980 px wide and shrunk to about a third.
  - **Good on a phone:** On a 360x640 screen the game is only a 360x220 strip in the middle.
  - **Easy to tap:** The Easy, Normal, Hard and Holes buttons are about 106x29 px.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has no source_code_url.
  - **Small enough:** The file is 5.8 MB, which is a lot for a simple zigzag game.
- **Start with:**
  - Add a viewport meta tag and make the canvas fill a portrait screen
  - Make menu buttons at least 44 px
  - Add source_code_url to the manifest
  - Consider sharing best scores
  - Reduce the size (5.8 MB) if possible

<a id="arcanecircle-pixel-dungeon"></a>

### Arcane Dungeon

**Almost** · v1.5.0 · [source](https://github.com/ArcaneCircle/pixel-dungeon) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Arcane%20Dungeon&app=Arcane%20Dungeon)

Saves runs and shares a chat ranking; small text and buttons in places.

- **Rules not fully met:**
  - **Readable:** The ranking rows and the counters during the game are about 11-12 px.
  - **Easy to tap:** The buttons in the game's toolbar are about 40x47 px, the menu button about 30x25.
- **Start with:**
  - Enlarge the menu and toolbar buttons
  - Larger HUD and ranking text

<a id="arcanecircle-audiodash"></a>

### Audio Dash

**Not yet** · v1.1.0, quick check · [source](https://github.com/ArcaneCircle/AudioDash) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Audio%20Dash&app=Audio%20Dash)

Menu buttons are only about 25 px high, too small to tap comfortably.

- **Rules not met:**
  - **Easy to tap:** START is 58x21 px, OPTIONS 76x21 and UPLOAD 71x36.
- **Rules not fully met:**
  - **Readable:** Menu labels are 13.3 px.
- **Start with:**
  - Make Start, Upload song and Options at least 44 px high
  - Align the hit areas with the drawn buttons
  - Raise menu text to 14 px

<a id="baby-tracker"></a>

### Baby Tracker

**Not yet** · v0.1.1, quick check · [source](https://codeberg.org/h4kor/baby-tracker) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Baby%20Tracker&app=Baby%20Tracker)

Handy shared log, but it stays bright in dark mode and some text and buttons are small.

- **Rules not met:**
  - **Dark mode:** In dark mode the app stays white.
- **Rules not fully met:**
  - **Readable:** The time of each entry is grey and 13.3 px.
  - **Easy to tap:** The Edit button is 50x34 px and delete 37x34.
- **Start with:**
  - Add dark mode
  - Enlarge Edit and delete buttons
  - Raise entry times to 14 px and darken them

<a id="arcanecircle-backread"></a>

### Back Read

**Almost** · v2.2.0 · [source](https://github.com/ArcaneCircle/BackRead) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Back%20Read&app=Back%20Read)

Shared scoreboard works; answer buttons are a bit small.

- **Rules not fully met:**
  - **Readable:** The Tutorial text has a contrast of 2.7 and Scoreboard 2.4.
  - **Easy to tap:** The answer buttons are about 208x33 px.
  - **Nothing broken or unfinished:** While there are no scores, the scoreboard is a blank page.
- **Start with:**
  - Make answer buttons at least 44 px high
  - Show a 'no scores yet' line on an empty scoreboard
  - Keep Score/High Score boxes clear of the bottom edge on 640 px screens
  - Raise contrast of the Tutorial and Scoreboard text

<a id="alr86-bakht"></a>

### Bakht

**Not yet** · v1.2, quick check · [source](https://github.com/alr-rashidi/Bakht-webxdc/) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Bakht&app=Bakht)

The wheel works, but your typed options are gone every time you reopen it.

- **Rules not met:**
  - **Keeps your data:** Three options we typed were gone after reopening the app. app.js never stores them.
- **Rules not fully met:**
  - **Dark mode:** In dark mode the panels turn dark, but the background stays mid grey (the gradient in styles.css).
  - **Readable:** The white BAKHT title on yellow has a contrast of only 1.3 in light mode.
  - **Nothing broken or unfinished:** The page background stays grey, which looks like a CSS mistake.
- **Start with:**
  - Save the options and number range
  - Fix the grey page background
  - Fix title contrast

<a id="arcanecircle-balancefish"></a>

### Balance Fish

**Not yet** · v1.0.1, quick check · [source](https://github.com/ArcaneCircle/balance-fish) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Balance%20Fish&app=Balance%20Fish)

Progress is not saved, so closing the app starts the whole game over.

- **Rules not met:**
  - **Keeps your data:** Reopening returns to the main menu, and nothing is saved in the code.
- **Rules not fully met:**
  - **Nothing broken or unfinished:** A small dotted graph, which looks like debug output, is drawn in the bottom right corner.
- **Start with:**
  - Save level and progress
  - Remove the debug-looking graph in the bottom right corner

<a id="breisa-betterlist"></a>

### BetterList

**Not yet** · v1.1.2 · [source](https://github.com/breisa/betterlist) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20BetterList&app=BetterList)

Looks good, but members can permanently end up with different lists after concurrent edits.

- **Rules not met:**
  - **No big bugs in state sync:** Conflicting edits are resolved by the order in which they arrive, and that differs between members. With Ben offline, both edited 'Tea': after reopening, Alice had 'Soy' and Ben 'Oat'. Renaming the list at the same time left two different titles. Even with everyone online, the order of the items differed. applyOp in index.html (edit, rename, add) has no timestamp or tie-break.
  - **Easy to tap:** The checkbox is 22x22 px, and only the box itself ticks the item: tapping the text next to it starts editing. Delete is 24x24, header buttons 32x32, the input and Add 35 px high, menu rows 38 px.
- **Rules not fully met:**
  - **Clear about who sees what:** Nothing in the app says that the whole chat sees the list.
  - **Readable:** Weak contrast: ticked items 2.1 in light and 2.8 in dark mode, white 'Add' on blue 3.0 and 2.5, the text on the empty list 3.2, amounts 3.2. The hint on the empty list is 13 px.
- **Start with:**
  - Resolve edits, renames and order the same way for everyone (timestamp plus tie-break, or a CRDT)
  - Bigger checkbox, delete and header tap areas (44 px)
  - More contrast for checked items, the Add button and hints
  - Ask before or allow undo of Clear all
  - Say that the whole chat sees the list

<a id="anedroid-birthday-order"></a>

### Birthday order

**Not yet** · 1.2.1, quick check · [source](https://codeberg.org/anedroid/webxdc-birthday-order) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Birthday%20order&app=Birthday%20order)

Members can permanently disagree on who claimed a gift and who owns the list.

- **Rules not met:**
  - **Shares state properly:** When Alice and Ben both make the first entry offline, each app treats the other person as the list owner, and both lose their edit view.
  - **No big bugs in state sync:** Ben and Cleo both claimed 'Book' offline. Afterwards Ben sees it claimed by Cleo and Cleo sees it claimed by Ben, because main.js applies updates in the order they arrive.
  - **Easy to tap:** The claim checkbox is 20x20 px, and the rows are only about 30 px apart.
- **Rules not fully met:**
  - **Clear first screen:** There is no title or explanation, just a language menu, a date field and a form with Name and Link.
- **Start with:**
  - Resolve concurrent claims the same way on every device (order by timestamp or ID)
  - Decide the list owner consistently when two people add first
  - Enlarge the claim rows to 44px
  - Add a title and one line on how it works

<a id="arcanecircle-blackcat"></a>

### Black Cat on a Hot Tin Roof

**Not yet** · v1.0.0, quick check · [source](https://github.com/ArcaneCircle/blackcat) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Black%20Cat%20on%20a%20Hot%20Tin%20Roof&app=Black%20Cat%20on%20a%20Hot%20Tin%20Roof)

Landscape-only game shown as a small strip on an upright phone, with tiny text.

- **Rules not met:**
  - **Good on a phone:** On a 360x640 screen the game is a 360x200 strip and most of the screen is black.
  - **Readable:** The score and start text are about 10 px or less.
- **Rules not fully met:**
  - **Nothing broken or unfinished:** At game over it says 'press space to play', also on touch devices.
- **Start with:**
  - Fill the portrait screen or ask to rotate
  - Say 'tap to play' instead of 'press space' on touch
  - Enlarge HUD text

<a id="arcanecircle-breakout71"></a>

### Breakout 71

**Not yet** · v1.0.1, quick check · [source](https://github.com/ArcaneCircle/breakout71) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Breakout%2071&app=Breakout%2071)

An unfinished run is lost when the app is closed; no in-app list of friends' scores.

- **Rules not met:**
  - **Keeps your data:** A running game (level 1 with $11) was gone after reopening.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The chat says 'Alice scored 4', but Ben's menu shows no scores: renderScoreboard is never called.
  - **Easy to tap:** The menu button is 76x40 px and the score button 40x40.
- **Start with:**
  - Save the current run and resume it
  - Show the chat's highscores in the app
  - Make menu and score buttons at least 44 px

<a id="arcanecircle-arkanoid"></a>

### Brick Bounce

**Not yet** · v3.10.0 · [source](https://github.com/ArcaneCircle/arkanoid) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Brick%20Bounce&app=Brick%20Bounce)

Shares highscores well, but closing the app loses the running score and level.

- **Rules not met:**
  - **Keeps your data:** Reopening in the middle of a game set the score from 60 back to 0. Only highscores are saved, not the running game.
- **Rules not fully met:**
  - **Easy to tap:** The Restart button is 79x28 px.
- **Start with:**
  - Save the running score and level so reopening keeps them
  - Make Restart at least 44 px high
  - Centre the board on wide desktop windows

<a id="webxdc-calc"></a>

### Calc

**Not yet** · v1.1.0, quick check · [source](https://github.com/webxdc/calc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Calc&app=Calc)

In our test, someone who opened it later saw an empty sheet without the earlier edits. Also bright in dark mode.

- **Rules not met:**
  - **Shares state properly:** Cleo opened the app late and saw none of the cells that Alice had filled in.
  - **Dark mode:** In dark mode the app stays white.
  - **No big bugs in state sync:** Someone who joined late still saw an empty sheet after 8 seconds. The console says 'external diffs but model is not initialized yet'.
  - **Easy to tap:** The toolbar buttons are 28x28 px.
- **Rules not fully met:**
  - **Readable:** The column letters and the sheet name are 12 px.
- **Start with:**
  - Queue incoming updates until the spreadsheet engine has loaded, then apply them
  - Add dark mode
  - Enlarge toolbar buttons

<a id="nelson9608-calculator-xdc"></a>

### Calculator

**Not yet** · V1.0.0, quick check · [source](https://github.com/nelson9608/Calculator-xdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Calculator&app=Calculator)

Gives wrong answers: 0 − 5 + 1 shows 6, and 5 × + 3 shows 3.

- **Rules not met:**
  - **Nothing broken or unfinished:** Wrong results: '0-5+1' gives 6, '5×+3' gives 3 and '12 =' shows 0. A digit typed after a result is added to the end of it. The console shows one 404 error.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has only a name and no source_code_url.
  - **Works on Android, iOS and desktop:** Typing on a physical keyboard does nothing.
  - **Readable:** The white operators on orange have a contrast of 2.3.
- **Start with:**
  - Fix zero as first operand (0-5+1 gives 6)
  - Changing the operator must not compute with 0
  - Start a new number after =, and don't clear on = without an operator
  - Add source_code_url to manifest.toml, and fix the missing file (404 in the console)
  - Improve operator contrast
  - Accept typing on a physical keyboard

<a id="webxdc-calendar"></a>

### Calendar

**Not yet** · v2.0.0 · [source](https://codeberg.org/webxdc/calendar) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Calendar&app=Calendar)

If two people edit the same event at the same time, they permanently see different versions of it, and event text and buttons are too faint and small on a phone.

- **Rules not met:**
  - **No big bugs in state sync:** Alice, offline, renames 'Dinner' to 'Lunch' and Ben renames it to 'Supper'. Once Alice is online, she sees Supper, but Ben and someone who joins late see Lunch, also after reopening. The app applies the last edit received (t.events[n]=e.event in setUpdateListener), and that order differs between members. It happened both times we tried.
  - **Readable:** Event titles and details are white on the default orange #ffb200 (contrast 1.8), and the blue menu buttons have 2.6. The week view on phones uses 10 px text, the year view 6 to 9 px.
  - **Easy to tap:** On a 360 px wide screen previous and next are 51x26 px, Today 61x26, menu 31x26, close 25x25, menu buttons 33 px high and the date menus 60x33.
- **Rules not fully met:**
  - **Clear about who sees what:** No screen we opened says that events go to the whole chat.
  - **Good on a phone:** On a 360x640 screen the year in the event form is cut to '202', the Repeat menu loses its right edge, and the colour filter in the list runs off the edge.
  - **Clear first screen:** It opens on an empty week without an add button. Tapping a time slot creates an event, but nothing tells you so.
  - **Nothing broken or unfinished:** The title of the week reads '21 - Dec 27', and the console shows 'event not found' when someone edits an event that was deleted.
- **Start with:**
  - Give edits a deterministic order (e.g. timestamp plus member address) so simultaneous edits end the same for everyone
  - Use dark text on the orange events and stronger contrast on blue buttons; enlarge the week view text
  - Make header, close and form controls at least 44 px
  - Fix the clipped year, Repeat and colour filter fields at 360 px
  - Add a visible 'New event' button or hint, and say that events are shared with the chat

<a id="calendario"></a>

### Calendario

**Almost** · v0.1.3 · [source](https://github.com/freddi301/capibara-calendar) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Calendario&app=Calendario)

Syncs very well; needs the header overlap fixed, bigger buttons and an easier way to accept invitations.

- **Rules not fully met:**
  - **Phone width:** The page is 364 px wide on a 360 px screen, so it scrolls sideways a little.
  - **Good on a phone:** On 360 and 390 px wide screens the name of the weekday overlaps the arrow for the previous day.
  - **Easy to tap:** Today is 32x32 px, the day buttons 49x36, form fields 32 px high and Show all 66x26.
  - **Clear first screen:** You can accept or decline an event only with a long press, which nothing explains. The event page offers only Edit.
  - **Nothing broken or unfinished:** In the header, the name of the weekday overlaps the arrow. The console shows an InvalidStateError when the view changes.
- **Start with:**
  - Fix overlapping header on phones
  - Show Accept and Decline on the event page
  - Remove 4 px sideways scroll
  - Enlarge day and Today buttons

<a id="alr86-categories"></a>

### Categories

**Not yet** · v1.1 · [source](https://github.com/alr-rashidi/categories-webxdc/) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Categories&app=Categories)

A nice game when everyone stays in the app, but when any player reopens it during a round, everything the others have typed is erased.

- **Rules not met:**
  - **No big bugs in state sync:** 1) When Ben reopened the app during a round, the typed answers of Alice and Cleo were erased too: every incoming update redraws the page (render() in main.js) and the inputs aren't restored. 2) The host depends on load order: when the game config loaded 60 ms after the updates (a delay we added), Alice and Ben saw Cleo as host and Cleo saw Alice, so nobody could start. 3) Reopening sends old steps again: two reopens by Ben added 6 updates, including empty answers.
  - **Doesn't spam the chat:** One 3-player round gave 11 messages, including each 'submitted answers' and one 'Players count' each time someone opens the app. After the round, two reopens by Ben posted 4 more, including 'Ben submitted answers' for a round already over.
  - **Readable:** Labels, player names while judging, Correct/Wrong and most hints are 12 px. 'Player Answers' in the scoreboard is 10 px.
  - **Easy to tap:** Vote Kick is 79x20 px, the theme button 77x30, language 86x30, Correct and Wrong 142x37, and checkboxes 20x20 and 16x16.
  - **Nothing broken or unfinished:** Chat shows the raw words 'collectingVotes' and 'gameEnded' (texts missing in English). Creating a game says 'XDC Archive (Deflate) Built & Sent!'. The button reads '(Start Game)' with brackets. The first screen logs a 404 for game_config.json.
  - **Keeps your data:** Ben reopened while writing: all answers typed so far were gone. After the round, reopening shows the lobby instead of the scoreboard.
- **Rules not fully met:**
  - **Shares state properly:** Dan joined while the others were looking at the scoreboard, but landed in the lobby without any scores.
  - **Clear first screen:** It opens with a long technical settings form (1218 px tall at 360 px width) and the 'Share & Create Game' button at the very bottom. Nothing explains the game or that a new file goes to the chat.
- **Start with:**
  - Keep typed answers when an update arrives or the app is reopened
  - Decide the host the same way for everyone, independent of load order
  - Don't resend answers and judgments when old updates are replayed
  - Fewer chat messages, and add the missing English texts
  - Text of at least 14 px and buttons of at least 44 px
  - A simpler first screen with a short explanation
  - Show the current scores to people who join late

<a id="davidsm10-checkers"></a>

### Checkers

**Almost** · v1.0.0 · [source](https://github.com/davidsm10/checkers-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Checkers&app=Checkers)

Plays well in the chat; only small flaws like slightly small squares and Start button.

- **Rules not fully met:**
  - **Readable:** The text on the Start and Join buttons is 13.3 px.
  - **Easy to tap:** Squares are 42x43 px on a 360 px wide screen, and the Start and Join buttons are 35 px high.
- **Start with:**
  - Make Start/Join buttons 44 px with 14 px+ text
  - Let board squares reach 44 px (use full width)
  - Offer a new game after game over; fit landscape

<a id="webxdc-checklist"></a>

### Checklist

**Not yet** · v0.0.3, quick check · [source](https://codeberg.org/webxdc/checklist) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Checklist&app=Checklist)

Shares lists well, but has tiny checkboxes and ignores dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the screen stays the same bright blue.
  - **Readable:** White text on blue has a contrast of 3.0, ticked items 2.2.
  - **Easy to tap:** Checkboxes are 16x16 px, Add Item 64x30 and the menu 42x33.
- **Rules not fully met:**
  - **Clear about who sees what:** Nothing says that the items go to the whole chat.
- **Start with:**
  - Enlarge checkboxes and buttons
  - Add dark mode and raise contrast
  - Say that items are shared with the chat

<a id="arcanecircle-chess"></a>

### Chess

**Almost** · v2.4.0 · [source](https://github.com/ArcaneCircle/chess) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Chess&app=Chess)

Plays reliably in the chat; small misses: 42 px squares and a one-tap surrender.

- **Rules not fully met:**
  - **Readable:** The board coordinates have a contrast of 2.3.
  - **Easy to tap:** Squares are 42 px on a 360 px wide screen.
- **Start with:**
  - Ask before Surrender
  - Allow tap-to-move as well as dragging
  - Offer a new game after checkmate
  - Raise contrast of the board coordinates

<a id="arcanecircle-color-lines"></a>

### Color Lines

**Almost** · v3.2.0 · [source](https://github.com/ArcaneCircle/color-lines) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Color%20Lines&app=Color%20Lines)

Solid with shared scoreboard and dark look; 36 px cells and Restart without confirmation.

- **Rules not fully met:**
  - **Easy to tap:** The board cells are about 36 px.
- **Start with:**
  - Ask before Restart
  - Make board cells nearer 44 px

<a id="arcanecircle-pixel"></a>

### Color Pixel

**Not yet** · v0.5.0, quick check · [source](https://github.com/ArcaneCircle/pixel) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Color%20Pixel&app=Color%20Pixel)

Drawing syncs correctly, but the page is white in dark mode and pixels are tiny.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white.
  - **Easy to tap:** The 30x30 grid has cells of about 11 px on a 360 px wide screen, and we found no way to zoom.
- **Rules not fully met:**
  - **Clear about who sees what:** No text says that the canvas is shared with the chat.
  - **Clear first screen:** It opens on a bare grid without any instructions.
- **Start with:**
  - Follow dark mode
  - Add zoom or larger cells
  - Show a short hint and who has which colour
  - Say that the canvas is shared with the chat

<a id="arcanecircle-coloron"></a>

### Coloron

**Not yet** · v0.3.0, quick check · [source](https://github.com/ArcaneCircle/coloron) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Coloron&app=Coloron)

Tiny instruction text and tiny Play, Play again and Menu buttons.

- **Rules not met:**
  - **Readable:** Instructions and hints are only about 6-7 px high.
  - **Easy to tap:** Play is about 62x18 px, Play Again 60x13 and Menu 38x13.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The chat says 'Alice scored 1', but we found no scoreboard in the app.
- **Start with:**
  - Enlarge instructions to 14 px and buttons to 44 px
  - Show a shared best-score list

<a id="r10s-congrats"></a>

### Congrats!

**Not yet** · 1.0.1, quick check · [source](https://codeberg.org/r10s/congrats) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Congrats%21&app=Congrats%21)

Shared greeting works well, but the card stays white in dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the card stays white (styles.js sets colours only by confetti style).
- **Rules not fully met:**
  - **Readable:** The hint is 13 px in light grey (#aaa) on white.
  - **Easy to tap:** The menu to choose a style is 84x23 px.
  - **Clear first screen:** You see a greeting, and the hints that you can tap to change it are very faint.
- **Start with:**
  - Follow the device's dark mode
  - Darken the grey 13 px hint text
  - Make the style picker taller

<a id="bespinas-conviu"></a>

### Conviu

**Not yet** · v2.0.1 · [source](https://codeberg.org/bespinas/conviu) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Conviu&app=Conviu)

If two people mark a chore done at once, one completion is lost.

- **Rules not met:**
  - **No big bugs in state sync:** Alice and Ben both tapped Done on 'Trash' while offline. Afterwards the history shows only Ben, for both of them.
- **Rules not fully met:**
  - **Readable:** The white text on 'Done' has a contrast of 3.2.
  - **Easy to tap:** The Done and Details buttons are 71x40 px.
  - **Clear first screen:** With no entries yet, the app is a blank page with three icons without labels.
- **Start with:**
  - Store each completion as its own entry so simultaneous ones both survive
  - Add an empty-state hint
  - Make Done and Details 44 px high with more contrast

<a id="arcanecircle-coupahoo"></a>

### Coup Ahoo

**Not yet** · v0.3.0, quick check · [source](https://github.com/ArcaneCircle/coup-ahoo) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Coup%20Ahoo&app=Coup%20Ahoo)

Game is far wider than a phone screen; most of it is cut off.

- **Rules not met:**
  - **Phone width:** On a 360x640 screen the page is 801x1424 px, so text is cut off in the middle of words.
  - **Good on a phone:** Only a corner of the start screen is visible on a phone.
  - **Readable:** The title and 'Lets start by rolling' are cut off.
  - **Nothing broken or unfinished:** The start screen can't be used on a phone, because most of it is outside the screen.
- **Start with:**
  - Scale the game to the screen width and height

<a id="alr86-crab-fit"></a>

### Crab.Fit

**Almost** · v1.1 · [source](https://github.com/alr-rashidi/crab-fit-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Crab.Fit&app=Crab.Fit)

Works well between members; noon shows as "0:00 PM", small buttons and text, no source link.

- **Rules not fully met:**
  - **Complete manifest:** source_code_url is empty in manifest.toml.
  - **Readable:** Buttons and labels are 10 to 12 px.
  - **Easy to tap:** Grid cells are 80x32 px, Select all 91x32, Back 82x38 and the week arrows 24x40.
  - **Nothing broken or unfinished:** The row for noon is labelled 0:00 PM instead of 12:00 PM (hour % 12).
- **Start with:**
  - Show noon as 12:00 PM
  - Add source_code_url
  - Raise text to 14 px and buttons to 44 px

<a id="arcanecircle-crashdown"></a>

### Crashdown

**Almost** · v1.0.0 · [source](https://github.com/ArcaneCircle/crashdown) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Crashdown&app=Crashdown)

Works; no instructions or live score, smallish blocks, and a running game is lost on closing.

- **Rules not fully met:**
  - **Easy to tap:** The blocks are 36 px on a 360 px wide screen.
  - **Clear first screen:** There are no instructions; blocks just start falling.
  - **Nothing broken or unfinished:** Tapping the preview row causes a TypeError in the console, and no score is shown during play.
  - **Keeps your data:** Reopening drops the running game; only the best score stays.
- **Start with:**
  - Add a one-line how-to and a live score
  - Keep the running game on reopen, or start on tap
  - Ignore taps on the preview row
  - Make blocks larger on narrow phones

<a id="jooray-d21poll"></a>

### D21 Poll

**Not yet** · v1.0, quick check · [source](https://github.com/jooray/d21poll) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20D21%20Poll&app=D21%20Poll)

Voting works, but it stays bright in dark mode and vote boxes are tiny.

- **Rules not met:**
  - **Dark mode:** In dark mode the card stays bright white.
  - **Easy to tap:** The plus and minus checkboxes are 13x13 px, View Results 92x17 and the inputs 21 px high.
- **Rules not fully met:**
  - **Clear about who sees what:** Nothing says that the chat can see the votes.
  - **Readable:** The white text on blue buttons has a contrast of 3.1.
- **Start with:**
  - Add dark mode
  - Make vote controls at least 44 px
  - Darken button blue
  - Say that votes are visible to the chat

<a id="alr86-dartic-phone"></a>

### DarticPhone

**Not yet** · v1.1, quick check · [source](https://github.com/alr-rashidi/dartic-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20DarticPhone&app=DarticPhone)

On a 640 px phone the drawing screen pushes Undo and Done below the bottom edge.

- **Rules not met:**
  - **Good on a phone:** On a 360x640 screen the Done button is below the visible area (its bottom edge is at 756 px) and Undo is cut off. You have to scroll inside the page to reach them.
- **Rules not fully met:**
  - **Knows who you are:** The app still asks for a name, although it fills in the one from the messenger.
  - **Readable:** The Host and Waiting labels are 12-13 px, and the hourglass counter has a contrast of 2.3.
  - **Easy to tap:** The theme button is 38x32 px, language 60x32, Undo 40x40 and the kick button ✖ 11x16.
  - **Nothing broken or unfinished:** The title in the header overlaps the theme button on 360 and 390 px wide screens.
- **Start with:**
  - Fit canvas, tools and Done button inside the screen height
  - Stop the header title overlapping the theme button
  - Enlarge the kick button and theme/language buttons to 44 px
  - Use the messenger's name without asking, and raise small labels to 14 px

<a id="data-dealer-casual"></a>

### Data Dealer

**Almost** · v0.6.0 · [source](https://github.com/experintellia/data_dealer) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Data%20Dealer&app=Data%20Dealer)

Works well in the chat; low tab contrast, small text and buttons, overlapping buttons in About.

- **Rules not fully met:**
  - **No big bugs in state sync:** The database bar read 83% before reopening and 86% after. Cash, level and contacts stayed the same.
  - **Good on a phone:** In the About dialog, Close overlaps Export/Import, and the GitHub link is cut off.
  - **Readable:** Tabs are 13 px, white on light blue (contrast 2.1). Names are 11 px and map labels even smaller.
  - **Easy to tap:** The zoom buttons are about 25x25 px, the button that closes popups about 32 px and the About links 25 px high.
  - **Nothing broken or unfinished:** The console shows 404 errors, and buttons in the About dialog overlap.
- **Start with:**
  - Raise tab contrast and enlarge small labels
  - Enlarge zoom and close buttons to 44 px
  - Fix overlapping buttons in About
  - Keep the database bar the same after reopening (83% became 86%)

<a id="data-dealer-hq"></a>

### Data Dealer HQ

**Almost** · v0.6.0 · [source](https://github.com/experintellia/data_dealer) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Data%20Dealer%20HQ&app=Data%20Dealer%20HQ)

Works well in the chat; low tab contrast, small text and buttons, overlapping buttons in About.

- **Rules not fully met:**
  - **No big bugs in state sync:** The database bar read 83% before reopening and 86% after. Cash, level and contacts stayed the same.
  - **Good on a phone:** In the About dialog, Close overlaps Export/Import, and the GitHub link is cut off.
  - **Readable:** Tabs are 13 px, white on light blue (contrast 2.1). Names are 11 px and map labels even smaller.
  - **Easy to tap:** The zoom buttons are about 25x25 px, the button that closes popups about 32 px and the About links 25 px high.
  - **Nothing broken or unfinished:** The console shows 404 errors, and buttons in the About dialog overlap.
- **Start with:**
  - Raise tab contrast and enlarge small labels
  - Enlarge zoom and close buttons to 44 px
  - Fix overlapping buttons in About
  - Keep the database bar the same after reopening (83% became 86%)

<a id="dc09-dclogin"></a>

### dclogin:// generator

**Almost** · v1.1.0 · [source](https://codeberg.org/DarkCat09/dclogin) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20dclogin%3A%2F%2F%20generator&app=dclogin%3A%2F%2F%20generator)

Works well and stays on the device; needs a source link in the manifest and slightly taller fields.

- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has no source_code_url.
  - **Readable:** The blue of links has slightly too little contrast in dark mode.
  - **Easy to tap:** Inputs are 27 px high, the button 33 px and the IMAP and SMTP rows about 20 px.
  - **Nothing broken or unfinished:** A very long password shows a raw error, '... too big to be stored in a QR Code', in an alert.
- **Start with:**
  - Add source_code_url to manifest.toml
  - Make inputs, button and IMAP/SMTP rows at least 44 px
  - Add a line saying what the link is for
  - Show a friendlier message when the data doesn't fit in a QR code

<a id="rtn-decker"></a>

### Decker

**Not yet** · v1.5.0, quick check · [source](https://codeberg.org/rtn/decker-xdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Decker&app=Decker)

The desktop-style editor appears very small on phones, so its text is hard to read.

- **Rules not met:**
  - **Phone width:** There is no viewport meta tag, so the page is laid out 980 px wide on a 360 px screen.
  - **Good on a phone:** The window uses only about 210x121 px of a 360x640 screen, and the rest is black.
  - **Readable:** On a 360x640 screen the menu and hint texts are only a few pixels high.
  - **Easy to tap:** The menu items and the Credits and Tour buttons are only about 10 px high.
- **Rules not fully met:**
  - **Dark mode:** The area around it is black, but the deck window stays white.
  - **Clear first screen:** The hint 'Start a new deck' is too small to read.
- **Start with:**
  - Add a device-width viewport meta tag and scale the deck to the screen
  - Offer touch-sized menus and buttons

<a id="alr86-sudoku"></a>

### Delta Sudoku

**Not yet** · v1.1 · [source](https://github.com/alr-rashidi/delta-sudoku-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Delta%20Sudoku&app=Delta%20Sudoku)

The 12×12 board is cut off, shared puzzle progress gets lost, and old best times drop out.

- **Rules not met:**
  - **No big bugs in state sync:** The list keeps only the 20 newest results, so after 20 slower ones the fastest times disappear.
  - **Good on a phone:** The 12x12 board is cut off on 360 and 390 px wide screens: the last column and row are hidden.
  - **Keeps your data:** Reopening a puzzle that someone sent restarts it from scratch. Normal games continue where you left off.
- **Rules not fully met:**
  - **Readable:** The digits that show how many are left are 10.4 px.
  - **Easy to tap:** Cells are 29 px on 12x12 boards and 34 to 38 px on others; the number keys are 34 px wide on 9x9.
  - **Nothing broken or unfinished:** The word 'Challenge' is wider than its button, and the console shows 404 errors for puzzle.json.
- **Start with:**
  - Fit the whole 12×12 board on a phone
  - Don't overwrite saved progress when a shared puzzle reopens
  - Keep the best times instead of the 20 newest results
  - Fit 'Challenge' in its button, label icon buttons
  - Enlarge the small digit counters to 14 px

<a id="wginolas-deltatiddly"></a>

### DeltaTiddly

**Not yet** · v0.0.4 · [source](https://codeberg.org/wginolas/deltatiddly) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20DeltaTiddly&app=DeltaTiddly)

Simultaneous or offline edits leave members with different text for good; phone buttons are tiny.

- **Rules not met:**
  - **No big bugs in state sync:** When two people edit the same entry while one is offline, each ends up with the other's text, also after reopening. Deleting while someone else edits also ends differently for each.
  - **Easy to tap:** The new, settings, save and export buttons are 21x25 px, edit and close about 33x39.
- **Rules not fully met:**
  - **Good on a phone:** On a phone the app opens scrolled past the sidebar, so the button for a new entry is above the visible area.
  - **Readable:** The date is 12.6 px with a contrast of 1.8, and the tabs in the sidebar are 11.9 px.
  - **Nothing broken or unfinished:** The console prints 'XXX saveTiddler' debug lines in normal use.
  - **Keeps your data:** An entry you are still editing is gone after reopening. Saved entries stay.
- **Start with:**
  - Make every member end with the same text after concurrent edits and deletes
  - Enlarge the toolbar buttons to 44 px
  - Keep the dark palette choice personal, or follow the device
  - Keep unsaved drafts
  - Darken the date text, remove debug logging

<a id="bespinas-divvy-bill"></a>

### Divvy Bill

**Not yet** · v2.3.0 · [source](https://codeberg.org/bespinas/divvy-bill) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Divvy%20Bill&app=Divvy%20Bill)

Cancelling an edit with Back still changes the amounts on your own screen, so members see different debts, and correct manual splits can be refused.

- **Rules not met:**
  - **No big bugs in state sync:** Leaving an edit with '< Back' keeps the unsaved changes on that device: Alice opened 'Pizza 30.00', typed 'Oops' and 99, and pressed Back. She then saw Oops 99.00 while Ben still saw Pizza 30.00, until she reopened the app. The form edits the stored expense object directly (getById and oninput: n.get().value=...).
  - **Easy to tap:** '< Back' and 'Settings >', the only way between those screens, are 20 px high, and the split checkboxes 18x20.
  - **Nothing broken or unfinished:** 1) A manual split refuses correct sums: 30.30 split into 10.10 + 20.20 + 0 gives 'The split amounts don't add up', because floating-point sums are compared exactly. 2) Add in the settings with an empty name creates a user without a name and posts ' joined'. 3) A title being typed in the settings is lost when someone else's update arrives.
- **Rules not fully met:**
  - **Readable:** In light mode white on #a984a1 has a contrast of 3.2 (amounts, inactive tabs, Settle and Save). In dark mode the red Leave button has 3.9.
- **Start with:**
  - Edit a copy of the expense, so Back really cancels
  - Compare manual split sums in cents or with the decimal library already included
  - Make Back, Settings and the split rows at least 44 px high to tap
  - Reject empty user names, and keep typed settings text when updates arrive
  - Send only the new changes instead of the whole state each time
  - Darken the light purple behind white text; confirm before deleting

<a id="davidsm10-docs-browser"></a>

### Docs browser

**Not yet** · v1.0.0, quick check · [source](https://github.com/davidsm10/docs-browser) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Docs%20browser&app=Docs%20browser)

Search results and the search box are only about 26 px high.

- **Rules not met:**
  - **Easy to tap:** Search results are only 26 px apart, the search field is 25 px high and buttons are 30x30.
- **Rules not fully met:**
  - **Keeps your data:** Reloading returns to the overview instead of the page you had open.
- **Start with:**
  - Make search results, search box and tree rows at least 44 px
  - Label the menu and arrow buttons
  - Reopen on the last page read

<a id="arcanecircle-dogspinner"></a>

### DOG SPINNER

**Has the badge** · v0.1.0 · [source](https://github.com/ArcaneCircle/dogspinner) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20DOG%20SPINNER&app=DOG%20SPINNER)

A tidy toy: opens at once, crank works by touch and mouse, no problems found.

- **Ideas:**
  - Optional: fit the crank in landscape

<a id="alr86-dont-miss-the-lyrics"></a>

### Don't Miss The Lyrics!

**Almost** · v1.01 · [source](https://github.com/alr-rashidi/dont-miss-the-lyrics-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Don%27t%20Miss%20The%20Lyrics%21&app=Don%27t%20Miss%20The%20Lyrics%21)

Nice and dark; small texts and buttons, and the win rate always reads 100%.

- **Rules not fully met:**
  - **Does what you'd expect in a chat:** Sending a game works, but its chat message has no name in it, and the receiver's progress restarts on reopening.
  - **Readable:** Tab labels and hints are 10 px.
  - **Easy to tap:** Make Challenge is 30 px high, the shift buttons 26 px, Skip 34 px and Play 42 px.
  - **Nothing broken or unfinished:** The win rate always reads 100%, because the code counts only successful games.
- **Start with:**
  - Put the player's name in the chat message
  - Count skips and failures in 'Community Win Rate'
  - Raise 10 px tab labels and 26-36 px buttons

<a id="arcanecircle-draw"></a>

### Draw

**Not yet** · v3.4.0, quick check · [source](https://github.com/ArcaneCircle/draw) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Draw&app=Draw)

Stays white in dark mode and toolbar buttons are only 28 px.

- **Rules not met:**
  - **Dark mode:** In dark mode the whole screen stays white.
  - **Easy to tap:** The undo, redo, reset and menu buttons are 28x28 px.
- **Start with:**
  - Add a dark theme
  - Make toolbar buttons at least 44 px
  - Label pencil, eraser, fill and menu buttons

<a id="webxdc-editor"></a>

### Editor

**Not yet** · v3.2.0 · [source](https://codeberg.org/webxdc/editor) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Editor&app=Editor)

Shared editing is solid, but its two menus are only 25 px high to tap.

- **Rules not met:**
  - **Easy to tap:** The menu button is 19x25 px and the 'Paragraph' menu 85x25, and they hold undo, export, headings and lists. Icons and menu rows are 41 px high.
- **Rules not fully met:**
  - **No big bugs in state sync:** When two people start typing in the same empty paragraph at the same moment, a first character can be doubled or lost ('00123456789', 'mmap'); it happened in 4 of 5 tries. Everyone still sees the same text, and all other edits stayed in sync.
  - **Clear about who sees what:** The first screen is an empty page with a toolbar. Nothing in the app says that the whole chat sees the text.
  - **Nothing broken or unfinished:** On a 360 px wide screen, 'saved' becomes 'changed' on the first key press and wraps: the toolbar grows from 46 to 87 px, pushes the text down and stays that high. The bold, italic and code buttons are missing until you tap into the text. The console shows a TextSelection warning on reopening.
- **Start with:**
  - Make the hamburger and Paragraph menus at least 44 px high, and the 41 px icons and rows too
  - Keep the toolbar one row high at 360 px when the status changes
  - Say on the empty page that everyone in the chat can read and edit, with a 'start writing' hint
  - Look into the doubled or lost first character in an empty paragraph
  - Use real buttons in the toolbar

<a id="webratte-event-countdown"></a>

### Event Countdown

**Not yet** · v1.1.1, quick check · [source](https://github.com/webratte/Event-Countdown) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Event%20Countdown&app=Event%20Countdown)

Countdowns are shared, but it stays bright in dark mode and form buttons are tiny.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays light grey.
  - **Easy to tap:** Save & send is 101x23 px, Delete Entry 99x23 and the fields are 29 px high.
- **Rules not fully met:**
  - **Clear about who sees what:** Only the button 'Save & send' hints that others will see the entry.
  - **Readable:** The author line and the version are 10 px.
  - **Clear first screen:** The empty card says 'Add an Event', but doesn't look like a button.
  - **Nothing broken or unfinished:** The page looks unstyled, and there is room for only six events.
- **Start with:**
  - Add dark mode
  - Enlarge buttons and fields to 44 px
  - Check that two events added at the same time both survive (we didn't test this)
  - Say that events are shared with the chat, and make 'Add an Event' look like a button

<a id="simon-event-planner"></a>

### Event Planner

**Not yet** · v0.0.0, quick check · [source](https://github.com/Simon-Laux/event-planner-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Event%20Planner&app=Event%20Planner)

Voting syncs well, but it ignores dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white.
- **Rules not fully met:**
  - **Readable:** The green and amber counts have a contrast of 3.3 and 2.9.
  - **Easy to tap:** The vote buttons are 40x40 px, and the buttons to switch the view 36x36.
- **Start with:**
  - Add dark mode
  - Enlarge buttons

<a id="excalidraw"></a>

### Excalidraw

**Not yet** · v1.2.0 · [source](https://github.com/omidz4t/excalidraw-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Excalidraw&app=Excalidraw)

Drawings are lost if you close without tapping Save; auto-save is off by default.

- **Rules not met:**
  - **Keeps your data:** After drawing a rectangle and reopening without Save, the canvas was empty, and someone who joined late saw nothing.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has no source_code_url.
  - **Clear about who sees what:** The first screen does not say that the others see your strokes and cursor live. Only Help and the menu mention the chat.
  - **Good on a phone:** On a 360 px wide screen the 'More tools' button is half cut off.
  - **Readable:** The text on the 'Save' button has a contrast of 3.6.
  - **Easy to tap:** The tools in the toolbar are 36 px, undo and redo 32 px, and only 16 px of More tools are visible.
  - **Nothing broken or unfinished:** Strokes drawn by others landed outside the visible area until the viewer tapped 'Scroll back to content'.
- **Start with:**
  - Keep unsaved drawings on the device, or auto-save by default and on close
  - Show viewers new strokes instead of leaving them off-screen
  - Add source_code_url
  - Fit the toolbar in 360 px and use 44 px buttons

<a id="featherwiki"></a>

### FeatherWiki

**Not yet** · 1.0, quick check · [source](https://codeberg.org/canteen/featherwiki--webxdc.git) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20FeatherWiki&app=FeatherWiki)

Stays bright white in dark mode; buttons and editor tools are small.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white and light grey.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The chat message 'updated `<wiki>`: `<page>`' has no href, so tapping it does not open that page.
  - **Readable:** The hint in the editor is 12.8 px.
  - **Easy to tap:** New Wiki is 110x29 px, Dump wiki 98x28, Show Menu 109x28, and the editor buttons are 28 px high.
- **Start with:**
  - Add a dark colour scheme
  - Make buttons at least 44px high
  - Open the changed page when someone taps 'Alice updated …' in the chat (href in sendUpdate)

<a id="arcanecircle-filesync"></a>

### File Sync

**Not yet** · v0.1.0, quick check · [source](https://github.com/ArcaneCircle/filesync) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20File%20Sync&app=File%20Sync)

File syncing works, but the whole app stays white in dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the screen stays white.
- **Rules not fully met:**
  - **Clear about who sees what:** The screen does not say that files go to the whole chat.
- **Start with:**
  - Add a dark theme
  - Confirm before deleting a file
  - Label the add button
  - Say that files are shared with the whole chat, and sync only while others have the app open

<a id="arcanecircle-c4"></a>

### Four in a Row

**Almost** · v1.2.0 · [source](https://github.com/ArcaneCircle/c4) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Four%20in%20a%20Row&app=Four%20in%20a%20Row)

Plays well in the chat; small glitches: two people joining at the same moment can get stuck, and it isn't clear how to start a new game.

- **Rules not fully met:**
  - **No big bugs in state sync:** When two people join while offline, each sees only the other as joined, and both are stuck until they reopen the app and press Join again.
  - **Readable:** 'Send Again' is 13 px with a contrast of 3.7, and the winner's name in red on the blue board is hard to read.
  - **Easy to tap:** Board columns are 36 px wide on a 360 px screen.
  - **Nothing broken or unfinished:** The intro says 'a clon of' instead of 'a clone of', and nothing tells you to tap the winner text for a new game.
- **Start with:**
  - Keep both players when two join at once
  - Add a visible New game button for the players
  - Fix the 'clon' typo
  - Widen the columns on small screens
  - Raise contrast of 'Send Again' and the winner's name

<a id="arcanecircle-fspider"></a>

### fSpider

**Not yet** · v1.4.0, quick check · [source](https://github.com/ArcaneCircle/fSpider) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20fSpider&app=fSpider)

Cards and settings controls are too small to read or tap comfortably on a phone.

- **Rules not met:**
  - **Readable:** On a 360 px wide screen the ranks in the card corners are about 6 px high. Panel titles are 10.9 px.
  - **Easy to tap:** Cards are 33 px wide, checkboxes 13x13, the crosses that close panels about 10 px and the gear 38x29.
- **Rules not fully met:**
  - **Good on a phone:** On an upright phone the lower two thirds of the screen stay empty while the cards are tiny.
  - **Nothing broken or unfinished:** The console shows 'ReferenceError: System is not defined' every time the app opens.
- **Start with:**
  - Use larger card corners on narrow screens
  - Enlarge settings controls
  - Fix the 'System is not defined' error
  - Use the empty lower part of the screen

<a id="grzgrz-fundit"></a>

### Fund It!

**Not yet** · v1.0.1, quick check · [source](https://codeberg.org/Grzegorz/FundIt) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Fund%20It%21&app=Fund%20It%21)

Card text is as small as 9 px.

- **Rules not met:**
  - **Readable:** During the game, card names are 8.8 px and the deck counters 9 px.
- **Rules not fully met:**
  - **Easy to tap:** The menu buttons are 36-37 px high.
- **Start with:**
  - Enlarge card and counter text to 14 px
  - Make menu buttons 44 px

<a id="arcanecircle-back-up"></a>

### Get Back Up

**Not yet** · v1.2.0, quick check · [source](https://github.com/ArcaneCircle/back-up) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Get%20Back%20Up&app=Get%20Back%20Up)

A new best score is lost if you close the app without pressing the X button.

- **Rules not met:**
  - **Shares state properly:** After reaching a best score of 1, no update was sent, and after reopening BEST was 0.
  - **Does what you'd expect in a chat:** Best scores are shared only when you leave with the X button (js/core.js:247). Closing the app shares nothing.
  - **Keeps your data:** BEST went from 1 to 0 after reopening, because setScore runs only in quitGame.
- **Start with:**
  - Save and share the best score as soon as it rises, not only on quit

<a id="ordered-shopping-list"></a>

### Grocery Board

**Not yet** · v0.4.0 · [source](https://github.com/experintellia/ordered-shopping-list) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Grocery%20Board&app=Grocery%20Board)

The list itself syncs well, but when two people reorder the aisles at the same time every aisle is permanently listed twice; buttons are also small and light-mode contrast is weak.

- **Rules not met:**
  - **No big bugs in state sync:** When Alice and Ben each moved an aisle while Alice was offline, all 11 aisles were listed twice for both, also after reopening and for someone who joined late. Moving one again later made it 33. It happened both times we tried. Adding the same new group at once also gave it twice. ic() deletes the whole order and inserts it again, so two inserts at the same time both stay. Changes to items stayed in sync.
- **Rules not fully met:**
  - **Readable:** In light mode white on green has a contrast of 2.2 (Add button, active aisle). Aisle headings are 13 px with 3.2, and the text on the empty list has 3.2 too. Settings headings are 12 px.
  - **Easy to tap:** Settings is 38x32 px, Aisles 66x32 and List/Columns 162x30. The item menu is 36x32 inside a row that ticks the item if you miss. The add field and Add button are 42 px high.
- **Start with:**
  - Fix the aisle order so concurrent reorders can't duplicate aisles, and clean up lists that already have duplicates
  - Don't add a group twice when two people create the same one
  - Make the header buttons, List/Columns and the item menu at least 44 px high
  - Raise light-mode contrast: white on green, grey headings and empty text
  - Keep items ticked by others visible until restart, as the setting says; add an undo for swipe-delete

<a id="guile-hoot-meta-repl"></a>

### Guile Hoot Metacircular REPL

**Not yet** · 0.2.0, quick check · [source](https://codeberg.org/breatheoutbreathein/guile-hoot-meta-repl) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Guile%20Hoot%20Metacircular%20REPL&app=Guile%20Hoot%20Metacircular%20REPL)

No phone layout: the page renders 980 px wide, so text is tiny.

- **Rules not met:**
  - **Phone width:** There is no viewport meta tag, so the page is laid out 980 px wide on a 360 px phone.
  - **Good on a phone:** On a phone the desktop layout is shrunk to about a third.
  - **Readable:** Because the page is shrunk, 16 px text shows as about 6 px.
- **Rules not fully met:**
  - **Clear first screen:** The welcome text gives examples, but is tiny on a phone.
- **Start with:**
  - Add `<meta name=viewport content="width=device-width, initial-scale=1">`
  - Then check text is at least 14 px and the prompt is easy to reach
  - Add a run button for touch keyboards

<a id="halvsies"></a>

### Halvsies

**Not yet** · v0.3.0 · [source](https://github.com/experintellia/Halvsies) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Halvsies&app=Halvsies)

Looks great, but money data goes wrong when two people act at once: an edited amount can be silently undone, and a payment both people record counts twice and can't be removed.

- **Rules not met:**
  - **No big bugs in state sync:** 1) Saving an edit sends the whole expense: Alice renamed 'Dinner' while offline, Ben changed it from $100 to $140, and afterwards both saw $100 without a hint. The same happens online when two people have the form open (updateExpense: i.set(t,{...a,...n})). 2) Ben tapped 'Mark as paid' while Alice, offline, tapped 'Mark as received' for the same $50. Both were counted, so Alice then 'owed' Ben $50, and we found no way to delete a recorded payment.
- **Rules not fully met:**
  - **Clear about who sees what:** 'Everyone in this chat can see your payment details and note' appears only after you saved a payment method or note. Before that, the IBAN form says nothing about who sees it.
  - **Readable:** Longer explanations (setup page, payment hints) and 'Your share' are 13 px and tab labels 11.5 px. White initials on some avatars have a contrast of 2.6 to 3.2.
- **Start with:**
  - Save only the fields that were changed, so two edits of one expense both survive
  - Show recorded payments and let people delete them; avoid counting the same payment twice when both sides record it
  - Show 'Everyone in this chat can see…' before the first payment detail is entered
  - Use at least 14 px for explanations

<a id="r10s-hextris"></a>

### Hextris

**Almost** · 1.4.0 · [source](https://codeberg.org/r10s/hextris) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Hextris&app=Hextris)

Plays well with shared highscores on touch and desktop; the start hint is pale.

- **Rules not fully met:**
  - **Readable:** The hint at the start of the game is pale grey on light grey.
- **Start with:**
  - Make the start hint darker
  - Add patterns or a colour-blind option

<a id="webratte-i-got-time"></a>

### I got time

**Not yet** · v1.0.1, quick check · [source](https://github.com/webratte/I-got-time) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20I%20got%20time&app=I%20got%20time)

Voting syncs, but it stays bright in dark mode and buttons are only 21 px tall.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays light grey.
  - **Easy to tap:** Suggest dates is 129x21 px, Save and send 105x21 and the date fields 149x21.
- **Rules not fully met:**
  - **Clear about who sees what:** The start screen describes voting as a group, but nothing says that the whole chat sees your entries.
  - **Readable:** The author line is 10 px.
  - **Nothing broken or unfinished:** The page looks unstyled, and empty columns show '------'.
- **Start with:**
  - Add dark mode
  - Make buttons, fields and vote cells at least 44 px
  - Hide unused columns
  - Say that votes are shared with the chat

<a id="arcanecircle-idlenecromancer"></a>

### Idle Necromancer

**Not yet** · v1.0.0, quick check · [source](https://github.com/ArcaneCircle/IdleNecromancer) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Idle%20Necromancer&app=Idle%20Necromancer)

Landscape layout shrunk into a portrait phone: text and cards are tiny.

- **Rules not met:**
  - **Good on a phone:** On a 360x640 screen the game is a 360x210 strip in the middle, and two thirds of the screen are black.
  - **Readable:** Stats and card labels are only about 4-5 px high on a 360 px wide screen.
  - **Easy to tap:** Card cells are about 27x40 px and the buy buttons about 23-35 px high.
- **Rules not fully met:**
  - **Clear first screen:** Nothing explains what to tap or drag.
- **Start with:**
  - Add a portrait layout with 14 px text and 44 px cards
  - Explain the first action

<a id="befrost-ignota"></a>

### Ignota

**Not yet** · v1.0.1, quick check · [source](https://codeberg.org/befrost/ignota) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Ignota&app=Ignota)

Scores aren't shared or saved, and the page lacks a viewport tag so it renders shrunken.

- **Rules not met:**
  - **Does what you'd expect in a chat:** The game counts your score, but doesn't use webxdc at all, so there is no highscore shared with the chat.
  - **Keeps your data:** Nothing is stored in the code, and reopening showed a blank selection again.
- **Rules not fully met:**
  - **Phone width:** There is no viewport meta tag, so the page is laid out 980 px wide and shrunk to about a third on a phone.
  - **Readable:** 'START', 'SOL#' and 'FA#' don't fit into their buttons, and the grey 'Select the notes' is dim on black.
  - **Easy to tap:** The note keys are about 35x57 px on a 360 px wide screen.
  - **Clear first screen:** 'Select the notes' helps, but nothing explains '0 [0/0 0%]' and the '3' you can change.
  - **Nothing broken or unfinished:** The labels of some buttons ('START', 'SOL#', 'FA#') are wider than the buttons.
- **Start with:**
  - Share a highscore with the chat
  - Save selection and score
  - Add a viewport meta tag
  - Keep labels inside their buttons

<a id="image-album"></a>

### Image Album

**Not yet** · 1.4, quick check · [source](https://codeberg.org/quandang/ImageAlbum) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Image%20Album&app=Image%20Album)

White in dark mode, tiny buttons, and the album vanishes from view after reopening.

- **Rules not met:**
  - **Dark mode:** In dark mode the screen stays white.
  - **Easy to tap:** The + and - for the cell size are 23x23 px, Cut 36x23, Send 46x23 and the sliders 16 px high.
- **Rules not fully met:**
  - **Readable:** Slider labels and buttons are 12.8-13.3 px.
  - **Clear first screen:** You see sliders for Speed and Quality, but no hint about what the app does.
  - **Keeps your data:** After adding two images and reopening, the album was empty. The images were only under 'Paste (2)', and one Paste restored just one.
- **Start with:**
  - Add a dark theme
  - Make buttons and sliders at least 44 px
  - Show the album again after reopening instead of parking it under Paste

<a id="alr86-image-compressor"></a>

### Image compressor

**Not yet** · v1.1, quick check · [source](https://github.com/alr-rashidi/image-compressor-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Image%20compressor&app=Image%20compressor)

Works and follows dark mode, but its two main sliders are only 13 px tall.

- **Rules not met:**
  - **Easy to tap:** The quality and size sliders are 148x13 px and the format menu is 36 px high.
- **Rules not fully met:**
  - **Good on a phone:** On a 360x640 screen the message field is cut to 'Message T' and the send bar covers the preview.
  - **Nothing broken or unfinished:** There is a typo: 'Recommanded' should be 'Recommended'.
- **Start with:**
  - Make the quality and size sliders at least 44 px tall
  - Give the preview and message field more room at 360x640
  - Fix the 'Recommanded' typo

<a id="zalexanninev15-ittools"></a>

### IT-Tools

**Not yet** · v2024.10.22-7ca5933-r2, quick check · [source](https://codeberg.org/Zalexanninev15/IT-Tools) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20IT-Tools&app=IT-Tools)

At phone width, switches cover option labels in the first tool.

- **Rules not met:**
  - **Good on a phone:** On a 360x640 screen the labels 'Numbers' and 'Symbols' are partly hidden under the switches.
  - **Readable:** The labels of the token generator can't be read where the switches overlap them, and 'All the tools' has a contrast of 2.3.
- **Rules not fully met:**
  - **Easy to tap:** The links in the sidebar are 17 px high and the header buttons 34 px.
- **Start with:**
  - Stack the token generator options on narrow screens and check other tools
  - Make menu links and header buttons 44 px
  - Raise contrast of grey headings

<a id="arcanecircle-kleptokitty"></a>

### KleptoKitty

**Not yet** · v1.4.0, quick check · [source](https://github.com/ArcaneCircle/kleptokitty) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20KleptoKitty&app=KleptoKitty)

Level progress is lost on closing.

- **Rules not met:**
  - **Keeps your data:** The game starts at the first level every time you open it. No progress is stored.
- **Start with:**
  - Save the reached level

<a id="arcanecircle-knight-arena"></a>

### Knight Arena

**Almost** · v1.3.0 · [source](https://github.com/ArcaneCircle/knight-arena) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Knight%20Arena&app=Knight%20Arena)

Works on phones and is dark; faint hints, smallish buttons, a run is lost on closing.

- **Rules not fully met:**
  - **Readable:** The control hints in the room ('R ATK', 'LEVEL 1') are dark on green and very faint.
  - **Easy to tap:** The direction keys are about 40 px and the sound button is 46x24.
  - **Keeps your data:** Reopening drops the running game. The top score is kept.
- **Start with:**
  - Raise contrast of in-game hints
  - Make sound button and d-pad at least 44 px
  - Save the current run

<a id="arcanecircle-livechat"></a>

### Live Chat

**Almost** · v0.5.0 · [source](https://github.com/ArcaneCircle/live-chat) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Live%20Chat&app=Live%20Chat)

Live side chat works well; faint grey text and no on-screen note that messages vanish.

- **Rules not fully met:**
  - **Readable:** '2 online' and the timestamps have a contrast of 2.4 in light mode and 3.0 in dark mode.
  - **Clear first screen:** It opens as an empty screen with a message box. Nothing says that messages are not saved.
  - **Keeps your data:** The messages are gone after reopening. This is intended, but only the store page says so.
- **Start with:**
  - Darken the online count and timestamps
  - Say on the empty screen that messages are live only and not saved

<a id="arcanecircle-mah"></a>

### Mahjong

**Almost** · v1.7.0 · [source](https://github.com/ArcaneCircle/mah) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Mahjong&app=Mahjong)

Full solitaire that keeps progress; small buttons, faint green text, shortened menu labels.

- **Rules not fully met:**
  - **Readable:** Green dialog headings and the win message on cream have a contrast of 2.5.
  - **Easy to tap:** Toolbar buttons are 47x39 px, tiles about 43x33 and the cross that closes dialogs about 16 px.
  - **Nothing broken or unfinished:** On a 360 px wide screen the menus are cut to 'Solvabl…' and 'Standa…'.
- **Start with:**
  - Make toolbar buttons and the close cross 44 px
  - Darken the green text on cream
  - Let the dropdown labels show in full

<a id="s427-marl"></a>

### MARL

**Almost** · v2.13 · [source](https://github.com/s427/MARL) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20MARL&app=MARL)

Reads archives well; wrong sort label, small links and 12 px labels remain.

- **Rules not fully met:**
  - **Readable:** Navigation labels are 12 px and post details 12.8 px. Post details have a contrast of 4.2.
  - **Easy to tap:** The buttons for paging and closing are 37x32 px, 'Link' 44x15 and the author 26x15.
  - **Nothing broken or unfinished:** The header says 'latest first' while the oldest posts are shown. The error for a broken zip file appears far down the page. The console shows one 404 error.
  - **Keeps your data:** After reopening, the welcome screen is back and you have to pick the archive again.
- **Start with:**
  - Fix the header: it always says 'latest first' (reads the wrong store) even when oldest first
  - Make paging buttons and links at least 44 px
  - Use 14 px for nav labels and post details
  - Fix the missing file at start (404 in the console)
  - Say that the archive must be opened again after closing

<a id="md-docs"></a>

### MD-Docs

**Has the badge** · v0.6.2 · [source](https://github.com/experintellia/md-docs) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20MD-Docs&app=MD-Docs)

Live shared editing works well. One known bug: when two people tick the same checkbox before seeing each other's tick, the checkbox turns into plain text.

- **Ideas:**
  - Collapse a doubled task marker after merging edits, always keeping the first, with a two-person test
  - Optional: larger tap areas for Copy on code blocks, the diagram's full screen button and the footnote back link

<a id="alr86-md-xdc"></a>

### MD-XDC

**Almost** · v1.0 · [source](https://github.com/alr-rashidi/md-xdc-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20MD-XDC&app=MD-XDC)

Only small misses: tiny text and buttons, 6 px overflow, no source link, fast typing glitches.

- **Rules not fully met:**
  - **Phone width:** The page is 366 px wide on a 360 px screen, so it scrolls sideways a little.
  - **Complete manifest:** source_code_url is empty in manifest.toml.
  - **Readable:** Editor text is 13 px and media list text 12 px, with one line at a contrast of 3.8.
  - **Easy to tap:** The view buttons are 30-32x28 px and the other toolbar buttons 34x34.
  - **Nothing broken or unfinished:** Pressing Enter within 40 ms after typing does nothing: 'one', Enter, 'two' became 'onetwo'. It happened both times we tried.
  - **Keeps your data:** Reloading right after typing loses the last edit (it happened both times we tried). Text and images saved before that survive.
- **Start with:**
  - Add source_code_url
  - Fix the 6 px sideways overflow at 360 px
  - Use 14 px or more in the editor and 44 px toolbar buttons
  - Don't swallow Enter during highlighting
  - Save on close so the last 0.4 s isn't lost

<a id="stbaeumer-meet-up"></a>

### meet up

**Not yet** · 0.0.12, quick check · [source](https://github.com/stbaeumer/meet-up) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20meet%20up&app=meet%20up)

Sends a calendar file fine, but stays bright in dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays cream and white.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has only a name and no source_code_url.
  - **Keeps your data:** A title you typed is gone after reopening, because the draft is not kept.
- **Start with:**
  - Add dark mode
  - Add source_code_url
  - Keep the draft on reopen

<a id="alr8-meme-editor"></a>

### Meme Editor

**Not yet** · v1.1, quick check · [source](https://github.com/alr-rashidi/meme-editor-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Meme%20Editor&app=Meme%20Editor)

Wide pictures are squashed in the editor, and reopening loses your work.

- **Rules not met:**
  - **Nothing broken or unfinished:** Wide pictures are squashed: a 1200x300 picture of a circle showed as a tall ellipse, because script.js forces a minimum height of 200 px.
  - **Keeps your data:** After loading a picture, adding text and reopening the app, the editor was empty. Nothing is stored.
- **Rules not fully met:**
  - **Readable:** Labels are 12-13 px.
  - **Easy to tap:** The Top, Middle and Bottom buttons are 37 px high.
- **Start with:**
  - Keep the picture's aspect ratio (min height/width stretches it)
  - Save picture and texts across reopen
  - Keep the preview visible while editing text
  - 44 px position buttons

<a id="memory-blocks"></a>

### Memory Blocks

**Not yet** · v0.0.1, quick check · [source](https://codeberg.org/stackwatermelon/memory-blocks-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Memory%20Blocks&app=Memory%20Blocks)

No shared highscore for its levels.

- **Rules not met:**
  - **Does what you'd expect in a chat:** The game has levels, but shares no highscore with the chat.
- **Rules not fully met:**
  - **Nothing broken or unfinished:** The console shows repeated 'negative value' SVG errors on load.
  - **Keeps your data:** After reaching 'Level: 3', reopening returned to the start screen.
- **Start with:**
  - Share the best level with the chat
  - Keep the level on reopen
  - Fix negative SVG size errors

<a id="jloima-mirkutin"></a>

### Mirkutin

**Not yet** · v1.0.0, quick check · [source](https://codeberg.org/jloima/mirkutin) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Mirkutin&app=Mirkutin)

Best time never shows to others and disappears on reopening.

- **Rules not met:**
  - **Shares state properly:** Alice's update is sent, but Ben and Cleo see no best time: game.js reads update.bestTime instead of update.payload.bestTime.
  - **Does what you'd expect in a chat:** Alice reached 8.1 s, but Ben and Cleo see no highscore.
  - **No big bugs in state sync:** After reopening or joining late, Best is empty, although the update was sent.
  - **Keeps your data:** Alice's best time of 8.1 s is gone after reopening.
- **Rules not fully met:**
  - **Readable:** The Best label is 12 px, and the brown text at game over is faint on the dimmed background.
  - **Easy to tap:** The Start and Play again buttons are about 42 px high.
  - **Nothing broken or unfinished:** The shared best time doesn't work, because game.js reads it from the wrong place in the update.
- **Start with:**
  - In setUpdateListener, read update.payload.bestTime instead of update.bestTime
  - Show who holds the best time
  - Make Start and Play again 44 px

<a id="arcanecircle-musasquest"></a>

### Musa's Quest

**Not yet** · v2.2.0 · [source](https://github.com/ArcaneCircle/MusasQuest) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Musa%27s%20Quest&app=Musa%27s%20Quest)

Answer choices needed to progress are 12 px tall with 11 px text on phones.

- **Rules not met:**
  - **Readable:** All dialogue is 10.8 px on a 360x640 screen (font size min(3vw,3vh)).
  - **Easy to tap:** The links for your choices are only 12 px high; inventory items and hotspots are about 36 px.
- **Rules not fully met:**
  - **Clear first screen:** It opens on a scene without any text or hint that you should tap the king.
- **Start with:**
  - Make dialogue text at least 14 px
  - Give each answer choice a 44 px tall row
  - Add a first hint such as 'Tap the king'
  - Save progress on every change, not only when hidden

<a id="muslim-prayer-times"></a>

### Muslim Prayer Times

**Not yet** · v0.8.0 · [source](https://codeberg.org/stackwatermelon/prayer-times-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Muslim%20Prayer%20Times&app=Muslim%20Prayer%20Times)

Choosing Antarctica or Svalbard blanks the app for good; a saved old date is shown later.

- **Rules not met:**
  - **Nothing broken or unfinished:** Picking Antarctica or Svalbard causes 'RangeError: Invalid time value', and the page stays blank, also after reopening.
  - **Keeps your data:** The app restores the date from the last time instead of using today's: on 2027-03-20 it still showed the times for 2026-12-28.
- **Rules not fully met:**
  - **Readable:** The source lines under quotes have a contrast of 3.3 in the dark theme.
  - **Easy to tap:** Menus and inputs are 38 px high, and the theme dots 26 px.
  - **Clear first screen:** It shows times for the coordinates 0,0 before you have chosen a city.
- **Start with:**
  - Handle places without sunrise or sunset instead of crashing (and recover from the saved value)
  - Always start on today's date; don't restore the saved date
  - Make controls and theme dots 44 px
  - Label fields and theme dots
  - Rename Coordination to Coordinates

<a id="lil5-myswap"></a>

### My Swap

**Not yet** · 1.0.7, quick check · [source](https://codeberg.org/lil5/myswap) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20My%20Swap&app=My%20Swap)

Stays cream and bright in dark mode; small navigation text.

- **Rules not met:**
  - **Dark mode:** In dark mode the app stays light cream, the same as in light mode.
- **Rules not fully met:**
  - **Readable:** Navigation labels are 11 px and field labels 12 px.
  - **Easy to tap:** Fields and buttons are 40 px high.
- **Start with:**
  - Add a dark colour scheme
  - Use 14px text and 44px targets

<a id="sbkaf-wishlist"></a>

### My Wishlist

**Not yet** · v1.0 · [source](https://codeberg.org/sbkaf/wishlist) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20My%20Wishlist&app=My%20Wishlist)

Works as a shared list, but has no dark theme and small buttons.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays light grey (#f4f4f4), and there is no theme setting.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has only a name and no source_code_url.
  - **Clear about who sees what:** The app says that the owner can't see reservations, but not that wishes and reservations go to the whole chat.
  - **Readable:** The grey hint has a contrast of 3.6.
  - **Easy to tap:** The back button is 54x28 px, edit 43x36, save and delete are 36 px high and add wish is 83x38.
  - **Nothing broken or unfinished:** The console shows an 'img resize' error and a 404 for every wish saved without a picture.
- **Start with:**
  - Add dark mode
  - Add source_code_url
  - Confirm before deleting
  - Enlarge buttons to 44 px
  - Stop the image resize error when there is no picture
  - Say that wishes and reservations go to the whole chat

<a id="arcanecircle-necroticcommander"></a>

### Necrotic Commander

**Almost** · v1.2.0 · [source](https://github.com/ArcaneCircle/NecroticCommander) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Necrotic%20Commander&app=Necrotic%20Commander)

Plays well, dark and shares personal bests; some tiny pixel text, a run is lost on closing.

- **Rules not fully met:**
  - **Readable:** Menu subtitles and the Health and Mana labels are pixel text about 8 px high.
  - **Easy to tap:** The spell buttons are about 80x36 px.
  - **Nothing broken or unfinished:** The tutorial says 'Look at that that fool!', with 'that' twice.
  - **Keeps your data:** Reopening drops the running wave; the menu shows no best score.
- **Start with:**
  - Enlarge small labels
  - Make spell buttons 44 px high
  - Fix 'that that' typo
  - Show the best wave in the menu

<a id="zalexanninev15-nexttools"></a>

### Next-Tools

**Not yet** · v1.9.6, quick check · [source](https://codeberg.org/Zalexanninev15/Next-Tools) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Next-Tools&app=Next-Tools)

Tool switches are only 18 px high and can't be tapped by their row.

- **Rules not met:**
  - **Easy to tap:** The switches are 32x18 px, and tapping the text 'A-Z' next to one does nothing. The sidebar button is 28x28.
- **Rules not fully met:**
  - **Readable:** The descriptions of the options are 12 px.
  - **Nothing broken or unfinished:** The console shows a TypeError on start: reading 'classList'.
- **Start with:**
  - Make switches and their rows 44 px tap targets
  - Enlarge the sidebar, home and header buttons
  - Fix the 'classList' TypeError at start
  - Label icon buttons

<a id="jooray-nowhere"></a>

### Nowhere

**Not yet** · v0.1.0, quick check · [source](https://github.com/jooray/nowhere-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Nowhere&app=Nowhere)

Stays bright in dark mode, with faint small text and very small links.

- **Rules not met:**
  - **Dark mode:** In dark mode the start screen and the screen for writing a message stay almost white.
  - **Easy to tap:** 'message' is 51x14 px, 'art' 22x14, 'cancel' 59x14 and the fields are 29 px high.
- **Rules not fully met:**
  - **Good on a phone:** On a 360x640 screen the buttons for writing a message sit right at the bottom edge.
  - **Readable:** Labels and links are light grey and 12-13 px.
- **Start with:**
  - Follow dark mode on the start and composer screens
  - Use text of at least 14 px with stronger contrast
  - Make links and fields at least 44 px high

<a id="arcanecircle-numberknight"></a>

### Number Knight

**Not yet** · v0.3.0, quick check · [source](https://github.com/ArcaneCircle/NumberKnight) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Number%20Knight&app=Number%20Knight)

Larger levels open with the knight off screen.

- **Rules not met:**
  - **Good on a phone:** Level 23 opens showing only the hint: on 360x640 and 390x780 screens the knight is below the visible area until you pan.
- **Rules not fully met:**
  - **Phone width:** On a 360 px wide screen levels 3, 8 and 15 are 552 px wide and level 23 is 1704 px wide.
- **Start with:**
  - Scale or auto-scroll levels so the knight and towers are on screen

<a id="o-mu"></a>

### o mu

**Not yet** · 0.2, quick check · [source](https://codeberg.org/pelle/o_mu) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20o%20mu&app=o%20mu)

Longer text pushes the page sideways and cuts off the send button.

- **Rules not met:**
  - **Phone width:** With a sentence of 60 characters the page is 414 px wide on a 360 px screen, and the send button is cut off. The viewport meta tag says 'widetailsh'.
- **Rules not fully met:**
  - **Good on a phone:** The send button is cut off when the text is long.
  - **Easy to tap:** The text input is 27 px high.
  - **Clear first screen:** There is only Toki Pona and symbols, without a hint in English about what the button does.
  - **Nothing broken or unfinished:** The console warns about two unknown keys in the viewport meta tag.
  - **Keeps your data:** Text you typed is gone after reopening.
- **Start with:**
  - Let the symbol canvas wrap or scale so the page never scrolls sideways
  - Use width=device-width in the viewport tag
  - Make the input and send button at least 44 px
  - Keep typed text on reopen
  - Add a short English hint

<a id="r10s-pac-1d"></a>

### Pac-1D

**Almost** · 1.1.0 · [source](https://codeberg.org/r10s/pac-1d) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Pac-1D&app=Pac-1D)

Good shared highscore; only small fixes: the page can scroll sideways, and new highscores show up late on the title screen.

- **Rules not fully met:**
  - **Phone width:** The page is 872 px wide on a 360 px screen. With a mouse wheel it scrolls sideways.
  - **No big bugs in state sync:** After Alice's record, Ben's open title screen still said HI:0 until his next game.
- **Start with:**
  - Hide overflow so the page cannot scroll sideways
  - Redraw the highscore on the title screen when it arrives

<a id="r10s-packabunchas"></a>

### Packabunchas

**Not yet** · 1.0.0, quick check · [source](https://codeberg.org/r10s/packabunchas) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Packabunchas&app=Packabunchas)

Most solved puzzles are not shared, so teammates see different rescue counts.

- **Rules not met:**
  - **Shares state properly:** Alice solved 3 levels, but only one update was sent: sendWebxdcMsg in game.js sends every third call, 120 s apart.
  - **No big bugs in state sync:** After reopening, Alice has 1 left, but Ben and Cleo have 9, because 8 of the rescues were never sent.
- **Rules not fully met:**
  - **Phone width:** There is no viewport meta tag.
  - **Readable:** Some text is only about 13 px on a 360 px wide screen, such as 'Game Mode:'.
  - **Easy to tap:** On a 360 px wide screen the arrows and the close button are 33 px, mute 40 px and the puzzle cells 28 px.
- **Start with:**
  - Send an update after every solved puzzle
  - Add a viewport meta tag
  - Make arrows and close button 44 px

<a id="webxdc-pixel"></a>

### Pixel

**Not yet** · v2, quick check · [source](https://codeberg.org/webxdc/pixel) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Pixel&app=Pixel)

Shared drawing syncs, but it stays white in dark mode and pixels are tiny.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white.
  - **Easy to tap:** The 30x30 grid has cells of 12 px on a 360 px wide screen, and we found no way to zoom.
- **Rules not fully met:**
  - **Clear about who sees what:** No text says that the canvas is shared with the chat.
  - **Clear first screen:** It opens on a bare grid without any instructions.
  - **Nothing broken or unfinished:** Dragging fast leaves gaps between the pixels.
- **Start with:**
  - Follow dark mode
  - Add zoom or larger cells
  - Fill the gaps when dragging quickly
  - Add a short hint
  - Say that the canvas is shared with the chat

<a id="arcanecircle-pixelsocial"></a>

### PixelSocial

**Almost** · v0.16.0 · [source](https://github.com/ArcaneCircle/pixelsocial) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20PixelSocial&app=PixelSocial)

Strong shared feed; the send button is small and Delete has no confirmation.

- **Rules not fully met:**
  - **Readable:** Timestamps have a contrast of 4.2 and counts 4.4, slightly too low.
  - **Easy to tap:** The button that sends a comment is 43x39 px and the comment field 39 px high.
- **Start with:**
  - Ask before Delete
  - Make the comment send button and field 44 px and label the button
  - Darken timestamps and counts
  - Bonus: open the post when someone taps 'Alice replied to a post' in the chat (href in sendUpdate)

<a id="omidz4t-planner"></a>

### Planner

**Not yet** · v2.5.1, quick check · [source](https://github.com/omidz4t/vikunja-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Planner&app=Planner)

Tasks added by two people at once are lost: members keep different lists for good.

- **Rules not met:**
  - **Shares state properly:** After edits made offline, members see different lists, and it stays that way.
  - **No big bugs in state sync:** With one shared task, Alice and Ben each added a task while offline (AAA and BBB). Alice then sees only AAA, and Ben and Cleo only BBB, even after reopening.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** A new task did not show up on another member's open screen within 8 seconds, only after reopening.
  - **Readable:** The project label has a contrast of 2.5.
  - **Easy to tap:** The star and menu buttons are 27x24 px, the help button 16x16.
- **Start with:**
  - Give each task a globally unique ID so simultaneous adds both survive
  - Refresh the view when updates arrive
  - Enlarge row buttons

<a id="davidsm10-poll"></a>

### Poll (DavidSM100)

**Almost** · v1.6.0 · [source](https://github.com/DavidSM100/poll-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Poll%20%28DavidSM100%29&app=Poll%20%28DavidSM100%29)

A clean poll that works well in normal use, but buttons and answers are smaller than 44 px, and two polls created at the same moment can get mixed up.

- **Rules not fully met:**
  - **No big bugs in state sync:** If two people create a poll before seeing each other's, the older one replaces the other without notice, and votes already cast move over by position. Ben voted 'Sunday' in his own poll, and it became a vote for 'Cafe' in Alice's. It happened both times we tried. Normal voting stayed in sync.
  - **Readable:** The form labels (Question, Answer, Settings) and the vote counts are 12.8 px.
  - **Easy to tap:** The answer rows are 24 px high with 8 px gaps, buttons 32 to 34 px high and the delete icon 34x34.
  - **Nothing broken or unfinished:** 1) With changing votes off, Vote stays enabled after you voted; pressing it does nothing and doesn't say why. 2) It says '1 votes' instead of '1 vote'. 3) In multiple choice, an answer picked by 2 of 2 people shows 67%, because the share is counted from all ticks.
- **Start with:**
  - Make answer rows and buttons at least 44 px high
  - Give each poll an id and tie votes to it, so two polls created at once stay separate
  - Disable Vote, with a short explanation, once a vote is final
  - Raise labels and vote counts to 14 px

<a id="webxdc-poll"></a>

### Poll (webxdc)

**Not yet** · 1.0.2, quick check · [source](https://codeberg.org/webxdc/poll) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Poll%20%28webxdc%29&app=Poll%20%28webxdc%29)

Voting works, but it stays bright in dark mode and vote boxes are tiny.

- **Rules not met:**
  - **Dark mode:** In dark mode the card stays bright white.
  - **Easy to tap:** The vote checkboxes are 13x13 px, View Results 92x17 and the inputs 21 px high.
- **Rules not fully met:**
  - **Clear about who sees what:** Nothing says that the chat can see the votes.
  - **Readable:** The white text on blue buttons has a contrast of 3.1.
- **Start with:**
  - Add dark mode
  - Make whole answer rows tappable at 44 px
  - Darken button blue
  - Say that votes are visible to the chat

<a id="maphouse-pomodoros"></a>

### Pomodoros

**Not yet** · v1.5.3, quick check · [source](https://github.com/maphouse/pomodoros) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Pomodoros&app=Pomodoros)

When a session ends, every member with the app open posts a duplicate chat notification.

- **Rules not met:**
  - **Doesn't spam the chat:** When one focus session ended with three members, the chat got three '📝 ✓' messages, and each notified everyone.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has no source_code_url.
  - **No big bugs in state sync:** When a focus session ended, each of the three open apps recorded and announced it.
  - **Readable:** The footer while the timer runs is 11 px with a contrast of 1.7, and the tomato counter has 3.7.
  - **Easy to tap:** The buttons for 25 and 50 minutes are 95x36 px.
  - **Nothing broken or unfinished:** The chat messages are only '📝 ✓' and '☕ ✓', which are hard to understand.
- **Start with:**
  - Send the end-of-phase message once, not once per open member
  - Use understandable message text
  - Raise footer contrast
  - Add source_code_url

<a id="webxdc-pong"></a>

### Pong

**Not yet** · v4 · [source](https://codeberg.org/webxdc/pong) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Pong&app=Pong)

The game can restart from zero when a third person opens it, and debug text shows during play.

- **Rules not met:**
  - **No big bugs in state sync:** Cleo joined in the middle of a game and took a paddle, which reset the score from 3:1. A player whose connection is silent for 1.5 s loses the seat.
  - **Nothing broken or unfinished:** Debug text, 'RTT: 10.9', is shown under the court during play.
- **Rules not fully met:**
  - **Clear first screen:** There are no instructions, no names, and no 'waiting for opponent'.
- **Start with:**
  - Keep a running game and its players when someone else opens the app
  - Remove the 'RTT' debug text
  - Make the page background around the court black
  - Add a waiting/instructions text and show names

<a id="arcanecircle-power-crisis"></a>

### Power Crisis

**Not yet** · v0.4.0, quick check · [source](https://github.com/ArcaneCircle/power-crisis) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Power%20Crisis&app=Power%20Crisis)

Landscape game shown small on an upright phone; the text is too small to read.

- **Rules not met:**
  - **Good on a phone:** On a 360x640 screen the game is a small wide strip in the middle, and the rest is black.
  - **Readable:** The intro text is about 3-4 px high and almost invisible on navy blue.
  - **Easy to tap:** The Yes and No buttons are about 30x10 px.
- **Start with:**
  - Add a portrait layout with readable text and large buttons

<a id="wofwca-quake3"></a>

### Quake III Arena

**Not yet** · v5.1.0, quick check · [source](https://github.com/WofWca/quake3.xdc/) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Quake%20III%20Arena&app=Quake%20III%20Arena)

The phone menu is sideways with tiny links, and a web font can't load inside a chat.

- **Rules not met:**
  - **Easy to tap:** On a 360x640 screen the menu links are rotated lines of text only about 17 px wide.
  - **Clear first screen:** The menu is rotated by 90 degrees, and no touch controls are visible or explained in the game.
- **Rules not fully met:**
  - **Works offline:** index.html loads a font from fonts.googleapis.com. The game still runs without it.
  - **Good on a phone:** The game forces landscape on an upright phone, so you can't play it with one hand.
- **Start with:**
  - Large upright menu buttons
  - Explain or show the touch controls
  - Bundle the font

<a id="maplediss-quiet-bible-reader"></a>

### Quiet Bible Reader

**Almost** · v1.2 · [source](https://github.com/MapleDiss/quiet-bible-reader) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Quiet%20Bible%20Reader&app=Quiet%20Bible%20Reader)

Polished reader with clear opt-in sync; verse-number buttons and top controls are small.

- **Rules not fully met:**
  - **Readable:** The version label is 12 px, the footer 13 px, and descriptions in menus are dim grey.
  - **Easy to tap:** The verse number buttons are 17x15 px and the buttons at the top 32-38 px.
  - **Nothing broken or unfinished:** In the note sheet, the verse reference and the buttons touch the edge of the screen, and text in the plan menu is cut off.
- **Start with:**
  - Enlarge verse number, chapter and top bar targets to 44px
  - Add side padding to the note sheet
  - Raise 12-13px labels to 14px

<a id="maplediss-quiet-checklists"></a>

### Quiet Checklists

**Almost** · v1.18 · [source](https://github.com/MapleDiss/quiet-checklists) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Quiet%20Checklists&app=Quiet%20Checklists)

Very solid shared checklists; missing source link and a few small targets and texts.

- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has only a name and no source_code_url.
  - **Readable:** The line with the counter is 11 px, and the short notice that pops up is 13 px.
  - **Easy to tap:** The tick button and the item menu are 34x34 px, back and menu 46x42 and Undo 62x34.
- **Start with:**
  - Add source_code_url to manifest.toml
  - Enlarge tick and item menu targets to 44px
  - Raise the 11px counter to 14px

<a id="maplediss-quiet-journal"></a>

### Quiet Journal

**Not yet** · v2.11, quick check · [source](https://github.com/MapleDiss/quiet-journal) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Quiet%20Journal&app=Quiet%20Journal)

Every entry is shared with the whole chat, but the app doesn't say so clearly.

- **Rules not met:**
  - **Clear about who sees what:** Alice's entry reached Ben and Cleo without any notice, and About says the data stays on the device unless you export or share it.
  - **Easy to tap:** The buttons to choose the type and filter are 17x17 px with labels about 20 px high, and Post is 55x38.
- **Rules not fully met:**
  - **Readable:** The header of each entry and 'Sort By' are 12 px.
- **Start with:**
  - State clearly that every entry is sent to everyone in the chat
  - Make the type and filter choices 44px buttons
  - Bonus: open the entry when someone taps its message in the chat (href in sendUpdate)

<a id="amzd-radio-station"></a>

### Radio Station

**Almost** · 0.1.1 · [source](https://github.com/Amzd/radio-station-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Radio%20Station&app=Radio%20Station)

Shared playlist and synced playback work well; small controls and text, order can differ.

- **Rules not fully met:**
  - **Shares state properly:** Someone who joins late gets the songs only from members who are online. If nobody is, they see 'No songs yet' without an explanation.
  - **No big bugs in state sync:** After songs were added offline, their order differed between members until they reopened the app.
  - **Readable:** 'Shared by' is 12 px with a contrast of 4.0, and Delete has a contrast of 3.8.
  - **Easy to tap:** Previous and Next are 30x30 px, the seek bar is 4 px high, Add MP3 31 px and Play 40 px.
  - **Nothing broken or unfinished:** A member who joined late, with 40 songs in the list, got a 'ConstraintError' page error once. The songs were still listed.
- **Start with:**
  - Make Previous/Next, seek bar and Add MP3 at least 44 px
  - Say that others only get songs while someone who has them is online
  - Keep the same song order for everyone
  - Confirm before deleting a song for everyone
  - Fix the ConstraintError when joining late

<a id="durian-rain"></a>

### Rain Soundscape

**Has the badge** · v1.15 · [source](https://codeberg.org/durian/rain-maker) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Rain%20Soundscape&app=Rain%20Soundscape)

Simple rain player that meets every required point; no keyboard control.

- **Ideas:**
  - Add a keyboard way (Space) to play or pause
  - Fix a rare error when the window size changes while the app starts

<a id="arcanecircle-rainbow"></a>

### Rainbow

**Almost** · v1.3.0 · [source](https://github.com/ArcaneCircle/rainbow) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Rainbow&app=Rainbow)

Solid chat scoreboard; white Start button text is hard to read, a few small flaws.

- **Rules not fully met:**
  - **Readable:** 'Start Game' and 'Play Again' are white on bright green (contrast 1.6), and the final score is 13 px.
  - **Clear first screen:** The rule about READ versus SEE is not explained anywhere.
- **Start with:**
  - Darken button text or button (contrast 1.6)
  - Explain READ vs SEE before the first round
  - Label the colour buttons

<a id="realtime-chat"></a>

### Realtime Chat

**Not yet** · 1.1, quick check · [source](https://codeberg.org/quandang/RealtimeChat) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Realtime%20Chat&app=Realtime%20Chat)

Stays bright white in dark mode and shows no sender names on messages.

- **Rules not met:**
  - **Dark mode:** In dark mode the app stays white.
  - **Doesn't spam the chat:** Every message is repeated in the chat and notifies everyone: 5 messages by two people left 4 lines in the chat.
- **Rules not fully met:**
  - **Knows who you are:** Ben sees 'Hello Ben' without the name of the person who wrote it.
  - **Easy to tap:** Export is 55x26 px, Settings 66x26, File 34x30 and the message field 30 px high.
- **Start with:**
  - Add a dark theme
  - Show who wrote each message
  - Make header and composer buttons 44 px
  - Don't repeat every message in the chat

<a id="webxdc-realtime-check"></a>

### Realtime Check

**Not yet** · v1.0.6, quick check · [source](https://github.com/webxdc/webxdc-realtime-check) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Realtime%20Check&app=Realtime%20Check)

Stays bright white in dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white.
- **Rules not fully met:**
  - **Readable:** The ids of the others are 13.3 px, and the green one has a contrast of 3.2.
- **Start with:**
  - Add a dark theme
  - Show peer names at 14 px with more contrast

<a id="durian-realtime-editor"></a>

### Realtime Editor

**Almost** · v4.0.4 · [source](https://codeberg.org/jagtalon/editor) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Realtime%20Editor&app=Realtime%20Editor)

Shared editor that merges well; menu buttons are low and dropdowns stay white in dark.

- **Rules not fully met:**
  - **Dark mode:** In dark mode the page is dark, but the menu that opens is white.
  - **Clear about who sees what:** Nothing in the app says that the whole chat sees the text.
  - **Easy to tap:** The Menu and Paragraph buttons are 25 px high, bold and italic 45x41.
- **Start with:**
  - Make the top bar buttons at least 44px high
  - Style dropdown menus for dark mode
  - Say that the text is shared with the chat

<a id="arcanecircle-othello"></a>

### Reversi

**Not yet** · v2.2.0 · [source](https://github.com/ArcaneCircle/Othello) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Reversi&app=Reversi)

A good looking game that normally syncs well, but if someone presses Start while offline, a running game can get mixed up when they come back online. Board squares are only 36-39 px.

- **Rules not met:**
  - **No big bugs in state sync:** Alice pressed Start while offline, Ben and Cleo began playing, then Alice came online. Everyone's screen then said 'Alice 4:4 Cleo', and Ben had lost his seat in the middle of the game, also after reopening. The handler for joining players replaces black with the earlier timestamp even once a game has started ('ht.black.time>n.time'). This needs unusual timing; normal play stayed in sync.
- **Rules not fully met:**
  - **Easy to tap:** Board squares are 35.6 px on a 360 px wide screen and 39 px at 390 px. Surrender is 108x36 px.
  - **Nothing broken or unfinished:** Leftover debug output: every move received in realtime is printed to the console ('channel <- {...}').
- **Start with:**
  - Ignore new start requests once a game has begun, so a late update can't change it
  - Make squares 44 px where possible, e.g. less board padding, and Surrender 44 px high
  - Ask before surrendering
  - Offer a rematch
  - Remove the realtime console output

<a id="arcanecircle-ricochlime"></a>

### Ricochlime

**Almost** · v1.13.1 · [source](https://github.com/ArcaneCircle/ricochlime) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Ricochlime&app=Ricochlime)

Good game that keeps its run; a web font can't load inside a chat, small top icons.

- **Rules not fully met:**
  - **Works offline:** The game loads the Roboto font from fonts.gstatic.com. Offline it still works, but logs errors.
  - **Easy to tap:** Back and speed icons in the top bar look about 30 px.
  - **Nothing broken or unfinished:** The console shows errors, because the font from fonts.gstatic.com can't be loaded.
- **Start with:**
  - Bundle the Roboto fallback font
  - Enlarge top bar icons

<a id="durian-river"></a>

### River Soundscape

**Not yet** · v1, quick check · [source](https://codeberg.org/durian/river-soundscape) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20River%20Soundscape&app=River%20Soundscape)

Pleasant sound player, but the screen stays bright in dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the background stays almost white, the same as in light mode.
- **Start with:**
  - Use a dark background in dark mode

<a id="arcanecircle-ruffle"></a>

### Ruffle

**Not yet** · v1.0.0, quick check · [source](https://github.com/ArcaneCircle/ruffle) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Ruffle&app=Ruffle)

Opening a file shares it with the whole chat without saying so, and it can't be replaced.

- **Rules not met:**
  - **Clear about who sees what:** Choosing a file sends it to the chat right away, without saying so.
  - **Easy to tap:** There are no on-screen keys, so Flash games that need a keyboard can't be played on a phone.
  - **Nothing broken or unfinished:** Once a file is loaded you can't open another one, because the code removes the button for good.
- **Start with:**
  - Say clearly that the file is shared with the chat, or keep it local
  - Allow opening another file
  - Add on-screen controls for keyboard games

<a id="arcanecircle-runekeeper"></a>

### Runekeeper

**Not yet** · v1.2.0, quick check · [source](https://github.com/ArcaneCircle/runekeeper) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Runekeeper&app=Runekeeper)

Plays fine, but no shared highscore list is shown.

- **Rules not met:**
  - **Does what you'd expect in a chat:** Ben's app received Alice's score of 23, but nothing shows it: the code only calls init and setScore. Game over shows only your own score.
- **Rules not fully met:**
  - **Readable:** The rune labels next to the grid and the arrow hints are very faint.
  - **Nothing broken or unfinished:** No restart button appeared at game over, and the console logs 'Ignoring score' on every frame there.
  - **Keeps your data:** Reopening the app restarted the board.
- **Start with:**
  - Show the chat's highscore list
  - Add a Play again button and stop the per-frame logging
  - Raise contrast of the rune labels
  - Keep the board on reopen

<a id="mestermim-scientific-calculator"></a>

### Scientific Calculator

**Not yet** · 1.0.1 · [source](https://github.com/MesterMiM/Delta-Scientific-Calculator) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Scientific%20Calculator&app=Scientific%20Calculator)

Normal input like 2π or sin 30 = shows Error and wipes what you typed.

- **Rules not met:**
  - **Nothing broken or unfinished:** 'sin 30 =' and '2π =' both give Error, and so does adding 1 to a number of 30 nines.
- **Rules not fully met:**
  - **Good on a phone:** In landscape the display is empty and the bottom rows are cut off. Upright it fits.
  - **Readable:** AC and the delete key have a contrast of 3.5.
  - **Keeps your data:** After reopening, the history says 'No history yet'.
- **Start with:**
  - Allow implicit multiplication (2π) and auto-close brackets
  - Keep the expression after an error
  - Handle results in exponent form (1e+30 plus 1 errors)
  - Save history across reopen
  - Fix the landscape layout and make Shift visibly change the keys

<a id="acbnnick-scramble"></a>

### Scramble

**Not yet** · v1.0.4, quick check · [source](https://github.com/Acbn-Nick/webxdc-scramble) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Scramble&app=Scramble)

Buttons are 20 px high, and every move posts a chat message.

- **Rules not met:**
  - **Doesn't spam the chat:** The app posts a chat message for every played word, exchange, pass and resign, for example 'Alice passed'.
  - **Readable:** Button labels are 10 px, tile values 8.45 px and player names 9 px.
  - **Easy to tap:** The Play, Shuffle, Recall, Exchange, Pass and Resign buttons are 20 px high.
- **Rules not fully met:**
  - **Complete manifest:** manifest.toml has only a name and no source_code_url.
- **Start with:**
  - Make action buttons at least 44 px high and labels 14 px
  - Notify only the player whose turn it is instead of an info message per move
  - Add source_code_url to manifest.toml

<a id="arcanecircle-sector13"></a>

### SECTOR 13

**Almost** · v0.3.0 · [source](https://github.com/ArcaneCircle/sector-13) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20SECTOR%2013&app=SECTOR%2013)

Plays well and is dark; announced highscore can be lower than final score, small text.

- **Rules not fully met:**
  - **No big bugs in state sync:** The end screen said 'Your score 920', but the highscore and the chat message said 800: setScore runs before the final points are added.
  - **Readable:** The pixel text under Story and Hardcore is about 10 px high on a 360 px wide screen.
  - **Easy to tap:** The Story button can be tapped on a height of about 36 px, and Pause is similar.
  - **Keeps your data:** A running game is lost on reopening. The highscore is kept.
- **Start with:**
  - Call setScore after final points are counted
  - Enlarge Story, Hardcore and Pause buttons and subtitles
  - Fit the frame on wide desktop windows
  - Keep the running game on reopen

<a id="webratte-shared-memo"></a>

### Shared Memo

**Not yet** · v2.1, quick check · [source](https://github.com/webratte/Shared-Memo) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Shared%20Memo&app=Shared%20Memo)

Bright in dark mode, tiny controls, and simultaneous edits overwrite one person's text.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays bright yellow.
  - **No big bugs in state sync:** Alice and Ben both edited while offline: afterwards all members had only 'from Ben', and Alice's line was gone from the memo.
  - **Easy to tap:** Send Memo is 88x21 px, History 57x21 and the title 137x21.
- **Rules not fully met:**
  - **Readable:** The author line is 10 px.
- **Start with:**
  - Merge simultaneous edits or keep both versions visibly
  - Add dark mode
  - Make buttons at least 44px high

<a id="alr86-share-list"></a>

### ShareList

**Not yet** · v1.2 · [source](https://github.com/alr-rashidi/share-list-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20ShareList&app=ShareList)

If someone likes or edits a list while you are editing it, your changes are lost even though it says 'List updated!'.

- **Rules not met:**
  - **No big bugs in state sync:** 1) Alice edits the description, Ben likes the list meanwhile, Alice saves: it says 'List updated!', but the description is empty for both. With two editors, Ben's new title was lost after Alice saved. An incoming update replaces the list object, and the open form saves into the old one (scripts/main.js). 2) A like given offline is lost when another member likes later, because whole lists are merged by updatedAt.
  - **Readable:** In light mode the like heart and its count are dark on dark and nearly invisible, and 'Item 1' is white on light grey (contrast 1.1, .track-num). Item descriptions and labels are 13 px, card details 11-12 px. Placeholders have a contrast of 2.3 and 'Send Your Own List' 3.6.
- **Rules not fully met:**
  - **Good on a phone:** On the create and edit screens, two floating arrow buttons cover the left side of the input fields.
  - **Easy to tap:** Header icons are 40x40 px, like 42x56, sort chips 32 px high, the image Upload button 36 px high and the 'Save as default' box 16x16.
  - **Nothing broken or unfinished:** index.html loads scripts/fflate.js, which is not in the package (a 404 error on every start). 'true false' is logged whenever a list opens. A single list is stretched to a 371 px high card. The text says '1 items' instead of '1 item'.
- **Start with:**
  - Don't lose an open edit when an update arrives; merge edits by field and likes per person
  - Make the like button and item numbers visible in light mode
  - Remove the missing fflate.js script and the console.log
  - Move the floating arrows off the input fields, and stop cards from stretching

<a id="davidsm10-sharer"></a>

### Sharer

**Almost** · v2.3.0 · [source](https://github.com/DavidSM100/sharer) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Sharer&app=Sharer)

File sharing works; closing mid-send leaves a stuck entry, and the empty screen gives no hint.

- **Rules not fully met:**
  - **Readable:** The file size is shown in 12.8 px text.
  - **Easy to tap:** The plus and download buttons are 40x40 px, View 98x40.
  - **Clear first screen:** It opens on an empty screen with only a + button without a label.
  - **Nothing broken or unfinished:** After reopening the app while it was sending a 6 MB file, the entry stayed at 1/20 for everyone, and you can neither resume nor remove it.
- **Start with:**
  - Warn to stay open while sending, and resume or allow removing unfinished files
  - Add an empty-state hint and label the + button
  - Enlarge 40 px buttons to 44 px

<a id="hupf-shopping-list"></a>

### Shopping List

**Not yet** · v1.4 · [source](https://codeberg.org/hupf/shoppinglist-xdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Shopping%20List&app=Shopping%20List)

When two people tick the same item before seeing each other's change, it appears twice.

- **Rules not met:**
  - **No big bugs in state sync:** When two people tick 'Milk' without seeing each other's change, everyone has Milk twice. When one renames 'Bread' while the other ticks it, both versions stay.
- **Rules not fully met:**
  - **Readable:** Ticked items are white on light green, with a contrast of 2.5.
  - **Easy to tap:** The header icons are 35x30 and 30x30 px, the edit pencil 33x26.
- **Start with:**
  - Merge changes to the same item instead of keeping both copies
  - Enlarge the icon buttons and label them
  - More contrast for ticked items

<a id="link2xt-skedz"></a>

### Skedz

**Not yet** · v2, quick check · [source](https://codeberg.org/link2xt/skedz) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Skedz&app=Skedz)

Sharing works, but the favourite heart is only 18 px tall and light-mode text is faint.

- **Rules not met:**
  - **Easy to tap:** The heart to like a session is 36x18 px, rows in Filters are 33 px high and buttons in dialogs 39 px.
- **Rules not fully met:**
  - **Clear about who sees what:** The footer says favourites are saved on this device, but likes are shared with everyone, according to the store page.
  - **Readable:** In light mode the grey text has a contrast of 3.7 to 4.0, and times are 13 px.
- **Start with:**
  - Make the heart button at least 44 px
  - Raise contrast in light mode
  - The footer says favourites are saved on this device, but the store listing says likes are shared with everyone; make this clear on screen

<a id="arcanecircle-snake"></a>

### Snake

**Almost** · v1.3.0 · [source](https://github.com/ArcaneCircle/snake) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Snake&app=Snake)

Highscores work well; only small polish items remain.

- **Rules not fully met:**
  - **Readable:** 'Last score' is small, half-transparent white text.
  - **Nothing broken or unfinished:** The console logs '[webxdc-score] Ignoring score: 0 <= 7' every time the app opens.
- **Start with:**
  - Remove the console log on open
  - Make 'Last score' larger and brighter
  - Label the buttons

<a id="arcanecircle-snakesandladders"></a>

### Snakes And Ladders

**Not yet** · v1.0.0, quick check · [source](https://github.com/ArcaneCircle/snakes-and-ladders) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Snakes%20And%20Ladders&app=Snakes%20And%20Ladders)

Tapping the title doesn't start the game, and level progress is lost.

- **Rules not met:**
  - **Clear first screen:** It says 'Click Anywhere To Start', but tapping the middle twice did nothing. main.js:484 waits for the arrow keys, and their buttons are invisible on that screen.
  - **Keeps your data:** Level and coins are not saved, so reopening returns to the title screen.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The winning time is posted to the chat (main.js:561), but no scoreboard shows it in the app.
  - **Nothing broken or unfinished:** There is a typo, 'Opperate' instead of 'Operate', and the instructions on the title screen are wrong for touch.
- **Start with:**
  - Start on any tap, or show the arrows on the title screen
  - Save level progress
  - Show the shared win times

<a id="durian-colors"></a>

### So Many Colors!

**Almost** · 0.1.19 · [source](https://codeberg.org/durian/colors) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20So%20Many%20Colors%21&app=So%20Many%20Colors%21)

Good palette tool; colours saved by others only appear after your next tap or reopen.

- **Rules not fully met:**
  - **No big bugs in state sync:** Ben's list stayed empty until he tapped Random.
  - **Clear about who sees what:** The text says 'colors that you saved', but nothing says that the chat sees them.
  - **Easy to tap:** The coffee (donate) button is 32x32 px.
- **Start with:**
  - Re-render saved colours when an update arrives
  - Say that saved colours are shared with the chat
  - Enlarge and label the 32 px coffee button

<a id="freddi301-sondaggio"></a>

### Sondaggio

**Almost** · v0.8.0 · [source](https://github.com/freddi301/sondaggio-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Sondaggio&app=Sondaggio)

Sync and voting are solid; header icons are small and the theme button is clipped at 360 px.

- **Rules not fully met:**
  - **Phone width:** On a 360 px wide screen the moon button at the right edge is cut off.
  - **Easy to tap:** The theme button is 17x20 px, header tabs 33x32, vote circles 28x28, and Import and Export 94x30.
  - **Clear first screen:** It opens on a long help page instead of the poll.
- **Start with:**
  - Enlarge header buttons and vote circle
  - Keep theme button inside 360 px
  - Open on the poll once it has content

<a id="arcanecircle-spirit-dungeons"></a>

### Spirit Dungeons

**Almost** · v1.2.0 · [source](https://github.com/ArcaneCircle/spirit-dungeons) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Spirit%20Dungeons&app=Spirit%20Dungeons)

Solid solo idle game that keeps progress; some text is very small.

- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The game has stages and levels, but no highscore shared with the chat.
  - **Readable:** Skill descriptions are 11.2 px, labels 12 px, and locked items are very dim.
- **Start with:**
  - Enlarge skill descriptions and labels
  - Consider a shared stage highscore

<a id="durian-splitbill"></a>

### Split Bill

**Not yet** · 1.2, quick check · [source](https://codeberg.org/jagtalon/split-bill) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Split%20Bill&app=Split%20Bill)

Expenses can get lost when two people add one while offline or at the same time.

- **Rules not met:**
  - **No big bugs in state sync:** Alice added Pizza and Ben added Taxi while one was offline: after reconnecting, both see only Pizza. The whole list is sent as one value, so one version replaces the other.
- **Rules not fully met:**
  - **Readable:** The inactive Balance tab has a contrast of 2.6 in light mode.
  - **Nothing broken or unfinished:** If only one person has joined so far, the balance shows that they get back 0.00.
- **Start with:**
  - Store each expense separately (Y.Array or one map key per expense) so none are overwritten
  - Do the same for the joined list
  - Raise contrast of the inactive tab
  - Explain why a lone payer's balance is 0.00

<a id="useroqqq-spoilerapp"></a>

### Spoiler App

**Almost** · 1.0.0 · [source](https://github.com/useroqqq/SpoilerApp) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Spoiler%20App&app=Spoiler%20App)

Works well in both themes; small toggle buttons, 12 px hints and a typo remain.

- **Rules not fully met:**
  - **Readable:** The labels of the switches and the hints are 12 px, and the light grey gallery hint is faint in light mode.
  - **Easy to tap:** Remove is 28x28 px, the theme button 79x30 and the mode buttons 154x32.
  - **Nothing broken or unfinished:** The hint on desktop reads 'Drag & Dropp' instead of 'Drag & Drop'. A file that isn't an image shows a broken preview and can still be sent.
- **Start with:**
  - Make the mode, theme and remove buttons at least 44 px
  - Use 14 px for hint text with more contrast
  - Fix 'Drag & Dropp' on desktop
  - Reject files that are not images instead of a broken preview
  - Tell the recipient to tap to reveal

<a id="arcanecircle-stackup"></a>

### StackUp!

**Has the badge** · v1.3.1 · [source](https://github.com/ArcaneCircle/StackUp) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20StackUp%21&app=StackUp%21)

Works well with a shared scoreboard; note the music has no mute button.

- **Ideas:**
  - Add a mute button for the background music
  - Say 'Tap' instead of 'Click' on phones
  - Label the trophy button

<a id="arcanecircle-stolen-sword"></a>

### Stolen Sword

**Almost** · v1.3.0 · [source](https://github.com/ArcaneCircle/stolen-sword) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Stolen%20Sword&app=Stolen%20Sword)

Plays well and keeps progress; faint title and no written instructions.

- **Rules not fully met:**
  - **Readable:** The title 'Stolen Sword' is thin white text on a pale sky and barely visible.
  - **Clear first screen:** There is only the title and no hint that you drag to aim.
- **Start with:**
  - Show a short 'drag to aim, release to jump' hint
  - Give the title more contrast

<a id="strudel-webxdc"></a>

### Strudel

**Not yet** · 1.0.0, quick check · [source](https://github.com/Amzd/strudel-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Strudel&app=Strudel)

Live shared coding works, but code not yet played is lost when the app is reopened.

- **Rules not met:**
  - **Keeps your data:** After typing a line, waiting 5 seconds and reopening without playing it, the line was gone.
- **Rules not fully met:**
  - **Clear about who sees what:** Nothing on the screen says that the others see what you type live.
  - **Readable:** Labels are 11-13 px, and brackets have a contrast of 2.0.
  - **Easy to tap:** The toolbar buttons are 38x34 px and shrink to 25x34 when an error message shows.
- **Start with:**
  - Save the editor draft locally and restore it on reopen
  - Keep toolbar buttons 44 px, also while an error is shown
  - Raise contrast of brackets
  - Say that others see what you type live

<a id="arcanecircle-sub13"></a>

### SUB13

**Not yet** · v1.0.1, quick check · [source](https://github.com/ArcaneCircle/sub13) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20SUB13&app=SUB13)

Start-screen instructions are tiny at phone width, and no ranking of players is shown.

- **Rules not met:**
  - **Readable:** The instructions are 9.6 px on a 360 px wide screen.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The chat gets 'X finished Nth', but the app never shows a shared ranking.
  - **Nothing broken or unfinished:** The text 'SPACE/TAP: START' sits on the edge of its box.
- **Start with:**
  - Make instructions at least 14 px
  - Show a ranking of chat members
  - Move the 'SPACE/TAP: START' text off the edge of its box

<a id="arcanecircle-sudoku"></a>

### Sudoku

**Almost** · v1.3.0 · [source](https://github.com/ArcaneCircle/sudoku) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Sudoku&app=Sudoku)

Works well, but reopening a solved puzzle can count its points twice, and buttons are small.

- **Rules not fully met:**
  - **No big bugs in state sync:** Reopening a solved board and typing one digit again gives the points again: the score went from 5 to 20. It happened both times we tried.
  - **Readable:** The difficulty is pale blue on white, and the scoreboard rows are white on mid grey.
  - **Easy to tap:** On a 360 px wide screen cells are 32-34x40 px, number keys 33x38 and the difficulty menu is 28 px high.
- **Start with:**
  - Count each solved puzzle only once
  - Make number keys and difficulty selector 44 px
  - Accept keyboard digits; confirm New Game
  - Raise contrast of the difficulty value and scoreboard rows

<a id="arcanecircle-super-bunny"></a>

### Super Bunny

**Not yet** · v0.12.0, quick check · [source](https://github.com/ArcaneCircle/super-bunny) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Super%20Bunny&app=Super%20Bunny)

Upright phones show a small landscape strip with labels too small to read.

- **Rules not met:**
  - **Good on a phone:** The game uses only about 390x220 px of an upright 390x780 screen.
  - **Readable:** The STAGE, SCORE, Sound and credit labels are only a few pixels high.
  - **Easy to tap:** The Sound and Full buttons are about 30x12 px.
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The score at game over is posted to the chat, but there is no shared highscore list in the app.
- **Start with:**
  - Support portrait layout
  - Enlarge text and buttons
  - Add a shared highscore list

<a id="arcanecircle-super-castle"></a>

### Super Castle

**Not yet** · v1.3.0, quick check · [source](https://github.com/ArcaneCircle/super-castle) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Super%20Castle&app=Super%20Castle)

Portrait phones get a small strip, with tiny undo and reset buttons.

- **Rules not met:**
  - **Good on a phone:** The level is a strip that fills only about a quarter of the upright screen.
  - **Easy to tap:** The music, undo and delete icons are about 16 px.
- **Rules not fully met:**
  - **Readable:** The hint under the board is small pixel text.
- **Start with:**
  - Scale the board for portrait
  - Make music, undo and reset at least 44 px
  - Enlarge the hint text under the board

<a id="arcanecircle-takuzu"></a>

### Takuzu

**Not yet** · v2.2.0 · [source](https://github.com/ArcaneCircle/Takuzu) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Takuzu&app=Takuzu)

A half-solved puzzle is lost when the app is reopened.

- **Rules not met:**
  - **Keeps your data:** After filling in a cell, reopening and choosing 4x4 again, there was a different puzzle and the old one was gone.
- **Rules not fully met:**
  - **Readable:** The white '4' and '10' on cyan have a contrast of 2.8.
  - **Easy to tap:** Cells of the 10x10 board are about 32 px on a 360 px wide screen.
  - **Nothing broken or unfinished:** The Scoreboard entry in the menu appears only after the menu is drawn a second time.
- **Start with:**
  - Save and resume the current puzzle
  - Update the Scoreboard menu item live
  - Enlarge 10x10 cells or raise contrast

<a id="arcanecircle-templarsfinalstand"></a>

### Templar's Final Stand

**Not yet** · v0.4.0, quick check · [source](https://github.com/ArcaneCircle/Templar-s-Final-Stand) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Templar%27s%20Final%20Stand&app=Templar%27s%20Final%20Stand)

Text and buttons are far too small on an upright phone.

- **Rules not met:**
  - **Readable:** The text in the stats and hint panels is about 8 px high and very dim on a 390 px wide screen.
  - **Easy to tap:** The buttons to choose a class are about 60x18 px.
- **Rules not fully met:**
  - **Good on a phone:** The game doesn't fill the upright screen: there are black bands above and below.
- **Start with:**
  - Enlarge all text and buttons for phones

<a id="arcanecircle-terraformers"></a>

### Terraformers

**Not yet** · v2.2.0, quick check · [source](https://github.com/ArcaneCircle/terraformers) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Terraformers&app=Terraformers)

Upright phones show a small landscape strip with labels too small to read.

- **Rules not met:**
  - **Good on a phone:** The game uses only 360x202 px of a 360x640 screen.
  - **Readable:** The health numbers, the timer and the names of upgrades are only a few pixels high.
- **Rules not fully met:**
  - **Easy to tap:** The upgrade icons are about 30 px.
- **Start with:**
  - Support portrait layout
  - Enlarge HUD and upgrade text

<a id="webxdc-test"></a>

### Test Webxdc

**Not yet** · 1.7.0, quick check · [source](https://github.com/webxdc/webxdc-test) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Test%20Webxdc&app=Test%20Webxdc)

A developer test page that stays bright in dark mode, with small buttons.

- **Rules not met:**
  - **Dark mode:** In dark mode the page stays white.
- **Rules not fully met:**
  - **Readable:** The text on buttons is 13.3 px.
  - **Easy to tap:** Buttons are 32 px high and the file input 21 px.
  - **Clear first screen:** The app is made for developers, and nothing on the screen explains it.
  - **Nothing broken or unfinished:** The console shows repeated serviceWorker SecurityErrors. They come from tests the app does on purpose.
- **Start with:**
  - Add a dark theme
  - Use 14 px text and 44 px buttons
  - Avoid console errors in normal use

<a id="arcanecircle-textcards"></a>

### Text Cards

**Not yet** · v0.6.0, quick check · [source](https://github.com/ArcaneCircle/TextCards) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Text%20Cards&app=Text%20Cards)

Good simple card maker, but it stays white in dark mode.

- **Rules not met:**
  - **Dark mode:** In dark mode the background stays white.
- **Rules not fully met:**
  - **Keeps your data:** The text you typed is gone after reopening.
- **Start with:**
  - Add a dark theme
  - Keep the typed text on reopen

<a id="arcanecircle-the-cube"></a>

### The Cube

**Almost** · v1.3.0 · [source](https://github.com/ArcaneCircle/the-cube) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20The%20Cube&app=The%20Cube)

Works well and saves your puzzle; settings text is tiny.

- **Rules not fully met:**
  - **Readable:** The labels in the settings are grey and 9.9 px, and the icons in the corners are very pale.
- **Start with:**
  - Make settings labels 14 px and icons darker
  - Ask before discarding a puzzle on size change
  - Label the icon buttons

<a id="sbkaf-the-wandering-wraith"></a>

### The Wandering Wraith

**Not yet** · v1.0.2 · [source](https://codeberg.org/sbkaf/the-wandering-wraith-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20The%20Wandering%20Wraith&app=The%20Wandering%20Wraith)

Highscore list ranks ties backwards: more deaths and slower time come first.

- **Rules not met:**
  - **Nothing broken or unfinished:** The ranking is wrong when two players have the same number of crystals: 15 min with 80 deaths ranked above 1 min 40 with 1 death (the sort in highscore.ts).
- **Rules not fully met:**
  - **Does what you'd expect in a chat:** The highscore page is empty except for 'back' until someone has 10 deaths or finishes the game.
  - **Readable:** The crystal counter shows small black digits on grey.
  - **Clear first screen:** On touch there is no button for the menu during the game; only the Escape key pauses.
- **Start with:**
  - Fix highscore sort: fewer deaths and faster time should rank higher
  - Add an empty-state text and show players before 10 deaths
  - Add an on-screen pause/menu button
  - Confirm before New game wipes progress

<a id="arcanecircle-tictactoe"></a>

### Tic Tac Toe

**Almost** · v2.2.0 · [source](https://github.com/webxdc/tictactoe) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Tic%20Tac%20Toe&app=Tic%20Tac%20Toe)

Two-player play works well; small flaws: a losing joiner gets stuck, low contrast names.

- **Rules not fully met:**
  - **Readable:** White names have a contrast of 3.0 on blue and 3.5 on red, and the headings are grey (#888).
  - **Nothing broken or unfinished:** When two people tap the same offer to play, the one who was too late can't take any other offer until they reopen the app. It happened both times we tried.
- **Start with:**
  - Let a player who lost the race for an offer join another one
  - Darker name chip colours
  - Make offers and cells real buttons with labels

<a id="arcanecircle-tic80"></a>

### TIC-80

**Not yet** · v1.2.0-beta, quick check · [source](https://github.com/ArcaneCircle/TIC-80) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20TIC-80&app=TIC-80)

Terminal text and on-screen keys are far too small for a phone.

- **Rules not met:**
  - **Readable:** On a 360x640 screen the letters in the terminal are only a few pixels high.
  - **Easy to tap:** The keys of the on-screen keyboard are about 25x28 px.
- **Rules not fully met:**
  - **Nothing broken or unfinished:** The console shows a page error, 'unwind', on every start.
  - **Keeps your data:** Reopening shows a fresh console, and unsaved work is gone.
- **Start with:**
  - Larger font and keys on phones
  - Keep the cart across reopen
  - Fix the 'unwind' error at start

<a id="simon-timetracking"></a>

### TimeTracking

**Not yet** · v0.10.5, quick check · [source](https://github.com/Simon-Laux/timetracking-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20TimeTracking&app=TimeTracking)

On 360 px phones the Start button is cut off and tapping it shifts the whole screen sideways.

- **Rules not met:**
  - **Phone width:** On a 360 px wide screen START reaches to 398 px. After tapping it, the page is shifted and the left column is cut off.
  - **Clear about who sees what:** The whole chat can see the work entries, but the main screen never says so.
  - **Good on a phone:** On a 360x640 screen the right side is cut off.
  - **Nothing broken or unfinished:** The layout breaks on 360 px wide screens: START is partly outside the page.
- **Rules not fully met:**
  - **Knows who you are:** The entries that others see don't say who they are from.
  - **Readable:** Labels in the summary are 12 px and the filter buttons 13 px.
  - **Easy to tap:** Today, Last 7 Days and Last 30 Days are 32 px high.
- **Start with:**
  - Fit the Start bar into 360 px
  - Say entries are visible to the whole chat
  - Show who logged each entry
  - Enlarge filter chips

<a id="durian-moments"></a>

### Tiny Moments

**Almost** · 0.2.32 · [source](https://codeberg.org/durian/tiny-moments) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Tiny%20Moments&app=Tiny%20Moments)

Solid shared journal; small edit/delete icons and no plain warning that the whole chat sees posts.

- **Rules not fully met:**
  - **Clear about who sees what:** Only an intro below the message box mentions friends and group. It never says that everyone in the chat sees the posts.
  - **Readable:** The Newest and Reset labels are 13.3 px.
  - **Easy to tap:** The edit and delete icons are 25x25 px, donate 32x32 and the sort menu 38 px high.
- **Start with:**
  - Say near the Post button that everyone in the chat sees posts
  - Enlarge the edit, delete and donate buttons to 44px
  - Raise the Newest and Reset labels to 14 px

<a id="arcanecircle-tiny-yurts"></a>

### Tiny Yurts

**Not yet** · v1.2.0, quick check · [source](https://github.com/ArcaneCircle/tiny-yurts) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Tiny%20Yurts&app=Tiny%20Yurts)

A running game is gone after reopening.

- **Rules not met:**
  - **Keeps your data:** After starting a game and drawing a path, reopening showed the title screen without a way to continue.
- **Rules not fully met:**
  - **Good on a phone:** On 360 and 390 px wide screens the tip in the menu is hidden behind the option buttons.
  - **Readable:** The Sound, Delete and Grid buttons cover part of the tip text.
  - **Clear first screen:** The tip says 'left click' and 'right click' on a touch phone.
  - **Nothing broken or unfinished:** In the menu, the tip text and the option buttons overlap.
- **Start with:**
  - Save and resume the running game
  - Fix the overlapped tip and touch wording

<a id="durian-todolist"></a>

### To-do list

**Not yet** · v0.0.9, quick check · [source](https://codeberg.org/jagtalon/checklist) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20To-do%20list&app=To-do%20list)

Tick boxes are only 20px.

- **Rules not met:**
  - **Easy to tap:** Tick boxes are 20x20 px, the menu button 28x28 and item names 20 px high.
- **Start with:**
  - Make the whole row a 44px tick target

<a id="rtn-totp"></a>

### TOTP

**Not yet** · v1.1.0, quick check · [source](https://codeberg.org/rtn/totp) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20TOTP&app=TOTP)

The add screen doesn't mention that accounts you add are shared with the whole chat; some icons are small.

- **Rules not met:**
  - **Clear about who sees what:** The Add Account screen has only Name, Key and Ok, and doesn't say who can see what you enter.
- **Rules not fully met:**
  - **Easy to tap:** The search field is 34 px high, and the toolbar icons look about 28 px.
- **Start with:**
  - Say on the add screen that the key is shared with the whole chat
  - Enlarge the search field and toolbar icons

<a id="r10s-tower-builder"></a>

### Tower Builder

**Almost** · 1.1.1 · [source](https://codeberg.org/r10s/tower-builder) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Tower%20Builder&app=Tower%20Builder)

Works well with shared highscores; only small readability and labelling issues.

- **Rules not fully met:**
  - **Readable:** The highscore text is white and pale orange directly on a light blue sky, which is hard to read.
- **Start with:**
  - Set the page background black so no white strip shows on desktop
  - Add labels to the Start and Replay images

<a id="ms702-traero"></a>

### Traero

**Not yet** · v0.8.14 · [source](https://github.com/MS702/Traero-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Traero&app=Traero)

Items added at the same time by two people can be missing for whoever opens the list later.

- **Rules not met:**
  - **No big bugs in state sync:** Alice adds Tea offline while Ben adds Jam: someone who joins late misses Tea, and after reopening Alice misses Tea and Ben misses Jam. update_handler in js/list.js skips all but the last update.
- **Rules not fully met:**
  - **Readable:** The tutorial text is 11.7 px, and item text has a contrast of 4.0.
  - **Easy to tap:** The menu button is 35x35 px and the input 39 px high.
- **Start with:**
  - Read every update on opening, not only the last one
  - Enlarge the menu button and text

<a id="arcanecircle-justgostraight"></a>

### Treasure Island

**Almost** · v1.1.0 · [source](https://github.com/ArcaneCircle/just-go-straight) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Treasure%20Island&app=Treasure%20Island)

Plays through and announces the treasure; endings forgotten on reopen, keyboard wording on phones, small flaws.

- **Rules not fully met:**
  - **Readable:** The banners at the endings ('Forgot what?!', 'That was easy') are brown pixel text on brown-orange and hard to read.
  - **Clear first screen:** The speech bubble gives the goal, but nothing says that you drag anywhere to walk.
  - **Nothing broken or unfinished:** A leftover console.log(E) runs on every frame, and phones are told 'Press Enter to play again'.
  - **Keeps your data:** The endings you collected (four dots) are not saved: reopening starts at the beach with none.
- **Start with:**
  - Save the found endings in localStorage
  - Say 'tap' on touch devices and add a drag-to-walk hint
  - Remove the per-frame console.log
  - Raise contrast of the ending banners

<a id="arcanecircle-triska"></a>

### Triska Reloaded

**Almost** · v2.2.0 · [source](https://github.com/ArcaneCircle/Triska) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Triska%20Reloaded&app=Triska%20Reloaded)

Shared scoreboard works; some text and buttons are small, and the close button shows wrong characters.

- **Rules not fully met:**
  - **Readable:** The line under 'New record' is about 8 px high.
  - **Easy to tap:** Play and Try again buttons are about 37 px high.
  - **Nothing broken or unfinished:** The button that closes the scoreboard shows 'Ã—' instead of '×', because index.html declares no charset.
- **Start with:**
  - Add `<meta charset="utf-8">` so the close button shows ×
  - Enlarge the small result text and buttons

<a id="ms702-v86emu"></a>

### v86Emu

**Not yet** · v0.8.1, quick check · [source](https://github.com/MS702/v86Emu-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20v86Emu&app=v86Emu)

Bright white setup screen in dark mode with tiny form controls.

- **Rules not met:**
  - **Dark mode:** In dark mode the setup screen stays white.
  - **Easy to tap:** The fields and menus in the setup are 19-21 px high.
- **Rules not fully met:**
  - **Readable:** The Start label is about 9 px high.
  - **Keeps your data:** Reopening returns to the setup, and the running machine is lost.
- **Start with:**
  - Dark background in dark mode
  - Make form controls 44 px and text 14 px
  - Keep the running machine on reopen, or say that it is lost

<a id="yosvanyalain-creator-studio"></a>

### Webxdc Creator Studio

**Almost** · v3.0.0 · [source](https://github.com/YosvanyAlain/creator-studio) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Webxdc%20Creator%20Studio&app=Webxdc%20Creator%20Studio)

Very complete and well made; small grey labels and buttons under 44 px remain.

- **Rules not fully met:**
  - **Readable:** Navigation labels are 11.5 px, grey labels have a contrast of 3.1 to 3.4 and the line numbers in the code 2.2.
  - **Easy to tap:** The toolbar and settings buttons are 34-38 px, the colours 30x30, and the gap to insert a block is 12 px.
- **Start with:**
  - Raise grey label contrast (about 3.4 in light) and use at least 14 px
  - Make toolbar, settings and palette buttons 44 px
  - Keep the project title from truncating to 'My …' in the code tab
  - Reopen into the last open project

<a id="davidsm10-webxdc-code-playground"></a>

### Webxdc Playground

**Not yet** · v1.7.2, quick check · [source](https://github.com/davidsm10/webxdc-code-playground) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Webxdc%20Playground&app=Webxdc%20Playground)

There is no way to preview the code: the preview never becomes available.

- **Rules not met:**
  - **Nothing broken or unfinished:** No preview button appears: the app waits on serviceWorker.ready, but never registers a service worker.
- **Rules not fully met:**
  - **Good on a phone:** On a 360 px wide screen the file panel leaves only about 90 px for the editor.
  - **Readable:** Line numbers and inactive tabs are 13 px with a contrast of 3.6 to 4.2.
  - **Easy to tap:** The button that closes a tab is 24x24 px, toolbar buttons 32x32 and file rows 31 px high.
- **Start with:**
  - Ship and register the service worker the preview waits for, or preview without one
  - Make tab close, file menus and toolbar buttons 44 px
  - Don't let the file panel squeeze the editor on phones

<a id="pea-webxdcfishing"></a>

### webxdcfishing

**Almost** · v1.3.4 · [source](https://codeberg.org/pea/webxdcfishing) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20webxdcfishing&app=webxdcfishing)

Plays well together; small text and controls, and progress is saved late.

- **Rules not fully met:**
  - **Good on a phone:** On a 360x640 screen the shop panel is slightly cut off at the right.
  - **Readable:** The money is shown in 10 px, and the shop and skill texts are on see-through panels over a bright scene.
  - **Easy to tap:** The + and - for skills are 25x25 px, Buy 56x40, Sell 33 px high and the sliders 5 px high.
  - **Clear first screen:** Nothing says that you tap the water to fish, or where you can sell.
  - **Keeps your data:** The game saves only when it goes to the background or every 5 minutes, so a plain reload lost progress.
- **Start with:**
  - Save right after each catch, sale or purchase
  - Enlarge skill, Buy and slider controls to 44 px
  - Larger money text
  - Add a short first-time hint
  - Fit shop and wardrobe panels within 360 px

<a id="arcanecircle-whack-a-ninja"></a>

### Whack-A-Ninja

**Not yet** · v1.2.0, quick check · [source](https://github.com/ArcaneCircle/whack-a-ninja) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Whack-A-Ninja&app=Whack-A-Ninja)

No viewport tag, so the whole game is shrunk to tiny size on phones.

- **Rules not met:**
  - **Good on a phone:** The game is a small block in the middle of a 390x780 screen.
  - **Readable:** The timer, score and Start labels are only a few pixels high.
  - **Easy to tap:** The box of the Start button is 33 px, and the grid cells are about 40 px.
- **Rules not fully met:**
  - **Phone width:** There is no viewport meta tag, so the page is laid out 980 px wide and shrunk to fit.
  - **Clear first screen:** It shows just the grid and a tiny Start that is hard to read.
- **Start with:**
  - Add width=device-width viewport and scale the game up

<a id="durian-time"></a>

### What Time?

**Almost** · 0.2.12 · [source](https://codeberg.org/durian/what-time) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20What%20Time%3F&app=What%20Time%3F)

Time zones and marked hours sync reliably; only needs small usability touches.

- **Rules not fully met:**
  - **Easy to tap:** The donate icon is 32x32 px and the 24-hour switch 36x20.
  - **Clear first screen:** Nothing says that you can tap hours in the table to mark them.
  - **Nothing broken or unfinished:** The heading 'Date' in the table is always in English (main.lua), and the date is repeated above every hour.
- **Start with:**
  - Explain that hours can be tapped
  - Label the donate control
  - Show the hour in the table header

<a id="alr86-where-are-you-all"></a>

### Where Are You All?

**Almost** · v1.21 · [source](https://github.com/alr-rashidi/where-are-you-all-webxdc) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Where%20Are%20You%20All%3F&app=Where%20Are%20You%20All%3F)

Map poll syncs well; phone map is small and hard to see in dark mode.

- **Rules not fully met:**
  - **Good on a phone:** On a 360 px wide screen the world map is a thin band in a tall, mostly empty box.
  - **Readable:** Subtitles are 11 px, and on the dark map the land barely differs from the sea.
  - **Easy to tap:** The theme button is 33 px and the zoom buttons 36 px. On the map, South America is 37x57 px and small islands are tiny.
  - **Nothing broken or unfinished:** With one vote the counter reads '1 PARTICIPANTS'. It should use the singular, '1 PARTICIPANT'.
- **Start with:**
  - Zoom the map to fill the phone box
  - Raise map contrast in dark mode
  - Enlarge header and zoom buttons
  - Write '1 PARTICIPANT' when there is only one

<a id="arcanecircle-wonster"></a>

### Wonster

**Almost** · v3.3.0 · [source](https://github.com/ArcaneCircle/wonster) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Wonster&app=Wonster)

Daily word, saved guesses and result posts work; keys and labels are small.

- **Rules not fully met:**
  - **Readable:** The letters on the keys are 12 px, and white on the green tiles has a contrast of about 2.1.
  - **Easy to tap:** The letter keys are 31x48 px on a 360 px wide screen.
- **Start with:**
  - Widen the keys or enlarge letters
  - Improve tile contrast
  - Label the close button

<a id="arcanecircle-balance"></a>

### Work-Life Balance

**Not yet** · v1.0.0, quick check · [source](https://github.com/ArcaneCircle/balance) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Work-Life%20Balance&app=Work-Life%20Balance)

Landscape game shown as a strip on an upright phone, with text and buttons too small to read and tap.

- **Rules not met:**
  - **Good on a phone:** On a 360x640 screen the game is a strip of about 360x170 px with black above and below.
  - **Readable:** The intro text is only about 7 px high.
  - **Easy to tap:** The Play and Credits buttons are about 73x16 px.
- **Start with:**
  - Add a portrait layout or fill the screen
  - Enlarge text to at least 14 px and buttons to 44 px

<a id="tamnguyen-workout-tracker"></a>

### Workout Tracker

**Not yet** · v1.0.0 · [source](https://github.com/tamnguyen-cse/webxdc-workout-tracker) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Workout%20Tracker&app=Workout%20Tracker)

Polished tracker, but sets typed during a workout are lost if the app closes before Save.

- **Rules not met:**
  - **Keeps your data:** Reps you typed are gone if you reopen the app without tapping Save. Saved data stays.
- **Rules not fully met:**
  - **Good on a phone:** While logging, the Save button in the Cycle sheet scrolls out of view.
  - **Readable:** Tab labels are 11 px, and inactive tabs have a contrast of 3.4 in light mode.
  - **Easy to tap:** Header buttons are 40x40 px, Mark done 85x28 and the Day button 59x32. The colours in the settings are about 29 px apart.
- **Start with:**
  - Save the workout log draft as it is typed
  - Keep Save visible in the cycle sheet
  - Raise touch targets to 44 px and tab labels to 14 px

<a id="zerosum-table"></a>

### Zero-sum Table

**Not yet** · v1.0, quick check · [source](https://codeberg.org/quandang/ZerosumTable) · [ask for another look](https://github.com/experintellia/miniapps.chat/issues/new?template=review-my-app.yml&title=Look%20again%3A%20Zero-sum%20Table&app=Zero-sum%20Table)

Bright in dark mode and table cells and buttons are tiny, about 22px high.

- **Rules not met:**
  - **Dark mode:** In dark mode the table stays white and light grey.
  - **Easy to tap:** Cells are 22 px high, and Next, Delete Name and Done 21 px.
- **Rules not fully met:**
  - **Readable:** The text on buttons is 13.3 px.
- **Start with:**
  - Add dark mode
  - Make cells and buttons at least 44px high
