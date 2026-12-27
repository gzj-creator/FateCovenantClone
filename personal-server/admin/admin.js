import { createPendingRequest } from './pending-request.js';
import { money, quantity } from './numeric-format.js';
import { createGmViews, realmEpoch, realmTime } from './gm.js';

const $ = id => document.getElementById(id);
const fromHash = new URLSearchParams(location.hash.slice(1)).get('key');
let token = fromHash || sessionStorage.getItem('fc-admin-key') || '';
let state;
let info;
let currentTab = 'wallet';
let ops = { instances: [], overrides: [], settlements: [], feature: [] };
const pending = { credit: null, purchase: null, voucher: null };
if (fromHash) {
  sessionStorage.setItem('fc-admin-key', token);
  history.replaceState(null, '', location.pathname);
}

const names = { 101500: '钻石', 201500: '金币', 401500: '龙晶', 1601000: '冲榜积分', 701500: '代金券' };
const statusNames = { pending: '待领取', claimed: '已领取', expired: '已过期', deleted: '已删除' };
const time = value => value ? new Date(Number(value) < 100000000000 ? Number(value) * 1000 : Number(value)).toLocaleString('zh-CN') : '—';

function message(text, error = false) {
  $('status').textContent = text;
  $('status').className = error ? 'error' : '';
}

async function api(url, data) {
  const response = await fetch(url, {
    method: data ? 'POST' : 'GET',
    headers: { Authorization: 'Bearer ' + token, ...(data ? { 'Content-Type': 'application/json' } : {}) },
    ...(data ? { body: JSON.stringify(data) } : {})
  });
  const body = await response.json();
  if (!response.ok) {
    if (response.status === 401) $('auth').hidden = false;
    throw new Error(body.error || '请求失败');
  }
  return body;
}

function rows(target, items, render, columns) {
  const body = $(target);
  body.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr'), cell = document.createElement('td');
    cell.colSpan = columns;
    cell.textContent = '暂无记录';
    row.append(cell);
    body.append(row);
    return;
  }
  for (const item of items) {
    const row = document.createElement('tr');
    for (const text of render(item)) {
      const cell = document.createElement('td');
      cell.textContent = text;
      row.append(cell);
    }
    body.append(row);
  }
}

function opsRows(target, items, render, columns, revoke = null) {
  const body = $(target);
  body.replaceChildren();
  if (!items.length) {
    const row = document.createElement('tr'), cell = document.createElement('td');
    cell.colSpan = columns; cell.textContent = '暂无记录'; row.append(cell); body.append(row);
    return;
  }
  for (const item of items) {
    const row = document.createElement('tr');
    for (const text of render(item)) {
      const cell = document.createElement('td'); cell.textContent = text; row.append(cell);
    }
    if (revoke) {
      const cell = document.createElement('td');
      if (!item.revoked_at) {
        const button = document.createElement('button');
        button.type = 'button'; button.className = 'secondary'; button.textContent = '撤销';
        button.onclick = () => revoke(item).catch(error => message(error.message, true));
        cell.append(button);
      } else cell.textContent = '已撤销';
      row.append(cell);
    }
    body.append(row);
  }
}

const gm = createGmViews({ api, message, openTab, loadOps });

async function loadOps() {
  const id = Number($('ops-server').value) || 1;
  const [activity, feature] = await Promise.all([
    api('/api/activity?serverId=' + id), api('/api/feature/overrides?serverId=' + id)
  ]);
  ops = { ...activity, feature: feature.overrides };
  renderOps();
}

function renderOps() {
  opsRows('ops-instances', ops.instances, item => [
    '#' + item.act_id, item.baseline === 'gm-schedule' ? `排期 ${item.occurrence_id}` : item.period_no, item.stage,
    realmTime(item.open_at), realmTime(item.show_until ?? item.close_at), realmTime(item.settled_at)
  ], 6);
  opsRows('ops-activity-overrides', ops.overrides, item => [
    '#' + item.id, '#' + item.act_id, item.kind,
    item.start_at || item.end_at ? `${realmTime(item.start_at)} 至 ${realmTime(item.end_at)}` : '—',
    item.reason || '—', item.revoked_at ? '已撤销' : '生效中'
  ], 6, async item => {
    await api('/api/activity/override/revoke', { id: item.id, reason: '管理端撤销' });
    await loadOps(); message('活动覆盖已撤销');
  });
  opsRows('ops-feature-overrides', ops.feature, item => [
    '#' + item.id, item.fun_id, item.mode === 'force_open' ? '强制开放' : '紧急关闭',
    item.reason || '—', item.revoked_at ? '已撤销' : '生效中'
  ], 5, async item => {
    await api('/api/feature/override/revoke', { id: item.id, reason: '管理端撤销' });
    await loadOps(); message('功能覆盖已撤销');
  });
}

