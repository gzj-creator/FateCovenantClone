import fs from 'node:fs';
import { dirname } from 'node:path';
import { extract } from './extract-equipment-skills.mjs';
import { atoms, conflicts, decisions } from './rules.mjs';
import { makeTasks, matrix } from './matrix.mjs';
import { examples } from './examples.mjs';
import { probe } from './tier-probes.mjs';

const base = 'docs/plans/combat-completion/';
const registers = base+'10-registers/';
const data = extract();
const existing = registers+'tasks.json';
const previous = new Map((fs.existsSync(existing)?JSON.parse(fs.readFileSync(existing)):[]).map(t=>[t.id,t]));
data.decisions = {...decisions,conflicts};
data.tasks = makeTasks(data);
for (const task of data.tasks) {
  const saved = previous.get(task.id);
  if (saved) {
    task.status = saved.status;
    task.verification = saved.verification;
  }
}
for (const skill of data.skills) skill.effects = atoms(skill,data.effects);
data.triggers = data.skills.flatMap(s=>s.effects.map(a=>({abilityId:s.abilityId,atom:a.id,phase:a.phase})));
data.acceptance = matrix(data);
function write(file, text) {
  fs.mkdirSync(dirname(base+file),{recursive:true});
  fs.writeFileSync(base+file,text.trim()+'\n');
}
for (const [key,rows] of Object.entries(data)) {
  const compact = ['acceptance','triggers','attributes'].includes(key);
  const json = compact?'[\n'+rows.map(row=>JSON.stringify(row)).join(',\n')+'\n]':JSON.stringify(rows,null,2);
  write('10-registers/'+key+'.json',json);
}
const list = lines=>lines.map(l=>'- '+l).join('\n');
const link = (name,file)=>'['+name+']('+file+')';
const effects = new Map(data.effects.map(e=>[e.effectId,e]));
const equipmentPath = e=>(e.raw.type===2?'04-unique':'05-divine')+'/'+e.task+'-'+e.raw.tid+'.md';
const taskPath = t=>'09-tasks/'+t.group+'/'+t.id+'.md';
const taskLink = t=>link(t.id+' '+t.name,'../'+taskPath(t));
write('00-baseline/04-conflict-decisions.md','# L1 冲突裁定\n\n'+list(conflicts)+'\n\n'+
  '## 同档静态数值冲突\n\n'+list(data.skills.filter(s=>s.conflict).map(s=>s.id+' · '+s.conflict.prefix+
  ' → '+JSON.stringify(s.conflict.selected)+'，'+s.conflict.reason))+'\n\n'+
  data.equipment.map(e=>'## '+link(e.task+' '+e.name,'../'+equipmentPath(e))+'\n\n'+decisions[e.task]).join('\n\n'));
write('01-attributes/01-attribute-register.md',[
  '# 属性原键与终点',
  '单位、上限和公式符号见[总则](00-attribute-overview.md)。每行的测试前缀为 ATTR-原键。完整字段见[清单](../10-registers/attributes.json)。',
  '|键|名称|战斗键|类型|倍率|范围|路径|公式|对抗|战力差|\n|---|---|---|---|---|---|---|---|---|---|\n'+
    data.attributes.map(a=>[a.attrId,a.name,a.fightAttrId,a.valueType,a.showFactor,a.effectRange,
      a.paths.map(p=>p.join('→')).join('、'),a.formula,a.counterAttribute??'—',a.powerContribution].join('|')).join('\n')
].join('\n\n'));

