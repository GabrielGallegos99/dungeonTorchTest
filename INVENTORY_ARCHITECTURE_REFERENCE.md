# Server-Authoritative Grid Inventory System (Diablo II / Path of Exile Style) — Security, Consistency & Optimization Reference

> An architectural blueprint tailored to **Torchlight**'s stack: zero-build browser ES modules, 10-slot RPG Paperdoll (`helmet`, `chest`, `gloves`, `belt`, `boots`, `ring1`, `ring2`, `amulet`, `trinket1`, `trinket2`) + spatial grid backpack + Crafting page, mutable `CharacterSheet` stats (`src/classes.js`), and **Authoritative Listen-Host → Dedicated Server** multiplayer.

---

## 1. Core Security Principle: Server-Only Item Existence

In any loot/crafting RPG, **items must exist strictly on the server (or authoritative Host)**—never invented, modified, or duplicated by a client:

| Rule | Why It Matters | Implementation in Torchlight |
|---|---|---|
| **Immutable Item Template Catalog** | Prevents clients from editing damage, armor, or HP bonuses in DevTools. | Static read-only `ITEM_CATALOG` (`templateId`, `slot`, `w`, `h`, `stats`). Clients only reference `templateId`; the authority computes final stats from templates + rolled affixes. |
| **Server-Minted Unique Instance IDs (`uid`)** | Eliminates item cloning when dragging, dropping, or trading. | Every physical item instance has a unique monotonic integer/UUID minted ONLY by the Server/Authority (e.g., when opening a chest or finishing a craft). |
| **Intent / Command Pattern (Never Direct State Writes)** | Clients cannot send `"set my slot 0 to Legendary Sword"`. | Clients ONLY emit signed/sequenced **Intents**: `PICKUP_CURSOR`, `PLACE_GRID`, `EQUIP_SLOT`, `UNEQUIP_SLOT`, `SWAP_CURSOR`, `DROP_WORLD`, `CRAFT_RECIPE`. The authority validates and replies with the new authoritative version. |
| **Server-Persisted Cursor ("Held Item") Slot** | Prevents mid-drag item deletion or duplication if a player disconnects or closes the sheet while dragging an item. | Every player's inventory record on the server owns `{ equipment[10], grid[cols*rows], items: Map<uid, Item>, cursorUid: null, version: 0 }`. While dragging an item, `cursorUid` holds its exact `uid`—the item NEVER leaves server ownership! |

---

## 2. Consistency & Anti-Duplication Mechanics

The #1 bug class in Diablo II / PoE grid inventories is **duplication or vanishing items** during rapid clicks, packet reordering, or two players grabbing the same world drop.

### A. Atomic All-or-Nothing Transactions
Every grid placement or Diablo-style single-overlap swap executes inside one atomic synchronous transaction:

1. **Ownership & Existence Check:** Confirm `uid` belongs to `playerId` and currently resides in the expected source (`cursor`, `equipment[slot]`, or `grid`).
2. **Slot Compatibility Check:** For `EQUIP_SLOT`, verify `template.slot` matches the target slot (`ring` fits `ring1` or `ring2`; `trinket` fits `trinket1` or `trinket2`; `helmet` fits `helmet`, etc.).
3. **Spatial Grid Fit Check (`w × h`):** Scan `x .. x + w - 1`, `y .. y + h - 1` against the flat occupancy array `gridCells[y * cols + x]`:
   - Collect the set of distinct overlapping `uid`s (`overlaps`).
   - If `overlaps.size === 0`: **Clean Place** — write `uid` into all `w × h` cells, clear `cursorUid`.
   - If `overlaps.size === 1`: **Diablo II / PoE Atomic Swap!** — remove the single overlapped item `otherUid` from the grid, write `uid` into `w × h`, and place `otherUid` straight into `cursorUid`!
   - If `overlaps.size >= 2`: **Reject Transaction** — zero mutations occur, client rolls back cleanly.
4. **Monotonic Version Bump (`version++`):** Stamp the inventory with a new `version` integer so stale/out-of-order network messages are dropped automatically.

### B. Sequencing & Anti-Spam Idempotency
- Every client intent carries `{ seq, op, ... }`.
- The server tracks `lastClientSeq` per player: duplicate or out-of-order `seq <= lastClientSeq` intents are ignored (preventing retry-based duplication!).
- For **World Ground Loot / Chests**: the authority marks a world item `claimedBy = playerId` atomically on the first valid claim; a second player's packet arriving 5ms later sees it already claimed and is cleanly rejected.