function fillAccounts(select) {
  const previous = select.value;
  select.replaceChildren(...state.accounts.map(account => new Option(`${account.phone || '无手机号'} · ${account.account_id}`, account.account_id)));
  if (state.accounts.some(account => account.account_id === previous)) select.value = previous;
}

function voucherData() {
  return state?.vouchers ?? null;
}

function selectedProduct() {
  return state?.products.find(product => product.id === Number($('product').value));
}

function readYuan(input) {
  const value = Number(input.value);
  if (!Number.isFinite(value) || value < 0) throw new Error('请输入有效金额');
  return Math.round(value * 100);
}

function selectProduct() {
  const product = selectedProduct();
  const vouchers = voucherData();
  const balance = product?.price_cents || 0;
  const available = vouchers?.balance?.amount_cents || 0;
  const maximum = Math.min(balance, available);
  $('price').textContent = money(balance);
  $('rewards').textContent = product?.rewards.map(reward => (names[reward.tid] || '资源 ' + reward.tid) + ' × ' + reward.count).join('、') || '暂无商品';
  $('purchase-voucher-balance').textContent = vouchers ? `${quantity(vouchers.balance.quantity)} 张 · ${money(available)}` : '代金券服务未启用';
  $('voucher-deduction').max = (maximum / 100).toFixed(2);
  $('voucher-deduction').disabled = !vouchers || maximum <= 0;
  $('use-max-voucher').disabled = !vouchers || maximum <= 0;
  if (!vouchers || maximum <= 0) $('voucher-deduction').value = '0.00';
  updatePurchaseQuote();
}

function updatePurchaseQuote() {
  const product = selectedProduct();
  const vouchers = voucherData();
  const price = product?.price_cents || 0;
  const available = vouchers?.balance?.amount_cents || 0;
  const maximum = Math.min(price, available);
  const requested = Math.max(0, Math.round((Number($('voucher-deduction').value) || 0) * 100));
  const applied = Math.min(requested, maximum);
  const balance = price - applied;
  $('balance-pay').textContent = money(balance);
  $('purchase-submit').textContent = applied > 0 ? `确认购买 · 余额支付 ${money(balance)}` : '使用余额购买';
  if (!vouchers) $('purchase-quote').textContent = '代金券服务未启用，本次将全额使用账户余额';
  else if (requested > maximum) $('purchase-quote').textContent = `最多可抵扣 ${money(maximum)}（可用 ${quantity(vouchers.balance.quantity)} 张）`;
  else if (applied > 0) $('purchase-quote').textContent = `本次抵扣 ${money(applied)} · 使用 ${Math.round(applied / vouchers.sku.face_value_cents).toLocaleString('zh-CN')} 张代金券`;
  else $('purchase-quote').textContent = '本次不使用代金券';
}

function updateVoucherPreview() {
  const vouchers = voucherData();
  const cents = Math.max(0, Math.round((Number($('voucher-amount').value) || 0) * 100));
  if (!vouchers) {
    $('voucher-preview').textContent = '代金券服务未启用';
    return;
  }
  const count = Math.floor(cents / vouchers.sku.face_value_cents);
  $('voucher-preview').textContent = `${count.toLocaleString('zh-CN')} 张 · ${money(cents)}`;
}

