import { effectiveAttack, effectiveMaxHp } from '../effect-executor.mjs';
import { PROMPT } from '../report-codes.mjs';

// Mechanism tiers 0, 3, 5, 6, 8, 10. Each row is the complete selected
// mechanic; the intervening stars change only the static equipment stats.
const tiers = [
  { hp: 10, cap: 90 },
  { vulnerability: 20, threshold: 4 },
  { vulnerability: 30, threshold: 6, hp: 20, cap: 200 },
  { vulnerability: 35, threshold: 6, hp: 21, cap: 220 },
  { vulnerability: 40, threshold: 6, hp: 22, cap: 250 },
  { vulnerability: 45, threshold: 6, hp: 23, cap: 280 }
];
const byStar = [0, 0, 0, 1, 1, 2, 3, 3, 4, 4, 5];
const lock = 'fantasy-lock';

export function registerA12(actor) {
  const tier = tiers[byStar[actor.equipment.star]];
  actor.lockTier = tier;
  if (!tier.vulnerability) return;
  actor.baseModifiers.push({
    statType: 'damage-bonus',
    magnitude: tier.vulnerability / 100,
    statCondition(source, target, units, action) {
      if (action !== 'attack' && action !== 'ultimate') return 0;
      return Number(lockCount(source, target) > 0);
    }
  });
  if (tier.threshold === 4) {
    actor.baseModifiers.push({
      statType: 'damage-bonus', magnitude: 2,
      statCondition: (source, target, units, action) =>
        Number((action === 'attack' || action === 'ultimate') && lockCount(source, target) >= 4)
    });
  }
}

function lockCount(actor, target) {
  return target?.debuffs?.find(status => status.type === lock && status.source === actor.id)?.stacks ?? 0;
}

export function resolveLock(actor, target, action, executor, results) {
  const tier = actor.lockTier;
  if (!target.alive || (action !== 'attack' && action !== 'ultimate')) return;
  const eligible = tier.threshold ? lockCount(actor, target) >= tier.threshold : action === 'ultimate';
  if (eligible && tier.hp) {
    const amount = Math.floor(Math.min(effectiveMaxHp(target) * tier.hp, effectiveAttack(actor) * tier.cap) / 100);
    if (amount > 0) {
      const harm = executor.applyDamage(amount, actor, target, { noEnergyOnHit: true });
      results.push({ ...harm, prompt: PROMPT.HARM_REAL });
    }
  }
  if (target.alive && tier.vulnerability) {
    results.push(executor.executeStatus({
      statusType: lock, sourceSkill: actor.equipment.abilityId, maxStacks: 8,
      duration: 0, beneficial: false, resistible: false
    }, actor, target));
  }
}
