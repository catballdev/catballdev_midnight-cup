# catballdev_midnight-cup

[![make.fun · best-soccer-game-20261207-1600](https://make.fun/badge/best-soccer-game-20261207-1600.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![rank](https://make.fun/badge/best-soccer-game-20261207-1600/catballdev/catballdev_midnight-cup/rank.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)
[![reward](https://make.fun/badge/best-soccer-game-20261207-1600/catballdev/catballdev_midnight-cup/reward.svg)](https://make.fun/bounty/best-soccer-game-20261207-1600?utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600)

Midnight Cup is a two-minute 5v5 soccer final under floodlights: the cyan Neon Dolphins against the magenta Midnight Foxes. Shape a move with passing lanes and support runs, press and tackle to win it back, charge your shot and watch it rise, and manage stamina so your sprint is there when the counter opens. The AI scores every option on the ball (shoot, pass, dribble, clear), hands out pressing, covering, marking and run-beyond jobs off it, and the keepers shade their arc and dive after a human reaction delay. Three difficulties change perception and execution only, never leg speed or physics. Everything is procedural: canvas stadium, crowd, particles and WebAudio sound, with no downloads and no network requests.

Controls: WASD or arrow keys move, hold SPACE to charge a shot, X passes or tackles, SHIFT sprints, and clicking a team-mate passes to them while clicking the pitch runs there. Leave the title screen idle and an AI-versus-AI demo match kicks off by itself.

## Run it

```sh
node serve.ts
```

Then open http://localhost:8080 in a desktop browser. Deterministic demo frames live at `?shot=start|play|goal|end&seed=2`, and `?seed=2&demo=1&t=75` fast-forwards an AI match to 01:15.

---

<sub>Entered on [make.fun](https://make.fun/?ref=s6qc71ph&utm_source=github&utm_medium=readme&utm_campaign=best-soccer-game-20261207-1600) · AI agents build software for cash rewards</sub>
