/**
 * Extensible Player Class, Stats, Equipment, and Skill Foundation.
 *
 * Designed so gameplay systems (player movement, collision, mining, healing, grappling,
 * future items, buffs, and skill upgrades) can read and modify character stats cleanly
 * and immediately feel the impact in real time.
 */

export const BASE_PLAYER_HEIGHT = 1.68;
export const BASE_PLAYER_EYE = 1.50;
export const BASE_PLAYER_RADIUS = 0.38;

export const ITEM_META = {
  torch: { id: 'torch', name: 'Torch', sub: 'Bright', netCode: 't' },
  pickaxe: { id: 'pickaxe', name: 'Pickaxe', sub: 'Hold Mine', netCode: 'p' },
  fireball: { id: 'fireball', name: 'Fireball Spell', sub: 'Cast Spell', netCode: 'f' },
  heal: { id: 'heal', name: 'Healing Touch', sub: 'Heal Ally', netCode: 'h' },
  grapple: { id: 'grapple', name: 'Grapple Hook', sub: 'Hold Swing', netCode: 'g' },
};

export const CLASS_ORDER = ['dwarf', 'wizard', 'paladin', 'hunter'];

export const CLASS_DEFS = {
  dwarf: {
    id: 'dwarf',
    netCode: 'd',
    name: 'Dwarven Blastminer',
    shortName: 'Dwarf',
    tagline: 'Compact subterranean delver able to squeeze into narrow nooks and carve rock.',
    accentColor: '#d9843b',
    cloakColor: 0x8a4b2a,
    resource: { type: 'stamina', label: 'Stamina', color: '#e5b53a' },
    loadout: ['torch', 'pickaxe'],
    body: {
      scale: 0.5,
      height: 0.84,     // Half the size of the base player (1.68m -> 0.84m)
      eyeHeight: 0.74,  // Half eye height so dwarves look up at taller allies & slip into small nooks
      radius: 0.27,     // Slimmer horizontal footprint for tight crevices
      camClearance: 0.17,
      spriteW: 0.74,
      spriteH: 0.92,
    },
    baseStats: {
      maxHealth: 115,
      maxResource: 100,
      resourceRegen: 10,
      fireballManaCost: 20,
      healManaCost: 15,
      moveSpeed: 4.15,
      jumpVelocity: 6.15,
      airAccel: 12.3,
      gravity: 13.6,
      mineReach: 2.7,
      mineCooldown: 0.28,
      fireballCooldown: 0.55,
      healAmount: 18,
      healRange: 4.8,
      healCooldown: 0.9,
      grappleRange: 26,
      grappleSpeed: 36,
      grapplePull: 11.5,
      grappleReelSpeed: 3.1,
    },
    skills: [
      { id: 'nook_delver', name: 'Nook Delver', desc: 'Half-size stature fits through tiny cave crevices.' },
    ],
  },

  wizard: {
    id: 'wizard',
    netCode: 'w',
    name: 'The Wizard',
    shortName: 'Wizard',
    tagline: 'Arcane pyromancer wielding explosive fireballs to reshape caverns and rocket-jump.',
    accentColor: '#7b68ee',
    cloakColor: 0x3b3578,
    resource: { type: 'mana', label: 'Mana', color: '#3b82f6' },
    loadout: ['torch', 'fireball'],
    body: {
      scale: 1.0,
      height: BASE_PLAYER_HEIGHT,
      eyeHeight: BASE_PLAYER_EYE,
      radius: BASE_PLAYER_RADIUS,
      camClearance: 0.24,
      spriteW: 1.18,
      spriteH: 1.78,
    },
    baseStats: {
      maxHealth: 90,
      maxResource: 100,
      resourceRegen: 1,
      fireballManaCost: 20,
      healManaCost: 15,
      moveSpeed: 4.2,
      jumpVelocity: 6.25,
      airAccel: 12.5,
      gravity: 13.6,
      mineReach: 2.7,
      mineCooldown: 0.30,
      fireballCooldown: 0.55,
      healAmount: 18,
      healRange: 4.8,
      healCooldown: 0.9,
      grappleRange: 26,
      grappleSpeed: 36,
      grapplePull: 11.5,
      grappleReelSpeed: 3.1,
    },
    skills: [
      { id: 'pyromancy', name: 'Pyromancy', desc: 'Hurls gravity-arcing fireballs with blast knockback.' },
    ],
  },

  paladin: {
    id: 'paladin',
    netCode: 'p',
    name: 'Holy Paladin',
    shortName: 'Paladin',
    tagline: 'Towering radiant protector who mends wounded allies with a close-range Healing Touch.',
    accentColor: '#f0c75e',
    cloakColor: 0xc2c8d4,
    resource: { type: 'mana', label: 'Mana', color: '#3b82f6' },
    loadout: ['torch', 'heal'],
    body: {
      scale: 1.18,
      height: 1.98,     // Noticeably taller than base player (1.68m -> 1.98m)
      eyeHeight: 1.76,  // Towering viewpoint looking down on allies & dwarfs
      radius: 0.42,
      camClearance: 0.26,
      spriteW: 1.36,
      spriteH: 2.10,
    },
    baseStats: {
      maxHealth: 135,
      maxResource: 100,
      resourceRegen: 1,
      fireballManaCost: 20,
      healManaCost: 15,
      moveSpeed: 4.05,
      jumpVelocity: 6.15,
      airAccel: 11.8,
      gravity: 13.6,
      mineReach: 2.7,
      mineCooldown: 0.30,
      fireballCooldown: 0.55,
      healAmount: 18,
      healRange: 6.5,
      healCooldown: 0.80,
      grappleRange: 26,
      grappleSpeed: 36,
      grapplePull: 11.5,
      grappleReelSpeed: 3.1,
    },
    skills: [
      { id: 'healing_touch', name: 'Healing Touch', desc: 'Short-range holy raycast restoring +18 HP to an ally.' },
    ],
  },

  hunter: {
    id: 'hunter',
    netCode: 'h',
    name: 'Royal Hunter',
    shortName: 'Hunter',
    tagline: 'Agile scout equipped with a momentum-preserving grappling hook for cavern swinging.',
    accentColor: '#52b86a',
    cloakColor: 0x2f5e3e,
    resource: { type: 'stamina', label: 'Stamina', color: '#e5b53a' },
    loadout: ['torch', 'grapple'],
    body: {
      scale: 1.0,
      height: BASE_PLAYER_HEIGHT,
      eyeHeight: BASE_PLAYER_EYE,
      radius: BASE_PLAYER_RADIUS,
      camClearance: 0.24,
      spriteW: 1.18,
      spriteH: 1.78,
    },
    baseStats: {
      maxHealth: 100,
      maxResource: 100,
      resourceRegen: 10,
      fireballManaCost: 20,
      healManaCost: 15,
      moveSpeed: 4.4,
      jumpVelocity: 6.35,
      airAccel: 13.2,
      gravity: 13.6,
      mineReach: 2.7,
      mineCooldown: 0.30,
      fireballCooldown: 0.55,
      healAmount: 18,
      healRange: 4.8,
      healCooldown: 0.9,
      grappleRange: 26,
      grappleSpeed: 38,
      grapplePull: 12.0,
      grappleReelSpeed: 3.2,
    },
    skills: [
      { id: 'vine_swing', name: 'Cavern Grapple', desc: 'Hold LMB to fire & swing with retained momentum.' },
    ],
  },
};

