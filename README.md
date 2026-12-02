# Worms Armageddon – Deluxe Edition (web edition)

### ▶ [Play now: filippietreanu.github.io/worms](https://filippietreanu.github.io/worms/)

A turn-based artillery game with destructible terrain, 8 weapons, CPU opponents, supply drops and a rising river. It runs in any modern browser on phones, tablets and computers, with no install and no build step. It's the web version of `worms_game.py`.

## Put it on GitHub Pages

1. On github.com, create a new repository (for example `worms`) and make it **Public**. On a free GitHub account, Pages only works for public repositories.
2. Click **Add file → Upload files**. Drag in everything inside this folder (`index.html`, `manifest.webmanifest`, `sw.js`, `README.md` and the `css`, `js` and `icons` folders), then click **Commit changes**.
3. Go to **Settings → Pages**. Under *Build and deployment* pick **Deploy from a branch**, choose branch **main** and folder **/ (root)**, then click **Save**.
4. After a minute or two the game is live at `https://YOUR-USERNAME.github.io/worms/`.

If you prefer git, you can push the folder instead:

```bash
cd worms-web
git init && git add . && git commit -m "Worms web edition"
git branch -M main
git remote add origin https://github.com/YOUR-USERNAME/worms.git
git push -u origin main
```

To play on your own computer without uploading anything, double-click `index.html`. You don't need a server.

## Playing on a phone or tablet

* Open the link. The game is landscape. If the phone is held upright, or rotation is locked, the game turns itself sideways, so you just turn the phone.
* For full screen and offline play, add it to the home screen:
  * **iPhone / iPad:** in Safari, tap **Share → Add to Home Screen**.
  * **Android:** in Chrome, tap **⋮ → Add to Home screen** (or **Install app**).
* After the first visit it also works with no internet connection.

| Touch | |
|---|---|
| Aim | drag a finger on the battlefield. The further from the worm, the more power. |
| Fire | the big red **FIRE** button |
| Walk / jump | hold **◀ ▶**, tap **JUMP** |
| Weapons | the weapon button (bottom right) opens the picker. **Skip turn**, **Fart** and **Blow mines** are in there too. |
| Airstrike | tap where you want the bombs to fall |
| Zoom | pinch, or the **⤢** button |

## Playing on a computer

| Key / mouse | |
|---|---|
| A / D | walk |
| W or Enter | jump |
| Mouse | aim. Distance from the worm sets the power. |
| ← → / ↑ ↓ | aim / power with the keyboard |
| Left click or Space | fire |
| Mouse wheel | power |
| 1 – 8, E / Tab | pick or cycle weapons (or click the tray) |
| Q or right click | turn around |
| S · F · X | skip turn · fart (ends the turn) · blow up your mines |
| Z, + / − | zoom |
| Esc or P | pause |
| F1 | field manual |

Battle modes are **Player vs CPU**, **2 players** (pass-and-play on one device) and **CPU vs CPU**. CPU skill can be Greenhorn, Soldier or Veteran. There are four maps (hills, mesa, canyon, islands), 1–4 worms per team, and turn length from 15 to 60 seconds. Sudden death raises the river from round 9.

## What changed from the Python version

**New for the web**
* Touch controls, a layout that fits any screen, automatic sideways mode for phones, and the option to install it to the home screen and play offline.
* Settings are saved in the browser. The game pauses itself when you switch away from the tab.

**Fixes to the game rules**
* With 2 or 4 worms per team, only one worm per team ever got a turn. Every worm now takes its turn.
* Worms could walk straight up any cliff. Now walls block them and you jump over (jump goes forwards).
* Jumping and blast knock-backs never actually left the ground. Now they do.
* Napalm canisters could chain-react into endless explosions. They can't any more.
* The CPU only ever fired in the direction it happened to be facing. It now aims both ways, punches when it's next to you, and aims airstrikes at a target.
* Airstrikes land where you point or tap.
* Ammo crates now go to whoever grabs them, instead of to the weakest team.
* Worms knocked into the river now count as kills for the shooter.
* Each team spawns on its own side, clear of the waterline. Islands now have real water between them.
* Graves drop into craters.

**Polish**
* Sharper terrain on high-resolution screens, textured ground with pebbles, softer smoke, and no sky seams when the camera follows a high shot.
* A crosshair with power pips, a grenade fuse countdown, and name tags that never overlap.
* Banners and messages no longer overlap, there's a turn clock and wind gauge, and confetti when you win.
* A longer 16-bar soundtrack and a sound limiter, so big explosions don't distort.
* Options for the aim guide, screen shake, vibration (Android), touch controls and an FPS counter.

## Files

```
index.html             page + HUD/menu markup
css/style.css          all styling
js/core.js             constants, colours, weapons table, team names, settings
js/audio.js            all sounds and music, synthesised in code (no audio files)
js/terrain.js          height-map terrain, craters, texture painting
js/scenery.js          sky, sun rays, parallax hills, trees, clouds, river
js/fx.js               particles, explosions, fire
js/actors.js           worms, crates, projectiles, airstrike plane, weapon icons
js/match.js            turns, firing, damage, camera, CPU player
js/render.js           draws the battlefield
js/ui.js               menus, HUD, touch controls, weapon picker
js/main.js             game loop, input, screen sizing
manifest.webmanifest   + sw.js + icons/   home-screen install and offline play
```

## Tweaking

* Team names and colours, worm names, and weapon damage, blast radius and ammo are all near the top of `js/core.js`.
* Gravity, the water level and the sudden-death rise rate are also in `js/core.js`.
* If you change the list of files, update `ASSETS` in `sw.js` and bump `VERSION`. The game always fetches fresh files when online, so normal edits show up straight away.

---

Fan-made homage for personal use. Not affiliated with or endorsed by Team17. "Worms" and "Worms Armageddon" are trademarks of Team17.
