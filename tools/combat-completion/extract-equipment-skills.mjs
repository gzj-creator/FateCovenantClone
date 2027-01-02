import fs from 'node:fs';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { relative, resolve } from 'node:path';
import { readGeneratedTables, readGeneratedDump } from '../../personal-server/config/hero-tables.mjs';
import { readHeroBondTables } from '../../personal-server/config/hero-bond-tables.mjs';
import { readGameTables } from '../../personal-server/config/game-tables.mjs';
import { tableAsset, readJsonAsset } from '../../personal-server/assets.mjs';
import { parseLuaJit } from '../luajit-bytecode-parse.mjs';
import { readFightShard } from '../read-fight-shard.mjs';
import { extractAttributes } from './extract-attribute-register.mjs';
import { clean, effectRegister, possession } from './extract-effect-register.mjs';

const shardDir = process.env.FC_FIGHT_SHARDS ?? 'analysis/scratchpad/battle-interruption-20261130.local-only.data';
const languageFile = process.env.FATE_COVENANT_LANGUAGE_TEXT ??
  '.worktree/official-apk-diff-20261202/analysis/official-apk-diff-20261202/evidence.local-only.data/new/language/text_zh_cn.bin';
const evidence = [];
function read(file) {
  const bytes = fs.readFileSync(file);
  evidence.push({file:relative('.',file).replaceAll('\\','/'),sha256:createHash('sha256').update(bytes).digest('hex')});
  return bytes;
}
function shard(name) {
  return parseLuaJit(read(shardDir+'/'+name));
}
function asset(name) {
  const url = tableAsset(name);
  const file = fileURLToPath(url);
  read(fs.existsSync(file)?file:file+'.gz');
  return url;
}
function group(rows) {
  return Object.fromEntries(Object.entries(rows).map(([key,values])=>[key,[...values.values()]]));
}
const number = n=>String(n).padStart(2,'0');