function render() {
  $('auth').hidden = true;
  $('connection').textContent = '服务在线';
  const account = state.accounts[0];
  const vouchers = voucherData();
  $('balance').textContent = money(account?.balance_cents || 0);
  $('account-short').textContent = account ? `${account.account_id} · 角色 ${account.role_id}` : '无本地账户';
  $('voucher-available').textContent = money(vouchers?.balance?.amount_cents || 0);
  $('voucher-count').textContent = `${quantity(vouchers?.balance?.quantity)} 张`;
  $('voucher-pending').textContent = money(vouchers?.totals?.outstanding_amount_cents || 0);
  $('voucher-pending-count').textContent = `${vouchers?.totals?.pending_count || 0} 封邮件`;
  $('credited').textContent = money(state.totals.credited_cents);
  $('order-count').textContent = `${state.totals.order_count} 笔订单`;
  $('nickname').textContent = account ? account.nickname || '角色 #' + account.role_id : '暂无账号';
  $('account-meta').textContent = account ? [account.account_id, account.phone, '角色 ' + account.role_id].filter(Boolean).join(' · ') : '';

  fillAccounts($('credit-account'));
  fillAccounts($('voucher-account'));
  const selected = $('product').value;
  $('product').replaceChildren(...state.products.map(product => new Option('#' + product.id + ' · ' + money(product.price_cents) + ' · ' + product.rewards.map(reward => (names[reward.tid] || reward.tid) + '×' + reward.count).join('、'), product.id)));
  if (selected && state.products.some(product => String(product.id) === selected)) $('product').value = selected;
  selectProduct();
  updateVoucherPreview();

  rows('orders', state.orders, order => [
    time(order.created_at), order.order_id, '#' + order.product_id, money(order.price_cents),
    order.voucher_quantity ? `${money(order.voucher_amount_cents)} · ${order.voucher_quantity} 张` : '—',
    money(order.balance_paid_cents), order.acknowledged ? '已确认' : '已到账'
  ], 7);
  rows('ledger', state.ledger, entry => [
    time(entry.created_at), entry.kind === 'credit' ? '管理加款' : '充值消费',
    (entry.delta_cents > 0 ? '+' : '') + money(entry.delta_cents), money(entry.balance_cents),
    entry.details.note || entry.details.order_id || ''
  ], 5);
  rows('vouchers', vouchers?.mails || [], record => [
    time(record.send_time), '#' + record.mail_id, `${money(record.amount_cents)} · ${record.quantity.toLocaleString('zh-CN')} 张`,
    statusNames[record.status] || record.status, time(record.claimed_at), record.content || record.title || '—'
  ], 6);
}

async function load() {
  state = await api('/api/state');
  render();
}

const tabs = ['wallet', 'vouchers', 'orders', 'ledger', 'ops', 'players', 'hero-numbers', 'mail', 'bots', 'audit'];
const walletTabs = new Set(['wallet', 'vouchers', 'orders', 'ledger']);

async function refresh() {
  info = await api('/api/realm');
  $('auth').hidden = true;
  $('connection').textContent = '服务在线';
  if (info.realm) {
    $('realm-name').textContent = `${info.realm.name} · ${info.realm.id} 服`;
    $('realm-name').hidden = false;
    $('ops-server').value = info.realm.id;
    $('ops-server').readOnly = true;
  }
  $('schedule-area').hidden = !info.scheduling;
  $('hero-numbers-tab').hidden = !info.heroNumbers;
  $('bots-tab').hidden = !info.bots;
  await loadTab();
}

async function loadTab() {
  if (walletTabs.has(currentTab)) return load();
  if (currentTab === 'players') return gm.loadPlayers();
  if (currentTab === 'hero-numbers') return gm.loadHeroNumbers(info.realm);
  if (currentTab === 'mail') return gm.loadMail();
  if (currentTab === 'bots') return loadBots();
  if (currentTab === 'audit') return gm.loadAudit();
  await Promise.all([loadOps(), info.scheduling ? gm.loadCalendar() : null]);
}

function showError(error) {
  if (!info) $('connection').textContent = '连接未就绪';
  message(error.message, true);
}

function openTab(name) {
  currentTab = name;
  for (const tab of tabs) {
    $(tab + '-view').hidden = tab !== name;
    $(tab + '-tab').classList.toggle('active', tab === name);
    if (tab === name) $(tab + '-tab').setAttribute('aria-current', 'page');
    else $(tab + '-tab').removeAttribute('aria-current');
  }
  $('wallet-metrics').hidden = !walletTabs.has(name);
  message('');
  (info ? loadTab() : refresh()).catch(showError);
}

async function submit(form, path, getData, kind, success) {
  const button = form.querySelector('[type=submit]');
  button.disabled = true;
  try {
    const data = getData();
    const signatureData = kind === 'voucher'
      ? { ...data, days: Number($('voucher-days').value) }
      : data;
    const record = createPendingRequest(data, pending[kind], {
      ignoredKeys: kind === 'voucher' ? ['expire_at'] : [],
      signatureData,
      requestId: () => crypto.randomUUID()
    });
    pending[kind] = record;
    const result = await api(path, record.payload);
    pending[kind] = null;
    try { await load(); } catch {}
    message(success(result), false);
  } catch (error) {
    message(error.message, true);
  } finally {
    button.disabled = false;
  }
}