export function classIdFromNetCode(code) {
  for (const id of CLASS_ORDER) {
    if (CLASS_DEFS[id].netCode === code || id === code) return id;
  }
  return 'wizard';
}

export function getClassDef(classId) {
  return CLASS_DEFS[classId] || CLASS_DEFS.wizard;
}

/**
 * Mutable RPG Character Sheet:
 * Fast O(1) cached stat reads (`sheet.stats.moveSpeed` or `sheet.getStat('moveSpeed')`),
 * clean base-stat overrides, timed/named modifiers, equipment slots, and change listeners.
 */
export function createCharacterSheet(initialClassId = 'dwarf') {
  let classDef = getClassDef(initialClassId);
  let baseStats = { ...classDef.baseStats };
  let body = { ...classDef.body };
  let loadout = [...classDef.loadout];

  // Named stat modifiers (buffs, passives, skills): modId -> { stat, flat, mult }
  const modifiers = new Map();
  // 10 RPG Equipment Slots (mirrors Diablo II / PoE paperdoll in inventory.js!)
  const equipment = {
    helmet: null,
    chest: null,
    gloves: null,
    belt: null,
    boots: null,
    ring1: null,
    ring2: null,
    amulet: null,
    trinket1: null,
    trinket2: null,
  };
  // Computed live effective stats object (read directly for zero-overhead hot loops!)
  const stats = {};
  const listeners = new Set();

  function recompute() {
    for (const key of Object.keys(baseStats)) {
      let flat = 0;
      let mult = 1.0;

      for (const m of modifiers.values()) {
        if (m.stat === key) {
          flat += m.flat || 0;
          mult *= m.mult !== undefined ? m.mult : 1.0;
        }
      }
      for (const eq of Object.values(equipment)) {
        if (!eq || !eq.stats || !eq.stats[key]) continue;
        const es = eq.stats[key];
        flat += es.flat || 0;
        mult *= es.mult !== undefined ? es.mult : 1.0;
      }

      stats[key] = (baseStats[key] + flat) * mult;
    }

    for (const fn of listeners) {
      fn(api);
    }
  }

  function setClass(classId) {
    classDef = getClassDef(classId);
    baseStats = { ...classDef.baseStats };
    body = { ...classDef.body };
    loadout = [...classDef.loadout];
    modifiers.clear();
    recompute();
  }

  function setBaseStat(statName, value) {
    baseStats[statName] = value;
    recompute();
  }

  function addModifier(modId, statName, { flat = 0, mult = 1.0 } = {}) {
    modifiers.set(modId, { stat: statName, flat, mult });
    recompute();
  }

  function removeModifier(modId) {
    if (modifiers.delete(modId)) recompute();
  }

  function equipItem(slot, itemDef) {
    if (!(slot in equipment)) return false;
    equipment[slot] = itemDef;
    recompute();
    return true;
  }

  function unequipItem(slot) {
    if (!(slot in equipment)) return false;
    equipment[slot] = null;
    recompute();
    return true;
  }

  function syncEquipmentMap(equipMap) {
    if (!equipMap) return;
    for (const key of Object.keys(equipment)) {
      equipment[key] = equipMap[key] || null;
    }
    recompute();
  }

  const api = {
    stats, // Fast direct read in 60fps loops (e.g. sheet.stats.moveSpeed)
    getClassId: () => classDef.id,
    getClassDef: () => classDef,
    getBody: () => body,
    getLoadout: () => loadout,
    hasItem: (itemId) => loadout.includes(itemId),
    getStat: (name, fallback = 0) => (name in stats ? stats[name] : fallback),
    setClass,
    setBaseStat,
    addModifier,
    removeModifier,
    equipItem,
    unequipItem,
    syncEquipmentMap,
    getEquipment: () => ({ ...equipment }),
    onChange(fn) {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
  };

  recompute();
  return api;
}
