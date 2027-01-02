import { effectiveAttack } from '../effect-executor.mjs';
import { destroyShield } from '../proprietary-state.mjs';
import { PROMPT } from '../report-codes.mjs';

function enter(actor, state) {
  const war = actor.war;
  const star = actor.equipment.star;
  const round = Math.max(1, state.round);
  war.through = star === 10 ? Infinity : round + (star >= 8 ? 3 : 2);
  war.charges = 0;
  war.casts = 0;
  war.active = true;
  if (!war.entered) {
    const percent = star === 5 ? 115 : 130;
    const oldMax = actor.maxHp;
    actor.attack = Math.floor(actor.attack * percent / 100);
    actor.defense = Math.floor(actor.defense * percent / 100);
    actor.maxHp = Math.floor(actor.maxHp * percent / 100);
    const oldHp = actor.hp;
    actor.hp += actor.maxHp - oldMax;
    if (state.currentActionId) {
      state.events.push({
        kind: 'heal', id: state.currentActionId, srcId: actor.id, aimId: actor.id,
        oldHp, hp: actor.hp, actualHeal: actor.hp - oldHp, oldShield: actor.shield, shield: actor.shield
      });
    }
    war.entered = true;
  }
  state.events.push({
    kind: 'equipment-enter', id: state.currentActionId, srcId: actor.id, round,
    abilityId: actor.equipment.abilityId, attack: actor.attack, defense: actor.defense, maxHp: actor.maxHp
  });
}

export function registerB01(actor, state) {
  actor.war = { active: false, entered: false, charges: 0, readyRound: 1 };
  if (actor.equipment.star >= 6) enter(actor, state);
}

export function expireWar(actor, round) {
  const war = actor.war;
  if (!war?.active || round < war.through) return;
  war.active = false;
  war.readyRound = round + 3;
}

// Count releases once even if the action has multiple targets. Echoes do
// not refill their own meter. Every recipient owns its own round budget.
export function prepareWar(actor, state, targets) {
  const context = state.actionContext;
  if (context.extra || !['attack', 'ultimate'].includes(context.actionType)) return;
  const own = actor.war?.active;
  const shared = state.allUnits.some(unit => unit !== actor && unit.alive && unit.team === actor.team
    && unit.war?.active && unit.equipment.star === 10);
  const star = own ? actor.equipment.star : 0;
  if (!own && !shared) return;
  const counters = actor.warCounters ??= { shared: 0 };
  if (counters.round !== state.round) {
    Object.assign(counters, { round: state.round, breaks: 0, stomps: 0, echoes: 0 });
  }
  if (own) actor.war.casts++;
  const third = own && actor.war.casts === 3;
  if (third) actor.war.casts = 0;
  const shareOnly = shared && star < 8;
  if (shareOnly) counters.shared++;
  const sharedThird = shareOnly && counters.shared === 3;
  if (sharedThird) counters.shared = 0;
  if (third && counters.breaks < 3) {
    counters.breaks++;
    for (const target of new Set(targets)) {
      if (target.alive && target.team !== actor.team) destroyShield(target, 0.15, {
        events: state.events, sourceId: actor.id, actionId: state.currentActionId
      });
    }
  }
  if (third && star >= 6 && counters.stomps < 2) {
    counters.stomps++;
    context.stomp = true;
  }
  if ((star >= 8 && third && counters.echoes < 2) || (sharedThird && counters.echoes < 1)) {
    counters.echoes++;
    context.warEcho = true;
  }
}

function weaken(actor, target, executor, results) {
  const star = actor.equipment.star;
  function apply(type, maxStacks, statModifiers) {
    results.push(executor.executeStatus({
      statusType: type, sourceSkill: actor.equipment.abilityId, maxStacks,
      beneficial: false, duration: 2, resistible: false, statModifiers
    }, actor, target));
  }
  apply('war-final', star === 10 ? 5 : 4, { 'war-final-vulnerability': 0.1 });
  if (star >= 6) {
    // 6/7 text says 50% per hit but explicitly caps the total at 20%.
    const rate = star === 10 ? 0.05 : star >= 8 ? 0.1 : 0.2;
    apply('war-recovery', star === 8 || star === 9 ? 2 : 1, {
      'heal-received': -rate, 'energy-bonus': -rate
    });
  }
  if (star === 10) apply('war-reduction', 3, { 'damage-reduction': -0.1 });
}

export function resolveWar(actor, state, executor, results) {
  const context = state.actionContext;
  const war = actor.war;
  const action = context.actionType;
  if (!war?.active) {
    if (war && !context.extra && action !== 'tianji' && state.round >= war.readyRound) {
      war.charges++;
      if (war.charges === 3) enter(actor, state);
    }
    return;
  }
  const targets = context.equipmentHits;
  const hpDamage = context.damage.get(actor.id)?.hpDamage ?? 0;
  const count = Math.min(6, targets.size);
  for (const target of targets) {
    if (!target.alive) continue;
    weaken(actor, target, executor, results);
    if (!context.stomp) continue;
    const amount = Math.floor(effectiveAttack(actor) * (140 - 15 * count) / 100);
    const harm = executor.applyDamage(amount, actor, target, { noEnergyOnHit: true });
    results.push({ ...harm, prompt: PROMPT.HARM_REAL });
    if (target.alive && (count === 1 || state.random() < (116 - 16 * count) / 100)) {
      const stun = executor.executeStatus({
        statusType: 'stun', sourceSkill: actor.equipment.abilityId, duration: 1, unique: true
      }, actor, target);
      if (stun) results.push(stun);
    }
  }
  if (action === 'ultimate' && actor.alive && hpDamage > 0) {
    const rate = actor.equipment.star >= 9 ? 30 : 15;
    results.push(executor.executeHeal({ magnitude: Math.floor(hpDamage * rate / 100) }, actor, actor));
  }
}
