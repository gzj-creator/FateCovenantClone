import { BUFF_CHANGE_REASON, BUFF_SIGN, provenBuffTid } from './report-codes.mjs';

// Presentation only. FightTable.Buff -> StatusEffect -> Prompt/icon.
// Keep the combat modifiers and the five event-driven statuses independent.
const statIcons = new Map([
  ['attack-percent', [11011, 12001]],
  ['defense-percent', [11013, 12003]],
  ['damage-bonus', [11024, 12012]],
  ['damage-reduction', [11025, 12013]]
]);

function visibleLayers(unit, add) {
  if (!unit.alive) return;
  const layers = unit.proprietary?.layers;
  add(21347, layers?.get('灵犀协狩'), unit.id, 2304010113);
  for (const entry of [...unit.buffs, ...unit.debuffs]) {
    if (provenBuffTid(entry.type)) continue;
    const { source, sourceSkill, stacks = 1 } = entry;
    switch (entry.id) {
      case 'h5040201-fox-bless':
        add(entry.dispellable ? 21750 : 21751, stacks, source, sourceSkill);
        continue;
      case 'h5040201-fox-pray':
        add(21758, stacks, source, sourceSkill);
        continue;
      case 'h3040101-gongyi-stats':
        add(21349, layers?.get('共熠'), source, sourceSkill);
        continue;
      case 'h3040101-rend':
        add(11164, stacks, source, sourceSkill);
        continue;
      case 'h4030501-condemn':
        add(22064, stacks, source, sourceSkill);
        continue;
      case 'h4030501-divine-decree':
        add(21374, stacks, source, sourceSkill);
        continue;
    }
    // Auxiliary modifiers implement the same Fox Prayer layer.
    if (String(entry.id).startsWith('h5040201-fox-pray-')) continue;
    const stats = entry.statModifiers ?? { [entry.statType]: entry.magnitude };
    for (const [stat, magnitude] of Object.entries(stats)) {
      const icons = statIcons.get(stat);
      if (!icons || !Number.isFinite(magnitude) || !magnitude) continue;
      add(icons[magnitude > 0 ? 0 : 1], stacks, source, sourceSkill);
    }
  }
}

// Hooks also consume, refresh and copy layers without going through the
// status result pipeline. Compare committed counts at each action boundary.
export function syncModifierReport(events, state, actionId) {
  const previous = state.reportedModifiers ?? new Map();
  const current = new Map();
  const buffs = [];
  for (const unit of state.allUnits) {
    visibleLayers(unit, (tid, count, source, skill) => {
      if (!(count > 0)) return;
      const casterId = Number(source) || unit.id;
      const key = `${unit.id}:${tid}:${casterId}`;
      const overlay = (current.get(key)?.overlay ?? 0) + count;
      current.set(key, { aimId: unit.id, tid, casterId, abilityId: Number(skill) || 0, overlay });
    });
  }
  for (const key of new Set([...previous.keys(), ...current.keys()])) {
    const before = previous.get(key);
    const after = current.get(key);
    const delta = (after?.overlay ?? 0) - (before?.overlay ?? 0);
    if (!delta) continue;
    const entry = after ?? before;
    const dead = delta < 0 && state.allUnits.some(unit => unit.id === entry.aimId && !unit.alive);
    buffs.push({
      ...entry, overlay: Math.abs(delta), sign: delta > 0 ? BUFF_SIGN.ADD : BUFF_SIGN.REMOVE,
      changeReason: dead ? BUFF_CHANGE_REASON.DEAD : BUFF_CHANGE_REASON.NONE
    });
  }
  state.reportedModifiers = current;
  if (!buffs.length) return;
  if (actionId) {
    events.push({ kind: 'buff-change', id: actionId, buffs });
    return;
  }
  const id = state.nextActionId++;
  events.push({
    kind: 'passive-action-start', id, srcId: buffs[0].casterId, abilityId: 0, actionType: 1,
    aimList: [...new Set(buffs.map(buff => buff.aimId))], assistIds: [], synthetic: true
  });
  events.push({ kind: 'buff-change', id, buffs });
  events.push({ kind: 'passive-action-end', id, synthetic: true });
}
