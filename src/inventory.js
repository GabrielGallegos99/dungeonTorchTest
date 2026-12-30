/**
 * Server-Authoritative Diablo II / Path of Exile Style Grid Inventory + 5x5 Chests + Minecraft Stack Rules.
 *
 * Strictly DOM-free so the exact same Authority module runs on our Listen-Host today
 * and drops directly onto a dedicated server tomorrow with zero client rewrite!
 *
 * Supported Minecraft-Style Click Rules (100% Server-Validated):
 *  - LMB (button 0): pick up stack / place full stack / merge identical stacks / atomic single-overlap swap.
 *  - RMB (button 2): split stack rounded UP onto cursor (ceil(n/2)) / place 1 item into empty or matching stack / swap.
 *  - Explicit Drop Outside Window (`DROP_CURSOR`): LMB drops full cursor stack, RMB drops 1 item into the 3D world.
 *  - Shared 5x5 Chest Containers (`CLICK_CHEST`): synchronized authoritatively across all players!
 */

export const INV_COLS = 10;
export const INV_ROWS = 5;
export const INV_CELL_COUNT = INV_COLS * INV_ROWS;
export const HOTBAR_SLOTS = 3;

export const CHEST_COLS = 5;
export const CHEST_ROWS = 5;
export const CHEST_CELL_COUNT = CHEST_COLS * CHEST_ROWS;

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
 * Clients NEVER invent stats or stacks—only Authority mints instances referencing these templateIds.
 */
export const ITEM_CATALOG = {
  // Starting tools & spells (real interactable items movable across hotbar/inventory/chests & droppable!)
  torch:        { id: 'torch',        name: 'Torch',          slot: null,      w: 1, h: 1, maxStack: 1,  color: '#f59e0b', stats: null, tool: true },
  pickaxe:      { id: 'pickaxe',      name: 'Mining Pickaxe', slot: null,      w: 1, h: 1, maxStack: 1,  color: '#8f9cb3', stats: null, tool: true },
  fireball:     { id: 'fireball',     name: 'Fireball Spell', slot: null,      w: 1, h: 1, maxStack: 1,  color: '#ef4444', stats: null, tool: true },
  heal:         { id: 'heal',         name: 'Healing Touch',  slot: null,      w: 1, h: 1, maxStack: 1,  color: '#facc15', stats: null, tool: true },
  grapple:      { id: 'grapple',      name: 'Grappling Hook', slot: null,      w: 1, h: 1, maxStack: 1,  color: '#4ade80', stats: null, tool: true },
  // Materials & placeables
  raw_iron:     { id: 'raw_iron',     name: 'Raw Iron',       slot: null,      w: 1, h: 1, maxStack: 64, color: '#8f98a6', stats: null },
  raw_coal:     { id: 'raw_coal',     name: 'Raw Coal',       slot: null,      w: 1, h: 1, maxStack: 64, color: '#3b3b3b', stats: null },
  furnace:      { id: 'furnace',      name: 'Furnace',        slot: null,      w: 1, h: 1, maxStack: 1,  color: '#d97629', stats: null, placeable: 'furnace' },
  // Equipment
  iron_helm:    { id: 'iron_helm',    name: 'Iron Cap',       slot: 'helmet',  w: 2, h: 2, maxStack: 1,  color: '#8a95a8', stats: { maxHealth: { flat: 10 } } },
  leather_vest: { id: 'leather_vest', name: 'Delver Jerkin',  slot: 'chest',   w: 2, h: 3, maxStack: 1,  color: '#8c5a32', stats: { maxHealth: { flat: 18 } } },
  miner_gloves: { id: 'miner_gloves', name: 'Miner Gloves',   slot: 'gloves',  w: 2, h: 2, maxStack: 1,  color: '#754c2e', stats: { mineCooldown: { mult: 0.92 } } },
  rope_belt:    { id: 'rope_belt',    name: 'Sturdy Belt',    slot: 'belt',    w: 2, h: 1, maxStack: 1,  color: '#6b4322', stats: { maxHealth: { flat: 8 } } },
  cavern_boots: { id: 'cavern_boots', name: 'Cavern Boots',   slot: 'boots',   w: 2, h: 2, maxStack: 1,  color: '#593b25', stats: { moveSpeed: { flat: 0.25 } } },
  ember_ring:   { id: 'ember_ring',   name: 'Ember Band',     slot: 'ring',    w: 1, h: 1, maxStack: 1,  color: '#e6782e', stats: { fireballCooldown: { mult: 0.92 } } },
  vital_amulet: { id: 'vital_amulet', name: 'Amber Talisman', slot: 'amulet',  w: 1, h: 1, maxStack: 1,  color: '#e6b83e', stats: { maxHealth: { flat: 12 } } },
  glow_trinket: { id: 'glow_trinket', name: 'Lumen Charm',    slot: 'trinket', w: 1, h: 1, maxStack: 1,  color: '#70e094', stats: { jumpVelocity: { flat: 0.20 } } },
};

