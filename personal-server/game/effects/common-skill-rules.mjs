import { TRIGGER_TYPES } from './effect-types.mjs';

// Shared catalog rows whose descriptions specify a damage source or one use,
// rather than the older attack-based/timed approximations in their effects.
const NEXT_ULTIMATE_MASTERY = new Set([
  '312020174', '313060174', '321010174', '321020174', '322020174',
  '324010174', '334020174', '343030174', '344020174', '344030174', '344040174'
]);
const NEXT_HIT_MASTERY = new Set([
  '312050174', '312060174', '313010174', '314020174', '322010174',
  '323060174', '332010174', '332030174', '332040174', '333020174',
  '333040174', '334010174', '341020174', '343060174'
]);

const SCOPED_PASSIVES = new Map([
  ['120000002', { statType: 'damage-bonus', statScope: 'target-above-half' }],
  ['120000017', { statType: 'damage-bonus', statScope: 'target-below-half' }],
  ['120000018', { statType: 'damage-bonus', statScope: 'enemy-knight' }],
  ['120000020', { statType: 'crit-rate', statScope: 'target-above-half' }],
  ['120000026', { statType: 'damage-bonus', statScope: 'enemy-back' }],
  ['120000031', { statType: 'damage-reduction', statScope: 'active-gain' }],
  ['120000033', { statType: 'damage-bonus', statScope: 'enemy-front' }],
  ['120000035', { statType: 'damage-bonus', statScope: 'living-teammates', magnitude: 0.03 }],
  ['120000036', { statType: 'heal-bonus', statScope: 'ally-below-half' }],
  ['120001008', { statType: 'damage-bonus', statScope: 'highest-health-enemy', actionType: 'ultimate' }]
]);
const FRIENDLY_ACTION_ANGER = new Set(['120000009', '120000054', '120001028']);

export function commonSkillStatModifier(skill) {
  const scope = SCOPED_PASSIVES.get(String(skill.id));
  if (!scope || skill.status === 'MetadataOnly') return null;
  const effect = skill.implementation?.effects?.find(entry => entry.effect?.type === 'stat-modifier'
    && entry.effect.statType === scope.statType)?.effect;
  return effect ? { magnitude: effect.magnitude, ...scope } : null;
}

function once(definition, trigger, actionType = null) {
  return {
    ...definition,
    effect: { ...definition.effect, actionType },
    duration: { durationType: 'trigger-count', triggers: 1, trigger },
    unique: true,
    refresh: true
  };
}

export function commonSkillEffect(skill, definition) {
  const id = String(skill.id);
  const effect = definition?.effect;
  if (!effect) return definition;
  if (id === '120001002' && effect.type === 'heal') {
    return { ...definition, effect: { ...effect, healType: 'percent-damage-dealt', multiplier: 0.1 } };
  }
  if (id === '120001004' && effect.statType === 'crit-rate') {
    return once(definition, 'ultimate', 'ultimate');
  }
  if (id === '120001006' && effect.statType === 'damage-bonus') {
    return once(definition, 'attack', 'attack');
  }
  if (id === '120001007' && effect.statType === 'damage-bonus') {
    return once(definition, 'ultimate', 'ultimate');
  }
  if (NEXT_ULTIMATE_MASTERY.has(id) && effect.statType === 'damage-bonus' && effect.magnitude === 0.15) {
    return once(definition, 'ultimate', 'ultimate');
  }
  if (NEXT_HIT_MASTERY.has(id) && effect.statType === 'damage-reduction' && effect.magnitude === 0.15) {
    return once(definition, 'damage-taken');
  }
  return definition;
}

// "本次造成的伤害转化为…" reads the damage the same skill already produced, so
// these definitions must run after that skill's damage regardless of the order
// the catalog stored them in.
function isDamageConversion(definition) {
  const effect = definition?.effect;
  if (!effect) return false;
  return (effect.type === 'heal' && effect.healType === 'percent-damage-dealt')
    || (effect.type === 'shield' && effect.shieldType === 'percent-damage-dealt');
}

export function commonSkillEffects(skill, definitions) {
  const mapped = definitions.map(definition => commonSkillEffect(skill, definition));
  const effects = [
    ...mapped.filter(definition => !isDamageConversion(definition)),
    ...mapped.filter(definition => isDamageConversion(definition))
  ];
  if (String(skill.id) === '2504050123' && !effects.some(definition => definition.effect?.type === 'shield')) {
    effects.push({
      target: { targetType: 'self' },
      effect: { type: 'shield', shieldType: 'percent-damage-dealt', multiplier: 1 },
      duration: { durationType: 'instant', rounds: 0 },
      chance: 1
    });
  }
  return effects;
}

export function commonSkillTriggerType(skill, type) {
  const id = String(skill.id);
  if (FRIENDLY_ACTION_ANGER.has(id)) {
    if (type === TRIGGER_TYPES.ON_ATTACK) return TRIGGER_TYPES.ON_FRIENDLY_ATTACK;
    if (type === TRIGGER_TYPES.ON_SKILL_USE) return TRIGGER_TYPES.ON_FRIENDLY_ULTIMATE;
  }
  return id === '120001004' && type === 'on-ultimate-use'
    ? 'before-ultimate-use'
    : type;
}