export function extract() {
  evidence.length = 0;
  const language = new Map();
  for (const line of read(languageFile).toString('utf8').replace(/^\uFEFF/,'').split(/\r?\n/)) {
    const i = line.indexOf('=');
    if (i>0) language.set(Number(line.slice(0,i)),line.slice(i+1));
  }
  const files = fs.readdirSync(shardDir).sort();
  const root = shard(files.find(n=>/(^|-)FightTable\.data\.lua\.bin$/.test(n)));
  const {AbilityBuffDes} = readGeneratedDump(root,['AbilityBuffDes']);
  const tables = {Ability:new Map(),AbilityDes:new Map(),Buff:new Map()};
  for (const file of files) {
    const match = file.match(/(?:^|-)FightTable\.(AbilityDes|Ability|Buff)\.(\d+)\.data\.lua\.bin$/);
    if (!match || (match[1]==='AbilityDes' && !match[2].startsWith('21'))) continue;
    const rows = tables[match[1]];
    for (const [id,row] of readFightShard(shard(file))) {
      if (rows.has(id)) throw Error('Duplicate '+file+' '+id);
      rows.set(id,{row,file});
    }
  }
  const {FantasyEquip,Skill,...growth} = readGeneratedTables(asset('FantasyEquipTable.data.json'),
    ['FantasyEquip','Skill','StarAdd','LevelUp','BlessAdd','BlessAttr']);
  const hero = readGeneratedTables(asset('HeroTable.data.lua.json'),['Hero','Ability']);
  const source = readGeneratedTables(asset('SourcePointTable.data.lua.json'),['SourcePoint','Slot','Quality','Elevate']);
  const power = readJsonAsset(asset('CombatPowerTable.rows.json.gz'));
  const bonds = Object.fromEntries(Object.entries(readHeroBondTables()).filter(([key])=>key.startsWith('Fetter')));
  asset('ItemTable.data.lua.json');
  const {Item} = readGameTables();
  const equipment = [], skills = [], featureIds = new Set(), sources = new Map();
  const catalog = [...FantasyEquip.values()].filter(e=>[2,3].includes(e.type)).sort((a,b)=>a.tid-b.tid);
  for (const [i,e] of catalog.entries()) {
    const divine = e.type===3;
    const task = divine?'B'+number(i-23):'A'+number(i+1);
    const name = language.get(e.title_name) || language.get(Item.get(e.tid)?.name) || task;
    const module = 'personal-server/game/effects/heroes/hero-'+e.hero+'.mjs';
    const handler = fs.existsSync(module)?read(module).toString('utf8'):'';
    const item = {task,name,raw:e,hero:hero.Hero.get(e.hero),heroSkills:hero.Ability.get(e.hero),
      handler:handler?module:null,exports:[...handler.matchAll(/export (?:const|function) (\w+)/g)].map(m=>m[1]),skills:[]};
    equipment.push(item);
    let previous;
    for (const [offset,skillConfigTid] of e.skill.entries()) {
      const star = e.star+offset;
      const id = task+'-'+number(star);
      const config = Skill.get(skillConfigTid);
      const [abilityId] = config.skill;
      const {row:raw,file} = tables.AbilityDes.get(abilityId);
      const ability = tables.Ability.get(abilityId);
      const features = raw.feature.map((fid,index)=>{
        featureIds.add(fid);
        return {index,fid,name:clean(language.get(AbilityBuffDes.get(fid).show_name))};
      });
      const resolveText = key=>clean(language.get(key)).replace(/\{(\d+)\}/g,(_,j)=>'【'+features[j].name+'】');
      const brief = resolveText(raw.text);
      const detail = raw.detail_text?resolveText(raw.detail_text):'';
      const attrOnly = !divine && [1,2,4,7,9].includes(star);
      const mechanic = attrOnly?previous.mechanic:detail||brief;
      const skill = {id,task,equipmentTid:e.tid,equipmentType:e.type,star,skillConfigTid,abilityId,
        name:language.get(raw.show_name),exclusiveHeroTid:e.hero,
        activation:{requiresEquipped:true,minimumStar:star,exclusiveRequired:!divine},
        config,ability:ability?.row,raw,source:{descriptionKey:raw.text,detailKey:raw.detail_text,featureIds:raw.feature},
        original:language.get(raw.text),originalDetail:language.get(raw.detail_text),features,
        brief,detail,mechanic,description:mechanic,
        featureIds:attrOnly?previous.featureIds:raw.feature,
        inherited:attrOnly?previous.inherited??previous.abilityId:null,
        possession:divine?possession(task,mechanic):null,
        evidence:[file,ability?.file,'FantasyEquipTable.Skill:'+skillConfigTid,'E2','L1'],
        implementationStatus:'PENDING',tests:Array.from({length:10},(_,k)=>id+'-T'+k)};
      item.skills.push(abilityId);
      skills.push(skill);
      previous = skill;
    }
  }
  const effects = effectRegister(root,language,featureIds,skills,[...tables.Buff.values()].map(b=>b.row));
  const related = {...group(growth),...group(source),...group(bonds),power};
  for (const [name,rows] of Object.entries({...related,Skill:[...Skill.values()]})) {
    if (!Array.isArray(rows)) continue;
    for (const row of rows) {
      for (const [attrId] of row.add_attr??row.attr??[]) {
        if (!sources.has(attrId)) sources.set(attrId,new Set());
        sources.get(attrId).add(name);
      }
    }
  }
  const {attributes,mappings,...additional} = extractAttributes(language,sources);
  for (const s of skills) {
    s.attributes = s.config.add_attr.map(([id,value])=>{
      const attr = attributes.find(a=>a.attrId===id);
      return {id,value,name:attr.name,normalized:value/attr.divisor};
    });
    if (s.equipmentType===2) {
      const [prefix,...clauses] = s.mechanic.split('；');
      if (!clauses.length || !prefix.includes('%')) throw Error('Unclassified static clause '+s.id);
      const stated = [...prefix.matchAll(/(\d+(?:\.\d+)?)%/g)].map(m=>Number(m[1])*100);
      const fixed = s.attributes.filter(a=>![6,43,45].includes(a.id));
      if (stated.join()!==fixed.map(a=>a.value).join()) {
        s.conflict = {prefix,selected:fixed.map(a=>[a.id,a.value]),reason:'E1 Skill.add_attr 优先于 E2 简述'};
      }
      s.description = clauses.join('；').trim();
    }
  }
  return {equipment,skills,effects,attributes,'attribute-mappings':mappings,evidence,related:{...related,...additional}};
}

if (process.argv[1] && resolve(process.argv[1])===fileURLToPath(import.meta.url)) {
  const data = extract();
  console.log(Object.fromEntries(Object.entries(data).map(([k,v])=>[k,Object.keys(v).length])));
}