function tier(s,prev) {
  const rows = ['## '+s.star+'星 · '+s.abilityId+' · 配置 '+s.skillConfigTid,
    '文本键 '+s.raw.text+'，'+(s.raw.detail_text?'详述键 '+s.raw.detail_text:'机制来源 '+(s.inherited??s.abilityId))+'。',
    '原档简述　'+s.brief,'生效条款　'+s.description,
    '本档属性整组　'+s.attributes.map(a=>a.name+'('+a.id+') '+a.value+'→'+a.normalized).join('，')];
  if (prev) {
    const before = new Map(prev.config.add_attr);
    const now = new Map(s.config.add_attr);
    const delta = [...new Set([...before.keys(),...now.keys()])].map(id=>[id,(now.get(id)??0)-(before.get(id)??0)]);
    rows.push('相邻差异　'+(s.inherited?'继承机制':'覆盖机制')+'，原值变化 '+
      (delta.filter(([,diff])=>diff).map(([id,v])=>id+' '+(v>0?'+':'')+v).join('，')||'0'));
  }
  if (s.possession) {
    const p = s.possession;
    rows.push('附体　'+p.initial+'，'+p.counter+' '+p.actions+'，首计 '+p.first+' 次，后续 '+(p.repeat??'永久')+
      '，持续 '+p.duration+'，冷却 '+p.cooldown+' 轮。');
    rows.push('附体检验　进入后第一项属性增加 '+(s.star<7?30:60)+'%，退出后移除临时增量。');
  } else {
    const {event,roll,outcome} = probe(s);
    rows.push('独立验收 '+s.id+'-event　'+event+'，随机值 '+roll+'，预期'+outcome+'。');
  }
  if (s.featureIds.length) rows.push('关联状态　'+s.featureIds.map(fid=>
    link(fid+' '+effects.get(fid).name,'../06-effects/definitions/'+fid+'.md')).join('、'));
  rows.push(list(s.effects.map(a=>a.id+' · '+a.phase+' · '+a.rule)));
  rows.push('验收 '+s.tests[0]+' 至 '+s.tests.at(-1)+'，合法UID17只加载 '+s.abilityId+'。逐条执行效果编号的 -yes 和 -no。');
  return rows.join('\n\n');
}
for (const e of data.equipment) {
  const t = data.tasks.find(t=>t.id===e.task);
  const selected = data.skills.filter(s=>s.task===e.task);
  const doc = [
    '# '+e.task+' '+e.name+' · '+e.raw.tid,
    '类型 '+e.raw.type+'，起始 '+e.raw.star+' 星，'+(e.raw.hero?'专属英雄 '+e.raw.hero:'任意合法佩戴者')+'。'+taskLink(t),
    '接入 personal-server/'+t.file+' 的 '+t.fn+'。'+(e.handler?'复用 '+e.handler+' 中 '+e.exports.join('、')+' 的原技能事件。':'使用 advancePossession 维护每个来源的独立状态。'),
    decisions[e.task], '共同裁定\n\n'+list(conflicts.slice(0,3)),
    '独立验收按已装配后的攻击和防御各10000、双方生命上限各100000、无其他修正计算。默认有足够的可扣能量和生命缺口，回复按截断前增量检查。',
    '时间线　resolveEquipped → buildHeroSkillLoadout → registerPassiveTriggers → dispatchEquipmentEvent → syncModifierReport。按实例和行动去重后，依次核实事件、存活、目标、概率、次数，记录实际数值及层数。',
    '必读[计数](../02-engine/04-event-dispatch.md)、[目标](../02-engine/05-target-selection.md)、[状态与冲突](../06-effects/conflict-matrix.md)和[死亡复活](../02-engine/11-death-and-revival.md)。',
    ...selected.map((s,i)=>tier(s,selected[i-1]))
  ];
  if (e.task==='A12') doc.push('## 锁定回归\n\n攻击10000，目标上限100000，攻击前5层本次0、6层23000。上限300000时6层和8层均28000。未命中、死亡不加层，异源不继承。');
  if (e.task==='B01') doc.push('## 连击回归\n\n攻击10000首次附体后13000。六次命中两目标各削弱最终减免50%、所有减免30%，最后一次刷新后第2轮末清除。逐项测试四种动作、伊娃与其他持有者、卸装、防守快照和203。');
  const [input,expected] = examples[e.task];
  doc.push('## VALUE-'+e.task+' · 10星独立样例\n\n比例输出采用万分比，其他修正中性。输入和预期输出如下。\n\n```json\n'+
    JSON.stringify({input,expected},null,2)+'\n```');
  write(equipmentPath(e),doc.join('\n\n'));
}
for (const type of [2,3]) {
  const group = type===2?'04-unique':'05-divine';
  write(group+'/README.md','# '+(type===2?'专属半神':'神灵')+'\n\n'+list(data.equipment.filter(e=>e.raw.type===type)
    .map(e=>link(e.task+' '+e.name,'../'+equipmentPath(e)))));
}
for (const e of effects.values()) {
  const fields = ['来源任务 '+e.tasks.join('、'),'关联能力 '+e.skills.join('、'),'默认目标 '+e.holder+'，'+e.condition,
    e.stacking+'，层数上限 '+e.maxLayers+'，持续 '+e.duration+'，'+e.expire+'。'+e.refresh,
    '免疫 '+e.immunity+'，解除 '+e.dispel,'死亡 '+e.death+'，复活 '+e.revive+'，波次 '+e.wave,e.report,'验收 '+e.tests.join('、')];
  write('06-effects/definitions/'+e.effectId+'.md',['# '+e.effectId+' '+e.name,
    'E2 · AbilityBuffDes '+e.raw.text,e.rule,'L1 缺省值，当前档明确条款优先',list(fields),
    ...data.equipment.filter(item=>e.tasks.includes(item.task)).map(item=>link(item.name,'../../'+equipmentPath(item)))].join('\n\n'));
}
write('06-effects/effect-register.md','# 效果索引\n\n'+list([...effects.values()].map(e=>link(e.effectId+' '+e.name,'definitions/'+e.effectId+'.md')+' '+e.tasks.join('、'))));