$('credit-form').addEventListener('submit', event => {
  event.preventDefault();
  submit(event.currentTarget, '/api/credit', () => {
    const cents = Math.round(Number($('amount').value) * 100);
    if (!Number.isSafeInteger(cents) || cents <= 0) throw new Error('请输入有效金额');
    return { account_id: $('credit-account').value, amount_cents: cents, note: $('note').value };
  }, 'credit', result => `加款成功，当前余额 ${money(result.balance_cents)}`);
});

$('purchase-form').addEventListener('submit', event => {
  event.preventDefault();
  submit(event.currentTarget, '/api/purchase', () => {
    const product = selectedProduct();
    const vouchers = voucherData();
    if (!product) throw new Error('请选择商品');
    if (!state.accounts[0]) throw new Error('没有本地账户');
    const requested = readYuan($('voucher-deduction'));
    const maximum = Math.min(product.price_cents, vouchers?.balance?.amount_cents || 0);
    if (requested > maximum) throw new Error(`代金券最多可抵扣 ${money(maximum)}`);
    return { account_id: state.accounts[0].account_id, product_id: product.id, ...(vouchers ? { voucher_amount_cents: requested } : {}) };
  }, 'purchase', result => {
    const voucherText = result.voucher_quantity ? `，代金券抵扣 ${money(result.voucher_amount_cents)}` : '';
    return `购买成功，订单 ${result.order_id}${voucherText}，余额支付 ${money(result.balance_paid_cents)}`;
  });
});

$('voucher-form').addEventListener('submit', event => {
  event.preventDefault();
  submit(event.currentTarget, '/api/vouchers/issue', () => {
    const vouchers = voucherData();
    if (!vouchers) throw new Error('代金券服务未启用');
    const amountCents = Math.round(Number($('voucher-amount').value) * 100);
    if (!Number.isSafeInteger(amountCents) || amountCents <= 0) throw new Error('请输入有效发放面额');
    const days = Number($('voucher-days').value);
    if (!Number.isSafeInteger(days) || days < 0 || days > 3650) throw new Error('有效天数必须是 0 到 3650 的整数');
    const title = $('voucher-title').value.trim();
    const content = $('voucher-content').value.trim();
    return {
      account_id: $('voucher-account').value,
      amount_cents: amountCents,
      expire_at: days ? Math.floor(Date.now() / 1000) + days * 86400 : 0,
      ...(title ? { title } : {}),
      ...(content ? { content } : {})
    };
  }, 'voucher', result => {
    return `已发送邮件 #${result.mail_id}，代金券 ${result.quantity.toLocaleString('zh-CN')} 张，面额 ${money(result.amount_cents)}；需在游戏内领取`;
  });
});

