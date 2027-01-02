import { examples } from './examples.mjs';
import { probe } from './tier-probes.mjs';

const scenarios = ['零值','正常','负边界','上限','同源重复','异源累加','匹配','不匹配','卸装','终点生效'];
const skillCases = ['未装备','已装备','选择最高','合法穿戴','非法穿戴','满足事件','不满足事件','数值','重复派发','清理'];

export function matrix(data) {
  const tests = [];
  function add(id,task,input,expected) {
    tests.push({id,task,input,expected});
  }
  for (const a of data.attributes) {
    const terminals = a.paths.map(p=>p.at(-1));
    const inputs = [0,100,-2147483648,2147483647,100,100,100,100,100,100];
    a.tests.forEach((id,i)=>{
      const value = inputs[i];
      const sources = i===4?['a','a']:i===5?['a','b']:['a'];
      const input = {case:scenarios[i],attrId:a.attrId,sources,value,match:i!==7,equipped:i!==8};
      const expected = {terminals:i===7||i===8?[]:terminals,total:[7,8].includes(i)?0:i===5?200:value};
      if (i===9) {
        expected.powerDelta = a.powerContribution;
        expected.normalized = terminals.map(t=>100/data.attributes.find(r=>r.attrId===t).divisor);
        expected.channel = a.classification;
      }
      add(id,a.task,input,expected);
    });
  }
  for (const s of data.skills) {
    // Independent fixture for the four base stats, ordered as HP, ATK, DEF, MDEF.
    const stats = [
      [10000,10000,10000,10000], [10000,10500,10500,10500],
      [10500,11000,10500,10500], [10500,11000,10500,10500],
      [11000,11000,11000,11000], [11000,11000,11000,11000],
      [11000,11000,11000,11000], [11500,11500,11500,11500],
      [11500,11500,11500,11500], [12000,12000,12000,12000],
      [12000,12000,12000,12000]
    ];
    add(s.id+'-base',s.task,{tid:s.equipmentTid,star:s.star,base:[10000,10000,10000,10000]},
      {beforePossession:stats[s.star]});
    if (s.equipmentType===2) {
      const {event,roll,outcome} = probe(s);
      add(s.id+'-event',s.task,{abilityId:s.abilityId,event,roll,attack:10000,defense:10000,
        maxHp:100000,targetMaxHp:100000,immune:false}, {outcome});
    }
    if (s.star===10) {
      const [input,expected] = examples[s.task];
      add('VALUE-'+s.task,s.task,{abilityId:s.abilityId,...input},expected);
    }
    if (s.possession) {
      const p = s.possession;
      add(s.id+'-bonus',s.task,{abilityId:s.abilityId,phase:'POSSESSED'},
        {firstStatBonus:s.star<7?3000:6000});
      add(s.id+'-enter',s.task,{actionCount:p.first,source:p.counter},{state:p.initial==='PERMANENT'?'PERMANENT':'POSSESSED'});
      if (p.first) add(s.id+'-wait',s.task,{actionCount:p.first-1,source:p.counter},{state:'WAITING'});
      if (p.cooldown) add(s.id+'-exit',s.task,{enteredRound:1,endRound:p.duration},{state:'COOLDOWN',nextCountingRound:p.duration+3});
    }
    s.tests.forEach((id,i)=>{
      const input = {case:skillCases[i],tid:s.equipmentTid,star:s.star,uid:i===4&&!s.exclusiveHeroTid?0:17,
        hero:i===4&&s.exclusiveHeroTid?1:s.exclusiveHeroTid||3040101,equipped:i!==0};
      if (i===2) input.candidates = data.skills.filter(t=>t.task===s.task&&t.star<=s.star).map(t=>t.abilityId);
      if (i===8) input.actionIds = [42,42];
      const expected = {active:[0,4,9].includes(i)?[]:[s.abilityId]};
      if (i===5||i===6||i===8) {
        input.eligible = i!==6;
        expected.dispatchCount = i===6?0:1;
      }
      if (i===7) expected.staticAttrs = s.config.add_attr;
      if (i===9) expected.remainingStates = 0;
      add(id,s.task,input,expected);
    });
    for (const atom of s.effects) {
      for (const [i,id] of atom.tests.entries()) {
        add(id,s.task,{abilityId:s.abilityId,phase:atom.phase,sourceActive:i===0,conditionsMet:true,roll:0},
          {atom:atom.id,executions:i===0?1:0,parameters:i===0?atom.values:[]});
      }
      const probability = atom.rule.match(/(\d+(?:\.\d+)?)%(?:的)?(?:概率|几率)/);
      if (probability && Number(probability[1])<100) {
        add(atom.id+'-miss',s.task,{abilityId:s.abilityId,phase:atom.phase,sourceActive:true,conditionsMet:true,roll:0.999999},
          {atom:atom.id,probability:Number(probability[1])/100,success:false});
      }
    }
  }
  for (const e of data.effects) {
    add(e.tests[0],'CORE-07',{effectId:e.effectId,source:1,apply:e.maxLayers+1},{layers:e.maxLayers});
    add(e.tests[1],'CORE-07',{effectId:e.effectId,source:1,event:'battle-end'},{layers:0});
  }
  for (const [index,a] of data.equipment.entries()) {
    for (const b of data.equipment.slice(index)) {
      if (a!==b&&b.raw.type===2) continue;
      add('PAIR-'+a.task+'-'+b.task,'REG-01',{tid:[a.raw.tid,b.raw.tid],owners:[1,2],side:a===b?[1,2]:[1,1],star:10},
        {abilities:[a.skills.at(-1),b.skills.at(-1)],independentOwners:2,sharedCounters:0});
    }
  }
  for (const [index,[layers,hp,damage]] of [[5,100000,0],[6,100000,23000],[6,300000,28000],[8,300000,28000]].entries()) {
    add('LOCK-'+index,'A12',{ability:210200510,attack:10000,hp,layers},{damage,nextLayers:Math.min(8,layers+1)});
  }
  for (const [i,[valor,fortitude,damage]] of [[0,0,100000],[0,280,98638],[280,0,101361],[280,280,100000],
    [10000,0,125000],[0,10000,75000],[20000,10000,125000]].entries()) {
    add('VALOR-'+i,'CORE-05',{valor,fortitude,base:100000},{damage});
  }
  for (const action of ['普攻','绝招','终结技','天极技']) {
    add('WAR-'+action,'B01',{ability:210900510,action,hits:6,targets:[2,3],attack:10000,entries:2},
      {attack:13000,finalReduction:[-5000,-5000],allReduction:[-3000,-3000],afterTwoRounds:[0,0]});
  }
  return tests;
}

