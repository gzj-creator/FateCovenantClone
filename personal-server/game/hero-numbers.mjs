import { createHash, createHmac, randomBytes } from 'node:crypto';
import { sqliteTransaction } from '../storage/sqlite-transaction.mjs';
import { assembleHeroAttributes } from './attribute-service.mjs';
import { editableHeroSkillMultiplier, loadSkillDatabase, skillToEffects } from './effects/skill-integration.mjs';
import { GameError } from './hero-progression.mjs';
import { isRetiredHero } from '../config/retired-heroes.mjs';
import { buildHeroSkillLoadout } from './hero-skill-loadout.mjs';

const attributeLabels = {
  hp: '基础生命', attack: '基础攻击', physical_def: '基础物防', magic_def: '基础魔防',
  hp_grow: '生命成长', attack_grow: '攻击成长', physical_def_grow: '物防成长', magic_def_grow: '魔防成长'
};
const skillTypes = { 'ability-level:normal': '普攻', 'ability-level:active': '终结技', 'hero-tianji': '天极技' };
const MAX_ATTRIBUTE = 0x7fffffff;
const MIN_MULTIPLIER = 0.0001;
const MAX_MULTIPLIER = 100;
const HISTORY_PAGE_SIZE = 20;
const bad = message => { throw new GameError(1, message); };
const attrKey = (heroId, quality, field) => `attribute:${heroId}:${quality}:${field}`;
const skillKey = (heroId, skillId, effectIndex) => `skill:${heroId}:${skillId}:${effectIndex}`;

function validValue(cell, value) {
  return typeof value === 'number' && value >= cell.min && value <= cell.max
    && (cell.kind === 'skill' || Number.isSafeInteger(value));
}

function publicCell(cell, value) {
  const { key, source, ...fields } = cell;
  return { ...fields, value };
}

function requestHash({ version, rollbackVersion = null, changes }) {
  return createHash('sha256').update(JSON.stringify({ version, rollbackVersion, changes })).digest('hex');
}

