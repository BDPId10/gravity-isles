# gravity-isles

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/BDPId10/gravity-isles/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/BDPId10/gravity-isles/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

GRAVITY ISLES — a voxel sandbox where gravity flips every 45 seconds; cross one continuous continent, mine 12 Gravity Crystals to win.

One seeded 112 × 112 continent waits below: rolling plains, a dense amberwood forest and a winding
river full of seagrass, coral, voxel cod and salmon. Five huge islands hang above it, their undersides
seamed with glowing Gravity Crystals. Dig twelve out while Void Wisps drift across the gaps — but every
forty-five seconds the whole sky turns over: what was the floor becomes the ceiling, and the underside
of the isle you were standing on is suddenly the ground beneath your boots.

## Run it

The game is plain static files under `game/`, with three.js vendored in `game/vendor/`, so there is no
build step and no network request at play time.

```sh
# build the hand-in (copies game/ and screenshots/ into out/, writes out/dossier.json)
mkdir -p out && MAKEFUN_OUTPUT_DIR=out node main.ts

# or just serve the game and open it in Chrome
node serve.ts
```

Then open <http://localhost:8080> in Chrome. You can also open `game/index.html` straight from disk —
it loads three.js and `main.js` as classic scripts, so the title screen's **Click to play** works
without a server.

## Controls

| Input | Action |
| --- | --- |
| `WASD` | move |
| Mouse | look (also while inverted) |
| `Space` | jump |
| `Shift` | sprint |
| Left mouse | mine the targeted block |
| Right mouse | place the selected block |
| `1`–`9` / scroll | pick a hotbar slot (1 pickaxe, 2 axe) |
| `C` | open the Stonepile Forge |
| `F` | flip gravity by hand (costs 1 shard) |
| `Esc` | pause |
| `R` | restart the run |

## Scoring

`crystals × 100 + blocks mined × 1 + blocks placed × 2 + time bonus`, where the time bonus starts at
1000 and loses 10 for every minute on the clock.

## Licence

MIT — see [LICENSE](./LICENSE).

---

Made for [make.fun](https://make.fun/r/bmq40268) · [join with my referral link](https://make.fun/r/bmq40268)
