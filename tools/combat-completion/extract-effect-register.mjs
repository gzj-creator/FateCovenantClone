import { readGeneratedDump } from '../../personal-server/config/hero-tables.mjs';

export const clean = text => text.replace(/<[^>]*>/g,'').replace(/\\n/g,'\n').replace(/[ \t]+$/gm,'').trim();

export function effectRegister(root, language, featureIds, skills, buffs) {
  const { AbilityBuffDes } = readGeneratedDump(root,['AbilityBuffDes']);
  return [...featureIds].sort((a,b)=>a-b).map(effectId=>{
    const raw = AbilityBuffDes.get(effectId);
    const original = language.get(raw.text);
    const rule = clean(original);
    const name = clean(language.get(raw.show_name));
    const owners = skills.filter(s=>s.featureIds.includes(effectId));
    const control = [15,44,47,114,236,237,239].includes(effectId);
    const bad = control || [4,11,33,39,42,104,105,106,113,117,119,120,122,123,159,181,
      211,212,222,224,229,230,241,242,243,248,249].includes(effectId);
    const caps = {4:99,10:99,104:2,107:12,117:99,120:10,122:8,123:8,212:3,222:50,249:5};
    const durations = {107:'战斗结束',120:'战斗结束',122:'战斗结束',123:'战斗结束',211:'当轮末'};
    return {
      effectId, name, raw, original, rule, evidence:['FightTable.AbilityBuffDes:'+effectId,'E2','L1'],
      buffCandidates:buffs.filter(b=>b.show_name===raw.show_name).map(b=>b.tid),
      skills:owners.map(s=>s.abilityId), tasks:[...new Set(owners.map(s=>s.task))],
      holder:bad?'被命中敌方':'施加者', condition:'档位触发且目标合法，技能指定对象优先',
      stacking:'来源实例独立，同源加层后刷新', maxLayers:caps[effectId] ?? Number(rule.match(/(?:最多|至多|上限|最大)[^\d；。]{0,8}(\d+)层/)?.[1] ?? 1),
      duration:durations[effectId] ?? rule.match(/持续(?:到|至)?(\d+回合|整场战斗|战斗结束)/)?.[1] ?? (bad?'1回合':'来源有效期'),
      expire:'到期回合末移除一次，先结算末次周期', refresh:'重置到期轮，保留已用次数',
      immunity:/无法被(?:解除和)?免疫/.test(rule)?'穿透':control?'控制':bad?'异常':'无',
      dispel:/无法.*?(净化|驱散|解除)|不可.*?(净化|驱散)/.test(rule)?'仅强制':bad?'净化':'驱散',
      death:'清临时层，整场标志保留', revive:'恢复永久被动，首次次数保留', wave:'新队清空，同队延续剩余轮',
      report:'syncModifierReport，记录来源、目标、增减层、到期轮和结束原因',
      tests:['STATE-'+effectId+'-apply','STATE-'+effectId+'-end']
    };
  });
}

export function possession(task, text) {
  const index = Number(task.slice(1));
  const permanent = /(?:觉醒持续整场|降临后将永久存在|附体永久存在)/.test(text);
  const immediate = /战斗开始时，佩戴者立即/.test(text);
  const threshold = [1,4].includes(index)?3:6;
  return {
    initial:immediate?(permanent?'PERMANENT':'POSSESSED'):'WAITING',
    first:immediate?0:threshold, repeat:permanent?null:threshold,
    counter:['','自身释放','自身受击或释放','自身受击或释放','自身释放','自身受击或释放','自身受击','全队释放','全队释放'][index],
    actions:index===1?'普攻/绝招/终结技':'普攻/绝招/终结技/天极技',
    duration:permanent?'战斗结束':Number(text.match(/(?:觉醒|附体)持续(\d+)回合/)?.[1]),
    cooldown:permanent?0:2
  };
}
