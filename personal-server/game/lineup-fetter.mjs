import { readAttributeTables } from '../config/attribute-tables.mjs';
import { ACTOR_ATTR, attrValue, resolveFightAttr } from './attribute-service.mjs';
import { STAT_TYPES } from './effects/effect-types.mjs';
import { resolveTeamFetterState } from './hero-fetter-rules.mjs';

const modifiers = new Map([
  [ACTOR_ATTR.CRIT, { statType: STAT_TYPES.CRIT_RATE }],
  [ACTOR_ATTR.CRITICAL_FINAL, { statType: STAT_TYPES.CRIT_RATE }],
  [ACTOR_ATTR.CRIT_HARM, { statType: STAT_TYPES.CRIT_DAMAGE }],
  [ACTOR_ATTR.CRITICAL_DEFENSE, { statType: STAT_TYPES.CRIT_DAMAGE_REDUCTION }],
  [ACTOR_ATTR.ATTACK_ADD, { statType: STAT_TYPES.DAMAGE_BONUS }],
  [ACTOR_ATTR.RESIST_CRIT, { statType: STAT_TYPES.CRIT_RESIST }],
  [ACTOR_ATTR.CRITICAL_DODGE_FINAL, { statType: STAT_TYPES.CRIT_RESIST }],
  [ACTOR_ATTR.HIT, { statType: STAT_TYPES.HIT_RATE }],
  [ACTOR_ATTR.HIT_FINAL, { statType: STAT_TYPES.HIT_RATE }],
  [ACTOR_ATTR.DODGE, { statType: STAT_TYPES.EVASION }],
  [ACTOR_ATTR.DODGE_FINAL, { statType: STAT_TYPES.EVASION }],
  [ACTOR_ATTR.CASTER_RECOVER_INCR, { statType: STAT_TYPES.HEAL_BONUS }],
  [ACTOR_ATTR.TARGET_RECOVER_INCR, { statType: STAT_TYPES.HEAL_RECEIVED }],
  [ACTOR_ATTR.REDUCE, { statType: STAT_TYPES.DAMAGE_REDUCTION }],
  [ACTOR_ATTR.ARTIFACT_DAMAGE_REDUCTION, { statType: STAT_TYPES.DAMAGE_REDUCTION, actionType: 'artifact' }],
  [ACTOR_ATTR.IGNORE_DEFENSE, { statType: STAT_TYPES.IGNORE_DEFENSE }],
  [ACTOR_ATTR.IGNORE_DEFENSE_RESIST, { statType: STAT_TYPES.IGNORE_DEFENSE_RESIST }],
  [ACTOR_ATTR.BAD_STATE_RESIST, { statType: STAT_TYPES.STATUS_RESIST }],
  [ACTOR_ATTR.ANGER_AB_DEEPEN, { statType: STAT_TYPES.DAMAGE_BONUS, actionType: 'ultimate' }]
]);

export function applyLineupFetters(team, attributeTables = readAttributeTables()) {
  resolveTeamFetterState(team).forEach(({ lineupActive, assist, attrs }, index) => {
    const unit = team[index];
    unit.lineupFetterActive = lineupActive;
    unit.assistFetter = assist;
    const totals = new Map();
    for (const [attr, value] of attrs) totals.set(attr, (totals.get(attr) ?? 0) + value);
    for (const [attr, value] of totals) {
      if (!value) continue;
      const { key } = resolveFightAttr(attributeTables, attr);
      const existing = unit.init_attr.find(row => row.type === key);
      if (existing) existing.value += value;
      else unit.init_attr.push({ type: key, value });
      const modifier = modifiers.get(attr);
      if (modifier) {
        (unit.baseModifiers ??= []).push({ ...modifier, magnitude: attrValue(attr, totals, 0, attributeTables) });
      }
    }
  });
}
