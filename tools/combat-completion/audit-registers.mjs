import fs from 'node:fs';
import { createHash } from 'node:crypto';
import path from 'node:path';
import { isDeepStrictEqual as equal } from 'node:util';
import { readAttributeTables } from '../../personal-server/config/attribute-tables.mjs';
import { readGeneratedTables } from '../../personal-server/config/hero-tables.mjs';
import { tableAsset } from '../../personal-server/assets.mjs';
import { auditAttributes } from './audit-data.mjs';
import { atoms, decisions, conflicts } from './rules.mjs';
import { matrix, makeTasks } from './matrix.mjs';

const root = 'docs/plans/combat-completion/';
const read = name=>fs.readFileSync(root+name,'utf8').replaceAll('\r\n','\n');
const stages = ['PENDING','IN_PROGRESS','IMPLEMENTED','UNIT_VERIFIED','INTEGRATION_VERIFIED','DEPLOYED','APK_VERIFIED'];
export function registers() {
  const names = ['skills','equipment','effects','attributes','attribute-mappings','triggers','tasks','acceptance','decisions','evidence','related'];
  return Object.fromEntries(names.map(n=>[n,JSON.parse(read('10-registers/'+n+'.json'))]));
}

export function audit(d, runtime = false) {
  const errors = [];
  function check(ok,message) {
    if (!ok) errors.push(message);
  }
  const {FantasyEquip,Skill} = readGeneratedTables(tableAsset('FantasyEquipTable.data.json'),['FantasyEquip','Skill']);
  const {AttrType} = readAttributeTables();
  const normalize = value=>JSON.parse(JSON.stringify(value));
  const attributes = new Map(d.attributes.map(a=>[a.attrId,a]));
  const paths = (id,prefix=[])=>{
    const targets = AttrType.get(id).exchange;
    return targets.length?targets.flatMap(t=>paths(t,[...prefix,id])):[[...prefix,id]];
  };
  check(attributes.size===284 && d.attributes.length===284,'Attribute count');
  const mapping = new Map();
  const attrDoc = read('01-attributes/01-attribute-register.md');
  for (const [id,raw] of AttrType) {
    const a = attributes.get(id);
    check(a && equal(a.raw,normalize(raw)) && equal(a.paths,paths(id)) && a.fightAttrId===raw.fight_attr
      && a.formula && a.tests.length===10 && a.sources.length,'Attribute '+id);
    if (a) check(attrDoc.includes([id,a.name,a.fightAttrId,a.valueType,a.showFactor,a.effectRange,
      a.paths.map(p=>p.join('→')).join('、'),a.formula,a.counterAttribute??'—',a.powerContribution].join('|')),'Attribute doc '+id);
    if (raw.fight_attr) {
      if (!mapping.has(raw.fight_attr)) mapping.set(raw.fight_attr,[]);
      mapping.get(raw.fight_attr).push(id);
    }
  }
  check(equal(d['attribute-mappings'],[...mapping].map(([fightAttrId,attrIds])=>({fightAttrId,attrIds}))),'Attribute mappings');
  errors.push(...auditAttributes(new Map(d.attributes.map(a=>[a.attrId,a.raw]))).errors);
  const effects = new Map(d.effects.map(e=>[e.effectId,e]));
  const skills = new Map(d.skills.map(s=>[s.abilityId,s]));
  const tests = new Map(d.acceptance.map(t=>[t.id,t]));
  const progress = read('PROGRESS.md');
  const tasks = new Map(d.tasks.map(t=>[t.id,t]));
  const expectedTasks = makeTasks(d);
  check(tasks.size===53 && d.tasks.length===53,'Task count');
  for (const [i,t] of d.tasks.entries()) {
    const expected = expectedTasks[i];
    const level = stages.indexOf(t.status);
    check(expected?.id===t.id && equal(t.dependencies,expected?.dependencies),'Task dependency '+t.id);
    check(level>=0||t.status==='BLOCKED','Task status '+t.id);
    const card = '09-tasks/'+t.group+'/'+t.id+'.md';
    check(progress.includes('('+card+')|'+t.status+'|'+(t.verification.join('、')||'待执行')+'|'),'Progress '+t.id);
    if (level>0) check(t.dependencies.every(id=>stages.indexOf(tasks.get(id)?.status)>=3),'Predecessor '+t.id);
    if (level!==0) check(t.verification.length && t.verification.every(file=>fs.existsSync(file)
      && fs.statSync(file).isFile() && fs.statSync(file).size>0),'Missing evidence '+t.id);
    if (level>=3) {
      check(fs.existsSync('personal-server/'+t.test),'Test missing '+t.id);
      check(t.verification.some(f=>fs.existsSync(f) && fs.statSync(f).isFile()
        && /(?:fail[= ]0\b|# fail 0\b)/.test(fs.readFileSync(f,'utf8'))),'No passing log '+t.id);
    }
  }
  check(equal(d.decisions,{...decisions,conflicts}),'Decisions drift');
  check(effects.size===58 && d.effects.length===58,'Effect count');
  check(skills.size===312 && d.skills.length===312,'Skill count');
  check(new Set(d.equipment.map(e=>e.raw.tid)).size===32 && d.equipment.length===32,'Equipment count');
  const seen = new Set();
  for (const e of d.equipment) {
    const raw = FantasyEquip.get(e.raw.tid);
    check(equal(e.raw,normalize(raw)) && [2,3].includes(raw.type),'Equipment '+e.task);
    const doc = read((raw.type===2?'04-unique/':'05-divine/')+e.task+'-'+raw.tid+'.md');
    check(doc.includes(decisions[e.task]),'Missing decision '+e.task);
    for (const [index,id] of raw.skill.entries()) {
      const cfg = Skill.get(id);
      const s = skills.get(cfg.skill[0]);
      check(e.skills[index]===cfg.skill[0] && s?.star===raw.star+index && s?.equipmentTid===raw.tid
        && s?.skillConfigTid===id && equal(s?.config,normalize(cfg)),'Tier '+id);
      if (!s) continue;
      seen.add(s.abilityId);
      check(s.task===e.task && s.ability?.tid===s.abilityId && s.raw?.tid===s.abilityId && s.evidence.length>=3 && s.evidence.every(Boolean)
        && s.description && !/\{\d+\}|%[sd]|undefined/.test(s.description+s.brief) && (raw.type===2||s.detail&&s.possession?.duration)
        && s.featureIds.every(fid=>effects.has(fid)) && s.effects.length && s.tests.length===10,'Skill '+s.id);
      check(doc.includes(s.description) && doc.includes('星 · '+s.abilityId+' · 配置 '+id),'Document '+s.id);
      if (s.featureIds.every(fid=>effects.has(fid))) check(equal(s.effects,atoms(s,d.effects)),'Atom mismatch '+s.id);
      for (const atom of s.effects) {
        check(doc.includes(atom.id+' · '+atom.phase+' · '+atom.rule) && atom.tests.every(id=>tests.has(id)),'Untested atom '+atom.id);
      }
    }
  }
  check(seen.size===312,'Missing tiers');
  for (const e of d.effects) {
    const users = d.skills.filter(s=>s.featureIds.includes(e.effectId)).map(s=>s.abilityId);
    check(e.rule && !/\{\d+\}/.test(e.rule) && e.maxLayers>0 && e.duration && users.length && equal(users,e.skills)
      && e.tests.every(id=>tests.has(id)) && read('06-effects/definitions/'+e.effectId+'.md').includes(e.rule),'Effect '+e.effectId);
  }
  const triggers = d.skills.flatMap(s=>s.effects.map(a=>({abilityId:s.abilityId,atom:a.id,phase:a.phase})));
  check(equal(d.triggers,triggers),'Trigger table');
  check(tests.size===d.acceptance.length && d.acceptance.every(t=>tasks.has(t.task)&&t.input&&t.expected),'Acceptance IDs');
  if (attributes.size===284 && seen.size===312) check(equal(matrix(d),d.acceptance),'Acceptance mismatch');
  check(d.evidence.length>0 && d.evidence.every(e=>e.file && /^[a-f0-9]{64}$/.test(e.sha256)),'Input evidence');
  if (process.argv.includes('--sources')) {
    for (const e of d.evidence) {
      const file = e.file.endsWith('text_zh_cn.bin') ? process.env.FATE_COVENANT_LANGUAGE_TEXT ?? e.file :
        e.file.includes('FightTable.') && process.env.FC_FIGHT_SHARDS ? path.join(process.env.FC_FIGHT_SHARDS,path.basename(e.file)) : e.file;
      check(fs.existsSync(file) && createHash('sha256').update(fs.readFileSync(file)).digest('hex')===e.sha256,'Source drift '+file);
    }
  }
  for (const f of fs.readdirSync(root,{recursive:true}).filter(f=>f.endsWith('.md'))) {
    const doc = read(f);
    check(!/\?{3}|�/.test(doc),'Encoding '+f);
    for (const [,url] of doc.matchAll(/\]\(([^)]+)\)/g)) {
      if (!/^https?:/.test(url)) check(fs.existsSync(path.resolve(root,path.dirname(f),url.split('#')[0])),'Link '+f+' '+url);
    }
  }
  const traceFile = process.env.FC_COMBAT_TRACE;
  const trace = traceFile?JSON.parse(fs.readFileSync(traceFile,'utf8')):[];
  const observed = new Map(trace.map(event=>[event.testId,event]));
  for (const s of d.skills) {
    if (!runtime && stages.indexOf(tasks.get(s.task)?.status)<3) continue;
    const t = tasks.get(s.task);
    const file = 'personal-server/'+t.file;
    const code = fs.existsSync(file)?fs.readFileSync(file,'utf8'):'';
    const stub = new RegExp(t.fn+'\\s*\\([^)]*\\)\\s*\\{\\s*(?:return\\s*(?:null|undefined|\\[\\]|\\{\\})?;?)?\\s*\\}');
    check(code.includes(t.fn) && !stub.test(code),'Missing handler '+s.id);
    for (const atom of s.effects) {
      check(atom.tests.every(id=>{
        const event = observed.get(id);
        return event?.abilityId===s.abilityId && event.actionId>0 && event.phase===atom.phase &&
          event.sourceUid>0 && equal(event.actual,tests.get(id)?.expected);
      }),'Missing battle trace '+atom.id);
    }
  }
  return errors;
}

export function report(runtime = process.argv.includes('--runtime')) {
  const data = registers();
  const errors = audit(data,runtime);
  const counts = Object.fromEntries(Object.entries(data).filter(([,v])=>Array.isArray(v)).map(([k,v])=>[k,v.length]));
  const next = data.tasks.find(t=>['IN_PROGRESS','PENDING','IMPLEMENTED'].includes(t.status)
    && t.dependencies.every(id=>stages.indexOf(data.tasks.find(d=>d.id===id)?.status)>=3));
  console.log(JSON.stringify({runtime,counts,next:next?.id,errorCount:errors.length,errors:errors.slice(0,12)},null,2));
  process.exitCode = Number(errors.length>0);
}