$('auth').addEventListener('submit', event => {
  event.preventDefault();
  token = $('key').value;
  sessionStorage.setItem('fc-admin-key', token);
  let botsData = null;
const botTierLabels = { whale: '头部大佬', dolphin: '中氪活跃', monthly: '月卡/战令', f2p: '零氪/微氪' };
const botStatusLabels = { pending: '待入服', active: '活跃中', paused: '已暂停' };

function renderBots() {
  if (!botsData) return;
  const { config, summary, bots } = botsData;
  $('bots-status-badge').textContent = config.enabled ? '运行中' : '已暂停';
  $('bots-enabled-text').textContent = config.enabled ? '运行中' : '已暂停';
  $('bots-toggle').textContent = config.enabled ? '暂停人机' : '启用人机';
  $('bots-count-text').textContent = `${summary.activeCount} / ${summary.totalBots} 已建号（待入服 ${summary.pendingCount}）`;
  $('bots-spent-text').textContent = money(summary.totalSpentCents);
  $('bots-budget-text').textContent = `总预算 ${money(summary.totalBudgetCents)}`;
  $('bots-guilds-text').textContent = String(summary.guildCount);
  $('bots-errors-text').textContent = `异常 ${summary.errorCount}`;

  $('bots-count').value = config.botCount;
  $('bots-stagger-hours').value = config.pacing.staggerJoinHours;
  $('bots-whale-min').value = config.whaleBudgetMinYuan;
  $('bots-whale-max').value = config.whaleBudgetMaxYuan;
  if ($('bots-top-whale-daily')) $('bots-top-whale-daily').value = config.topWhaleDailyYuan ?? 10000;
  $('bots-dolphin-max').value = config.tiers.dolphin.maxYuan;
  $('bots-monthly-max').value = config.tiers.monthly.maxYuan;
  $('bots-join-real-guild').checked = Boolean(config.social.autoJoinRealPlayerGuilds);
  $('bots-accept-friends').checked = Boolean(config.social.autoAcceptFriendRequests);
  $('bots-exchange-friendship').checked = Boolean(config.social.autoExchangeFriendship);
  $('bots-create-guilds').checked = Boolean(config.social.allowBotCreateGuilds);

  rows('bots-rows', bots || [], bot => {
    const st = bot.stats || {};
    const personaText = [st.genreLabel, st.activityLabel].filter(Boolean).join(' · ') || '待初始化';
    return [
      bot.bot_id,
      bot.nickname,
      botTierLabels[bot.tier] || bot.tier,
      personaText,
      bot.role_id ? String(bot.role_id) : '未建号',
      String(bot.last_level ?? 1),
      quantity(bot.last_power ?? 0),
      bot.last_mission_id ? String(bot.last_mission_id) : '—',
      `${money(bot.spent_cents)} / ${money(bot.total_budget_cents)}`,
      bot.last_guild_id || '—',
      time(bot.next_session_at),
      bot.last_error ? `${botStatusLabels[bot.status] || bot.status}（${bot.last_error.slice(0, 28)}）` : (botStatusLabels[bot.status] || bot.status)
    ];
  }, 12);
}

async function loadBots() {
  botsData = await api('/api/bots');
  renderBots();
}

$('bots-refresh').onclick = () => loadBots().then(() => message('人机数据已刷新')).catch(showError);
$('bots-toggle').onclick = async () => {
  try {
    const next = !(botsData?.config?.enabled);
    botsData = await api('/api/bots/toggle', { enabled: next });
    renderBots();
    message(next ? '人机生态已启用（请确保 bot-runner 进程已启动）' : '人机生态已暂停');
  } catch (error) { message(error.message, true); }
};
$('bots-config-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const whaleMin = Number($('bots-whale-min').value);
    const whaleMax = Number($('bots-whale-max').value);
    if (whaleMax < whaleMin) throw new Error('头部大佬最高预算不能低于最低预算');
    botsData = await api('/api/bots/config', {
      botCount: Number($('bots-count').value),
      whaleBudgetMinYuan: whaleMin,
      whaleBudgetMaxYuan: whaleMax,
      topWhaleDailyYuan: $('bots-top-whale-daily') ? Number($('bots-top-whale-daily').value) : undefined,
      tiers: {
        dolphin: { ...(botsData?.config?.tiers?.dolphin ?? {}), maxYuan: Number($('bots-dolphin-max').value) },
        monthly: { ...(botsData?.config?.tiers?.monthly ?? {}), maxYuan: Number($('bots-monthly-max').value) }
      },
      social: {
        autoJoinRealPlayerGuilds: $('bots-join-real-guild').checked,
        autoAcceptFriendRequests: $('bots-accept-friends').checked,
        autoExchangeFriendship: $('bots-exchange-friendship').checked,
        allowBotCreateGuilds: $('bots-create-guilds').checked
      },
      pacing: {
        ...(botsData?.config?.pacing ?? {}),
        staggerJoinHours: Number($('bots-stagger-hours').value)
      }
    });
    renderBots();
    message('人机配置已保存并同步花名册');
  } catch (error) { message(error.message, true); }
});
$('bots-reset').onclick = async () => {
  if (!confirm('确认重置人机花名册？仅建议在新服开服前执行。')) return;
  try {
    botsData = await api('/api/bots/reset', { reason: 'admin_manual_reset' });
    renderBots();
    message('人机花名册已重新生成');
  } catch (error) { message(error.message, true); }
};

refresh().catch(showError);
});

$('refresh').onclick = () => let botsData = null;
const botTierLabels = { whale: '头部大佬', dolphin: '中氪活跃', monthly: '月卡/战令', f2p: '零氪/微氪' };
const botStatusLabels = { pending: '待入服', active: '活跃中', paused: '已暂停' };

