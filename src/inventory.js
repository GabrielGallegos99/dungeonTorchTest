/**
 * Server-Authoritative Diablo II / Path of Exile Style Grid Inventory Engine.
 *
 * Strictly DOM-free so the exact same Authority module runs on our Listen-Host today
 * and drops directly onto a dedicated Node/WebSocket server tomorrow with zero client rewrite!
 *
 * Security & Consistency Guarantees (per INVENTORY_ARCHITECTURE_REFERENCE.md):
 *  - Items exist ONLY on the Server/Authority with server-minted unique instance IDs (`uid`).
 *  - Clients emit sequenced Intents (`CLICK_GRID`, `CLICK_EQUIP`) and NEVER mutate item state directly.
 *  - Flat Uint32Array(50) spatial occupancy grid (10x5) with O(w*h) bounds & overlap checks.
 *  - Atomic single-overlap Diablo II / PoE swaps & server-persisted cursor slot (zero dupe/loss!).
 */

export const INV_COLS = 10;
export const INV_ROWS = 5;
export const INV_CELL_COUNT = INV_COLS * INV_ROWS;

export const EQUIP_SLOT_DEFS = {
  helmet:   { key: 'helmet',   label: 'Helmet',    accepts: 'helmet' },
  chest:    { key: 'chest',    label: 'Chest',     accepts: 'chest' },
  gloves:   { key: 'gloves',   label: 'Gloves',    accepts: 'gloves' },
  belt:     { key: 'belt',     label: 'Belt',      accepts: 'belt' },
  boots:    { key: 'boots',    label: 'Boots',     accepts: 'boots' },
  ring1:    { key: 'ring1',    label: 'Ring I',    accepts: 'ring' },
  ring2:    { key: 'ring2',    label: 'Ring II',   accepts: 'ring' },
  amulet:   { key: 'amulet',   label: 'Amulet',    accepts: 'amulet' },
  trinket1: { key: 'trinket1', label: 'Trinket I', accepts: 'trinket' },
  trinket2: { key: 'trinket2', label: 'Trinket II', accepts: 'trinket' },
};

export const EQUIP_SLOT_KEYS = Object.keys(EQUIP_SLOT_DEFS);

/**
 * Immutable Read-Only Item Template Catalog (shared by Authority & Client Renderer).
 * Clients NEVER invent stats—only Authority mints instances referencing these templateIds.
 * Ready for future chest loot, enemy drops, and crafting recipes!
 */
export const ITEM_CATALOG = {
  iron_helm:     { id: 'iron_helm',     name: 'Iron Cap',         slot: 'helmet',  w: 2, h: 2, color: '#8a95a8', stats: { maxHealth: { flat: 10 } } },
  leather_vest:  { id: 'leather_vest',  name: 'Delver Jerkin',    slot: 'chest',   w: 2, h: 3, color: '#8c5a32', stats: { maxHealth: { flat: 18 } } },
  miner_gloves:  { id: 'miner_gloves',  name: 'Miner Gloves',     slot: 'gloves',  w: 2, h: 2, color: '#754c2e', stats: { mineCooldown: { mult: 0.92 } } },
  rope_belt:     { id: 'rope_belt',     name: 'Sturdy Belt',      slot: 'belt',    w: 2, h: 1, color: '#6b4322', stats: { maxHealth: { flat: 8 } } },
  cavern_boots:  { id: 'cavern_boots',  name: 'Cavern Boots',     slot: 'boots',   w: 2, h: 2, color: '#593b25', stats: { moveSpeed: { flat: 0.25 } } },
  ember_ring:    { id: 'ember_ring',    name: 'Ember Band',       slot: 'ring',    w: 1, h: 1, color: '#e6782e', stats: { fireballCooldown: { mult: 0.92 } } },
  vital_amulet:  { id: 'vital_amulet',  name: 'Amber Talisman',   slot: 'amulet',  w: 1, h: 1, color: '#e6b83e', stats: { maxHealth: { flat: 12 } } },
  glow_trinket:  { id: 'glow_trinket',  name: 'Lumen Charm',      slot: 'trinket', w: 1, h: 1, color: '#70e094', stats: { jumpVelocity: { flat: 0.20 } } },
};

function makeEmptyEquipment() {
  const eq = {};
  for (const k of EQUIP_SLOT_KEYS) eq[k] = 0;
  return eq;
}

function getTemplate(templateId) {
  return ITEM_CATALOG[templateId] || null;
}

// ============================================================================
// 1. SERVER / HOST AUTHORITATIVE INVENTORY MANAGER
// ============================================================================