const headings = '最终目标 前置依赖 必读文件 允许修改的文件 原始证据 当前实现及缺口 唯一实施规则 完整数值表 输入输出结构 战斗事件接入位置 伪代码 正常场景 异常和边界场景 必须避免的错误 测试文件与执行命令 每个测试的预期结果 关联回归范围 完成条件 提交要求 下一任务'.split(' ');
const references = {
  'CORE-01':'03-equipment/01-equipment-instance','CORE-02':'01-attributes/01-attribute-register',
  'CORE-03':'01-attributes/03-attribute-exchange','CORE-04':'01-attributes/18-profession-attributes',
  'CORE-05':'00-baseline/05-local-formula-decisions','CORE-06':'02-engine/06-damage-pipeline',
  'CORE-07':'06-effects/README','CORE-08':'02-engine/04-event-dispatch','CORE-09':'02-engine/03-battle-phases',
  'CORE-10':'02-engine/10-extra-actions','CORE-11':'02-engine/14-replay','CORE-12':'08-acceptance/01-data-integrity',
  'REF-01':'03-equipment/06-source-point','INT-01':'07-integration/01-pve','INT-02':'07-integration/03-arena-contest',
  'INT-03':'07-integration/05-boss','INT-04':'07-integration/08-login-and-lineup','INT-05':'07-integration/07-bots',
  'INT-06':'07-integration/10-storage-and-migration','REG-01':'08-acceptance/04-combination-tests',
  'REG-02':'08-acceptance/10-deployment'
};
for (const [i,t] of data.tasks.entries()) {
  const e = data.equipment.find(e=>e.task===t.id);
  const ref = e?equipmentPath(e):references[t.id]+'.md';
  const example = e?JSON.stringify(examples[t.id][0])+' → '+JSON.stringify(examples[t.id][1]):t.example;
  const rule = link('当前规则','../../'+ref);
  const sections = [
    t.name+'，'+t.example,t.dependencies.join('、')||'无',
    rule+' 与 [执行规则](../../EXECUTION-RULES.md)',t.file+'、'+t.test+'，相对 personal-server/。',
    '[证据表](../../10-registers/evidence.json) '+(e?e.raw.tid:'HeroTable、FantasyEquipTable 与 FightTable'),
    e?'原技能导出见当前规则。该装备缺少对应战斗定义。':'接入前通过失败测试定位 '+t.fn+' 对目标行为的覆盖。',
    t.example,rule+'，'+(e?e.skills.join('、'):'[公式](../../10-registers/formulas.json)'),
    e?'输入 ownerUid、star、abilityId、actionId、hitId，输出带来源的效果事件。':'以本卡正常场景为输入输出基准，见对应测试预期。',
    t.file+' → '+t.fn,'核验来源与前置 → '+t.fn+' → 校验预期 → 记录来源和结果。',
    example,'重复相同来源和事件只写一次，非法实例不写入，结束后临时状态0。',
    '禁止改动无关档位、写死胜负、套统一倍率或删原断言。',
    '在 personal-server/ 执行 node --test '+t.test+'，再执行 npm run test:all。',
    example+(data.acceptance.some(a=>a.task===t.id)?'。按 task='+t.id+' 查[矩阵](../../10-registers/acceptance.json)，逐项比较 expected。':'。重复输入比较相同结果，战斗结束后临时状态0。'),
    'hero-skill-audit、hero-skill-gates、相关入口及前置卡。','专项、关联、覆盖审计通过，保存原始测试输出与验证等级。',
    '只提交当前卡代码、测试、进度和修复记忆，执行仓库合并规则。',data.tasks[i+1]?.id??'登记真机验收结论'
  ];
  write(taskPath(t),'# '+t.id+' '+t.name+'\n\n'+headings.map((h,j)=>'## '+(j+1)+'. '+h+'\n\n'+sections[j]).join('\n\n'));
}
write('09-tasks/execution-order.md','# 执行顺序\n\n'+list(data.tasks.map(taskLink)));
write('09-tasks/dependency-graph.md','# 依赖图\n\n'+list(data.tasks.map(t=>(t.dependencies.join(', ')||'起点')+' → '+taskLink(t))));
write('PROGRESS.md','# 战斗实施进度\n\n离线矩阵为预期输入输出。INS1 已独立部署，真机待验。\n\n'+
  '|任务|状态|证据|\n|---|---|---|\n'+data.tasks.map(t=>'|'+link(t.id+' '+t.name,taskPath(t))+'|'+t.status+'|'+(t.verification.join('、')||'待执行')+'|').join('\n'));
console.log({skills:data.skills.length,states:effects.size,atoms:data.triggers.length,tests:data.acceptance.length,tasks:data.tasks.length});