const core = [
  ['装备实例上下文','equipment-skill-context','resolveEquipped','uid=17 绑定一次，背包、派驻和失效引用返回空'],
  ['全属性数据结构','attribute-service','assembleHeroAttributes','284 个原键独立，188=280 映射191=280'],
  ['属性转换','attribute-service','resolveFightAttr','43=500 写入5、6、26、27各500，重复来源仍为500'],
  ['职业阵营站位','attribute-service','assembleLineup','501=100 仅攻击型生命+100，其他+0'],
  ['高级属性公式','combat-advanced-attributes','damageLayerMultiplier','英勇0、坚毅280、输入100000得到98638'],
  ['伤害管线','battle-engine','emitDamage','1000普通增伤10%再最终减伤20%得到880'],
  ['状态生命周期','effects/equipment-effect-state','applyEquipmentState','同源上限2连续3次得到2，结束清零'],
  ['事件计数','effects/equipment-skill-runtime','dispatchEquipmentEvent','actionId=42命中6人，释放1次、命中6次'],
  ['附体状态机','effects/divine-possession','advancePossession','B01五星第3次激活，3轮后退出，冷却2整轮'],
  ['追加行动保护','battle-engine','executeAttack','根行动产生一次同源连击，同链再次请求被抑制，总计2次'],
  ['状态战报','effects/modifier-report','syncModifierReport','同一层数连续同步两次，新增事件1条'],
  ['测试与覆盖','effects/equipment-skill-registry','resolveEquipmentAbility','空实现和无事件轨迹各报1个缺口']
];
const integration = [
  ['源点与参考战斗','source-point-attributes','sourcePointAttributes','100284300 合法职业188增加280，卸装恢复；A12锁定6层23000，B01首附攻击13000'],
  ['普通与精英主线、推塔、四柱','mission-fight-service','actionList','201 后207重复结算一次，3/4/5队计数互相隔离'],
  ['竞技与武道会','pvp-battle','simulatePvpBattle','攻守各装一件，203读取旧战报重算0次'],
  ['公会、活动与Boss','battle-engine','simulateBattle','Boss最大生命300000，A12攻击10000、6层额外28000'],
  ['登录与战力','attribute-service','buildLineupAttrInfo','重登两次相同UID计1次，卸装后战力回基线'],
  ['机器人与自动穿戴','hero-skill-loadout','buildHeroSkillLoadout','玩家与机器人等输入种子23，动作差异0条'],
  ['快照与回放','pvp-battle','buildFightReport','换装前后读取旧战报字节差异0']
];

export function makeTasks(data) {
  const tasks = [];
  function push(id,group,[name,file,fn,example]) {
    tasks.push({id,name,group,file:'game/'+file+'.mjs',fn,example,test:'test/combat-'+id+'.test.mjs',
      dependencies:tasks.length?[tasks.at(-1).id]:[],status:'PENDING',verification:[]});
  }
  core.forEach((row,i)=>push('CORE-'+String(i+1).padStart(2,'0'),i>=1&&i<=4?'attributes':'engine',row));
  function equip(e) {
    const group = e.raw.type===2?'unique':'divine';
    push(e.task,group,[e.name,'effects/'+group+'/'+e.raw.tid,'register'+e.task,
      'UID 17、10星只装配 '+e.skills.at(-1)+'，卸下后0档。'+data.decisions[e.task]]);
  }
  for (const id of ['A12','B01']) equip(data.equipment.find(e=>e.task===id));
  push('REF-01','integration',integration[0]);
  for (const e of data.equipment) if (!['A12','B01'].includes(e.task)) equip(e);
  integration.slice(1).forEach((r,i)=>push('INT-0'+(i+1),'integration',r));
  push('REG-01','regression',['组合与回归','battle-engine','simulateBattle','192种跨类、28种双神灵、32种镜像合计252组，串写0次']);
  push('REG-02','regression',['发布与真机','mission-fight-service','actionList','双库完整性ok，五端口正确，真机201/207与203动作差异0']);
  return tasks;
}