export function createInventoryAuthority() {
  let nextUid = 1;
  const players = new Map(); // playerId -> canonical inventory record

  function ensurePlayer(playerId) {
    let rec = players.get(playerId);
    if (!rec) {
      rec = {
        version: 1,
        lastClientSeq: 0,
        cursorUid: 0,
        equipment: makeEmptyEquipment(),
        grid: new Uint32Array(INV_CELL_COUNT),
        items: new Map(), // uid -> { uid, templateId, x, y, stack } (x = -1 when equipped or on cursor)
      };
      players.set(playerId, rec);
    }
    return rec;
  }

  function clearFootprint(rec, uid, x, y, w, h) {
    if (x < 0 || y < 0) return;
    for (let dy = 0; dy < h; dy++) {
      const row = (y + dy) * INV_COLS;
      for (let dx = 0; dx < w; dx++) {
        if (rec.grid[row + x + dx] === uid) {
          rec.grid[row + x + dx] = 0;
        }
      }
    }
  }

  function writeFootprint(rec, uid, x, y, w, h) {
    for (let dy = 0; dy < h; dy++) {
      const row = (y + dy) * INV_COLS;
      for (let dx = 0; dx < w; dx++) {
        rec.grid[row + x + dx] = uid;
      }
    }
  }

  function collectOverlaps(rec, x, y, w, h) {
    if (x < 0 || y < 0 || x + w > INV_COLS || y + h > INV_ROWS) return null;
    const found = new Set();
    for (let dy = 0; dy < h; dy++) {
      const row = (y + dy) * INV_COLS;
      for (let dx = 0; dx < w; dx++) {
        const occ = rec.grid[row + x + dx];
        if (occ !== 0) found.add(occ);
      }
    }
    return found;
  }

  function findFirstFit(rec, w, h) {
    for (let y = 0; y <= INV_ROWS - h; y++) {
      for (let x = 0; x <= INV_COLS - w; x++) {
        const ov = collectOverlaps(rec, x, y, w, h);
        if (ov && ov.size === 0) return { x, y };
      }
    }
    return null;
  }

  /**
   * Server-side item minting (used for future chest loot, drops, & crafting outputs).
   */
  function grantItem(playerId, templateId, stack = 1) {
    const tpl = getTemplate(templateId);
    if (!tpl) return null;
    const rec = ensurePlayer(playerId);
    const fit = findFirstFit(rec, tpl.w, tpl.h);
    if (!fit) return null;

    const uid = nextUid++;
    const item = { uid, templateId, x: fit.x, y: fit.y, stack };
    rec.items.set(uid, item);
    writeFootprint(rec, uid, fit.x, fit.y, tpl.w, tpl.h);
    rec.version++;
    return item;
  }

  /**
   * Processes a single sequenced Client Intent atomically with zero-dupe guarantees.
   * Returns { changed: boolean, snapshot } so caller can sync authoritative truth back to client.
   */
  function handleIntent(playerId, intent) {
    const rec = ensurePlayer(playerId);
    if (!intent || typeof intent !== 'object') {
      return { changed: false, snapshot: serializePlayer(playerId) };
    }

    const seq = Number(intent.seq) || 0;
    if (seq > 0 && seq <= rec.lastClientSeq) {
      // Idempotent guard: discard duplicate/reordered intent packets
      return { changed: false, snapshot: serializePlayer(playerId) };
    }
    if (seq > 0) rec.lastClientSeq = seq;

    let changed = false;

    if (intent.op === 'CLICK_GRID') {
      const gx = Math.floor(Number(intent.x));
      const gy = Math.floor(Number(intent.y));
      if (gx >= 0 && gx < INV_COLS && gy >= 0 && gy < INV_ROWS) {
        if (rec.cursorUid === 0) {
          // Pick up item occupying (gx, gy) into server-side cursor slot
          const occUid = rec.grid[gy * INV_COLS + gx];
          if (occUid !== 0) {
            const item = rec.items.get(occUid);
            const tpl = item && getTemplate(item.templateId);
            if (item && tpl) {
              clearFootprint(rec, occUid, item.x, item.y, tpl.w, tpl.h);
              item.x = -1;
              item.y = -1;
              rec.cursorUid = occUid;
              changed = true;
            }
          }
        } else {
          // Place or Atomically Swap cursor item into (gx, gy)
          const curItem = rec.items.get(rec.cursorUid);
          const curTpl = curItem && getTemplate(curItem.templateId);
          if (curItem && curTpl) {
            // Clamp anchor cleanly when clicking near right/bottom edge with a multi-cell item
            const px = Math.min(gx, INV_COLS - curTpl.w);
            const py = Math.min(gy, INV_ROWS - curTpl.h);
            const overlaps = collectOverlaps(rec, px, py, curTpl.w, curTpl.h);
            if (overlaps && overlaps.size === 0) {
              curItem.x = px;
              curItem.y = py;
              writeFootprint(rec, curItem.uid, px, py, curTpl.w, curTpl.h);
              rec.cursorUid = 0;
              changed = true;
            } else if (overlaps && overlaps.size === 1) {
              // Diablo II / PoE single-overlap atomic swap!
              const otherUid = overlaps.values().next().value;
              const otherItem = rec.items.get(otherUid);
              const otherTpl = otherItem && getTemplate(otherItem.templateId);
              if (otherItem && otherTpl) {
                clearFootprint(rec, otherUid, otherItem.x, otherItem.y, otherTpl.w, otherTpl.h);
                otherItem.x = -1;
                otherItem.y = -1;
                curItem.x = px;
                curItem.y = py;
                writeFootprint(rec, curItem.uid, px, py, curTpl.w, curTpl.h);
                rec.cursorUid = otherUid;
                changed = true;
              }
            }
          }
        }
      }
    } else if (intent.op === 'CLICK_EQUIP') {
      const slotKey = String(intent.slot || '');
      const slotDef = EQUIP_SLOT_DEFS[slotKey];
      if (slotDef) {
        const currentEquippedUid = rec.equipment[slotKey] || 0;
        if (rec.cursorUid === 0) {
          // Unequip into server-side cursor slot
          if (currentEquippedUid !== 0) {
            rec.equipment[slotKey] = 0;
            rec.cursorUid = currentEquippedUid;
            changed = true;
          }
        } else {
          // Validate item slot type before equipping/swapping!
          const curItem = rec.items.get(rec.cursorUid);
          const curTpl = curItem && getTemplate(curItem.templateId);
          if (curItem && curTpl && curTpl.slot === slotDef.accepts) {
            rec.equipment[slotKey] = curItem.uid;
            curItem.x = -1;
            curItem.y = -1;
            rec.cursorUid = currentEquippedUid; // 0 if empty, or swapped-out item uid!
            changed = true;
          }
        }
      }
    }

    if (changed) {
      rec.version++;
    }
    return { changed, snapshot: serializePlayer(playerId) };
  }

  function serializePlayer(playerId) {
    const rec = ensurePlayer(playerId);
    const items = [];
    for (const it of rec.items.values()) {
      items.push([it.uid, it.templateId, it.x, it.y, it.stack]);
    }
    return {
      pid: playerId,
      v: rec.version,
      ack: rec.lastClientSeq,
      cur: rec.cursorUid,
      eq: { ...rec.equipment },
      items,
    };
  }

  function removePlayer(playerId) {
    players.delete(playerId);
  }

  function clear() {
    players.clear();
    nextUid = 1;
  }

  return {
    ensurePlayer,
    grantItem,
    handleIntent,
    serializePlayer,
    removePlayer,
    clear,
  };
}