function renderBots() {
  if (!botsData) return;
  const { config, summary, bots } = botsData;
  $('bots-status-badge').textContent = config.enabled ? '运行中' : '已暂停';
  $('bots-enabled-text').textContent = config.enabled ? '运行中' : '已暂停';
  $('bots-toggle').textContent = config.enabled ? '暂停人机' : '启用人机';
  $('bots-count-text').textContent = `${summary.activeCount} / ${summary.totalBots} 已建号（待入服 ${summary.pendingCount}）`;
  $('bots-spent-text').textContent = money(summary.totalSpentCents);
  $('bots-budget-text').textContent = `总预算 ${money(summary.totalBudgetCents)}`;
  $('bots-guilds-text').textContent = String(summary.guildCount);
  $('bots-errors-text').textContent = `异常 ${summary.errorCount}`;

  $('bots-count').value = config.botCount;
  $('bots-stagger-hours').value = config.pacing.staggerJoinHours;
  $('bots-whale-min').value = config.whaleBudgetMinYuan;
  $('bots-whale-max').value = config.whaleBudgetMaxYuan;
  if ($('bots-top-whale-daily')) $('bots-top-whale-daily').value = config.topWhaleDailyYuan ?? 10000;
  $('bots-dolphin-max').value = config.tiers.dolphin.maxYuan;
  $('bots-monthly-max').value = config.tiers.monthly.maxYuan;
  $('bots-join-real-guild').checked = Boolean(config.social.autoJoinRealPlayerGuilds);
  $('bots-accept-friends').checked = Boolean(config.social.autoAcceptFriendRequests);
  $('bots-exchange-friendship').checked = Boolean(config.social.autoExchangeFriendship);
  $('bots-create-guilds').checked = Boolean(config.social.allowBotCreateGuilds);

  rows('bots-rows', bots || [], bot => {
    const st = bot.stats || {};
    const personaText = [st.genreLabel, st.activityLabel].filter(Boolean).join(' · ') || '待初始化';
    return [
      bot.bot_id,
      bot.nickname,
      botTierLabels[bot.tier] || bot.tier,
      personaText,
      bot.role_id ? String(bot.role_id) : '未建号',
      String(bot.last_level ?? 1),
      quantity(bot.last_power ?? 0),
      bot.last_mission_id ? String(bot.last_mission_id) : '—',
      `${money(bot.spent_cents)} / ${money(bot.total_budget_cents)}`,
      bot.last_guild_id || '—',
      time(bot.next_session_at),
      bot.last_error ? `${botStatusLabels[bot.status] || bot.status}（${bot.last_error.slice(0, 28)}）` : (botStatusLabels[bot.status] || bot.status)
    ];
  }, 12);
}

async function loadBots() {
  botsData = await api('/api/bots');
  renderBots();
}

$('bots-refresh').onclick = () => loadBots().then(() => message('人机数据已刷新')).catch(showError);
$('bots-toggle').onclick = async () => {
  try {
    const next = !(botsData?.config?.enabled);
    botsData = await api('/api/bots/toggle', { enabled: next });
    renderBots();
    message(next ? '人机生态已启用（请确保 bot-runner 进程已启动）' : '人机生态已暂停');
  } catch (error) { message(error.message, true); }
};
$('bots-config-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const whaleMin = Number($('bots-whale-min').value);
    const whaleMax = Number($('bots-whale-max').value);
    if (whaleMax < whaleMin) throw new Error('头部大佬最高预算不能低于最低预算');
    botsData = await api('/api/bots/config', {
      botCount: Number($('bots-count').value),
      whaleBudgetMinYuan: whaleMin,
      whaleBudgetMaxYuan: whaleMax,
      topWhaleDailyYuan: $('bots-top-whale-daily') ? Number($('bots-top-whale-daily').value) : undefined,
      tiers: {
        dolphin: { ...(botsData?.config?.tiers?.dolphin ?? {}), maxYuan: Number($('bots-dolphin-max').value) },
        monthly: { ...(botsData?.config?.tiers?.monthly ?? {}), maxYuan: Number($('bots-monthly-max').value) }
      },
      social: {
        autoJoinRealPlayerGuilds: $('bots-join-real-guild').checked,
        autoAcceptFriendRequests: $('bots-accept-friends').checked,
        autoExchangeFriendship: $('bots-exchange-friendship').checked,
        allowBotCreateGuilds: $('bots-create-guilds').checked
      },
      pacing: {
        ...(botsData?.config?.pacing ?? {}),
        staggerJoinHours: Number($('bots-stagger-hours').value)
      }
    });
    renderBots();
    message('人机配置已保存并同步花名册');
  } catch (error) { message(error.message, true); }
});
$('bots-reset').onclick = async () => {
  if (!confirm('确认重置人机花名册？仅建议在新服开服前执行。')) return;
  try {
    botsData = await api('/api/bots/reset', { reason: 'admin_manual_reset' });
    renderBots();
    message('人机花名册已重新生成');
  } catch (error) { message(error.message, true); }
};

