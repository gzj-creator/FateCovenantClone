import { readArtifactTables } from '../config/artifact-tables.mjs';
import { readFightAbilityTypes } from '../config/fight-ability-types.mjs';
import { ATTR_SCALE } from './attribute-service.mjs';
import { STAT_TYPES } from './effects/effect-types.mjs';
import { supportsArtifactSkill } from './effects/artifact-skills.mjs';

// FightTable.Attr and CaptainFighter.CONST_ARTIFACT_{COST,CD}_ATTR.
const MOMENTUM_KEYS = [66, 128];
const COOLDOWN_FIRST_KEY = 136;
const MOMENTUM_LIMIT = 150;
// R12 compatibility values. The shipped help establishes the gain sources.
const NORMAL_ATTACK_MOMENTUM = 5;
const ENEMY_RETREAT_MOMENTUM = 10;
const SECOND_ROUND_TALENT = 10;
const CAPTAIN_MODIFIERS = [
  [93, STAT_TYPES.DAMAGE_BONUS, 'artifact'],
  [102, STAT_TYPES.HEAL_BONUS, null]
];

export function initialArtifactAttributes(skills) {
  const width = readArtifactTables().normal.wore_max;
  return MOMENTUM_KEYS.slice(0, Math.ceil(skills.length / width)).map(type => ({ type, value: 0 }));
}

export function createArtifactCombat(captains) {
  const { normal, castingIds } = readArtifactTables();
  const abilityTypes = readFightAbilityTypes();
  const sides = new Map();
  for (const captain of captains) {
    if (!captain.artifactSkills?.some(Boolean)) continue;
    const attrs = new Map(captain.init_attr.map(row => [row.type, row.value]));
    const actor = {
      id: captain.id, team: captain.team, loc: 0, attack: captain.attack,
      alive: true, buffs: [], debuffs: [], maxHp: 1, hp: 1,
      critChance: ((attrs.get(95) ?? 0) + (attrs.get(96) ?? 0)) / ATTR_SCALE,
      critMultiplier: Math.max(1, (attrs.get(98) ?? 15000) / ATTR_SCALE),
      baseModifiers: CAPTAIN_MODIFIERS.flatMap(([key, statType, actionType]) => {
        const magnitude = (attrs.get(key) ?? 0) / ATTR_SCALE;
        return magnitude ? [{ statType, magnitude, actionType }] : [];
      })
    };
    const groups = MOMENTUM_KEYS.map(key => ({ key, momentum: 0, slots: [] }));
    for (const [index, row] of captain.artifactSkills.slice(0, normal.max_group * normal.wore_max).entries()) {
      if (!row || !supportsArtifactSkill(row)) continue;
      const abilityId = castingIds.get(row.tid) ?? row.tid;
      if (abilityTypes.get(abilityId)?.type !== 2) throw new Error('Invalid active artifact ability ' + abilityId);
      groups[Math.floor(index / normal.wore_max)].slots.push({
        row, abilityId, cooldownKey: COOLDOWN_FIRST_KEY + index, nextRound: 0, cooldown: 0
      });
    }
    if (groups.some(group => group.slots.length)) sides.set(captain.team, { actor, groups, ultimates: 0 });
  }
  return sides.size ? { sides, cursor: 0 } : null;
}

function attribute(aimId, attrType, attrValue) {
  return { aimId, attrType, attrValue, ignoreTip: true };
}

function sync(events, id, changes) {
  if (changes.length) events.push({ kind: 'artifact-attr-sync', id, attrList: changes });
}

function changeMomentum(side, group, amount) {
  const momentum = Math.min(MOMENTUM_LIMIT, group.momentum + amount);
  if (momentum === group.momentum) return null;
  group.momentum = momentum;
  return attribute(side.actor.id, group.key, momentum);
}

function accountArtifactMomentum(events, state) {
  const { sides, cursor } = state.artifactCombat;
  const units = new Map(state.allUnits.map(unit => [unit.id, unit]));
  const gains = new Map();
  const retreats = new Set();
  const gain = (team, value) => gains.set(team, (gains.get(team) ?? 0) + value);
  for (let index = cursor; index < events.length; index++) {
    const event = events[index];
    if (event.kind === 'action-start') {
      const side = sides.get(units.get(event.srcId)?.team);
      if (!side) continue;
      if (event.actionType === 1 && event.aimList.length) gain(side.actor.team, NORMAL_ATTACK_MOMENTUM);
      if (event.ordinaryUltimate) side.ultimates++;
    } else if (event.kind === 'death') retreats.add(event.aimId);
    else if (event.kind === 'revive') retreats.delete(event.aimId);
  }
  for (const aimId of retreats) {
    const target = units.get(aimId);
    if (target && !target.alive) gain(3 - target.team, ENEMY_RETREAT_MOMENTUM);
  }
  state.artifactCombat.cursor = events.length;
  const changes = [];
  for (const [team, side] of sides) {
    const amount = gains.get(team);
    if (!amount) continue;
    for (const group of side.groups) {
      if (!group.slots.length) continue;
      const change = changeMomentum(side, group, amount);
      if (change) changes.push(change);
    }
  }
  sync(events, 0, changes);
}

function castableSlot(group, round) {
  const ready = slot => slot.nextRound <= round && slot.row.momentum_cost <= group.momentum;
  const nextUnused = group.slots.find(slot => !slot.nextRound);
  if (nextUnused && ready(nextUnused)) return nextUnused;
  return group.slots.find(slot => slot.nextRound && ready(slot));
}

export function runArtifactActions(events, state, cast, phase) {
  const battle = state.artifactCombat;
  if (!battle) return;
  const bothSidesAlive = () => state.allUnits.some(unit => unit.team === 1 && unit.alive)
    && state.allUnits.some(unit => unit.team === 2 && unit.alive);
  if (!bothSidesAlive()) return;
  accountArtifactMomentum(events, state);
  const changes = [];
  for (const side of battle.sides.values()) {
    for (const group of side.groups) {
      if (phase === 'round-start') {
        for (const slot of group.slots) {
          const cooldown = Math.max(0, slot.nextRound - state.round);
          if (cooldown === slot.cooldown) continue;
          slot.cooldown = cooldown;
          changes.push(attribute(side.actor.id, slot.cooldownKey, cooldown));
        }
      } else if (phase === 'round-end' && state.round === 2) {
        const talents = group.slots.filter(slot => slot.row.relation_star >= 5).length;
        const change = changeMomentum(side, group, talents * SECOND_ROUND_TALENT);
        if (change) changes.push(change);
      }
    }
  }
  sync(events, 0, changes);
  for (const side of battle.sides.values()) {
    for (const group of side.groups) {
      if (!bothSidesAlive()) return;
      const slot = castableSlot(group, state.round);
      if (!slot) continue;
      const commit = id => {
        slot.cooldown = slot.row.interval_round;
        slot.nextRound = state.round + slot.cooldown;
        sync(events, id, [
          changeMomentum(side, group, -slot.row.momentum_cost),
          attribute(side.actor.id, slot.cooldownKey, slot.cooldown)
        ]);
      };
      cast(events, state, side, slot, commit);
      if (bothSidesAlive()) accountArtifactMomentum(events, state);
    }
  }
}