export function createHeroNumbers({ store, serverId, heroTables, baseAttributeTables, audit, now = Date.now, onPublished }) {
  const previewKey = randomBytes(32);
  const heroes = new Map();
  for (const id of baseAttributeTables.BaseAttrNew.keys()) {
    const tid = Math.floor(id / 100);
    const hero = heroTables.Hero.get(tid);
    if (!hero || isRetiredHero(tid)) continue;
    if (!heroes.has(tid)) heroes.set(tid, { id: tid, defaultQuality: hero.quality, maxStar: hero.max_star, qualities: [] });
    heroes.get(tid).qualities.push(id % 100);
  }

  let catalog;
  function heroCatalog() {
    if (!catalog) {
      const database = loadSkillDatabase();
      catalog = { database, names: new Map(database?.heroes?.map(hero => [Number(hero.id), hero.name])) };
    }
    return catalog;
  }

  const heroName = id => heroCatalog().names.get(id) ?? `英雄 ${id}`;
  const skillCellsByHero = new Map();
  function skillCells(hero) {
    if (skillCellsByHero.has(hero.id)) return skillCellsByHero.get(hero.id);
    const { database } = heroCatalog();
    const skills = new Map();
    if (database) {
      for (const quality of hero.qualities) {
        for (let star = 0; star <= hero.maxStar; star++) {
          if (!heroTables.AbilityLevel.has(quality * 100 + star)) continue;
          const loadout = buildHeroSkillLoadout({ hero: { tid: hero.id, quality, star }, heroTables, skillDatabase: database });
          for (const skill of loadout.skills) {
            if (Object.hasOwn(skillTypes, skill.skillSource)) skills.set(Number(skill.id), skill);
          }
        }
      }
    }
    const cells = new Map();
    for (const [skillId, skill] of skills) {
      const definitions = skillToEffects(skill, database);
      const source = createHash('sha256').update(JSON.stringify([skill.skillSource, definitions])).digest('hex');
      definitions.forEach((definition, effectIndex) => {
        const effectType = editableHeroSkillMultiplier(skill, definition?.effect);
        if (!effectType) return;
        const key = skillKey(hero.id, skillId, effectIndex);
        cells.set(key, {
          key, source, kind: 'skill', heroId: hero.id, skillId, skillName: skill.name, effectIndex,
          skillType: skillTypes[skill.skillSource], base: definition.effect.multiplier,
          min: MIN_MULTIPLIER, max: MAX_MULTIPLIER, label: effectType === 'heal' ? '治疗倍率' : '伤害倍率'
        });
      });
    }
    skillCellsByHero.set(hero.id, cells);
    return cells;
  }

  function findCell(change) {
    const hero = heroes.get(change?.heroId);
    if (!hero) return null;
    if (change.kind === 'skill') {
      if (!Number.isSafeInteger(change.skillId) || !Number.isSafeInteger(change.effectIndex)) return null;
      return skillCells(hero).get(skillKey(hero.id, change.skillId, change.effectIndex));
    }
    if (change.kind !== 'attribute' || !hero.qualities.includes(change.quality)
      || typeof change.field !== 'string' || !Object.hasOwn(attributeLabels, change.field)) return null;
    const { quality, field } = change;
    const base = baseAttributeTables.BaseAttrNew.get(hero.id * 100 + quality)[field];
    const min = field === 'hp' || field === 'attack' ? 1 : 0;
    return {
      key: attrKey(hero.id, quality, field), source: String(base), kind: 'attribute', heroId: hero.id,
      quality, field, base, min, max: MAX_ATTRIBUTE, label: attributeLabels[field]
    };
  }

  function makeSnapshot(version, patches, ignored = 0) {
    let baseRows;
    const heroSkillMultipliers = new Map();
    for (const { kind, heroId, quality, field, skillId, effectIndex, value } of patches.values()) {
      if (kind === 'attribute') {
        baseRows ??= new Map(baseAttributeTables.BaseAttrNew);
        const rowId = heroId * 100 + quality;
        baseRows.set(rowId, { ...baseRows.get(rowId), [field]: value });
      } else {
        if (!heroSkillMultipliers.has(heroId)) heroSkillMultipliers.set(heroId, new Map());
        const skills = heroSkillMultipliers.get(heroId);
        if (!skills.has(skillId)) skills.set(skillId, new Map());
        skills.get(skillId).set(effectIndex, value);
      }
    }
    return {
      version, patches, ignored, heroSkillMultipliers,
      attributeTables: baseRows ? { ...baseAttributeTables, BaseAttrNew: baseRows } : baseAttributeTables
    };
  }

  function readSnapshot(row) {
    if (!row) return makeSnapshot(0, new Map());
    const patches = new Map();
    let ignored = 0;
    for (const patch of JSON.parse(row.patches_json)) {
      const cell = findCell(patch);
      if (!cell || cell.source !== patch.source || !validValue(cell, patch.value)) {
        ignored++;
        continue;
      }
      patches.set(cell.key, patch);
    }
    return makeSnapshot(row.version, patches, ignored);
  }

  const latestRow = db => db.prepare(`SELECT version, patches_json FROM hero_number_versions
    WHERE server_id=? ORDER BY version DESC LIMIT 1`).get(serverId);
  let active = store.inspect(db => {
    db.exec(`CREATE TABLE IF NOT EXISTS hero_number_versions (
      server_id INTEGER NOT NULL,
      version INTEGER NOT NULL,
      rollback_version INTEGER,
      preview_token TEXT NOT NULL,
      request_hash TEXT NOT NULL,
      reason TEXT NOT NULL,
      published_at TEXT NOT NULL,
      changed_count INTEGER NOT NULL,
      patches_json TEXT NOT NULL,
      PRIMARY KEY(server_id, version),
      UNIQUE(server_id, preview_token)
    )`);
    return readSnapshot(latestRow(db));
  });

  // Long-lived readers use the current base rows. Each battle takes a snapshot
  // at start, and the attribute row index is keyed by the selected map.
  const attributeTables = {
    ...baseAttributeTables,
    get BaseAttrNew() { return active.attributeTables.BaseAttrNew; }
  };

  function list() {
    return {
      serverId, version: active.version, ignored: active.ignored,
      heroes: [...heroes.values()].map(hero => ({ id: hero.id, name: heroName(hero.id) }))
        .sort((left, right) => left.id - right.id)
    };
  }

  function detail(heroId) {
    const hero = heroes.get(Number(heroId));
    if (!hero) bad('找不到可编辑的英雄');
    const view = cell => publicCell(cell, active.patches.get(cell.key)?.value ?? cell.base);
    return {
      id: hero.id, name: heroName(hero.id), defaultQuality: hero.defaultQuality, version: active.version,
      attributes: hero.qualities.slice().sort((left, right) => left - right).map(quality => ({
        quality,
        fields: Object.keys(attributeLabels).map(field => view(findCell({ kind: 'attribute', heroId: hero.id, quality, field })))
      })),
      skills: [...skillCells(hero).values()].map(view).sort((left, right) => left.skillId - right.skillId || left.effectIndex - right.effectIndex)
    };
  }

  function history(before = null) {
    const cursor = before === null ? null : Number(before);
    if (cursor !== null && (!Number.isSafeInteger(cursor) || cursor < 1)) bad('无效的版本翻页位置');
    const rows = store.inspect(db => db.prepare(`SELECT version, rollback_version AS rollbackVersion, reason,
      published_at AS publishedAt, changed_count AS changedCount FROM hero_number_versions
      WHERE server_id=? AND (? IS NULL OR version<?) ORDER BY version DESC LIMIT ?`)
      .all(serverId, cursor, cursor, HISTORY_PAGE_SIZE + 1));
    const versions = rows.slice(0, HISTORY_PAGE_SIZE);
    return { version: active.version, versions, next: rows.length > versions.length ? versions.at(-1).version : null };
  }

  function assertRealm(input) {
    if (input.serverId !== serverId) bad('请选择当前管理端对应的区服');
  }

  function getPlan(input, db) {
    if (input.version !== active.version) bad('生效版本已变化，请刷新并重新预览');
    const rollbackVersion = input.rollbackVersion ?? null;
    let patches;
    let skipped = 0;
    if (rollbackVersion !== null) {
      if (!Number.isSafeInteger(rollbackVersion) || rollbackVersion < 0 || rollbackVersion >= active.version || input.changes !== undefined) {
        bad('请选择可回滚的历史版本');
      }
      const row = rollbackVersion === 0 ? null : db.prepare(`SELECT version, patches_json FROM hero_number_versions
        WHERE server_id=? AND version=?`).get(serverId, rollbackVersion);
      if (!row && rollbackVersion !== 0) bad('找不到历史版本');
      const restored = readSnapshot(row);
      patches = restored.patches;
      skipped = restored.ignored;
    } else {
      if (!Array.isArray(input.changes) || !input.changes.length || input.changes.length > 100) bad('每次可提交 1 至 100 项修改');
      patches = new Map(active.patches);
      const seen = new Set();
      for (const change of input.changes) {
        const cell = findCell(change);
        if (!cell || seen.has(cell.key)) bad('数值字段不存在或重复');
        if (!validValue(cell, change.value)) bad(`${cell.label}需在 ${cell.min} 至 ${cell.max} 之间${cell.kind === 'attribute' ? '，并填写整数' : ''}`);
        seen.add(cell.key);
        if (change.value === cell.base) patches.delete(cell.key);
        else {
          const { kind, heroId, quality, field, skillId, effectIndex, source } = cell;
          patches.set(cell.key, { kind, heroId, quality, field, skillId, effectIndex, source, value: change.value });
        }
      }
    }
    const changes = [];
    for (const key of [...new Set([...active.patches.keys(), ...patches.keys()])].sort()) {
      const before = active.patches.get(key), after = patches.get(key);
      if (before?.value === after?.value) continue;
      const cell = findCell(after ?? before);
      changes.push({ ...publicCell(cell, after?.value ?? cell.base), heroName: heroName(cell.heroId), before: before?.value ?? cell.base });
    }
    if (!changes.length && !(rollbackVersion !== null && active.ignored)) bad('没有需要发布的数值变化');
    const next = makeSnapshot(active.version + 1, patches);
    const signature = requestHash(input);
    const previewToken = createHmac('sha256', previewKey)
      .update(JSON.stringify([serverId, signature, changes, skipped])).digest('hex');
    return { next, changes, rollbackVersion, skipped, previewToken, signature };
  }

  function preview(input) {
    assertRealm(input);
    const { next, changes, rollbackVersion, skipped, previewToken } = store.inspect(db => getPlan(input, db));
    const samples = [];
    const seen = new Set();
    for (const change of changes) {
      if (change.kind !== 'attribute') continue;
      const { heroId, heroName, quality } = change;
      const key = `${heroId}:${quality}`;
      if (seen.has(key)) continue;
      seen.add(key);
      for (const level of [1, 100]) {
        const values = attributeTables => {
          const { stats, power } = assembleHeroAttributes({ hero: { tid: heroId, quality, level }, heroTables, attributeTables });
          const { hp, attack, physicalDefense, magicDefense } = stats;
          return { hp, attack, physicalDefense, magicDefense, power };
        };
        samples.push({ heroId, heroName, quality, level, before: values(active.attributeTables), after: values(next.attributeTables) });
      }
    }
    return { serverId, version: active.version, nextVersion: next.version, rollbackVersion, changes, samples, skipped, previewToken };
  }

  function publish(input) {
    assertRealm(input);
    const reason = typeof input.reason === 'string' ? input.reason.trim() : '';
    if (!reason || reason.length > 200) bad('请填写发布原因，最多 200 字');
    if (typeof input.previewToken !== 'string' || !/^[0-9a-f]{64}$/.test(input.previewToken)) bad('请先预览本次修改');
    const result = store.inspect(db => sqliteTransaction(db, () => {
      const previous = db.prepare(`SELECT version, reason, request_hash FROM hero_number_versions WHERE server_id=? AND preview_token=?`)
        .get(serverId, input.previewToken);
      if (previous) {
        if (previous.reason !== reason || previous.request_hash !== requestHash(input)) bad('该预览已用于发布，请刷新版本记录');
        return { version: previous.version };
      }
      if ((latestRow(db)?.version ?? 0) !== active.version) bad('生效版本已变化，请刷新并重新预览');
      const { next, changes, rollbackVersion, skipped, previewToken, signature } = getPlan(input, db);
      if (previewToken !== input.previewToken) bad('修改内容或预览已变化，请重新预览');
      db.prepare(`INSERT INTO hero_number_versions
        (server_id, version, rollback_version, preview_token, request_hash, reason, published_at, changed_count, patches_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(serverId, next.version, rollbackVersion, previewToken, signature, reason,
        new Date(now()).toISOString(), changes.length, JSON.stringify([...next.patches.values()]));
      audit('admin', rollbackVersion === null ? 'hero_numbers.publish' : 'hero_numbers.rollback',
        `${serverId} 服 · 版本 ${next.version}`, { version: active.version }, { version: next.version, rollbackVersion, changes, skipped }, reason);
      return { version: next.version, next };
    }));
    if (result.next) {
      active = result.next;
      onPublished?.();
    }
    return { version: result.version, activeVersion: active.version };
  }

  function combatSnapshot() {
    const { version, attributeTables, heroSkillMultipliers } = active;
    return { version, attributeTables, heroSkillMultipliers };
  }

  return { attributeTables, combatSnapshot, list, detail, history, preview, publish };
}