refresh().catch(showError);
$('product').onchange = selectProduct;
$('voucher-amount').oninput = updateVoucherPreview;
$('voucher-deduction').oninput = updatePurchaseQuote;
$('use-max-voucher').onclick = () => {
  const product = selectedProduct();
  const maximum = Math.min(product?.price_cents || 0, voucherData()?.balance?.amount_cents || 0);
  $('voucher-deduction').value = (maximum / 100).toFixed(2);
  updatePurchaseQuote();
};

for (const element of document.querySelectorAll('[data-amount]')) {
  element.onclick = () => { $('amount').value = Number(element.dataset.amount).toFixed(2); };
}
for (const name of tabs) $(name + '-tab').onclick = () => openTab(name);

$('ops-server-form').addEventListener('submit', event => {
  event.preventDefault(); loadTab().then(() => message('运营数据已刷新')).catch(showError);
});
$('ops-tick').onclick = async () => {
  try {
    const result = await api('/api/activity/tick', {});
    await loadTab();
    message(`活动阶段检查完成，变更 ${result.changes.length} 项`);
  } catch (error) { message(error.message, true); }
};
$('feature-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const result = await api('/api/feature/override', {
      serverId: Number($('ops-server').value) || 1,
      funId: Number($('feature-id').value),
      mode: $('feature-mode').value,
      reason: $('feature-reason').value
    });
    await loadOps(); message(`功能覆盖 #${result.id} 已写入`);
  } catch (error) { message(error.message, true); }
});
$('activity-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const kind = $('activity-kind').value;
    const result = await api('/api/activity/override', {
      serverId: Number($('ops-server').value) || 1,
      actId: Number($('activity-id').value),
      kind,
      startAt: realmEpoch($('activity-start').value),
      endAt: realmEpoch($('activity-end').value),
      reason: $('activity-reason').value,
      confirm: $('activity-confirm').checked
    });
    await loadTab(); message(`活动覆盖 #${result.id} 已写入`);
  } catch (error) { message(error.message, true); }
});
$('activity-preview').onclick = async () => {
  try {
    const result = await api('/api/activity/preview', {
      serverId: Number($('ops-server').value) || 1,
      actId: Number($('activity-id').value),
      kind: $('activity-kind').value,
      startAt: realmEpoch($('activity-start').value), endAt: realmEpoch($('activity-end').value)
    });
    $('activity-preview-result').textContent = `当前：${result.before ?? '无实例'} → 预演：${result.after.status}${result.after.reason ? '（' + result.after.reason + '）' : ''}`;
  } catch (error) { message(error.message, true); }
};

let botsData = null;
const botTierLabels = { whale: '头部大佬', dolphin: '中氪活跃', monthly: '月卡/战令', f2p: '零氪/微氪' };
const botStatusLabels = { pending: '待入服', active: '活跃中', paused: '已暂停' };

