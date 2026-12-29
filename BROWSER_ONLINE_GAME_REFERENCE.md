# Browser-Based Online Multiplayer Game Architecture Reference

> **Purpose:** A reusable engineering reference for designing, building, and shipping online multiplayer games playable directly in a web browser, optimized for **network speed/efficiency** and **frictionless user access**.  
> **Baseline Year:** 2026 (reflecting Baseline WebTransport support across Chrome, Edge, Firefox, and Safari 26.4+, broad WebGPU rollout, and modern edge/dedicated multiplayer infrastructure).

---

## Table of Contents

1. [Executive Summary & Quick Decision Matrix](#1-executive-summary--quick-decision-matrix)
2. [Connectivity & Transport Protocols](#2-connectivity--transport-protocols)
3. [Bandwidth Optimization & Serialization](#3-bandwidth-optimization--serialization)
4. [Multiplayer Architecture & Netcode Patterns](#4-multiplayer-architecture--netcode-patterns)
5. [Backend Frameworks & Hosting Infrastructure](#5-backend-frameworks--hosting-infrastructure)
6. [Client Runtime, Rendering & Engine Selection](#6-client-runtime-rendering--engine-selection)
7. [Ease of Access: Loading, Onboarding & Cross-Device UX](#7-ease-of-access-loading-onboarding--cross-device-ux)
8. [Distribution Channels & Platform Caveats](#8-distribution-channels--platform-caveats)
9. [Project Selection Rubric & Pre-Launch Checklist](#9-project-selection-rubric--pre-launch-checklist)
10. [Field-Validated Pattern: Zero-Backend Co-op on Static Hosting](#10-field-validated-pattern-zero-backend-co-op-on-static-hosting)

---

## 1. Executive Summary & Quick Decision Matrix

Building a successful browser multiplayer game requires balancing two competing forces:

1. **Connectivity Speed & Efficiency:** Minimizing round-trip latency, tail-latency spikes (head-of-line blocking), and packet overhead while surviving real-world networks (mobile packet loss, NATs, and UDP-blocking corporate firewalls).
2. **Ease of Access (Zero Friction):** Getting a player from clicking a link to playing in **under 3 seconds** with no downloads, no mandatory sign-up wall, smooth mobile/desktop controls, and one-click friend invites.

### Recommended Reference Stacks by Game Genre

| Genre / Use Case | Transport Protocol | Client Stack | Backend / Hosting | Netcode Model |
| :--- | :--- | :--- | :--- | :--- |
| **Fast-Paced Action / FPS / Arena** | **WebTransport** (primary) + **WebSocket** (fallback) | **Three.js** or **PlayCanvas** (WebGPU + WebGL2 fallback) | **Rust (`wtransport`)** or **Go (`webtransport-go`)** on **Hathora / Rivet / Edgegap** | Authoritative server (30–60Hz), client prediction, reconciliation, entity interpolation |
| **Casual Real-Time / `.io` Games** | **WebTransport** or **WebSocket** (binary) | **PixiJS** / **Phaser** (2D) or **Three.js** (3D) | **Colyseus** or **Cloudflare Durable Objects (PartyServer)** | Authoritative server (15–20Hz), snapshot interpolation, AOI culling |
| **Social / Party / Co-op with Friends** | **WebSocket** (via edge) or **WebRTC DataChannels** (P2P) | **Phaser** / **PixiJS** / **Three.js** + HTML/CSS UI overlay | **Cloudflare Durable Objects (PartyServer)**, **Playroom Kit**, or **Colyseus** | Room-based state sync, link/code/QR join, Discord Activities ready |
| **Turn-Based / Card / Strategy / Board** | **WebSocket** (`wss://`) | **DOM/React/Svelte** + **PixiJS/Canvas** (or pure DOM/CSS) | **Cloudflare Durable Objects**, **SpacetimeDB**, or **Colyseus** | Event-driven authoritative state transitions; reconnectable sessions |
| **Persistent World / MMO-Lite** | **WebTransport** + **WebSocket** fallback | **Three.js** / **Babylon.js** / **PlayCanvas** | **SpacetimeDB** or custom **Rust/Go** sharded servers + **Nakama** (meta/auth) | Authoritative zoned servers, aggressive spatial interest management (AOI) |
| **Competitive 1v1 Fighting / Arcade** | **WebRTC DataChannels** (P2P UDP) or **WebTransport** (relay) | **PixiJS** / **Phaser** / **WASM (Rust/C++)** | Matchmaking/signaling on **Cloudflare Workers** + TURN fallback | **Rollback Netcode** (deterministic simulation + input delay/rewind) |

---

## 2. Connectivity & Transport Protocols

Browser games do not have raw UDP socket access (`BSD sockets`). Instead, browsers expose three bidirectional real-time transport APIs. Selecting the right one—and providing a resilient fallback—is the single largest driver of connection quality.

### Protocol Comparison Matrix

| Feature | WebTransport (HTTP/3) | WebSockets | WebRTC DataChannels |
| :--- | :--- | :--- | :--- |
| **Underlying Transport** | **QUIC over UDP** (port 443) | **TCP** (TLS port 443) | **SCTP over DTLS over UDP** |
| **Topology** | Client–Server | Client–Server | Peer-to-Peer (or Client–SFU/Relay) |
| **Unreliable / Unordered Mode** | **Yes** (Datagrams) | **No** (always ordered & reliable) | **Yes** (`ordered: false, maxRetransmits: 0`) |
| **Reliable Multiplexed Streams** | **Yes** (independent streams, zero cross-stream HoL blocking) | **No** (single stream; severe TCP HoL blocking) | **Yes** (multiple data channels) |
| **Head-of-Line (HoL) Blocking** | **None** (for datagrams & across streams) | **Severe** (1 lost packet stalls all subsequent data) | **None** (when configured unreliable/unordered) |
| **Connection Handshake** | Fast (QUIC 1-RTT / 0-RTT) | Moderate (TCP + TLS + HTTP Upgrade) | Slow/Complex (SDP signaling + ICE + STUN/TURN + DTLS) |
| **Firewall Traversal** | Good (UDP 443), **blocked on strict corporate/school Wi-Fi** | **Near 100%** (masquerades as standard HTTPS TCP 443) | Moderate (requires TURN TCP relay servers for strict NATs) |
| **Browser Support (2026)** | **Baseline** (Chrome 97+, Edge 98+, Firefox 114+, Safari 26.4+) | **Universal** | **Universal** |
| **Server Setup Complexity** | Medium (HTTP/3 + TLS cert required) | Low (supported everywhere, including serverless edge) | High (signaling server + STUN/TURN infrastructure) |

### Deep Dive on Each Transport

#### A. WebTransport — The Modern Default for Real-Time Client-Server Games
WebTransport reached **Baseline status across all major browsers in March 2026** (with Safari 26.4 joining Chrome, Edge, and Firefox). It gives client-server browser games native UDP-like behavior on a single encrypted connection:
- **Datagrams (`transport.datagrams`):** Unreliable, unordered packets ideal for high-frequency state updates (positions, rotations, inputs at 20–60Hz). If a packet drops, it is skipped rather than stalling newer state.
- **Unidirectional / Bidirectional Streams:** Reliable, ordered channels for critical game events (match start, item pickup, chat, inventory, damage confirmation). Because QUIC streams are independent, packet loss in chat never stalls gameplay RPCs.
- **Caveats:**
  - Requires valid **TLS certificates** even in local development (or short-lived self-signed certs via `serverCertificateHashes`, valid for at most 14 days).
  - Requires hosting that exposes **UDP port 443** (traditional reverse proxies and some serverless platforms like standard Cloudflare Workers still primarily expose WebSockets rather than raw inbound WebTransport handlers).
  - Some enterprise/school firewalls silently drop UDP 443.

#### B. WebSockets — Universal Simplicity & Essential Fallback
WebSockets run over TCP and work through virtually every proxy, firewall, and serverless edge platform on earth.
- **When WebSockets are enough:** Turn-based games, social/party games, card/board games, and casual 10–20Hz games where occasional tail-latency spikes on lossy Wi-Fi are acceptable.
- **Why they struggle in fast action games:** Under even 1–2% packet loss, TCP halts delivery of *all* newer packets until the lost segment is retransmitted (**Head-of-Line blocking**), causing visible freezing followed by rapid rubberbanding.
- **Role in high-speed games:** Always keep WebSockets as the **automatic fallback transport** when WebTransport fails or times out.

#### C. WebRTC DataChannels — Peer-to-Peer & Rollback Specialist
WebRTC enables direct browser-to-browser connections without routing gameplay packets through a central server.
- **When to use it:**
  - True **P2P games** (1v1 fighting games with rollback netcode, small 2–8 player co-op lobbies hosted by one player) where minimizing server bandwidth costs or direct peer-to-peer ping is paramount.
  - Games bundling **built-in voice/video chat** alongside gameplay state.
- **When to avoid it:** Authoritative client-server action games. Running WebRTC server-side (e.g., via `geckos.io` or `webrtc-rs`) adds heavy ICE/STUN/DTLS complexity that **WebTransport now solves natively and more cleanly**.
- **Important operational detail:** Roughly 10–20% of users sit behind symmetric NATs or strict firewalls where direct P2P hole-punching fails, and privacy-hardened browsers (such as **Brave**) can restrict unproxied WebRTC UDP candidates. Production P2P games **must** either provision a **TURN relay server** (e.g., Cloudflare Calls TURN, Metered, or self-hosted `coturn`) or pair WebRTC with an **automatic WSS relay fallback** (see [Section 10](#10-field-validated-pattern-zero-backend-co-op-on-static-hosting)) so those users are never locked out.

---

### The Dual-Transport Resilience Pattern (Best Practice)

For any real-time client-server game aiming for **both maximum speed and 100% user accessibility**, abstract your network client behind a thin transport interface that races **WebTransport** with a short timeout and falls back seamlessly to **WebSocket (`wss://`)**:

```mermaid
flowchart TD
    A["Client Connects"] --> B{"WebTransport API Supported?"}
    B -- "No" --> E["Connect via WebSocket (wss:// TCP 443)"]
    B -- "Yes" --> C["Attempt WebTransport (QUIC UDP 443)<br/>with 2.5s Timeout"]
    C -- "Connected" --> D["Active: WebTransport<br/>(Datagrams = State, Streams = Events)"]
    C -- "Error / Timeout<br/>(UDP Blocked)" --> E
    E -- "Connected" --> F["Active: WebSocket Fallback<br/>(Binary Frames over TCP 443)"]
    E -- "Failed" --> G["Show Network Error & Retry"]
```

#### Reference Client Implementation Sketch (TypeScript)

```typescript
export interface GameTransport {
  kind: 'webtransport' | 'websocket';
  sendUnreliable(payload: Uint8Array): void;
  sendReliable(payload: Uint8Array): Promise<void>;
  close(): void;
}

export async function connectWithFallback(
  wtUrl: string,
  wsUrl: string,
  timeoutMs = 2500
): Promise<GameTransport> {
  if (typeof WebTransport !== 'undefined') {
    try {
      const wt = new WebTransport(wtUrl);
      await Promise.race([
        wt.ready,
        new Promise((_, reject) =>
          setTimeout(() => reject(new Error('WebTransport handshake timeout')), timeoutMs)
        ),
      ]);

      const datagramWriter = wt.datagrams.writable.getWriter();
      const reliableStream = await wt.createBidirectionalStream();
      const reliableWriter = reliableStream.writable.getWriter();

      return {
        kind: 'webtransport',
        sendUnreliable: (data) => { void datagramWriter.write(data); },
        sendReliable: (data) => reliableWriter.write(data),
        close: () => wt.close(),
      };
    } catch {
      // Fall through cleanly if UDP/443 is blocked or QUIC handshake fails
    }
  }

  return new Promise((resolve, reject) => {
    const ws = new WebSocket(wsUrl);
    ws.binaryType = 'arraybuffer';
    ws.onopen = () => {
      resolve({
        kind: 'websocket',
        sendUnreliable: (data) => { if (ws.readyState === WebSocket.OPEN) ws.send(data); },
        sendReliable: async (data) => { if (ws.readyState === WebSocket.OPEN) ws.send(data); },
        close: () => ws.close(),
      });
    };
    ws.onerror = (err) => reject(err);
  });
}
```

### Recommended Server Transport Libraries

| Language | WebTransport Library | WebSocket Library | Notes |
| :--- | :--- | :--- | :--- |
| **Rust** | `wtransport` (Tokio-based, ergonomic) / `h3-webtransport` | `tokio-tungstenite` / `axum::extract::ws` | Top choice for high-tick-rate, low-jitter, low-RAM authoritative game servers. |
| **Go** | `quic-go/webtransport-go` | `coder/websocket` / `gorilla/websocket` | Excellent concurrency, fast iteration, production-proven QUIC stack. |
| **TypeScript / Node.js** | `@fails-components/webtransport` | `uWebSockets.js` (fastest) / `ws` | Great for sharing simulation code with the browser client; best paired with Colyseus or Cloudflare Durable Objects. |

---

## 3. Bandwidth Optimization & Serialization

Protocol choice sets your latency floor, while **payload size and update frequency** determine whether the game stays smooth on 4G mobile networks and scales economically to thousands of players.

### 1. Never Use JSON for High-Frequency Game Loops
JSON is fine for lobby handshakes, auth, and turn-based moves, but wasteful for real-time ticks (stringified keys, UTF-8 numbers, GC churn).

| Format | Overhead | Browser Decode Speed | Best Use Case |
| :--- | :--- | :--- | :--- |
| **Custom Binary (`ArrayBuffer` / `DataView`)** | **Lowest** (exact bytes/bits) | **Fastest** (zero-allocation possible) | Action games, `.io` games, 30–60Hz position/input streams |
| **FlatBuffers** | Very Low | **Zero-copy** | Complex nested schemas shared between C++/Rust server and JS/TS client |
| **Protobuf / MessagePack / CBOR** | Low | Fast | Structured RPCs, match events, inventory, lobby state |
| **Colyseus Schema** | Low (auto delta-encoded) | Fast | Room-based TypeScript games wanting automatic state sync |
| **JSON** | High (3x–10x larger) | Moderate | Turn-based games, REST APIs, matchmaking metadata |

### 2. Core Bandwidth Reduction Techniques
- **Fixed-Point Quantization:** A player's position rarely needs 64-bit floats (`8 bytes`). Mapping a coordinate in `[0, 1000]` to a `Uint16` (`2 bytes`) gives `0.015` unit precision at **25% of the bandwidth**. Angles/rotations compress cleanly into 1 byte (`Uint8` = ~1.4° precision) or `Uint16`.
- **Bit-Packing:** Pack boolean flags (jumping, crouching, firing, grounded) into a single `Uint8` bitmask instead of separate fields.
- **Delta Compression:** Only transmit fields that changed since the last acknowledged snapshot for that client.
- **Interest Management / Area of Interest (AOI):** Never broadcast the entire world to every player. Partition the map into a spatial grid or quadtree and only send entities within the player's viewport/radius (plus priority-weighted updates for distant entities).
- **Packet Size Ceiling (MTU):** Keep WebTransport datagrams safely under **~1,200 bytes** to avoid IP fragmentation and datagram drops.

---

## 4. Multiplayer Architecture & Netcode Patterns

### Network Topologies

| Topology | Authority & Cheat Resistance | Hosting Cost | Latency | Best Fit |
| :--- | :--- | :--- | :--- | :--- |
| **Dedicated Authoritative Server** | **High** (server validates all inputs & physics) | Medium–High (scales with CCU) | Low (if multi-region) | Competitive games, `.io` games, persistent worlds, public matchmaking |
| **Peer-to-Peer (Host-Authoritative)** | **Low–Medium** (host can cheat; disconnect requires host migration) | **Near Zero** (signaling + STUN/TURN only) | Lowest between nearby friends | Private friend lobbies, co-op party games, prototypes |
| **Peer-to-Peer (Mesh / Lockstep / Rollback)** | Medium (desync detection; deterministic inputs) | **Near Zero** | **Lowest** (direct peer RTT) | 1v1 fighting games, 2–4 player arcade/RTS |

### Essential Latency-Hiding Techniques (Authoritative Action Games)

Even at 60–100 ms RTT, an online game feels laggy without these four techniques:

```mermaid
sequenceDiagram
    participant C as Browser Client (60+ FPS)
    participant S as Authoritative Server (20–60 Hz)
    Note over C: Player presses Move Right (Input #42)
    C->>C: 1. Client-Side Prediction (apply locally immediately)
    C->>S: Unreliable Datagram: Input #42 + sequence ID
    Note over S: Validate input, advance physics tick
    S->>C: Unreliable Datagram: Authoritative State (ack #42) + Other Entities
    C->>C: 2. Server Reconciliation (compare ack #42; replay #43+ if mismatch)
    C->>C: 3. Entity Interpolation (render remote players ~100ms in past smoothly)
```

1. **Fixed-Timestep Simulation:** Run game physics on a deterministic fixed `dt` (e.g., `1/60s` or `1/30s`) decoupled from the browser's `requestAnimationFrame` monitor refresh rate (60Hz / 120Hz / 144Hz). Note: **never** rely on `setInterval` inside backgrounded browser tabs without clamping `dt`, because browsers throttle background timers to 1Hz.
2. **Client-Side Prediction:** Apply the local player's inputs immediately on the client so controls feel instantaneous (0 ms local feel), while storing a ring buffer of unacknowledged inputs.
3. **Server Reconciliation:** When the server's authoritative state arrives with the last processed input sequence number, verify whether the client's predicted position matches. If not, snap/smoothly correct to the server state and replay all newer unacknowledged inputs on top.
4. **Entity Interpolation:** Render remote players slightly in the past (typically `2 * serverTickInterval`, e.g., ~100 ms at 20Hz) and smoothly interpolate between the two surrounding server snapshots. This eliminates jitter when packets arrive unevenly.
5. **Lag Compensation (Hitscan/Shooters):** When the server receives a "fire" command from a player with 80 ms latency, temporarily rewind enemy hitboxes by the shooter's latency + interpolation delay to verify if the shot hit what the shooter saw on screen.

### Choosing a Server Tick Rate

| Game Type | Recommended Server Tick Rate | Rationale |
| :--- | :--- | :--- |
| Turn-based / Card / Board | Event-driven (no tick loop) | Zero idle CPU; processes moves on demand. |
| Casual / Social / `.io` | **15–20 Hz** (50–66 ms) | Very low bandwidth & CPU cost; smooth with interpolation. |
| Action / Top-down / Co-op | **30 Hz** (33 ms) | Strong responsiveness vs. server cost balance. |
| Competitive FPS / Fast Arena | **60 Hz** (16.6 ms) | Minimal input/state quantization latency. |

---

## 5. Backend Frameworks & Hosting Infrastructure

Modern browser game backends fall into four main categories. Pick based on whether you prioritize **zero-ops scaling**, **high-tick-rate WebTransport performance**, or **rapid feature development**.

### Backend Platform Comparison

| Platform / Framework | Category | Primary Transport | Language(s) | Scaling & Pricing Model | Best For |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Cloudflare Durable Objects + PartyServer** | Stateful Edge Serverless | WebSockets | TypeScript / JS / WASM | Scales to zero; runs at global edge near players; SQLite state per room | Turn-based, party, `.io`, casual real-time games wanting zero DevOps |
| **Colyseus** | Open-Source Room Framework | WebSockets (extensible) | TypeScript / Node.js | Self-host (VPS/Docker) or Colyseus Cloud / Edge adapters | Structured room-based browser games with built-in binary schema delta sync |
| **SpacetimeDB** | Reactive Game Database | WebSockets (binary/BSATN) | Rust, TypeScript, C#, C++ | Managed cloud or self-hosted | Persistent worlds, strategy, collaborative games—eliminates sync boilerplate |
| **Hathora / Rivet / Edgegap** | Dedicated Game Server Orchestrators | **WebTransport (UDP)**, WebSockets, WebRTC | Any (Docker: Rust, Go, C++, Node) | Spin up regional containers on demand; pay for active rooms | High-tick-rate 3D/2D action games needing custom server binaries & low global ping |
| **Nakama (Heroic Labs)** | Full Game Backend Suite | WebSockets / gRPC / HTTP | Go, TypeScript, Lua | Self-hosted or Heroic Cloud | Games needing auth, friends, clans, leaderboards, matchmaking, wallets, & authoritative matches |
| **Photon (Fusion / Quantum / Realtime)** | Managed Multiplayer SDK | WebSockets / WebRTC | JS/TS, C# (Unity) | Managed CCU pricing | Teams prioritizing turnkey SDKs & global relays (especially Unity/PlayCanvas) |
| **Playroom Kit / Trystero** | Lightweight Party / P2P SDK | WebRTC / Managed Relay | JavaScript / TypeScript | Generous free tiers / serverless | Game jams, couch-coop, instant friend-link mini-games |

### Regional Routing & Latency Strategy
Physics dictates speed-of-light latency (~1 ms per 100 km of fiber round-trip). To keep RTT under **60–80 ms** globally:
1. **Deploy game servers in at least 3–5 core regions** (e.g., US-East, US-West, EU-Central, Asia-East/Singapore, South America) using orchestrators like **Hathora**, **Rivet**, **Fly.io**, or **Cloudflare Durable Objects**.
2. **Client-Side Ping Probing:** On load (in the background), ping lightweight regional health endpoints (`fetch` timing or small WebSocket/WebTransport echo) to automatically pick the lowest-RTT region—while allowing manual region override so cross-continent friends can still play together.
3. **Avoid Cold-Start Delays:** Keep a tiny warm pool of rooms or use fast-booting runtimes (Cloudflare Workers/Durable Objects boot in <5 ms; Rust/Go containers boot in <500 ms).

---

## 6. Client Runtime, Rendering & Engine Selection

In browser games, **download size directly governs user drop-off**. A 200 KB game converts vastly more clicks into active players than a 60 MB WASM build.

### Graphics API Strategy (2026)
- **WebGPU:** Available across Chrome/Edge (desktop & Android), Safari 26+ (macOS/iOS/visionOS on newer OS builds), and Firefox 141+ (Windows & Apple Silicon Macs)—roughly **84–89% global browser coverage**, though subject to GPU driver blocklists. Unlocks compute shaders and far lower CPU draw-call overhead.
- **WebGL2:** Near-universal fallback (~98%+).
- **Best Practice:** Target an engine that supports **WebGPU with automatic seamless fallback to WebGL2** (Three.js `WebGPURenderer`, Babylon.js, PlayCanvas, PixiJS v8).

### Engine & Bundle Size Comparison

| Engine / Library | Dimension | Core Bundle (Gzip/Brotli) | Cold Startup Time | Ease-of-Access Rating | Best Use Case |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **PixiJS (v8)** | 2D Renderer | **~60–100 KB** | **Instant (<0.5s)** | ★★★★★ | Custom 2D games, `.io` titles, high-FPS sprite engines, WebGPU+WebGL2 |
| **Phaser** | 2D Game Framework | **~300–400 KB** | **Very Fast (<1s)** | ★★★★★ | Full-featured 2D arcade, platformer, mobile-friendly web games |
| **Three.js** | 3D Renderer | **~150–300 KB** (tree-shaken) | **Fast (1–2s)** | ★★★★☆ | Code-first 3D games, custom lightweight pipelines, React Three Fiber |
| **PlayCanvas** | 3D Web Engine | **~400–800 KB** | **Fast (1–2s)** | ★★★★★ | Studio-grade 3D browser games with visual editor & built-in asset streaming |
| **Babylon.js** | 3D Web Engine | **~500 KB–1.5 MB** (modular) | **Moderate (2–3s)** | ★★★★☆ | Feature-rich 3D, physics, XR, strong TypeScript DX |
| **Bevy / Macroquad (Rust WASM)** | 2D / 3D ECS | **~2–8 MB** (optimized WASM) | **Moderate (2–4s)** | ★★★☆☆ | Sharing exact simulation/netcode crates between Rust server and browser client |
| **Godot 4 (Web Export)** | 2D / 3D Native Engine | **~15–25 MB** (WASM + PCK) | **Slow (4–8s)** | ★★☆☆☆ | Cross-platform desktop+web indies; watch out for `SharedArrayBuffer` caveats |
| **Unity (WebGL / WebGPU)** | 2D / 3D Native Engine | **~40–150+ MB** | **Very Slow (8–15s+)** | ★☆☆☆☆ | Porting existing Unity games for dedicated PC audiences; poor mobile web retention |

> **Rule of Thumb for Maximum Ease of Access:** Choose a **web-native JS/TS engine** (`PixiJS`, `Phaser`, `Three.js`, `PlayCanvas`, `Babylon.js`) whenever the browser is your primary platform. Reserve `Godot`/`Unity` exports for projects where desktop/console is primary and the browser is a secondary port.

### Critical Web Threading Caveat: `SharedArrayBuffer` & COOP/COEP

Multithreaded WebAssembly (used by threaded Godot 4 exports, threaded Unity builds, or custom Rust/C++ worker pools) requires `SharedArrayBuffer`, which browsers only enable when the **entire top-level page** sends strict Cross-Origin Isolation headers:
```http
Cross-Origin-Opener-Policy: same-origin
Cross-Origin-Embedder-Policy: require-corp   # or credentialless
```
**Why this is a major trap for browser games:**
- If your game is embedded in an `<iframe>` on portals like **Poki** or **CrazyGames**, the parent page often cannot enable COOP/COEP globally because third-party ad/analytics scripts break. Your multithreaded build will crash on boot (`SharedArrayBuffer is not defined`).
- Even on your own domain, strict COOP can break OAuth popup login flows and third-party CDN assets missing `Cross-Origin-Resource-Policy` headers.
- **Mitigation:** Design your client architecture to run cleanly **single-threaded** (or using standard `Web Workers` with transferable `ArrayBuffer` messages, which require **no** COOP/COEP headers). For Godot 4.3+, export with **Thread Support disabled** for web portals.

---

## 7. Ease of Access: Loading, Onboarding & Cross-Device UX

A browser game's superpower is **zero-install immediacy**. Every second of loading or extra click before gameplay measurably increases bounce rate.

### 1. Time-to-First-Frame (TTFF) & Asset Pipeline

| Metric | Target (Ideal) | Portal Ceiling (e.g., CrazyGames / Poki) |
| :--- | :--- | :--- |
| **Initial Download (to interactive menu/lobby)** | **< 3–5 MB** | < 15–20 MB (mobile homepage eligibility) |
| **Time to Interactive (on 4G mobile)** | **< 2–3 seconds** | < 5 seconds |
| **Total Streamed Game Size** | Streamed on demand | < 50–100 MB (lazy-loaded) |

**Mandatory Web Asset Optimizations:**
- **Brotli (`br`) Pre-Compression:** Serve all `.js`, `.wasm`, `.json`, and `.glb` assets with Brotli compression via CDN (15–25% smaller than gzip).
- **Textures → KTX2 (Basis Universal):** Compresses textures on disk *and* keeps them compressed in GPU VRAM (transcoding automatically to ASTC on mobile, BC7 on desktop). Dramatically cuts download size and prevents iOS Safari VRAM crashes.
- **3D Meshes → glTF/GLB with Draco or Meshopt:** Reduces 3D geometry payloads by 70–90%.
- **Audio → Opus (`.webm`/`.ogg`) with AAC (`.m4a`) fallback:** Tiny file sizes, fast decoding.
- **Progressive Asset Streaming:** Load only the bootloader, UI, and core arena/level 1 first. Stream skins, extra maps, music tracks, and high-res textures in the background *after* the player is already interacting.
- **Global CDN + Immutable Hashing:** Serve static assets with `Cache-Control: public, max-age=31536000, immutable` on content-hashed filenames so returning players load instantly from disk cache.

### 2. Zero-Friction Onboarding & Social Entry

1. **Guest Play First (Never Gate Gameplay Behind Sign-Up):**
   - Drop the user straight into a playable lobby, nickname field (pre-filled with a fun random name), and a giant **"Play"** button.
   - Persist a lightweight anonymous guest token (`UUID` / JWT) in `localStorage` so progression/cosmetics survive page refreshes.
   - Offer **optional** account linking later (Passkeys/WebAuthn, Google, Discord OAuth) to save progress across devices.
2. **One-Click Friend Invites:**
   - **Direct Room URLs:** `https://yourgame.com/play/ABCD` — clicking the link drops the friend straight into the exact room (bypassing the lobby menu).
   - **Short Room Codes:** 4–5 unambiguous uppercase letters (exclude `O/0`, `I/1/L`) for verbal/Discord sharing.
   - **QR Code Join:** Essential for couch/party games where players join from phones while watching a shared screen/TV.
3. **Instant Reconnection:**
   - Mobile users switch apps and lock screens constantly. Keep a disconnected player's seat reserved on the server for 15–60 seconds and automatically reconnect with their session token when the `visibilitychange` / `online` event fires.

### 3. Cross-Device & Browser Quirks Checklist

- **Unified Input Layer:** Abstract gameplay actions (`move`, `aim`, `action`) away from hardware so the same game supports:
  - **Desktop:** Keyboard + Mouse (with `Pointer Lock API` for FPS/TPS cameras, always providing an `Esc` pause menu).
  - **Mobile / Tablet:** Responsive virtual joysticks/buttons (`touch-action: none` on the canvas to stop accidental scroll/pinch-zoom, `viewport-fit=cover` for notched phones).
  - **Controllers:** Native browser **Gamepad API** for plug-and-play Xbox/PlayStation controllers.
- **Web Audio Unlock:** Safari and Chrome block audio autoplay until the first user gesture (`pointerdown` / `keydown`). Initialize/resume your `AudioContext` inside the first click/tap handler.
- **iOS Safari Memory Limits:** Mobile Safari aggressively reloads tabs that exceed ~300–500 MB of combined RAM/VRAM. Use KTX2 textures, pool objects to prevent garbage collection spikes, and dispose unused GPU buffers on scene transitions.
- **Privacy-Hardened Browsers (Brave Shields & WebRTC Policies):** Brave can restrict unproxied WebRTC UDP ICE gathering or block third-party signaling/relay sockets when Shields are set to Aggressive. Always provide a WebSocket (`wss://`) fallback and surface a concise live connection indicator in the HUD (`Connecting relay...` → `Relay ready` → `WebRTC P2P` / `WSS Relay`) so users and developers immediately know whether the relay socket is reachable and which transport is active.
- **PWA Support:** Add a `manifest.json` and lightweight Service Worker so frequent players can "Add to Home Screen" for full-screen app-like launches without app store fees or review delays.

---

## 8. Distribution Channels & Platform Caveats

Where your game lives is just as important as how fast it loads:

| Channel | Access Friction | Discovery / Growth | Revenue / Control | Key Technical Considerations |
| :--- | :--- | :--- | :--- | :--- |
| **Direct Web URL (Your Domain)** | Very Low (share link) | Self-driven (SEO, TikTok, YouTube, Reddit, viral links) | **100% control** (cosmetics, subscriptions, ads) | Full control over headers, WebTransport, WebGPU, PWA |
| **Discord Activities** | **Socially Zero-Friction** (launch inside voice calls) | **High organic virality** among friend groups | In-app purchases via Discord SDK | Runs in iframe; use Discord Embedded App SDK; proxy external URLs through Discord URL mappings |
| **Poki / CrazyGames** | **Zero-Friction** (click thumbnail & play) | **Massive built-in casual traffic** | Ad revenue share (curated approval) | Strict initial load size (<20 MB mobile), single-threaded build (no `SharedArrayBuffer`), platform SDK for ads/gameplay hooks |
| **YouTube Playables / Telegram Mini Apps** | **Zero-Friction** (inside super-app) | Huge mainstream / mobile reach | Platform-managed / TON or platform IAP | Ultra-fast startup, mobile-first touch UX, curated onboarding (YouTube) or open bot launch (Telegram) |
| **itch.io** | Low (in-browser iframe) | Indie community, game jams, devlogs | Direct sales, tips, pay-what-you-want | Zero gatekeeping; supports optional SharedArrayBuffer toggle per project |

---

## 9. Project Selection Rubric & Pre-Launch Checklist

### Step-by-Step Decision Rubric for New Projects

1. **Define Latency Sensitivity:**
   - *Turn-based / Party / Slow (<10Hz)* → **WebSockets** + **Cloudflare Durable Objects (PartyServer)** or **Colyseus**.
   - *Real-Time Casual (15–20Hz)* → **WebSockets (binary)** or **WebTransport** + **Colyseus / Durable Objects / SpacetimeDB**.
   - *Fast Action / Shooter (30–60Hz)* → **WebTransport (primary) + WebSocket (fallback)** + **Rust/Go server on Hathora/Rivet/Edgegap**.
   - *1v1 Fighting / Direct Friend Co-op* → **WebRTC DataChannels (P2P + TURN fallback)** + **Rollback or Host-Client**.
2. **Choose Client Engine by Dimension & Primary Platform:**
   - *2D Web-First* → **PixiJS** (custom) or **Phaser** (batteries-included).
   - *3D Web-First* → **Three.js** (code-first) or **PlayCanvas** (visual editor) or **Babylon.js** (full framework).
   - *Existing Native Game Port* → **Godot 4** (disable threads for portals) or **Unity** (strictly trim assets + Brotli + streaming).
3. **Design Access & Distribution Before Coding:**
   - Commit to **guest play in 1 click**, **shareable room URLs**, and an **initial bundle budget** (<5 MB ideal).
   - Decide early if you will target **Discord Activities** or **Poki/CrazyGames**, as iframe/SDK/single-thread constraints affect architecture from day one.

---

### Pre-Launch Engineering Checklist

#### Connectivity & Netcode
- [ ] **Dual-transport resilience:** Tested with UDP port 443 blocked (verifying automatic fallback to `wss://` TCP 443).
- [ ] **Packet loss & jitter simulation:** Verified playable under 100–150 ms RTT, 20 ms jitter, and 2–5% packet loss (e.g., via Clumsy on Windows, `tc netem` on Linux, or Chrome DevTools throttling).
- [ ] **Binary protocol & bounds checking:** Server validates all incoming packet sizes, types, and value ranges (never trust client coordinates, cooldowns, or damage calculations).
- [ ] **Rate limiting & DDoS hygiene:** Per-connection message rate limits, max payload byte limits, and room creation caps.
- [ ] **Graceful reconnect & tab backgrounding:** Tested switching tabs / locking mobile screen for 15 seconds and returning without crashing or desyncing.

#### Speed, Loading & Ease of Access
- [ ] **Initial payload check:** Measured cold load size on throttled "Fast 4G" in Chrome DevTools; interactive in under 3 seconds.
- [ ] **Compression active:** Brotli enabled on CDN for `.js`/`.wasm`/`.glb`; textures converted to KTX2; 3D meshes Draco/Meshopt compressed.
- [ ] **Zero-wall onboarding:** First-time visitor reaches live gameplay with **zero account creation** and minimal clicks.
- [ ] **One-click invite link:** Opening a shared room link joins the exact match/lobby directly.
- [ ] **Cross-browser verification:** Tested on Chrome (Desktop & Android), Brave (with Shields/WebRTC privacy defaults), Safari (macOS & iOS), and Firefox — including WebGPU → WebGL2 fallback, WSS relay fallback, and Web Audio unlock on first gesture.
- [ ] **Live transport telemetry in HUD:** Displays relay readiness and active transport (`WebRTC P2P`, `WSS Relay`, or `WebTransport`/`WebSocket`) so stalled handshakes are immediately diagnosable.
- [ ] **Responsive inputs:** Verified desktop mouse/keyboard and mobile touch layout (with `touch-action: none` and safe-area insets).

---

## 10. Field-Validated Pattern: Zero-Backend Co-op on Static Hosting

> **Verified in Live Cross-PC Playtesting (Chrome ↔ Brave on GitHub Pages):** This section captures real-world findings validated while shipping a barebones 2-player first-person Three.js co-op prototype with zero backend hosting.

### What Failed in Real-World Playtesting (and Why)
1. **Default Public Nostr Signaling (`trystero/nostr`):** Many public Nostr relays experience SSL errors, timeouts, or drop ephemeral signaling events. Because both players generate the procedural level from the shared room code, both appeared to enter the "same room" while silently hanging on `"Waiting for 2nd player..."`.
2. **WebRTC-Only P2P Without a Relay Fallback:** Even with healthy signaling, **Brave's WebRTC IP handling / Shields** or a home router's **Symmetric NAT** can stop the direct UDP DataChannel from opening when no TURN/WSS relay fallback exists.

### The Verified 3-Layer Hybrid Architecture (Zero Server Cost)

Pairing **pinned WSS MQTT brokers** for WebRTC signaling with a **direct WSS MQTT pub/sub fallback** and local `BroadcastChannel` solved both issues immediately across Chrome and Brave:

```mermaid
flowchart TD
    A["Players Open Shared URL<br/>(?room=XXXX on GitHub Pages)"] --> B["Deterministic World Generation<br/>(Seed = roomCode + caveIndex)"]
    A --> C["Layer 1: Trystero MQTT WebRTC P2P<br/>(Pinned live WSS brokers + STUN)"]
    A --> D["Layer 2: Direct WSS MQTT Fallback<br/>(broker.emqx.io -> failover broker.hivemq.com)"]
    A --> E["Layer 3: Local BroadcastChannel<br/>(Same-browser 2-tab instant sync)"]
    C -- "DataChannel Opens" --> F["Active: WebRTC P2P (20 Hz)<br/>WSS state relay auto-pauses"]
    C -- "Blocked by NAT / Brave" --> G["Active: WSS Relay (15 Hz)<br/>Seamless encrypted TCP play"]
    E -- "Same PC Tabs" --> H["Active: Local Tabs (<5 ms)"]
```

#### Key Implementation Practices That Made It Reliable
- **Pin Verified Live WSS Brokers (Avoid Random Relay Subsets):** Explicitly configure `relayUrls` (e.g., `wss://broker.emqx.io:8084/mqtt` with automatic failover to `wss://broker.hivemq.com:8884/mqtt`) so both players deterministically connect to the same broker rather than disjoint random subsets.
- **Automatic Upgrade & Zero Duplicate Traffic:** Send compact state updates over the WSS MQTT topic at ~15 Hz while waiting for WebRTC P2P; the moment the WebRTC DataChannel opens, automatically pause WSS state publishing and run at 20 Hz over direct P2P.
- **Deterministic Room-Code Seeding + Periodic `hello` Sync:** Derive the initial world seed directly from the 4-character room code (`roomCode + "-" + generationIndex`) so both players render the exact same level immediately before handshaking completes, and send a lightweight `hello` heartbeat every ~2.5s so late joiners or cave regenerations stay locked in sync.
- **Visible HUD Connection State:** Showing `Waiting for 2nd player... (Connecting relay...)` → `(Relay ready)` → `2/2 Players Connected (WebRTC P2P | WSS Relay | Local Tabs)` makes it instantly clear whether a client is online, behind a blocked shield, or running P2P vs. relay.
- **Zero-Build Static Deployment (GitHub Pages):**
  - Include an empty `.nojekyll` file in the repo root for fast static deploys.
  - Use relative asset paths (`./styles.css`, `./src/main.js`) and `new URL(window.location.href)` when building `?room=XXXX` invite links so subpath hosting (`https://<user>.github.io/<repo>/`) works seamlessly.
  - Use standard `<script type="importmap">` pinned to HTTPS ESM CDNs (`three`, `trystero`, `mqtt`) for zero-install prototyping. GitHub Pages' automatic HTTPS enables Pointer Lock, WebRTC, and `navigator.clipboard.writeText` out of the box.

### When to Graduate Beyond This Pattern
This zero-backend hybrid stack is ideal for **prototypes, game jams, and small 2–4 player friend-group co-op**. Graduate to an **authoritative server** (Cloudflare Durable Objects / PartyServer, Colyseus, or a Rust `wtransport` server on Hathora/Rivet) once you need:
- Public matchmaking lobbies (don't rely on shared public MQTT brokers for untrusted public traffic or privacy-sensitive rooms).
- Server-side anti-cheat, authoritative enemy AI/combat validation, or persistent player progression.
- Guaranteed SLA uptime and regional latency routing.
