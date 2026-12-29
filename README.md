# Torchlight — Barebones 2-Player Co-op Cave Prototype

A minimal browser-based first-person co-op cave exploration prototype.

## Features
- **Zero-install browser play** (Three.js + serverless WebRTC P2P via Trystero)
- **Easy 2-player joining** via a 4-character room code or one-click invite link (`?room=XXXX`)
- **Seeded low-poly semi-voxel cave generator** with shared layout & wall-sliding collision
- **Dark atmosphere** lit only by each player's flickering held torch

## Controls
- `W` `A` `S` `D` / Arrow keys — Move (with subtle inertia)
- `Space` — Single jump
- `Shift` — Walk faster
- `Mouse` — Look around (click canvas to lock pointer)
- `1` / `2` / `Q` / `Scroll` — Switch between Torch and Dynamite
- `Left Click` — Throw held Torch or lit Dynamite (2s fuse)
- `E` / `Right Click` — Pick up a dropped Torch
- `Esc` — Release cursor

## Run Locally
```bash
py server.py
```
Then open `http://localhost:8080`.
