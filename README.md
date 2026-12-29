# Torchlight — Barebones 4-Player Co-op Cave Prototype

A minimal browser-based first-person co-op cave exploration prototype (up to 4 players).

## Features
- **Zero-install browser play** (Three.js + serverless WebRTC P2P / ephemeral WSS relay fallback)
- **Easy 4-player joining** via a 4-character room code or one-click invite link (`?room=XXXX`)
- **Automatic abandoned-cave cleanup** (ephemeral sessions with zero retained broker/server state)
- **High-LoD multi-tier Surface Nets cave** with Stone, large Dirt pockets, and rare mirror-shiny Iron veins
- **Dark atmosphere** lit by long-reaching throwable torches, Fire Staff fireballs, and hold-to-mine cone pickaxes

## Controls
- `W` `A` `S` `D` / Arrow keys — Move (floaty inertia, walkable up to 65° slopes)
- `Space` — Single jump
- `Mouse` — Look around (click canvas to lock pointer)
- `1` / `2` / `3` / `Q` / `Scroll` — Switch between Torch, Fire Staff, and Pickaxe
- `Left Click` — Throw Torch, cast heavy Fireball (explodes on contact), or hold to cone-mine with Pickaxe
- `E` / `Right Click` — Pick up a dropped Torch
- `Esc` — Release cursor

## Run Locally
```bash
py server.py
```
Then open `http://localhost:8080`.