// ============================================================================
// 2. CLIENT-SIDE DUMB MIRROR (Renders Server Truth & Emits Sequenced Intents)
// ============================================================================

export function createInventoryMirror() {
  let version = 0;
  let seqCounter = 0;
  let cursorUid = 0;
  let equipment = makeEmptyEquipment();
  const grid = new Uint32Array(INV_CELL_COUNT);
  const items = new Map(); // uid -> { uid, templateId, x, y, stack, template }
  const listeners = new Set();

  function notify() {
    for (const fn of listeners) fn(api);
  }

  function applySnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;
    if (typeof snap.v === 'number' && snap.v < version) return false;

    version = typeof snap.v === 'number' ? snap.v : version + 1;
    cursorUid = Number(snap.cur) || 0;
    equipment = makeEmptyEquipment();
    if (snap.eq) {
      for (const k of EQUIP_SLOT_KEYS) {
        equipment[k] = Number(snap.eq[k]) || 0;
      }
    }

    grid.fill(0);
    items.clear();
    if (Array.isArray(snap.items)) {
      for (const raw of snap.items) {
        if (!Array.isArray(raw) || raw.length < 4) continue;
        const [uid, templateId, x, y, stack = 1] = raw;
        const template = getTemplate(templateId);
        if (!template) continue;
        const item = { uid, templateId, x, y, stack, template };
        items.set(uid, item);
        if (x >= 0 && y >= 0) {
          for (let dy = 0; dy < template.h; dy++) {
            const row = (y + dy) * INV_COLS;
            for (let dx = 0; dx < template.w; dx++) {
              if (x + dx < INV_COLS && y + dy < INV_ROWS) {
                grid[row + x + dx] = uid;
              }
            }
          }
        }
      }
    }

    notify();
    return true;
  }

  function reset() {
    version = 0;
    cursorUid = 0;
    equipment = makeEmptyEquipment();
    grid.fill(0);
    items.clear();
    notify();
  }

  function makeIntent(op, payload = {}) {
    return { seq: ++seqCounter, op, ...payload };
  }

  function getEquippedTemplateMap() {
    const out = {};
    for (const k of EQUIP_SLOT_KEYS) {
      const uid = equipment[k];
      const it = uid ? items.get(uid) : null;
      out[k] = it ? it.template : null;
    }
    return out;
  }

  const api = {
    applySnapshot,
    reset,
    makeIntent,
    getVersion: () => version,
    getCursorItem: () => (cursorUid ? items.get(cursorUid) || null : null),
    getEquippedItem: (slotKey) => {
      const uid = equipment[slotKey];
      return uid ? items.get(uid) || null : null;
    },
    getGridItemAt: (x, y) => {
      if (x < 0 || x >= INV_COLS || y < 0 || y >= INV_ROWS) return null;
      const uid = grid[y * INV_COLS + x];
      return uid ? items.get(uid) || null : null;
    },
    getGridItems: () => Array.from(items.values()).filter((it) => it.x >= 0 && it.y >= 0),
    getEquippedTemplateMap,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  return api;
}