function renderBots() {
  if (!botsData) return;
  const { config, summary, bots } = botsData;
  $('bots-status-badge').textContent = config.enabled ? '运行中' : '已暂停';
  $('bots-enabled-text').textContent = config.enabled ? '运行中' : '已暂停';
  $('bots-toggle').textContent = config.enabled ? '暂停人机' : '启用人机';
  $('bots-count-text').textContent = `${summary.activeCount} / ${summary.totalBots} 已建号（待入服 ${summary.pendingCount}）`;
  $('bots-spent-text').textContent = money(summary.totalSpentCents);
  $('bots-budget-text').textContent = `总预算 ${money(summary.totalBudgetCents)}`;
  $('bots-guilds-text').textContent = String(summary.guildCount);
  $('bots-errors-text').textContent = `异常 ${summary.errorCount}`;

  $('bots-count').value = config.botCount;
  $('bots-stagger-hours').value = config.pacing.staggerJoinHours;
  $('bots-whale-min').value = config.whaleBudgetMinYuan;
  $('bots-whale-max').value = config.whaleBudgetMaxYuan;
  if ($('bots-top-whale-daily')) $('bots-top-whale-daily').value = config.topWhaleDailyYuan ?? 10000;
  $('bots-dolphin-max').value = config.tiers.dolphin.maxYuan;
  $('bots-monthly-max').value = config.tiers.monthly.maxYuan;
  $('bots-join-real-guild').checked = Boolean(config.social.autoJoinRealPlayerGuilds);
  $('bots-accept-friends').checked = Boolean(config.social.autoAcceptFriendRequests);
  $('bots-exchange-friendship').checked = Boolean(config.social.autoExchangeFriendship);
  $('bots-create-guilds').checked = Boolean(config.social.allowBotCreateGuilds);

  rows('bots-rows', bots || [], bot => {
    const st = bot.stats || {};
    const personaText = [st.genreLabel, st.activityLabel].filter(Boolean).join(' · ') || '待初始化';
    return [
      bot.bot_id,
      bot.nickname,
      botTierLabels[bot.tier] || bot.tier,
      personaText,
      bot.role_id ? String(bot.role_id) : '未建号',
      String(bot.last_level ?? 1),
      quantity(bot.last_power ?? 0),
      bot.last_mission_id ? String(bot.last_mission_id) : '—',
      `${money(bot.spent_cents)} / ${money(bot.total_budget_cents)}`,
      bot.last_guild_id || '—',
      time(bot.next_session_at),
      bot.last_error ? `${botStatusLabels[bot.status] || bot.status}（${bot.last_error.slice(0, 28)}）` : (botStatusLabels[bot.status] || bot.status)
    ];
  }, 12);
}

async function loadBots() {
  botsData = await api('/api/bots');
  renderBots();
}

$('bots-refresh').onclick = () => loadBots().then(() => message('人机数据已刷新')).catch(showError);
$('bots-toggle').onclick = async () => {
  try {
    const next = !(botsData?.config?.enabled);
    botsData = await api('/api/bots/toggle', { enabled: next });
    renderBots();
    message(next ? '人机生态已启用（请确保 bot-runner 进程已启动）' : '人机生态已暂停');
  } catch (error) { message(error.message, true); }
};
$('bots-config-form').addEventListener('submit', async event => {
  event.preventDefault();
  try {
    const whaleMin = Number($('bots-whale-min').value);
    const whaleMax = Number($('bots-whale-max').value);
    if (whaleMax < whaleMin) throw new Error('头部大佬最高预算不能低于最低预算');
    botsData = await api('/api/bots/config', {
      botCount: Number($('bots-count').value),
      whaleBudgetMinYuan: whaleMin,
      whaleBudgetMaxYuan: whaleMax,
      topWhaleDailyYuan: $('bots-top-whale-daily') ? Number($('bots-top-whale-daily').value) : undefined,
      tiers: {
        dolphin: { ...(botsData?.config?.tiers?.dolphin ?? {}), maxYuan: Number($('bots-dolphin-max').value) },
        monthly: { ...(botsData?.config?.tiers?.monthly ?? {}), maxYuan: Number($('bots-monthly-max').value) }
      },
      social: {
        autoJoinRealPlayerGuilds: $('bots-join-real-guild').checked,
        autoAcceptFriendRequests: $('bots-accept-friends').checked,
        autoExchangeFriendship: $('bots-exchange-friendship').checked,
        allowBotCreateGuilds: $('bots-create-guilds').checked
      },
      pacing: {
        ...(botsData?.config?.pacing ?? {}),
        staggerJoinHours: Number($('bots-stagger-hours').value)
      }
    });
    renderBots();
    message('人机配置已保存并同步花名册');
  } catch (error) { message(error.message, true); }
});
$('bots-reset').onclick = async () => {
  if (!confirm('确认重置人机花名册？仅建议在新服开服前执行。')) return;
  try {
    botsData = await api('/api/bots/reset', { reason: 'admin_manual_reset' });
    renderBots();
    message('人机花名册已重新生成');
  } catch (error) { message(error.message, true); }
};

refresh().catch(showError);
