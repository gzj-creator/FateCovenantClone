import { readAttributeTables } from '../../personal-server/config/attribute-tables.mjs';
import { calcAttrPower, calcAttrValues } from '../../personal-server/game/attribute-service.mjs';

const ranges = ['按属性来源', '持有者', '全队冒险者', '后排', '前排', '攻击', '冲锋', '辅助', '防御', '极夜', '古域', '元素', '圣堂'];
const pairs = [[9,10],[11,15],[12,16],[13,23],[17,18],[19,20],[28,29],[30,31],
  [39,35],[40,36],[41,37],[42,38],[48,49],[50,51],[52,53],[54,55],[34,56],[57,58],
  [59,60],[61,62],[65,67],[66,68],[74,75],[79,80],[81,82],[84,85],[93,94],[95,96],
  [170,169],[172,173],[174,175],[176,177],[178,179],[182,183],[186,187],[189,188],[701,702],[703,704]];
const formulas = {
  1:'生命',2:'攻击',24:'物防',25:'魔防',76:'物防、魔防',47:'初始能量 clamp(v,0,1000)',
  5:'floor(生命×(1+v))',6:'floor(攻击×(1+v))',26:'floor(物防×(1+v))',27:'floor(魔防×(1+v))',
  9:'格挡概率 clamp(D,0,1)，成功减半',11:'暴击概率 clamp(base+D,0,1)',12:'暴击倍率 max(1,base+D)',
  17:'命中概率 clamp(base+D,0,1)',19:'暴伤倍率 max(1,1+D)',21:'治疗×max(0,1+v)',22:'受疗×max(0,1+v)',
  32:'团长暴击倍率+v',33:'floor(实扣生命×max(0,v)) 回血',34:'floor(实扣生命×max(0,D)) 反弹',
  48:'命中终值 clamp(p+D,0,1)',50:'暴击终值 clamp(p+D,0,1)',52:'暴击倍率 max(1,base+D)',
  57:'防御×(1-clamp(D,0,1))',63:'回能×max(0,1+v)',171:'护盾×max(0,1+v)',
  172:'clamp(1+D,0.2,3)',186:'clamp(1+D,0.2,3)',189:'1+0.5×D/(abs(D)+10000)',
  701:'1+0.4×D/(abs(D)+8000)',703:'命中+0.3×D/(abs(D)+8000)，解除保护见 etchingClarity'
};
function describe(id, name) {
  if (id >= 136 && id <= 163) return '同源威压，目标基数×(1-0.2×max(D,0)/(max(D,0)+20000))';
  if ([14,89,90,98,100].includes(id)) return '展示专用，calcAttrPower 后隔离战斗通道';
  if ([59,61,170,174,176,30,81,95].includes(id)) return name+'概率 clamp(p+D,0,1)';
  if ([83,97,180,181,184,185].includes(id)) return name+'×max(0,1+v)';
  if ([84,85].includes(id)) return '竞技伤害×clamp(1+D/10000,0.1,5)';
  if (!name) return '保留原值，独立专用槽，常规伤害增量 0';
  return formulas[id] ?? '限定对应伤害×clamp(1+D,0.1,5)';
}

export function extractAttributes(language, sources) {
  const { AttrType, BattleAttr, AttrTransform, AttrPlayWeaken } = readAttributeTables();
  function paths(id, prefix = []) {
    if (prefix.includes(id)) throw Error('Cycle '+id);
    const row = AttrType.get(id);
    const path = [...prefix, id];
    return row.exchange.length ? row.exchange.flatMap(next => paths(next,path)) : [path];
  }
  const attributes = [];
  const mappings = new Map();
  for (const [attrId, raw] of AttrType) {
    const name = language.get(raw.des) || (attrId === 47 ? '初始能量' : '');
    const pair = pairs.find(p => p.includes(attrId));
    const targets = paths(attrId);
    const divisor = raw.value_type ? 10000 : 1;
    const base = {1:10000,2:10000,24:10000,25:10000};
    const sample = {...base};
    for (const p of targets) sample[p.at(-1)] = (sample[p.at(-1)] ?? 0) + 100;
    const powerContribution = calcAttrPower(calcAttrValues(sample)) - calcAttrPower(calcAttrValues(base));
    const formula = raw.exchange.length ? '按路径逐个写入终点，沿用终点公式' : describe(pair?.[0] ?? attrId,name);
    const effectRange = ranges[raw.effect_rang];
    const classification = raw.exchange.length ? '转换' : formula.startsWith('展示') ? '展示' :
      raw.effect_rang > 1 ? '条件' : raw.fight_attr ? '战斗' : '专用';
    const system = name.match(/团长|魔灵|精灵|圣器|普攻|终结技|治疗|受疗|反伤|护盾|阵营|控制|异常|减能|竞技/)?.[0];
    attributes.push({
      attrId, fightAttrId:raw.fight_attr, name:name || '未命名专用属性 '+attrId, raw, classification,
      valueType:raw.value_type, showFactor:raw.show_factor, divisor, exchange:raw.exchange, paths:targets,
      effectRange, sources:[...new Set(sources.get(attrId) ?? ['角色属性输入'])],
      stacking:'同来源同槽同目标一次，异源相加', formula, min:-2147483648, max:2147483647,
      rounding:'汇总后按终点取整', applicableModes:[84,85,86,87].includes(attrId)?['竞技']:['PVE','PVP'],
      affectedActions:system ?? (classification === '展示' ? '面板' : '按终点公式'),
      counterAttribute:pair?.find(i=>i!==attrId) ?? (name.includes('威压') ? attrId : null),
      powerContribution, implementation:'面板参照 calcAttrValues/calcAttrPower，战斗待逐项实测',
      evidence:['HeroTable.AttrType:'+attrId,'L2'], task:raw.exchange.length?'CORE-03':'CORE-02',
      tests:Array.from({length:10},(_,i)=>'ATTR-'+attrId+'-'+i)
    });
    if (raw.fight_attr) {
      if (!mappings.has(raw.fight_attr)) mappings.set(raw.fight_attr,[]);
      mappings.get(raw.fight_attr).push(attrId);
    }
  }
  return {attributes, mappings:[...mappings].map(([fightAttrId,attrIds])=>({fightAttrId,attrIds})),
    BattleAttr:[...BattleAttr.values()], AttrTransform:[...AttrTransform.values()], AttrPlayWeaken:[...AttrPlayWeaken.values()]};
}