/**
 * Class-unlocked Crafting Recipes (validated server-side on Authority).
 */
export const CRAFTING_RECIPES = [
  {
    id: 'craft_furnace',
    name: 'Furnace',
    outputId: 'furnace',
    outputQty: 1,
    duration: 20.0,
    classes: ['dwarf'],
    ingredients: [
      { id: 'raw_coal', qty: 10 },
      { id: 'raw_iron', qty: 10 },
    ],
  },
];

export function getRecipeById(recipeId) {
  return CRAFTING_RECIPES.find((r) => r.id === recipeId) || null;
}

export function getUnlockedRecipes(classId) {
  return CRAFTING_RECIPES.filter((r) => !r.classes || r.classes.includes(classId));
}

function makeEmptyEquipment() {
  const eq = {};
  for (const k of EQUIP_SLOT_KEYS) eq[k] = 0;
  return eq;
}

export function getItemTemplate(templateId) {
  return ITEM_CATALOG[templateId] || null;
}

// --- Shared Low-Level Spatial Grid Helpers ---
function clearFootprint(grid, cols, uid, x, y, w, h) {
  if (x < 0 || y < 0) return;
  for (let dy = 0; dy < h; dy++) {
    const row = (y + dy) * cols;
    for (let dx = 0; dx < w; dx++) {
      if (grid[row + x + dx] === uid) grid[row + x + dx] = 0;
    }
  }
}

function writeFootprint(grid, cols, uid, x, y, w, h) {
  for (let dy = 0; dy < h; dy++) {
    const row = (y + dy) * cols;
    for (let dx = 0; dx < w; dx++) {
      grid[row + x + dx] = uid;
    }
  }
}

function collectOverlaps(grid, cols, rows, x, y, w, h) {
  if (x < 0 || y < 0 || x + w > cols || y + h > rows) return null;
  const found = new Set();
  for (let dy = 0; dy < h; dy++) {
    const row = (y + dy) * cols;
    for (let dx = 0; dx < w; dx++) {
      const occ = grid[row + x + dx];
      if (occ !== 0) found.add(occ);
    }
  }
  return found;
}

function findFirstFit(grid, cols, rows, w, h) {
  for (let y = 0; y <= rows - h; y++) {
    for (let x = 0; x <= cols - w; x++) {
      const ov = collectOverlaps(grid, cols, rows, x, y, w, h);
      if (ov && ov.size === 0) return { x, y };
    }
  }
  return null;
}

// ============================================================================
// 1. SERVER / HOST AUTHORITATIVE INVENTORY & CHEST MANAGER
// ============================================================================