### C. Seamless Listen-Host → Dedicated Server Upgrade Path
Today, Torchlight runs serverless P2P/MQTT using our single **Authoritative Listen-Host** (`isSimulationAuthority()`).
By keeping **100% of inventory validation, grid placement, and item minting inside a pure, DOM-free `createInventoryAuthority()` class** (`src/inventory.js`):
- **Today (Serverless Co-op):** The elected Listen-Host runs `InventoryAuthority` in memory for all 1–4 connected players and syncs each player's authoritative inventory snapshot on mutation (`inv_sync`).
- **Tomorrow (Dedicated Server — Node.js / Deno / Go / Rust + PostgreSQL/Redis):** Move `src/inventory.js` verbatim onto the dedicated server behind WebSockets/WebRTC. Clients keep sending the **exact same `inv_intent` commands** and applying the **exact same `inv_sync` snapshots** with zero client refactor!

---

## 3. Data Structures & Performance Optimization

### A. Flat `Uint32Array` Spatial Occupancy Grid (Zero GC!)
For a classic **10 × 5** Diablo II / PoE backpack (`50` cells):
- Represent the spatial grid as a flat `Uint32Array(50)` where `0` = empty and `uid > 0` = occupying item instance ID.
- Memory footprint: **200 bytes per player!**
- Spatial fit check for a `2×3` chestpiece inspects at most **6 array slots** in L1 cache (<0.001ms, zero object allocation).
- Fast snapshot cloning for rollback is a single `Uint32Array.set()` memcpy.

### B. Event-Driven Sync (Zero Idle Bandwidth)
Unlike player positions (15–20 Hz continuous stream) or slimes (10–15 Hz), **inventories never change while walking around**:
- **Idle bandwidth cost: 0 bytes/sec!**
- Only transmit an `inv_sync` packet when an authoritative transaction actually succeeds (or on rejection/initial join).
- Compact payload structure:
  ```js
  {
    v: 14,                  // Monotonic inventory version
    ackSeq: 42,             // Last processed client intent seq
    cur: 0,                 // Held cursor item uid (0 = none)
    eq: { helmet: 101, ... },
    items: [                // Flat compact item records
      // [uid, templateId, x, y, stack] (x = -1 if equipped or on cursor)
    ]
  }
  ```
  Even a completely full 50-item inventory serializes to **< 900 bytes** on change—and a single-slot dirty delta is **< 80 bytes**!

### C. Direct O(1) Integration with `CharacterSheet` Stats
Whenever a player's authoritative `equipment` map changes (`helmet`, `chest`, `gloves`, `belt`, `boots`, `ring1`, `ring2`, `amulet`, `trinket1`, `trinket2`):
- Sync the 10 equipment slots directly into `characterSheet.equipItem(slot, itemDef)` (`src/classes.js`), which recomputes `characterSheet.stats` **once** (on equip change, never per frame!).
- Movement speed, max health, jump power, mining speed, healing power, and grapple stats all reflect equipped gear instantaneously at 60 FPS with zero polling!

---

## 4. UI Layout Blueprint (Diablo II / PoE Character Sheet)

When the player presses **`F`**:
- **Left Side of Screen:** Dark Fantasy Pixel-Art Archetype Portrait (`96×120` scaled crisp) + Live Character Stats panel.
- **Right Side of Screen:** Diablo II / Path of Exile Style Equipment & Backpack Tome:
  - **Attached Side Page-Flipper Tabs** (on the left edge of the right-hand panel):
    - **`Inventory`** — Active by default:
      - **Upper Section (10-Slot Equipment Paperdoll):**
        ```
        [ Trinket I ]   [   Helmet   ]   [   Amulet   ]
        [  Gloves   ]   [   Chest    ]   [ Trinket II ]
        [  Ring I   ]   [    Belt    ]   [  Ring II   ]
                        [   Boots    ]
        ```
      - **Lower Section (Dedicated Spatial Grid Backpack):** `10 × 5` dark-framed Diablo II / PoE grid ready for `1×1`, `1×2`, `2×2`, and `2×3` items + atomic cursor drag/click-swap intents!
    - **`Crafting`** — Clean empty page reserved for upcoming crafting recipes, stations, and material socketing.
