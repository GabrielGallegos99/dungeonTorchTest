# Torchlight — Barebones 2-Player Co-op Cave Prototype

A minimal browser-based first-person co-op cave exploration prototype.

## Features
- **Zero-install browser play** (Three.js + serverless WebRTC P2P via Trystero)
- **Easy 2-player joining** via a 4-character room code or one-click invite link (`?room=XXXX`)
- **Seeded low-poly semi-voxel cave generator** with shared layout & wall-sliding collision
- **Dark atmosphere** lit only by each player's flickering held torch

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
