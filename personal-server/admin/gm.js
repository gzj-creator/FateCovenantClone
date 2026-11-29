import { createPendingRequest } from './pending-request.js';
import { money } from './numeric-format.js';

const $ = id => document.getElementById(id);
const DAY = 86400;
const OFFSET = 8 * 3600;
const awardNames = { 101500: '钻石', 201500: '金币', 401500: '龙晶', 701500: '代金券' };
const scopes = { single: '单人', batch: '批量', realm: '全服' };
const stageNames = { scheduled: '待开始', running: '进行中', paused: '已暂停', closed: '已结束' };
const stageActions = { pause: '暂停', resume: '恢复', close_early: '提前结束' };
const actionNames = {
  'player.ban': '封禁玩家', 'player.unban': '解除封禁', 'player.kick': '踢下线', 'mail.send': '发放邮件',
  'schedule.create': '新建排期', 'schedule.update': '编辑排期', 'schedule.cancel': '停止排期',
  'activity.stage': '切换活动阶段', 'activity.pause': '暂停活动', 'activity.resume': '恢复活动',
  'activity.close_early': '提前结束活动', 'activity.force_open': '强制开放活动',
  'activity.shift': '平移活动', 'activity.extend': '延长活动', 'activity.condition': '追加活动条件',
  'activity.override.revoke': '撤销活动覆盖', 'fun_open.force_open': '强制开放功能',
  'fun_open.force_close': '关闭功能', 'fun_open.revoke': '撤销功能覆盖',
  'hero_numbers.publish': '发布英雄数值', 'hero_numbers.rollback': '回滚英雄数值'
};
const localInput = value => new Date((value + OFFSET) * 1000).toISOString().slice(0, 16);
const localDate = value => localInput(value).slice(0, 10);
const now = () => Math.floor(Date.now() / 1000);
export const realmEpoch = value => value ? Date.parse(`${value}+08:00`) / 1000 : null;
export const realmTime = value => value ? localInput(Number(value)).replace('T', ' ') : '—';

function el(tag, value, className) {
  const node = document.createElement(tag);
  if (value != null) node.textContent = value;
  if (className) node.className = className;
  return node;
}

function button(label, action) {
  const node = el('button', label);
  node.type = 'button';
  node.addEventListener('click', action);
  return node;
}

function table(id, entries, columns, render) {
  const body = $(id);
  body.replaceChildren();
  if (!entries.length) {
    const empty = body.insertRow().insertCell();
    empty.colSpan = columns;
    empty.textContent = '暂无记录';
    return;
  }
  for (const entry of entries) {
    const row = body.insertRow();
    for (const value of render(entry)) {
      const cell = row.insertCell();
      if (value instanceof Node) cell.append(value);
      else cell.textContent = value ?? '—';
    }
  }
}