export function createInventoryAuthority() {
  let nextUid = 1;
  const players = new Map(); // playerId -> canonical player inventory record
  const chests = new Map();  // chestId  -> canonical 5x5 chest container record

  function ensurePlayer(playerId) {
    let rec = players.get(playerId);
    if (!rec) {
      rec = {
        version: 1,
        lastClientSeq: 0,
        cursorUid: 0,
        loadoutSeeded: false,
        hotbar: new Array(HOTBAR_SLOTS).fill(0),
        equipment: makeEmptyEquipment(),
        grid: new Uint32Array(INV_CELL_COUNT),
        items: new Map(), // uid -> { uid, templateId, x, y, stack }
      };
      players.set(playerId, rec);
    }
    return rec;
  }

  /**
   * Seeds a player's starting hotbar items (e.g. ['torch', 'pickaxe']) once per cave session.
   */
  function initPlayerLoadout(playerId, startingItems = [], force = false) {
    const rec = ensurePlayer(playerId);
    if (rec.loadoutSeeded && !force) return false;
    if (force) {
      rec.cursorUid = 0;
      rec.hotbar = new Array(HOTBAR_SLOTS).fill(0);
      rec.equipment = makeEmptyEquipment();
      rec.grid.fill(0);
      rec.items.clear();
    }
    for (let i = 0; i < Math.min(HOTBAR_SLOTS, startingItems.length); i++) {
      const tid = startingItems[i];
      if (!tid || !getItemTemplate(tid)) continue;
      const uid = nextUid++;
      rec.items.set(uid, { uid, templateId: tid, x: -1, y: -1, stack: 1 });
      rec.hotbar[i] = uid;
    }
    rec.loadoutSeeded = true;
    rec.version++;
    return true;
  }

  function ensureChest(chestId) {
    let ch = chests.get(chestId);
    if (!ch) {
      ch = {
        id: chestId,
        version: 1,
        cols: CHEST_COLS,
        rows: CHEST_ROWS,
        grid: new Uint32Array(CHEST_CELL_COUNT),
        items: new Map(), // uid -> { uid, templateId, x, y, stack }
      };
      chests.set(chestId, ch);
    }
    return ch;
  }

  /**
   * Server-side item granting: merges into existing partial stacks (hotbar + backpack) first,
   * then places in free backpack grid slots (or hotbar slot if backpack full / preferHotbar).
   * Returns exact count actually added (0 if completely full).
   */
  function grantItem(playerId, templateId, count = 1, { preferHotbar = false } = {}) {
    const tpl = getItemTemplate(templateId);
    if (!tpl || count <= 0) return 0;
    const rec = ensurePlayer(playerId);
    const maxStack = tpl.maxStack || 1;
    let remaining = Math.floor(count);
    let added = 0;

    // 1. Fill existing partial stacks in hotbar & backpack grid first
    if (maxStack > 1) {
      for (let i = 0; i < HOTBAR_SLOTS && remaining > 0; i++) {
        const uid = rec.hotbar[i];
        const it = uid ? rec.items.get(uid) : null;
        if (it && it.templateId === templateId && it.stack < maxStack) {
          const add = Math.min(maxStack - it.stack, remaining);
          it.stack += add;
          remaining -= add;
          added += add;
        }
      }
      for (const it of rec.items.values()) {
        if (remaining <= 0) break;
        if (it.x >= 0 && it.templateId === templateId && it.stack < maxStack) {
          const room = maxStack - it.stack;
          const add = Math.min(room, remaining);
          it.stack += add;
          remaining -= add;
          added += add;
        }
      }
    }

    // 1b. Optionally place into first open hotbar slot (e.g. picking up a thrown Torch)
    if (preferHotbar && remaining > 0) {
      for (let i = 0; i < HOTBAR_SLOTS && remaining > 0; i++) {
        if (rec.hotbar[i] === 0) {
          const take = Math.min(maxStack, remaining);
          const uid = nextUid++;
          rec.items.set(uid, { uid, templateId, x: -1, y: -1, stack: take });
          rec.hotbar[i] = uid;
          remaining -= take;
          added += take;
        }
      }
    }

    // 2. Place remaining into new backpack grid slots
    while (remaining > 0) {
      const fit = findFirstFit(rec.grid, INV_COLS, INV_ROWS, tpl.w, tpl.h);
      if (!fit) break;
      const take = Math.min(maxStack, remaining);
      const uid = nextUid++;
      const item = { uid, templateId, x: fit.x, y: fit.y, stack: take };
      rec.items.set(uid, item);
      writeFootprint(rec.grid, INV_COLS, uid, fit.x, fit.y, tpl.w, tpl.h);
      remaining -= take;
      added += take;
    }

    // 3. Fallback: if backpack is full, spill into any empty hotbar slot
    if (!preferHotbar && remaining > 0) {
      for (let i = 0; i < HOTBAR_SLOTS && remaining > 0; i++) {
        if (rec.hotbar[i] === 0) {
          const take = Math.min(maxStack, remaining);
          const uid = nextUid++;
          rec.items.set(uid, { uid, templateId, x: -1, y: -1, stack: take });
          rec.hotbar[i] = uid;
          remaining -= take;
          added += take;
        }
      }
    }

    if (added > 0) rec.version++;
    return added;
  }

  /**
   * Consumes 1 unit from a player's specific hotbar slot (e.g. throwing Torch or placing Furnace).
   */
  function consumeHotbarOne(playerId, slotIdx, expectedTemplateId = null) {
    const rec = ensurePlayer(playerId);
    const s = Math.floor(Number(slotIdx));
    if (s < 0 || s >= HOTBAR_SLOTS) return { ok: false, templateId: null, playerSnap: serializePlayer(playerId) };
    const uid = rec.hotbar[s];
    if (!uid) return { ok: false, templateId: null, playerSnap: serializePlayer(playerId) };
    const item = rec.items.get(uid);
    if (!item || item.stack <= 0) {
      rec.hotbar[s] = 0;
      return { ok: false, templateId: null, playerSnap: serializePlayer(playerId) };
    }
    if (expectedTemplateId && item.templateId !== expectedTemplateId) {
      return { ok: false, templateId: item.templateId, playerSnap: serializePlayer(playerId) };
    }
    const tid = item.templateId;
    item.stack -= 1;
    if (item.stack <= 0) {
      rec.items.delete(uid);
      rec.hotbar[s] = 0;
    }
    rec.version++;
    return { ok: true, templateId: tid, playerSnap: serializePlayer(playerId) };
  }

  /**
   * Validates class unlock & ingredient counts across backpack + hotbar + cursor,
   * then atomically deducts all ingredients required to begin crafting a recipe.
   */
  function consumeRecipe(playerId, recipeId, classId) {
    const recipe = getRecipeById(recipeId);
    if (!recipe) return { ok: false, reason: 'unknown_recipe', playerSnap: serializePlayer(playerId) };
    if (recipe.classes && !recipe.classes.includes(classId)) {
      return { ok: false, reason: 'locked', playerSnap: serializePlayer(playerId) };
    }

    const rec = ensurePlayer(playerId);
    const equippedSet = new Set(Object.values(rec.equipment).filter(Boolean));

    // 1. Verify sufficient total counts for every ingredient
    for (const ing of recipe.ingredients) {
      let have = 0;
      for (const it of rec.items.values()) {
        if (equippedSet.has(it.uid)) continue;
        if (it.templateId === ing.id) have += it.stack;
      }
      if (have < ing.qty) {
        return { ok: false, reason: 'insufficient', playerSnap: serializePlayer(playerId) };
      }
    }

    // 2. Atomically deduct ingredients (backpack grid first, then hotbar, then cursor)
    for (const ing of recipe.ingredients) {
      let need = ing.qty;
      const ordered = [];
      for (const it of rec.items.values()) {
        if (equippedSet.has(it.uid)) continue;
        if (it.templateId === ing.id && it.x >= 0) ordered.push(it);
      }
      for (let i = 0; i < HOTBAR_SLOTS; i++) {
        const uid = rec.hotbar[i];
        const it = uid ? rec.items.get(uid) : null;
        if (it && it.templateId === ing.id) ordered.push(it);
      }
      if (rec.cursorUid) {
        const it = rec.items.get(rec.cursorUid);
        if (it && it.templateId === ing.id) ordered.push(it);
      }

      for (const it of ordered) {
        if (need <= 0) break;
        const take = Math.min(it.stack, need);
        it.stack -= take;
        need -= take;
        if (it.stack <= 0) {
          const tpl = getItemTemplate(it.templateId);
          if (it.x >= 0 && it.y >= 0 && tpl) {
            clearFootprint(rec.grid, INV_COLS, it.uid, it.x, it.y, tpl.w, tpl.h);
          }
          for (let i = 0; i < HOTBAR_SLOTS; i++) {
            if (rec.hotbar[i] === it.uid) rec.hotbar[i] = 0;
          }
          if (rec.cursorUid === it.uid) rec.cursorUid = 0;
          rec.items.delete(it.uid);
        }
      }
    }

    rec.version++;
    return { ok: true, recipe, playerSnap: serializePlayer(playerId) };
  }

  /**
   * Shared Minecraft-style LMB/RMB spatial grid click handler operating between
   * `playerRec` (owner of cursor) and `targetContainer` (either `playerRec` itself or a shared `5x5` chest!).
   */
  function executeGridClick(playerRec, container, cols, rows, gx, gy, button) {
    if (gx < 0 || gx >= cols || gy < 0 || gy >= rows) return false;
    const isRight = button === 2;
    const isSameContainer = container === playerRec;

    // Helper: move an item object cleanly between playerRec.items and chest.items
    const transferToPlayerCursor = (item) => {
      if (!isSameContainer) {
        container.items.delete(item.uid);
        playerRec.items.set(item.uid, item);
      }
      item.x = -1;
      item.y = -1;
      playerRec.cursorUid = item.uid;
    };

    const transferFromCursorToContainer = (item, px, py, tpl) => {
      if (!isSameContainer) {
        playerRec.items.delete(item.uid);
        container.items.set(item.uid, item);
      }
      item.x = px;
      item.y = py;
      writeFootprint(container.grid, cols, item.uid, px, py, tpl.w, tpl.h);
    };

    // CASE 1: Cursor is EMPTY -> Pick up (LMB = full stack, RMB = split rounded UP onto cursor!)
    if (playerRec.cursorUid === 0) {
      const occUid = container.grid[gy * cols + gx];
      if (occUid === 0) return false;
      const item = container.items.get(occUid);
      const tpl = item && getItemTemplate(item.templateId);
      if (!item || !tpl) return false;

      if (isRight && item.stack > 1) {
        // Minecraft right-click split: ceil(stack / 2) onto cursor, floor(stack / 2) stays in slot!
        const take = Math.ceil(item.stack / 2);
        item.stack -= take;
        const splitUid = nextUid++;
        const splitItem = { uid: splitUid, templateId: item.templateId, x: -1, y: -1, stack: take };
        playerRec.items.set(splitUid, splitItem);
        playerRec.cursorUid = splitUid;
        return true;
      }

      // LMB (or RMB on stack of 1): pick up full item onto cursor
      clearFootprint(container.grid, cols, occUid, item.x, item.y, tpl.w, tpl.h);
      transferToPlayerCursor(item);
      return true;
    }

    // CASE 2: Cursor HOLDS an item -> Place / Stack / Place-1 (RMB) / Swap!
    const curItem = playerRec.items.get(playerRec.cursorUid);
    const curTpl = curItem && getItemTemplate(curItem.templateId);
    if (!curItem || !curTpl) {
      playerRec.cursorUid = 0;
      return false;
    }

    const px = Math.min(gx, cols - curTpl.w);
    const py = Math.min(gy, rows - curTpl.h);
    const overlaps = collectOverlaps(container.grid, cols, rows, px, py, curTpl.w, curTpl.h);
    if (!overlaps) return false;

    // 2A: Target cells are EMPTY
    if (overlaps.size === 0) {
      if (isRight && curItem.stack > 1) {
        // Minecraft right-click while holding stack -> place exactly 1 item!
        curItem.stack -= 1;
        const singleUid = nextUid++;
        const singleItem = { uid: singleUid, templateId: curItem.templateId, x: px, y: py, stack: 1 };
        container.items.set(singleUid, singleItem);
        writeFootprint(container.grid, cols, singleUid, px, py, curTpl.w, curTpl.h);
        return true;
      }
      // Place entire cursor item/stack
      transferFromCursorToContainer(curItem, px, py, curTpl);
      playerRec.cursorUid = 0;
      return true;
    }

    // 2B: Single overlapped item -> Merge if same stackable item, else Atomic Swap!
    if (overlaps.size === 1) {
      const otherUid = overlaps.values().next().value;
      const otherItem = container.items.get(otherUid);
      const otherTpl = otherItem && getItemTemplate(otherItem.templateId);
      if (!otherItem || !otherTpl) return false;

      const maxStack = curTpl.maxStack || 1;
      if (otherItem.templateId === curItem.templateId && maxStack > 1 && otherItem.stack < maxStack) {
        const want = isRight ? 1 : curItem.stack;
        const add = Math.min(maxStack - otherItem.stack, want);
        if (add > 0) {
          otherItem.stack += add;
          curItem.stack -= add;
          if (curItem.stack <= 0) {
            playerRec.items.delete(curItem.uid);
            playerRec.cursorUid = 0;
          }
          return true;
        }
      }

      // Atomic Diablo II / Minecraft Swap!
      clearFootprint(container.grid, cols, otherUid, otherItem.x, otherItem.y, otherTpl.w, otherTpl.h);
      transferFromCursorToContainer(curItem, px, py, curTpl);
      transferToPlayerCursor(otherItem);
      return true;
    }

    return false;
  }

  /**
   * Processes a single sequenced Client Intent atomically with zero-dupe guarantees.
   * Returns { changed, chestChangedId, dropped, playerSnap, chestSnap }
   */
  function handleIntent(playerId, intent) {
    const rec = ensurePlayer(playerId);
    if (!intent || typeof intent !== 'object') {
      return { changed: false, chestChangedId: null, dropped: null, playerSnap: serializePlayer(playerId), chestSnap: null };
    }

    const seq = Number(intent.seq) || 0;
    if (seq > 0 && seq <= rec.lastClientSeq) {
      return { changed: false, chestChangedId: null, dropped: null, playerSnap: serializePlayer(playerId), chestSnap: null };
    }
    if (seq > 0) rec.lastClientSeq = seq;

    let changed = false;
    let chestChangedId = null;
    let dropped = null;
    const button = intent.btn === 2 ? 2 : 0;

    if (intent.op === 'CLICK_GRID') {
      changed = executeGridClick(rec, rec, INV_COLS, INV_ROWS, Math.floor(Number(intent.x)), Math.floor(Number(intent.y)), button);
    } else if (intent.op === 'CLICK_CHEST' && typeof intent.chestId === 'string' && intent.chestId) {
      const ch = ensureChest(intent.chestId);
      const ok = executeGridClick(rec, ch, ch.cols, ch.rows, Math.floor(Number(intent.x)), Math.floor(Number(intent.y)), button);
      if (ok) {
        changed = true;
        chestChangedId = ch.id;
        ch.version++;
      }
    } else if (intent.op === 'CLICK_HOTBAR') {
      const slotIdx = Math.floor(Number(intent.slotIdx));
      if (slotIdx >= 0 && slotIdx < HOTBAR_SLOTS) {
        const isRight = button === 2;
        const occUid = rec.hotbar[slotIdx] || 0;
        if (rec.cursorUid === 0) {
          if (occUid !== 0) {
            const item = rec.items.get(occUid);
            if (item) {
              if (isRight && item.stack > 1) {
                const take = Math.ceil(item.stack / 2);
                item.stack -= take;
                const splitUid = nextUid++;
                rec.items.set(splitUid, { uid: splitUid, templateId: item.templateId, x: -1, y: -1, stack: take });
                rec.cursorUid = splitUid;
                changed = true;
              } else {
                rec.hotbar[slotIdx] = 0;
                rec.cursorUid = occUid;
                changed = true;
              }
            }
          }
        } else {
          const curItem = rec.items.get(rec.cursorUid);
          const curTpl = curItem && getItemTemplate(curItem.templateId);
          if (!curItem || !curTpl) {
            rec.cursorUid = 0;
          } else if (occUid === 0) {
            if (isRight && curItem.stack > 1) {
              curItem.stack -= 1;
              const singleUid = nextUid++;
              rec.items.set(singleUid, { uid: singleUid, templateId: curItem.templateId, x: -1, y: -1, stack: 1 });
              rec.hotbar[slotIdx] = singleUid;
              changed = true;
            } else {
              curItem.x = -1;
              curItem.y = -1;
              rec.hotbar[slotIdx] = curItem.uid;
              rec.cursorUid = 0;
              changed = true;
            }
          } else {
            const otherItem = rec.items.get(occUid);
            const maxStack = curTpl.maxStack || 1;
            if (otherItem && otherItem.templateId === curItem.templateId && maxStack > 1 && otherItem.stack < maxStack) {
              const want = isRight ? 1 : curItem.stack;
              const add = Math.min(maxStack - otherItem.stack, want);
              if (add > 0) {
                otherItem.stack += add;
                curItem.stack -= add;
                if (curItem.stack <= 0) {
                  rec.items.delete(curItem.uid);
                  rec.cursorUid = 0;
                }
                changed = true;
              }
            } else if (otherItem) {
              // Swap cursor and hotbar slot
              curItem.x = -1;
              curItem.y = -1;
              rec.hotbar[slotIdx] = curItem.uid;
              rec.cursorUid = otherItem.uid;
              changed = true;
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
          if (currentEquippedUid !== 0) {
            rec.equipment[slotKey] = 0;
            rec.cursorUid = currentEquippedUid;
            changed = true;
          }
        } else {
          const curItem = rec.items.get(rec.cursorUid);
          const curTpl = curItem && getItemTemplate(curItem.templateId);
          if (curItem && curTpl && curTpl.slot === slotDef.accepts) {
            rec.equipment[slotKey] = curItem.uid;
            curItem.x = -1;
            curItem.y = -1;
            rec.cursorUid = currentEquippedUid;
            changed = true;
          }
        }
      }
    } else if (intent.op === 'DROP_CURSOR') {
      // Explicit drop outside inventory window: LMB drops full stack, RMB drops 1 item!
      if (rec.cursorUid !== 0) {
        const curItem = rec.items.get(rec.cursorUid);
        if (curItem && curItem.stack > 0) {
          const dropCount = button === 2 ? 1 : curItem.stack;
          dropped = { templateId: curItem.templateId, stack: dropCount };
          curItem.stack -= dropCount;
          if (curItem.stack <= 0) {
            rec.items.delete(curItem.uid);
            rec.cursorUid = 0;
          }
          changed = true;
        }
      }
    }

    if (changed) rec.version++;

    return {
      changed,
      chestChangedId,
      dropped,
      playerSnap: serializePlayer(playerId),
      chestSnap: chestChangedId ? serializeChest(chestChangedId) : null,
    };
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
      hb: [...rec.hotbar],
      eq: { ...rec.equipment },
      items,
    };
  }

  function serializeChest(chestId) {
    const ch = ensureChest(chestId);
    const items = [];
    for (const it of ch.items.values()) {
      items.push([it.uid, it.templateId, it.x, it.y, it.stack]);
    }
    return {
      cid: ch.id,
      v: ch.version,
      items,
    };
  }

  function serializeAllChests() {
    const out = [];
    for (const cid of chests.keys()) out.push(serializeChest(cid));
    return out;
  }

  function removePlayer(playerId) {
    players.delete(playerId);
  }

  function clear() {
    players.clear();
    chests.clear();
    nextUid = 1;
  }

  return {
    ensurePlayer,
    ensureChest,
    initPlayerLoadout,
    grantItem,
    consumeHotbarOne,
    consumeRecipe,
    handleIntent,
    serializePlayer,
    serializeChest,
    serializeAllChests,
    removePlayer,
    clear,
  };
}

// ============================================================================
// 2. CLIENT-SIDE DUMB MIRRORS (Player Inventory + Shared 5x5 Chests)
// ============================================================================

export function createInventoryMirror() {
  let version = 0;
  let seqCounter = 0;
  let cursorUid = 0;
  let hotbar = new Array(HOTBAR_SLOTS).fill(0);
  let equipment = makeEmptyEquipment();
  const grid = new Uint32Array(INV_CELL_COUNT);
  const items = new Map();
  const chestMirrors = new Map(); // chestId -> { version, items: Map }
  const listeners = new Set();

  function notify() {
    for (const fn of listeners) fn(api);
  }

  function applySnapshot(snap) {
    if (!snap || typeof snap !== 'object') return false;
    if (typeof snap.v === 'number' && snap.v < version) return false;

    version = typeof snap.v === 'number' ? snap.v : version + 1;
    cursorUid = Number(snap.cur) || 0;
    hotbar = new Array(HOTBAR_SLOTS).fill(0);
    if (Array.isArray(snap.hb)) {
      for (let i = 0; i < HOTBAR_SLOTS; i++) {
        hotbar[i] = Number(snap.hb[i]) || 0;
      }
    }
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
        const template = getItemTemplate(templateId);
        if (!template) continue;
        const item = { uid, templateId, x, y, stack, template };
        items.set(uid, item);
        if (x >= 0 && y >= 0) {
          writeFootprint(grid, INV_COLS, uid, x, y, template.w, template.h);
        }
      }
    }

    notify();
    return true;
  }

  function applyChestSnapshot(snap) {
    if (!snap || typeof snap.cid !== 'string') return false;
    let ch = chestMirrors.get(snap.cid);
    if (ch && typeof snap.v === 'number' && snap.v < ch.version) return false;
    const chItems = [];
    if (Array.isArray(snap.items)) {
      for (const raw of snap.items) {
        if (!Array.isArray(raw) || raw.length < 4) continue;
        const [uid, templateId, x, y, stack = 1] = raw;
        const template = getItemTemplate(templateId);
        if (!template) continue;
        chItems.push({ uid, templateId, x, y, stack, template });
      }
    }
    chestMirrors.set(snap.cid, { version: snap.v || 1, items: chItems });
    notify();
    return true;
  }

  function reset() {
    version = 0;
    cursorUid = 0;
    hotbar = new Array(HOTBAR_SLOTS).fill(0);
    equipment = makeEmptyEquipment();
    grid.fill(0);
    items.clear();
    chestMirrors.clear();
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

  function countItem(templateId) {
    const equippedSet = new Set(Object.values(equipment).filter(Boolean));
    let total = 0;
    for (const it of items.values()) {
      if (equippedSet.has(it.uid)) continue;
      if (it.templateId === templateId) total += it.stack;
    }
    return total;
  }

  const api = {
    applySnapshot,
    applyChestSnapshot,
    reset,
    makeIntent,
    getVersion: () => version,
    getCursorItem: () => (cursorUid ? items.get(cursorUid) || null : null),
    getHotbarItem: (slotIdx) => {
      const uid = hotbar[slotIdx] || 0;
      return uid ? items.get(uid) || null : null;
    },
    getHotbarItems: () => hotbar.map((uid) => (uid ? items.get(uid) || null : null)),
    getEquippedItem: (slotKey) => {
      const uid = equipment[slotKey];
      return uid ? items.get(uid) || null : null;
    },
    getGridItems: () => Array.from(items.values()).filter((it) => it.x >= 0 && it.y >= 0),
    getChestItems: (chestId) => chestMirrors.get(chestId)?.items || [],
    getEquippedTemplateMap,
    countItem,
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  return api;
}