function awardText(awards) {
  return awards.map(award => `${awardNames[award.tid] ?? `#${award.tid}`} × ${Number(award.count).toLocaleString('zh-CN')}`).join('、') || '无附件';
}

function createHeroNumbersView({ api, message, bindForm, failed }) {
  const query = $('hero-numbers-query');
  const picker = $('hero-numbers-picker');
  const edit = $('hero-numbers-edit');
  const quality = $('hero-numbers-quality');
  const review = $('hero-numbers-review');
  const publish = $('hero-numbers-publish');
  let realm, heroes = [], selected, draft, activeVersion, nextHistory;
  let inputs = [], qualityPanels = [], historyPages = [null];
  let detailRequest = 0, reviewRequest = 0, historyRequest = 0;

  const versionText = version => version === 0 ? '原始数值' : `版本 ${version}`;
  const numberText = value => Number.isInteger(value) ? value.toLocaleString('zh-CN') : String(value);
  const valueChange = (before, after) => before === after ? numberText(before) : `${numberText(before)} → ${numberText(after)}`;

  function filterHeroes(id = picker.value) {
    const search = query.value.trim().toLowerCase();
    const matching = heroes.filter(hero => hero.name.toLowerCase().includes(search) || String(hero.id).includes(search));
    picker.replaceChildren(...matching.map(hero => new Option(`${hero.name} · ${hero.id}`, hero.id)));
    if (!matching.length) picker.add(new Option('找不到匹配的英雄', ''));
    if (matching.some(hero => String(hero.id) === String(id))) picker.value = id;
    picker.disabled = matching.length === 0;
    $('hero-numbers-search').querySelector('button').disabled = picker.disabled;
  }

  function clearReview() {
    reviewRequest++;
    draft = null;
    review.hidden = true;
    publish.reset();
  }

  function numericInput(cell, label) {
    const input = el('input');
    input.type = 'number';
    input.min = cell.min;
    input.max = cell.max;
    input.step = cell.kind === 'attribute' ? '1' : 'any';
    input.required = true;
    input.value = cell.value;
    input.setAttribute('aria-label', label);
    inputs.push({ cell, input });
    return input;
  }

  quality.addEventListener('change', () => {
    for (const panel of qualityPanels) panel.hidden = panel.dataset.quality !== quality.value;
  });
  edit.addEventListener('input', clearReview);
  query.addEventListener('input', () => filterHeroes());

  async function loadHero(id, selectedQuality) {
    const request = ++detailRequest;
    const hero = await api('/api/hero-numbers/hero?heroId=' + encodeURIComponent(id));
    if (request !== detailRequest) return;
    clearReview();
    selected = hero;
    inputs = [];
    $('hero-numbers-name').textContent = `${hero.name} · ${hero.id}`;
    quality.replaceChildren(...hero.attributes.map(group => new Option(`品质 ${group.quality}`, group.quality)));
    const targetQuality = selectedQuality ?? hero.defaultQuality;
    if (hero.attributes.some(group => group.quality === Number(targetQuality))) quality.value = targetQuality;
    qualityPanels = hero.attributes.map(group => {
      const panel = el('div', null, 'hero-number-fields');
      panel.dataset.quality = group.quality;
      panel.hidden = panel.dataset.quality !== quality.value;
      for (const cell of group.fields) {
        const label = el('label', cell.label);
        label.append(numericInput(cell, cell.label));
        if (cell.value !== cell.base) label.append(el('small', `原始值 ${numberText(cell.base)}`, 'muted'));
        panel.append(label);
      }
      return panel;
    });
    $('hero-numbers-attributes').replaceChildren(...qualityPanels);
    table('hero-numbers-skills', hero.skills, 5, cell => [
      `${cell.skillType} · ${cell.skillName}`, cell.skillId, `${cell.effectIndex + 1} · ${cell.label}`, numberText(cell.value),
      numericInput(cell, `${cell.skillName} ${cell.skillId} 效果 ${cell.effectIndex + 1} 倍率`)
    ]);
    edit.hidden = false;
  }

  async function preview(input) {
    clearReview();
    const request = reviewRequest;
    const result = await api('/api/hero-numbers/preview', { serverId: realm.id, ...input });
    if (request !== reviewRequest) return;
    draft = { input, result };
    const { rollbackVersion, nextVersion, changes, samples, skipped } = result;
    $('hero-numbers-review-title').textContent = rollbackVersion === null ? '发布预览' : '回滚预览';
    $('hero-numbers-confirm').textContent = rollbackVersion === null ? '发布到本服' : '确认回滚';
    const target = rollbackVersion === null ? '' : ` · 恢复${versionText(rollbackVersion)}`;
    $('hero-numbers-scope').textContent = `${realm.name} · ${realm.id} 服 · 发布为版本 ${nextVersion}${target}。生效后服务端属性查询和新战斗使用该版本，已开始的战斗照常结算。`;
    const notice = $('hero-numbers-rollback-notice');
    notice.hidden = !skipped;
    notice.textContent = skipped ? `历史版本中有 ${skipped} 项覆盖与当前基础配置不匹配。发布后这些字段沿用当前基础值。` : '';
    table('hero-numbers-changes', changes, 4, change => [
      change.heroName,
      change.kind === 'attribute' ? `品质 ${change.quality} · ${change.label}`
        : `${change.skillName}（${change.skillId}）· 效果 ${change.effectIndex + 1} ${change.label}`,
      numberText(change.before), numberText(change.value)
    ]);
    const stats = ['hp', 'attack', 'physicalDefense', 'magicDefense', 'power'];
    table('hero-numbers-sample-rows', samples, 8, sample => [
      sample.heroName, sample.quality, sample.level, ...stats.map(stat => valueChange(sample.before[stat], sample.after[stat]))
    ]);
    $('hero-numbers-samples').hidden = samples.length === 0;
    review.hidden = false;
    review.scrollIntoView({ block: 'nearest' });
    $('hero-numbers-reason').focus({ preventScroll: true });
  }

  function previewRollback(rollbackVersion) {
    preview({ version: activeVersion, rollbackVersion }).catch(failed);
  }

  async function loadHistory() {
    const request = ++historyRequest;
    const before = historyPages.at(-1);
    const result = await api('/api/hero-numbers/history' + (before ? '?before=' + before : ''));
    if (request !== historyRequest) return;
    activeVersion = result.version;
    nextHistory = result.next;
    $('hero-numbers-version').textContent = `当前生效 · ${versionText(activeVersion)}`;
    $('hero-numbers-baseline').hidden = activeVersion === 0;
    table('hero-numbers-history', result.versions, 5, entry => [
      versionText(entry.version), realmTime(Date.parse(entry.publishedAt) / 1000), entry.changedCount,
      entry.rollbackVersion === null ? entry.reason : `恢复${versionText(entry.rollbackVersion)} · ${entry.reason}`,
      entry.version === activeVersion ? '生效中' : button('预览回滚', () => previewRollback(entry.version))
    ]);
    $('hero-numbers-prev').hidden = historyPages.length === 1;
    $('hero-numbers-next').hidden = nextHistory == null;
  }

  async function load(targetRealm) {
    clearReview();
    historyPages = [null];
    const { serverId, heroes: list, ignored } = await api('/api/hero-numbers');
    realm = { id: serverId, name: targetRealm?.name ?? '当前区服' };
    heroes = list;
    filterHeroes(selected?.id);
    const notice = $('hero-numbers-notice');
    notice.hidden = !ignored;
    notice.textContent = ignored ? `有 ${ignored} 项历史覆盖与当前基础配置不匹配。相关字段显示当前基础值。` : '';
    await Promise.all([loadHistory(), selected ? loadHero(selected.id, quality.value) : null]);
  }

  bindForm('hero-numbers-search', async () => {
    if (!picker.disabled) await loadHero(picker.value);
  });
  bindForm('hero-numbers-edit', async () => {
    const changes = [];
    for (const { cell, input } of inputs) {
      const value = input.valueAsNumber;
      if (value === cell.value) continue;
      if (!input.checkValidity()) {
        if (cell.kind === 'attribute') {
          quality.value = cell.quality;
          quality.dispatchEvent(new Event('change'));
        }
        input.reportValidity();
        return;
      }
      const { kind, heroId, quality: tier, field, skillId, effectIndex } = cell;
      changes.push({ kind, heroId, quality: tier, field, skillId, effectIndex, value });
    }
    if (!changes.length) throw new Error('请先修改需要发布的数值');
    await preview({ version: selected.version, changes });
  });
  bindForm('hero-numbers-publish', async () => {
    if (!draft) return;
    const view = $('hero-numbers-view');
    view.inert = true;
    try {
      const { input, result } = draft;
      const published = await api('/api/hero-numbers/publish', {
        ...input, serverId: realm.id, previewToken: result.previewToken, reason: $('hero-numbers-reason').value.trim()
      });
      const status = published.version === published.activeVersion
        ? `版本 ${published.version} 已生效` : `版本 ${published.version} 已发布，当前生效为版本 ${published.activeVersion}`;
      try {
        await load(realm);
        message(status);
        view.scrollIntoView({ block: 'start' });
      } catch (error) {
        message(`${status}。刷新失败，${error.message}`, true);
      }
    } finally {
      view.inert = false;
    }
  });
  $('hero-numbers-cancel').onclick = clearReview;
  $('hero-numbers-baseline').onclick = () => previewRollback(0);
  $('hero-numbers-prev').onclick = () => {
    if (historyPages.length === 1) return;
    historyPages.pop();
    loadHistory().catch(failed);
  };
  $('hero-numbers-next').onclick = () => {
    if (nextHistory == null) return;
    historyPages.push(nextHistory);
    loadHistory().catch(failed);
  };
  return load;
}

export function createGmViews({ api, message, openTab, loadOps }) {
  const failed = error => message(error.message, true);
  function bindForm(id, action) {
    $(id).addEventListener('submit', async event => {
      event.preventDefault();
      const button = event.submitter ?? event.currentTarget.querySelector('[type=submit]');
      const form = event.currentTarget;
      if (form.inert) return;
      form.inert = true;
      try { await action(button); } catch (error) { failed(error); }
      finally { form.inert = false; }
    });
  }
  const loadHeroNumbers = createHeroNumbersView({ api, message, bindForm, failed });

  let playerQuery = '';
  let playerPages = [0];
  let nextPlayerPage = null;
  let playerListRequest = 0;
  let playerDetailRequest = 0;
  let selectedPlayer;

  async function loadPlayers() {
    const request = ++playerListRequest;
    const params = new URLSearchParams({ q: playerQuery, after: String(playerPages.at(-1)) });
    const data = await api(`/api/players?${params}`);
    if (request !== playerListRequest) return;
    nextPlayerPage = data.next;
    table('players-list', data.players, 7, player => [
      player.role_id, player.nickname, player.account_id, player.phone, player.level,
      player.ban?.active ? '封禁中' : player.online ? '在线' : '离线',
      button('查看', () => openPlayer(player.role_id).catch(failed))
    ]);
    $('players-prev').hidden = playerPages.length === 1;
    $('players-next').hidden = nextPlayerPage == null;
  }

  async function openPlayer(roleId) {
    const request = ++playerDetailRequest;
    $('player-detail').hidden = true;
    selectedPlayer = null;
    const player = await api(`/api/player?roleId=${roleId}`);
    if (request !== playerDetailRequest) return;
    selectedPlayer = player;
    $('player-heading').textContent = `${player.nickname || '角色'} · #${player.role_id}`;
    const details = [
      ['账号', player.account_id], ['手机号', player.phone], ['创建时间', realmTime(player.created_at)],
      ['角色等级', player.level], ['经验', player.exp], ['英雄数量', player.heroes],
      ['钱包余额', player.balance_cents == null ? null : money(player.balance_cents)],
      ...player.balances.map(row => [awardNames[row.tid] ?? `#${row.tid}`, BigInt(row.amount).toLocaleString('zh-CN')]),
      ['在线状态', player.online ? '在线' : '离线'],
      ['封禁状态', player.ban?.active ? player.ban.expires_at ? `至 ${realmTime(player.ban.expires_at)}` : '永久封禁' : '可登录']
    ];
    if (player.ban?.active) details.push(['封禁原因', player.ban.reason]);
    $('player-details').replaceChildren(...details.flatMap(([label, value]) => [el('dt', label), el('dd', value ?? '—')]));
    $('player-ban-until-label').hidden = Boolean(player.ban?.active);
    $('player-ban-submit').textContent = player.ban?.active ? '解除封禁' : '封禁玩家';
    $('player-kick').hidden = !player.online;
    $('player-ban-form').reset();
    table('player-audit', player.history, 4, entry => [realmTime(Date.parse(entry.at) / 1000),
      actionNames[entry.action] ?? entry.action, entry.operator, entry.reason]);
    $('player-detail').hidden = false;
  }

  bindForm('players-search', async () => {
    playerQuery = $('players-query').value;
    playerPages = [0];
    playerDetailRequest++;
    $('player-detail').hidden = true;
    await loadPlayers();
  });
  $('players-next').onclick = () => {
    if (nextPlayerPage == null) return;
    playerPages.push(nextPlayerPage);
    loadPlayers().catch(failed);
  };
  $('players-prev').onclick = () => {
    if (playerPages.length === 1) return;
    playerPages.pop();
    loadPlayers().catch(failed);
  };
  bindForm('player-ban-form', async button => {
    const player = selectedPlayer;
    if (!player) return;
    const body = { roleId: player.role_id, reason: $('player-ban-reason').value.trim() };
    const action = button.id === 'player-kick' ? 'kick' : player.ban?.active ? 'unban' : 'ban';
    if (action === 'ban') body.expiresAt = realmEpoch($('player-ban-until').value);
    const result = await api(`/api/player/${action}`, body);
    await Promise.all([openPlayer(player.role_id), loadPlayers()]);
    const label = { kick: '已踢下线', unban: '已解除封禁', ban: '已封禁' }[action];
    message(`${label} · 角色 #${player.role_id}${result.disconnected ? `，断开 ${result.disconnected} 个连接` : ''}`);
  });
  $('player-mail').onclick = () => {
    $('gm-mail-scope').value = 'single';
    $('gm-mail-ids').value = String(selectedPlayer.role_id);
    updateMailScope();
    openTab('mail');
    $('gm-mail-title').focus();
  };

  const mailForm = $('gm-mail-form');
  const mailAwards = $('gm-mail-awards');
  const mailSend = $('gm-mail-send');
  let draft = null;
  let pendingMail = null;
  let selectedBatch = null;
  let deliveryPages = [0];
  let nextDeliveryPage = null;
  let deliveryRequest = 0;

  function resetMailPreview() {
    draft = null;
    mailSend.disabled = true;
    mailSend.textContent = '确认发放';
    $('gm-mail-review').textContent = '可发送纯文本邮件，带附件的道具由玩家在邮件中领取。';
  }

  function updateMailScope() {
    const realm = $('gm-mail-scope').value === 'realm';
    $('gm-mail-ids-label').hidden = realm;
    $('gm-mail-ids').required = !realm;
    resetMailPreview();
  }

  function addAward() {
    const row = el('div', null, 'award-row');
    function number(label, name, max, placeholder) {
      const node = el('label', label);
      const input = el('input');
      Object.assign(input, { name, type: 'number', min: '1', max: String(max), step: '1', required: true, placeholder });
      node.append(input);
      return node;
    }
    const tid = number('道具 ID', 'tid', 2147483647, '钻石 101500');
    const remove = button('移除', () => {
      row.remove();
      $('gm-mail-add').disabled = false;
      resetMailPreview();
    });
    row.append(tid, number('数量', 'count', 1000000000, ''), remove);
    mailAwards.append(row);
    $('gm-mail-add').disabled = mailAwards.children.length >= 32;
    tid.querySelector('input').focus();
    resetMailPreview();
  }

  function mailPayload() {
    const scope = $('gm-mail-scope').value;
    const ids = $('gm-mail-ids').value.trim().split(/[,，\s]+/).filter(Boolean);
    if (scope !== 'realm' && ids.some(value => !/^\d+$/.test(value))) throw new Error('角色 ID 必须为正整数');
    const roleIds = scope === 'realm' ? [] : [...new Set(ids.map(Number))].sort((a, b) => a - b);
    return {
      scope, roleIds,
      title: $('gm-mail-title').value.trim(), content: $('gm-mail-content').value,
      expireAt: realmEpoch($('gm-mail-expires').value), reason: $('gm-mail-reason').value.trim(),
      awards: [...mailAwards.children].map(row => ({ tid: Number(row.querySelector('[name=tid]').value), count: Number(row.querySelector('[name=count]').value) }))
    };
  }

  async function loadMail() {
    const { batches } = await api('/api/mail/batches');
    table('gm-mail-history', batches, 7, batch => [realmTime(batch.sent_at), batch.title, scopes[batch.scope],
      batch.recipient_count, awardText(batch.awards), batch.reason, button('查看', () => {
        selectedBatch = batch.request_id;
        deliveryPages = [0];
        loadDeliveries().catch(failed);
      })]);
  }

  async function loadDeliveries() {
    const request = ++deliveryRequest;
    const params = new URLSearchParams({ id: selectedBatch, after: String(deliveryPages.at(-1)) });
    const data = await api(`/api/mail/deliveries?${params}`);
    if (request !== deliveryRequest) return;
    const hasAwards = data.batch.awards.length > 0;
    nextDeliveryPage = data.next;
    $('gm-mail-delivery-heading').textContent = `${data.batch.title} · 投递明细`;
    table('gm-mail-rows', data.deliveries, 4, row => [row.role_id, row.mail_id, row.read ? '已读' : '未读',
      row.deleted ? '已删除' : !hasAwards ? '无附件' : row.received ? '已领取' : row.expire_at && row.expire_at < now() ? '已过期' : '待领取']);
    $('gm-mail-prev').hidden = deliveryPages.length === 1;
    $('gm-mail-next').hidden = nextDeliveryPage == null;
    $('gm-mail-delivery').hidden = false;
  }

  $('gm-mail-add').onclick = addAward;
  $('gm-mail-scope').onchange = updateMailScope;
  mailForm.addEventListener('input', resetMailPreview);
  bindForm('gm-mail-form', async () => {
    const payload = mailPayload();
    const preview = await api('/api/mail/preview', payload);
    if (JSON.stringify(mailPayload()) !== JSON.stringify(payload)) return;
    draft = { payload, preview };
    const recipients = preview.role_ids?.length <= 10 && preview.role_ids?.length ? `（${preview.role_ids.join('、')}）` : '';
    $('gm-mail-review').textContent = `${scopes[preview.scope]}共 ${preview.count} 人${recipients} · ${awardText(preview.awards)}`;
    mailSend.textContent = `确认发放（${preview.count} 人）`;
    mailSend.disabled = !preview.count;
  });
  mailSend.onclick = async () => {
    if (!draft || !draft.preview.count) return;
    const { payload, preview } = draft;
    pendingMail = createPendingRequest(payload, pendingMail);
    mailSend.disabled = true;
    mailForm.inert = true;
    try {
      const response = await api('/api/mail/send', { ...pendingMail.payload, confirm: true,
        recipientCount: preview.count, maxRoleId: preview.max_role_id });
      pendingMail = null;
      mailForm.reset();
      mailAwards.replaceChildren();
      $('gm-mail-add').disabled = false;
      updateMailScope();
      message(`邮件「${response.title}」已投递给 ${response.recipient_count} 名玩家`);
      await loadMail();
    } catch (error) { failed(error); }
    finally { mailForm.inert = false; mailSend.disabled = !draft?.preview.count; }
  };
  $('gm-mail-next').onclick = () => {
    if (nextDeliveryPage == null) return;
    deliveryPages.push(nextDeliveryPage);
    loadDeliveries().catch(failed);
  };
  $('gm-mail-prev').onclick = () => {
    if (deliveryPages.length === 1) return;
    deliveryPages.pop();
    loadDeliveries().catch(failed);
  };

  const month = $('calendar-month');
  let day = localDate(now());
  month.value = day.slice(0, 7);
  let calendar;
  let calendarRequest = 0;
  let editingPlan;
  let cancellingPlan;
  let stageChange;

  function monthRange() {
    const first = realmEpoch(`${month.value}-01T00:00`);
    const weekday = (new Date((first + OFFSET) * 1000).getUTCDay() + 6) % 7;
    return first - weekday * DAY;
  }

  function eventsOf(value) {
    return calendar.events.filter(event => event.start < value + DAY && event.end > value)
      .sort((left, right) => Number(Boolean(right.planId)) - Number(Boolean(left.planId)));
  }

  function renderCalendar() {
    const first = monthRange();
    const grid = $('calendar-days');
    const days = [];
    for (let index = 0; index < 42; index++) {
      const value = first + index * DAY;
      const date = localDate(value);
      const events = eventsOf(value);
      const cell = button(String(Number(date.slice(8))), () => {
        day = date;
        renderCalendar();
        grid.querySelector('[aria-pressed=true]')?.focus();
      });
      cell.className = date.startsWith(month.value) ? 'calendar-day' : 'calendar-day outside';
      cell.setAttribute('aria-pressed', String(day === date));
      cell.setAttribute('aria-label', `${date}，${events.length} 项活动`);
      for (const event of events.slice(0, 2)) {
        cell.append(el('span', event.name || `#${event.actId}`, event.planId ? 'calendar-event managed' : 'calendar-event'));
      }
      if (events.length > 2) cell.append(el('span', `另有 ${events.length - 2} 项`, 'calendar-event'));
      days.push(cell);
    }
    grid.replaceChildren(...days);
    $('calendar-day-heading').textContent = day;
    table('calendar-events', eventsOf(realmEpoch(`${day}T00:00`)), 5, event => {
      const actions = el('div', null, 'gm-bar');
      const plan = calendar.plans.find(item => item.id === event.planId);
      if (plan?.start_at > calendar.now) actions.append(button('编辑', () => editSchedule(plan)));
      if (plan && plan.start_at + (plan.repeat_count - 1) * plan.repeat_days * DAY > calendar.now) {
        actions.append(button('停止后续场次', () => cancelSchedule(plan)));
      }
      if (event.stage === 'running' || event.stage === 'paused') {
        const kind = event.stage === 'running' ? 'pause' : 'resume';
        actions.append(button(stageActions[kind], () => changeScheduleStage(event, kind)),
          button(stageActions.close_early, () => changeScheduleStage(event, 'close_early')));
      }
      return [event.name ? `${event.name} · #${event.actId}` : `#${event.actId}`, `${realmTime(event.start)} 至 ${realmTime(event.end)}`,
        plan ? `运营排期 · 第 ${event.cycle} 期` : '系统排期', stageNames[event.stage], actions];
    });
  }

  async function loadCalendar() {
    const request = ++calendarRequest;
    const first = monthRange();
    if (!Number.isFinite(first)) return;
    const result = await api(`/api/activity/calendar?from=${first}&to=${first + 42 * DAY}`);
    if (request !== calendarRequest) return;
    calendar = result;
    $('schedule-new').disabled = !calendar.templates.length;
    renderCalendar();
  }

  function syncFrequency() {
    const frequency = $('schedule-frequency').value;
    $('schedule-repeat').hidden = frequency === 'once';
    $('schedule-count').required = frequency !== 'once';
    $('schedule-interval-label').hidden = frequency !== 'custom';
    $('schedule-interval').required = frequency === 'custom';
  }

  function editSchedule(plan = null) {
    editingPlan = plan;
    $('schedule-cancel-form').hidden = true;
    $('schedule-stage-form').hidden = true;
    $('schedule-form').reset();
    $('schedule-form-heading').textContent = plan ? '编辑排期' : '新建排期';
    $('schedule-template').replaceChildren(...calendar.templates.map(template => new Option(`${template.name} · #${template.actId}`, template.actId)));
    if (plan) $('schedule-template').value = String(plan.act_id);
    const nextHour = Math.ceil(Math.max(now() + 300, realmEpoch(`${day}T09:00`)) / 3600) * 3600;
    $('schedule-start').value = localInput(plan?.start_at ?? nextHour);
    $('schedule-end').value = localInput(plan?.end_at ?? nextHour + 3600);
    $('schedule-frequency').value = ({ 0: 'once', 1: 'daily', 7: 'weekly' })[plan?.repeat_days ?? 0] ?? 'custom';
    if (plan?.repeat_days) $('schedule-interval').value = plan.repeat_days;
    if (plan?.repeat_count >= 2) $('schedule-count').value = plan.repeat_count;
    $('schedule-reason').value = plan?.reason ?? '';
    syncFrequency();
    $('schedule-form').hidden = false;
    $('schedule-template').focus();
  }

  function cancelSchedule(plan) {
    cancellingPlan = plan;
    $('schedule-form').hidden = true;
    $('schedule-stage-form').hidden = true;
    $('schedule-cancel-form').reset();
    $('schedule-cancel-details').textContent = `排期 #${plan.id} · 活动 #${plan.act_id}`;
    $('schedule-cancel-form').hidden = false;
    $('schedule-cancel-reason').focus();
  }

  function changeScheduleStage(event, kind) {
    stageChange = { actId: event.actId, periodNo: event.periodNo, kind };
    $('schedule-form').hidden = true;
    $('schedule-cancel-form').hidden = true;
    $('schedule-stage-form').reset();
    $('schedule-stage-heading').textContent = `${stageActions[kind]}当前场次`;
    $('schedule-stage-details').textContent = `${event.name} · 第 ${event.cycle} 期 · ${realmTime(event.start)}`;
    $('schedule-stage-submit').textContent = `确认${stageActions[kind]}`;
    $('schedule-stage-submit').className = kind === 'close_early' ? 'gm-danger' : 'gm-primary';
    $('schedule-stage-form').hidden = false;
    $('schedule-stage-reason').focus();
  }

  function changeMonth(step) {
    if (!month.value) return;
    const date = new Date(`${month.value}-01T00:00:00Z`);
    date.setUTCMonth(date.getUTCMonth() + step);
    const value = date.toISOString().slice(0, 7);
    if (value < month.min || value > month.max) return;
    month.value = value;
    month.onchange();
  }

  month.onchange = () => {
    if (!month.checkValidity()) return;
    day = localDate(now()).startsWith(month.value) ? localDate(now()) : `${month.value}-01`;
    loadCalendar().catch(failed);
  };
  $('calendar-prev').onclick = () => changeMonth(-1);
  $('calendar-next').onclick = () => changeMonth(1);
  $('calendar-today').onclick = () => {
    month.value = localDate(now()).slice(0, 7);
    month.onchange();
  };
  $('schedule-new').onclick = () => editSchedule();
  $('schedule-dismiss').onclick = () => { $('schedule-form').hidden = true; };
  $('schedule-cancel-dismiss').onclick = () => { $('schedule-cancel-form').hidden = true; };
  $('schedule-stage-dismiss').onclick = () => { $('schedule-stage-form').hidden = true; };
  $('schedule-frequency').onchange = syncFrequency;
  bindForm('schedule-form', async () => {
    const frequency = $('schedule-frequency').value;
    const startAt = realmEpoch($('schedule-start').value);
    const result = await api('/api/activity/schedule', {
      id: editingPlan?.id, revision: editingPlan?.revision, actId: Number($('schedule-template').value),
      startAt, endAt: realmEpoch($('schedule-end').value), reason: $('schedule-reason').value.trim(),
      repeatDays: frequency === 'custom' ? Number($('schedule-interval').value) : { once: 0, daily: 1, weekly: 7 }[frequency],
      repeatCount: frequency === 'once' ? 1 : Number($('schedule-count').value)
    });
    day = localDate(result.plan.start_at);
    month.value = day.slice(0, 7);
    $('schedule-form').hidden = true;
    await loadCalendar();
    message(`排期 #${result.plan.id} 已保存，共 ${result.plan.repeat_count} 期`);
  });
  bindForm('schedule-cancel-form', async () => {
    await api('/api/activity/schedule/cancel', {
      id: cancellingPlan.id, revision: cancellingPlan.revision, reason: $('schedule-cancel-reason').value.trim()
    });
    $('schedule-cancel-form').hidden = true;
    await loadCalendar();
    message(`已停止排期 #${cancellingPlan.id} 的后续场次`);
  });
  bindForm('schedule-stage-form', async () => {
    await api('/api/activity/override', { ...stageChange, confirm: true, reason: $('schedule-stage-reason').value.trim() });
    $('schedule-stage-form').hidden = true;
    await Promise.all([loadCalendar(), loadOps()]);
    message(`已${stageActions[stageChange.kind]}本期活动`);
  });

  let auditGroup = '';
  let auditPages = [null];
  let nextAuditPage = null;
  let auditRequest = 0;

  async function loadAudit() {
    const request = ++auditRequest;
    const query = new URLSearchParams({ group: auditGroup });
    if (auditPages.at(-1) != null) query.set('before', auditPages.at(-1));
    const { entries, next } = await api(`/api/audit?${query}`);
    if (request !== auditRequest) return;
    nextAuditPage = next;
    table('audit-rows', entries, 5, entry => [realmTime(Date.parse(entry.at) / 1000), actionNames[entry.action] ?? entry.action,
      entry.target, entry.operator, entry.reason]);
    $('audit-prev').hidden = auditPages.length === 1;
    $('audit-next').hidden = nextAuditPage == null;
  }

  bindForm('audit-filter', async () => {
    auditGroup = $('audit-group').value;
    auditPages = [null];
    await loadAudit();
  });
  $('audit-prev').onclick = () => {
    if (auditPages.length === 1) return;
    auditPages.pop();
    loadAudit().catch(failed);
  };
  $('audit-next').onclick = () => {
    if (nextAuditPage == null) return;
    auditPages.push(nextAuditPage);
    loadAudit().catch(failed);
  };

  return { loadPlayers, loadMail, loadCalendar, loadAudit, loadHeroNumbers };
}
