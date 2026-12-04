import {calculate, budgetStatus, cycleOf, applyBudget, unmappedCategories, prepareReservations, dateKey, parseDate, addDays, nextPayday, newState, validateState, categoriesOf, sameCategory, DEFAULT_CATEGORIES, DEFAULT_PERCENTS, DEFAULT_INCOME, LEGACY_MAPPING, MAX_CATEGORIES, MAX_CATEGORY_LENGTH, MAX_CENTS, MAX_SCHEDULE_DAYS} from './budget.js';

const $ = selector => document.querySelector(selector);
const money = cents => (cents / 100).toLocaleString('pt-BR', {style:'currency', currency:'BRL'});
const shortDate = key => { const date = parseDate(key); return `${String(date.getDate()).padStart(2, '0')} ${date.toLocaleDateString('pt-BR', {month:'short'}).replace('.', '')}`; };
const escapeHtml = text => String(text).replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
const daysBetween = (from, to) => Math.round((parseDate(to) - parseDate(from)) / 86400000);
const PAGE_SIZE = 30;
let cloud = null, visibleCount = PAGE_SIZE, busy = false, toastTimer, unsubscribeAuth;
let state = newState(), creatingAccount = false;
function toast(message) {
  $('#toast').textContent = message;
  $('#toast').classList.add('visible');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => $('#toast').classList.remove('visible'), 4000);
}
function setStatus(message, error = false) {
  $('#sync-label').textContent = message;
  $('.sync').classList.toggle('error', error);
}
function parseMoney(value, allowNegative = false) {
  const text = value.trim().replace(/\s/g, '');
  if (!/^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d{1,2})?$/.test(text)) throw new Error('Use um valor como 50,00 ou 1.250,50.');
  const cents = Math.round(Number(text.replaceAll('.', '').replace(',', '.')) * 100);
  if (!Number.isSafeInteger(cents) || Math.abs(cents) > MAX_CENTS || (!allowNegative && cents <= 0)) throw new Error('Informe um valor válido maior que zero.');
  return cents;
}
const formatCents = cents => (cents / 100).toLocaleString('pt-BR', {minimumFractionDigits:2, maximumFractionDigits:2});
// Máscara de valor: os dígitos digitados entram pela direita como centavos (5 → 0,05 → 0,50 → 5,00 → 50,00 …).
function maskMoneyInput(input) {
  const digits = input.value.replace(/\D/g, '').replace(/^0+/, '').slice(0, String(MAX_CENTS).length);
  input.value = digits ? formatCents(Math.min(Number(digits), MAX_CENTS)) : '';
  input.setSelectionRange(input.value.length, input.value.length);
}
function download(data, name = `semana-backup-${dateKey()}.json`) {
  const blob = new Blob([JSON.stringify(data, null, 2)], {type:'application/json'});
  const link = document.createElement('a');
  const url = URL.createObjectURL(blob);
  link.href = url; link.download = name; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
async function commit(next) {
  if (busy) throw new Error('Aguarde a operação atual terminar.');
  if (!cloud) throw new Error('Entre na sua conta para salvar seu planejamento.');
  validateState(next);
  busy = true;
  try {
    const adapter = cloud;
    setStatus('Salvando…');
    await adapter.save(next);
    if (cloud !== adapter) throw new Error('Sua sessão foi encerrada. Entre novamente.');
    state = next; render();
  } catch (error) {
    setStatus('Falha ao salvar', true);
    throw new Error(error.code ? friendlyError(error) : error.message || 'Não foi possível salvar.');
  } finally { busy = false; }
}
function render() {
  const today = dateKey(), budget = calculate(state, today), plan = budgetStatus(state, today);
  const available = plan ? plan.available : budget.available;
  $('#available').textContent = money(available);
  $('#available').classList.toggle('negative', available < 0);
  $('#hero-label').textContent = !plan ? 'Saldo livre' : available < 0 ? 'Passou do orçamento' : 'Disponível nas categorias';
  $('#cycle-range').textContent = plan ? `Ciclo de ${shortDate(plan.start)} a ${shortDate(plan.end)}` : '';
  $('#budget-strip').hidden = Boolean(state.budget);
  $('#buckets-block').hidden = !plan;
  if (plan) {
    $('#buckets-note').textContent = plan.totalPercent !== 10000 ? `Soma das porcentagens: ${formatPercent(plan.totalPercent)}` : plan.cycleOnly ? 'Porcentagens só deste ciclo' : '';
    $('#buckets').innerHTML = plan.rows.map(bucketHtml).join('');
  }
  $('#total-balance').textContent = money(budget.total);
  $('#reserved-balance').textContent = money(budget.reserved);
  const toPayday = daysBetween(today, budget.payday);
  $('#payday-label').textContent = shortDate(budget.payday);
  $('#payday-in').textContent = toPayday === 1 ? 'Recebe amanhã' : `Recebe em ${toPayday} dias`;
  $('#reservation-warning').hidden = budget.shortfall === 0;
  $('#reservation-warning').textContent = budget.shortfall ? `Faltam ${money(budget.shortfall)} para cobrir as contas até o próximo recebimento.` : '';
  const month = parseDate(today).toLocaleDateString('pt-BR', {month:'long'});
  document.querySelectorAll('.current-month').forEach(el => el.textContent = month);
  $('#month-income').textContent = money(budget.income);
  $('#month-expense').textContent = money(budget.expense);
  $('#welcome-strip').hidden = state.initialized;
  setStatus(cloud ? 'Salvo' : 'Desconectado');
  $('#account-label').textContent = cloud ? `Conectado como ${cloud.email}` : '';
  renderTransactions();
}
const formatPercent = points => `${(points / 100).toLocaleString('pt-BR', {maximumFractionDigits:2})}%`;
const signed = cents => `${cents > 0 ? '+' : '−'} ${money(Math.abs(cents))}`;
function bucketHtml(r) {
  const used = r.spent + r.scheduled, over = r.remaining < 0, covered = r.over > 0 && !over;
  const width = r.limit > 0 ? Math.min(100, used / r.limit * 100) : used > 0 ? 100 : 0;
  const details = [`Gasto ${money(r.spent)} de ${money(r.limit)}`];
  if (r.scheduled) details.push(`${money(r.scheduled)} agendado`);
  if (r.carried) details.push(`${signed(r.carried)} de ciclos anteriores`);
  if (r.extra) details.push(`+ ${money(r.extra)} de extras`);
  if (r.over && r.shared) details.push(`passou ${money(r.over)}, ${r.shared >= r.over ? 'coberto' : `${money(r.shared)} coberto`} pelas outras categorias`);
  else if (r.shared < 0) details.push(`− ${money(-r.shared)} para cobrir excessos de outras`);
  const tag = r.planned ? formatPercent(r.percent) : 'sem orçamento';
  return `<li><button type="button" class="bucket${over ? ' over' : covered ? ' covered' : ''}" data-bucket="${escapeHtml(r.name)}" aria-label="${escapeHtml(`${r.name}: ${over ? `passou ${money(-r.remaining)}` : `restam ${money(r.remaining)}`}. ${details.join(', ')}. Ver lançamentos`)}">`
    + `<span class="b-head"><span class="b-name">${escapeHtml(r.name)}<span class="b-tag">${escapeHtml(tag)}</span></span><span class="b-left"><small>${over ? 'passou' : 'restam'}</small>${escapeHtml(money(Math.abs(r.remaining)))}</span></span>`
    + `<span class="b-bar"><i style="width:${width.toFixed(1)}%"></i></span><span class="b-meta">${escapeHtml(details.join(' · '))}</span></button></li>`;
}
const RECENT_COUNT = 3;
const normalize = text => text.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/[̀-ͯ]/g, '');
const sortedTransactions = () => state.transactions.map((t, index) => ({...t, index})).sort((a, b) => b.date.localeCompare(a.date) || b.index - a.index);
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
function entryHtml(t, today) {
  const income = t.type === 'income';
  return `<li><button class="entry" data-edit="${escapeHtml(t.id)}" aria-label="Editar ${escapeHtml(t.description)}"><span class="entry-icon ${t.type}" aria-hidden="true">${income ? '+' : '−'}</span><span class="entry-text"><strong>${escapeHtml(t.description)}</strong><span>${escapeHtml(t.category)} · ${escapeHtml(shortDate(t.date))}${t.fixed ? '<span class="tag">fixo</span>' : ''}${t.date > today ? '<span class="tag">agendado</span>' : ''}</span></span><span class="entry-amount ${t.type}">${income ? '+' : '−'} ${escapeHtml(money(t.amount))}</span></button></li>`;
}

// Estado dos filtros da página de lançamentos.
const defaultFilters = () => ({mode:'month', anchor:dateKey(), from:'', to:'', type:'all', categories:new Set(), status:'all', fixedOnly:false, min:null, max:null, sort:'date-desc', tab:'list'});
let hist = defaultFilters();
const daysInMonth = (year, month) => new Date(year, month + 1, 0).getDate();
const pad = n => String(n).padStart(2, '0');
function rangeFor(mode, anchor) {
  const date = parseDate(anchor), y = date.getFullYear(), m = date.getMonth();
  if (mode === 'month') return {from:`${y}-${pad(m + 1)}-01`, to:`${y}-${pad(m + 1)}-${pad(daysInMonth(y, m))}`};
  if (mode === 'year') return {from:`${y}-01-01`, to:`${y}-12-31`};
  if (mode === 'custom') return {from:hist.from || null, to:hist.to || null};
  return {from:null, to:null};
}
function shiftAnchor(anchor, mode, step) {
  const date = parseDate(anchor);
  return mode === 'year' ? dateKey(new Date(date.getFullYear() + step, 0, 1, 12)) : dateKey(new Date(date.getFullYear(), date.getMonth() + step, 1, 12));
}
// Período anterior de mesmo tamanho, para comparar.
function previousRange() {
  if (hist.mode === 'month' || hist.mode === 'year') return rangeFor(hist.mode, shiftAnchor(hist.anchor, hist.mode, -1));
  if (hist.mode === 'custom' && hist.from && hist.to) {
    const days = daysBetween(hist.from, hist.to) + 1;
    return {from:addDays(hist.from, -days), to:addDays(hist.from, -1)};
  }
  return null;
}
function periodName(mode = hist.mode, anchor = hist.anchor) {
  const date = parseDate(anchor);
  if (mode === 'month') return date.toLocaleDateString('pt-BR', {month:'long', year:'numeric'}).replace(' de ', ' ');
  if (mode === 'year') return String(date.getFullYear());
  if (mode === 'custom') return hist.from && hist.to ? `${shortDate(hist.from)} – ${shortDate(hist.to)}` : 'Escolha as datas';
  return 'Todo o histórico';
}
const advancedCount = () => (hist.status !== 'all') + hist.fixedOnly + (hist.min !== null) + (hist.max !== null) + (hist.sort !== 'date-desc');
function matches(t, range, {ignoreType = false, ignoreCategory = false} = {}) {
  const today = dateKey(), search = normalize($('#search').value.trim());
  return (!range.from || t.date >= range.from) && (!range.to || t.date <= range.to)
    && (ignoreType || hist.type === 'all' || hist.type === t.type)
    && (ignoreCategory || !hist.categories.size || hist.categories.has(t.category))
    && (hist.status === 'all' || (hist.status === 'scheduled') === (t.date > today))
    && (!hist.fixedOnly || t.fixed)
    && (hist.min === null || t.amount >= hist.min) && (hist.max === null || t.amount <= hist.max)
    && (!search || normalize(`${t.description} ${t.category}`).includes(search));
}
const sumOf = list => list.reduce((acc, t) => { acc[t.type] += t.amount; return acc; }, {income:0, expense:0});
function sortItems(items) {
  const by = {
    'date-desc': (a, b) => b.date.localeCompare(a.date) || b.index - a.index,
    'date-asc': (a, b) => a.date.localeCompare(b.date) || a.index - b.index,
    'amount-desc': (a, b) => b.amount - a.amount || b.date.localeCompare(a.date),
    'amount-asc': (a, b) => a.amount - b.amount || b.date.localeCompare(a.date)
  }[hist.sort];
  return items.sort(by);
}
function filteredItems() {
  const range = rangeFor(hist.mode, hist.anchor);
  return {range, items:sortItems(sortedTransactions().filter(t => matches(t, range)))};
}
function percentChange(now, before) {
  if (!before) return '';
  const change = Math.round((now - before) / before * 100);
  return change === 0 ? 'igual ao período anterior' : `${Math.abs(change)}% ${change > 0 ? 'acima' : 'abaixo'} do período anterior`;
}
function renderPeriodBar() {
  document.querySelectorAll('[data-mode]').forEach(b => b.classList.toggle('selected', b.dataset.mode === hist.mode));
  $('#period-stepper').hidden = hist.mode !== 'month' && hist.mode !== 'year';
  $('#custom-range').hidden = hist.mode !== 'custom';
  $('#period-label').textContent = periodName();
  const next = rangeFor(hist.mode, shiftAnchor(hist.anchor, hist.mode, 1));
  $('#period-next').disabled = next.from > addDays(dateKey(), MAX_SCHEDULE_DAYS);
  $('#range-from').value = hist.from; $('#range-to').value = hist.to;
  document.querySelectorAll('[data-filter]').forEach(b => b.classList.toggle('selected', b.dataset.filter === hist.type));
  const count = advancedCount();
  $('#filters-count').hidden = !count; $('#filters-count').textContent = count;
  $('#filters-button').classList.toggle('active', count > 0);
}
function renderCategoryChips(range) {
  // Mostra só as categorias com lançamentos no período (e as já selecionadas).
  const present = new Set(state.transactions.filter(t => matches(t, range, {ignoreCategory:true})).map(t => t.category));
  hist.categories.forEach(c => present.add(c));
  const known = [...new Set([...categoriesOf(state).expense, ...categoriesOf(state).income])];
  const list = [...known.filter(c => present.has(c)), ...[...present].filter(c => !known.includes(c)).sort()];
  $('#category-chips').hidden = list.length < 2 && !hist.categories.size;
  $('#category-chips').innerHTML = list.map(c => `<button type="button" class="chip${hist.categories.has(c) ? ' selected' : ''}" data-category="${escapeHtml(c)}" aria-pressed="${hist.categories.has(c)}">${escapeHtml(c)}</button>`).join('')
    + (hist.categories.size ? '<button type="button" class="chip clear" data-category-clear>Limpar</button>' : '');
}
function renderSummary(range, items) {
  const today = dateKey(), sums = sumOf(items), net = sums.income - sums.expense;
  $('#sum-income').textContent = money(sums.income);
  $('#sum-expense').textContent = money(sums.expense);
  $('#sum-net').textContent = `${net > 0 ? '+ ' : net < 0 ? '− ' : ''}${money(Math.abs(net))}`;
  $('#sum-net').className = net > 0 ? 'pos' : net < 0 ? 'neg' : '';
  const notes = [];
  const scheduled = items.filter(t => t.date > today && t.type === 'expense').reduce((s, t) => s + t.amount, 0);
  if (scheduled) notes.push(`inclui ${money(scheduled)} em gastos agendados`);
  const expenses = items.filter(t => t.type === 'expense' && t.date <= today);
  const first = range.from || state.startedOn, last = !range.to || range.to > today ? today : range.to;
  const days = daysBetween(first, last) + 1;
  if (expenses.length && days > 0 && first <= today) notes.push(`média de ${money(Math.round(expenses.reduce((s, t) => s + t.amount, 0) / days))} por dia`);
  const previous = previousRange();
  if (previous && sums.expense) {
    const before = sumOf(state.transactions.filter(t => matches(t, previous))).expense;
    const text = percentChange(sums.expense, before);
    if (text) notes.push(`gastos ${text}`);
  }
  $('#summary-notes').textContent = notes.length ? notes.join(' · ').replace(/^./, c => c.toUpperCase()) + '.' : '';
}
function dayTitle(key) {
  const date = parseDate(key), today = dateKey();
  if (key === today) return 'Hoje';
  if (key === addDays(today, -1)) return 'Ontem';
  if (key === addDays(today, 1)) return 'Amanhã';
  return date.toLocaleDateString('pt-BR', {weekday:'long', day:'2-digit', month:'short'}).replace('.', '');
}
function renderList(items) {
  const today = dateKey(), shown = items.slice(0, visibleCount), groups = new Map();
  const byAmount = hist.sort.startsWith('amount');
  const byDay = !byAmount && hist.mode === 'month';
  const year = parseDate(today).getFullYear();
  for (const t of shown) {
    const key = byAmount ? 'all' : byDay ? t.date : t.date.slice(0, 7);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(t);
  }
  $('#transaction-rows').innerHTML = [...groups].map(([key, list]) => {
    let title;
    if (byAmount) title = hist.sort === 'amount-desc' ? 'Do maior para o menor' : 'Do menor para o maior';
    else if (byDay) title = dayTitle(key);
    else { const first = parseDate(`${key}-01`); title = first.toLocaleDateString('pt-BR', {month:'long', ...(first.getFullYear() !== year ? {year:'numeric'} : {})}); }
    const sums = byAmount ? sumOf(items) : sumOf(items.filter(t => t.date.startsWith(key)));
    const totals = [sums.income ? `+ ${money(sums.income)}` : '', sums.expense ? `− ${money(sums.expense)}` : ''].filter(Boolean).join(' · ');
    title = title.charAt(0).toUpperCase() + title.slice(1);
    return `<section class="group"><div class="group-head"><h2>${escapeHtml(title)}</h2><span>${escapeHtml(totals)}</span></div><ul class="entries">${list.map(t => entryHtml(t, today)).join('')}</ul></section>`;
  }).join('');
  $('#show-more').hidden = items.length <= visibleCount;
  $('#empty-state').hidden = items.length > 0;
  const search = $('#search').value.trim();
  $('#empty-state').textContent = !state.transactions.length ? 'Nenhum lançamento ainda.' : search ? `Nada encontrado para “${search}”.` : 'Nenhum lançamento neste período e filtro.';
}
function rankingHtml(rows, total, attr) {
  const max = Math.max(...rows.map(r => r.amount), 1);
  return rows.map((r, i) => {
    const share = total ? Math.round(r.amount / total * 100) : 0;
    const width = r.amount ? Math.max(2, r.amount / max * 100).toFixed(1) : 0;
    const inner = `<span class="rank-pos" aria-hidden="true">${i + 1}</span><span class="rank-body"><span class="rank-line"><span class="rank-name">${escapeHtml(r.name)}</span><span class="rank-value">${escapeHtml(money(r.amount))}</span></span><span class="rank-bar"><i style="width:${width}%"></i></span><span class="rank-meta">${escapeHtml(r.meta ?? `${share}% · ${plural(r.count, 'lançamento', 'lançamentos')}`)}</span></span>`;
    const label = `${r.name}: ${money(r.amount)}, ${share}% do total, ${plural(r.count, 'lançamento', 'lançamentos')}`;
    return attr ? `<li><button type="button" class="rank-row" ${attr}="${escapeHtml(r.key ?? r.name)}" aria-label="${escapeHtml(label)}" title="${escapeHtml(label)}">${inner}</button></li>` : `<li class="rank-row" title="${escapeHtml(label)}">${inner}</li>`;
  }).join('');
}
function renderAnalysis(items) {
  const today = dateKey(), type = hist.type === 'income' ? 'income' : 'expense';
  const word = type === 'income' ? 'Ganhos' : 'Gastos';
  const list = items.filter(t => t.type === type), total = list.reduce((s, t) => s + t.amount, 0);
  $('#analysis-content').hidden = !list.length;
  $('#analysis-empty').hidden = list.length > 0;
  $('#analysis-empty').textContent = `Nenhum ${type === 'income' ? 'ganho' : 'gasto'} neste período e filtro.`;
  if (!list.length) return;
  $('#rank-category-title').textContent = `${word} por categoria`;
  $('#rank-description-title').textContent = type === 'income' ? 'De onde vem seu dinheiro' : 'Onde você mais gasta';
  $('#rank-top-title').textContent = type === 'income' ? 'Maiores ganhos' : 'Maiores gastos';
  $('#rank-weekday-title').textContent = `${word} por dia da semana`;
  const group = keyOf => {
    const map = new Map();
    for (const t of list) {
      const key = keyOf(t);
      const row = map.get(key) || {key, name:t.description.trim(), amount:0, count:0};
      row.amount += t.amount; row.count++; if (keyOf === categoryKey) row.name = t.category;
      map.set(key, row);
    }
    return [...map.values()].sort((a, b) => b.amount - a.amount || b.count - a.count);
  };
  const categoryKey = t => t.category;
  $('#rank-category').innerHTML = rankingHtml(group(categoryKey), total, 'data-rank-category');
  $('#rank-description').innerHTML = rankingHtml(group(t => normalize(t.description.trim())).slice(0, 8).map(r => ({...r, meta:`${plural(r.count, 'vez', 'vezes')} · média ${money(Math.round(r.amount / r.count))}`})), total, 'data-rank-search');
  $('#rank-top').innerHTML = [...list].sort((a, b) => b.amount - a.amount).slice(0, 5).map(t => entryHtml(t, today)).join('');
  const names = ['segunda','terça','quarta','quinta','sexta','sábado','domingo'];
  const days = names.map((name, i) => ({name, amount:0, count:0, order:i}));
  for (const t of list) { const d = days[(parseDate(t.date).getDay() + 6) % 7]; d.amount += t.amount; d.count++; }
  $('#rank-weekday').innerHTML = rankingHtml(days, total).replace(/<span class="rank-pos"[^>]*>\d+<\/span>/g, '');
}
// Painel: indicadores e gráficos do período/filtros atuais.
const SVG_NS = 'http://www.w3.org/2000/svg';
const MONTHS_SHORT = ['jan','fev','mar','abr','mai','jun','jul','ago','set','out','nov','dez'];
const compactMoney = cents => { const v = cents / 100; return v >= 1000 ? `${(v / 1000).toLocaleString('pt-BR', {maximumFractionDigits:v >= 10000 ? 0 : 1})} mil` : v.toLocaleString('pt-BR', {maximumFractionDigits:0}); };
function niceMax(value) {
  if (value <= 0) return 100;
  const exp = 10 ** Math.floor(Math.log10(value)), f = value / exp;
  return (f <= 1 ? 1 : f <= 2 ? 2 : f <= 2.5 ? 2.5 : f <= 5 ? 5 : 10) * exp;
}
const svgEl = (name, attrs = {}) => { const el = document.createElementNS(SVG_NS, name); for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v); return el; };
// Barra com cantos de 4px só no topo, presa à linha de base.
function barPath(x, y, w, h) {
  const r = Math.min(4, w / 2, h);
  return `M${x},${y + h}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y + h}Z`;
}
function showTip(card, x, y, title, rows) {
  const tip = card.querySelector('.chart-tip');
  tip.replaceChildren();
  const head = document.createElement('div'); head.className = 'tip-title'; head.textContent = title; tip.append(head);
  for (const row of rows) {
    const line = document.createElement('div'); line.className = 'tip-row';
    const key = document.createElement('i'); key.className = `key ${row.key}`;
    const value = document.createElement('strong'); value.textContent = row.value;
    const label = document.createElement('span'); label.textContent = row.label;
    line.append(key, value, label); tip.append(line);
  }
  tip.hidden = false;
  const box = card.getBoundingClientRect(), w = tip.offsetWidth, gap = 14;
  tip.style.left = `${x + gap + w <= box.width - 4 ? x + gap : Math.max(4, x - gap - w)}px`;
  tip.style.top = `${y}px`;
}
const hideTip = card => { card.querySelector('.chart-tip').hidden = true; };

// Divide o intervalo em grupos (dias, semanas, meses ou anos).
function buckets(from, to) {
  const span = daysBetween(from, to) + 1, list = [];
  const unit = hist.mode === 'month' ? 'week' : hist.mode === 'year' ? 'month' : span <= 31 ? 'day' : span <= 120 ? 'week' : span <= 1100 ? 'month' : 'year';
  const multiYear = from.slice(0, 4) !== to.slice(0, 4);
  let start = from;
  while (start <= to) {
    const d = parseDate(start);
    let end;
    if (unit === 'day') end = start;
    else if (unit === 'week') end = addDays(start, 6 - (d.getDay() + 6) % 7);
    else if (unit === 'month') end = dateKey(new Date(d.getFullYear(), d.getMonth() + 1, 0, 12));
    else end = `${d.getFullYear()}-12-31`;
    if (end > to) end = to;
    const label = unit === 'day' ? String(d.getDate()).padStart(2, '0')
      : unit === 'week' ? `${String(d.getDate()).padStart(2, '0')}/${String(d.getMonth() + 1).padStart(2, '0')}`
      : unit === 'month' ? `${MONTHS_SHORT[d.getMonth()]}${multiYear ? `/${String(d.getFullYear()).slice(2)}` : ''}`
      : String(d.getFullYear());
    const title = unit === 'day' ? dayTitle(start) : unit === 'week' ? `${shortDate(start)} – ${shortDate(end)}` : unit === 'month' ? parseDate(start).toLocaleDateString('pt-BR', {month:'long', year:'numeric'}) : label;
    list.push({start, end, label, title: title.charAt(0).toUpperCase() + title.slice(1), income:0, expense:0});
    start = addDays(end, 1);
  }
  return {unit, list};
}
function dataRange(range, items) {
  const dates = items.map(t => t.date).sort();
  return {from:range.from || dates[0], to:range.to || dates[dates.length - 1]};
}
function renderFlowChart(range, items) {
  const card = $('#flow-card'), plot = $('#flow-chart');
  const {from, to} = dataRange(range, items);
  const {unit, list} = buckets(from, to);
  for (const t of items) { const b = list.find(b => t.date >= b.start && t.date <= b.end); if (b) b[t.type] += t.amount; }
  const series = ['income', 'expense'].filter(type => hist.type === 'all' || hist.type === type);
  const names = {income:'Ganhos', expense:'Gastos'};
  $('#flow-sub').textContent = {day:'Por dia', week:'Por semana', month:'Por mês', year:'Por ano'}[unit];
  $('#flow-legend').hidden = series.length < 2;
  const W = Math.max(280, plot.clientWidth || 320), H = 190, L = 44, R = 4, T = 10, B = 24;
  const innerW = W - L - R, innerH = H - T - B;
  const max = niceMax(Math.max(...list.flatMap(b => series.map(s => b[s])), 0));
  const y = v => T + innerH - v / max * innerH;
  const svg = svgEl('svg', {viewBox:`0 0 ${W} ${H}`, width:W, height:H, role:'img', 'aria-label':`Ganhos e gastos ${$('#flow-sub').textContent.toLowerCase()}`});
  for (const f of [0, .5, 1]) {
    svg.append(svgEl('line', {x1:L, x2:W - R, y1:y(max * f), y2:y(max * f), class:f ? 'grid' : 'baseline'}));
    const label = svgEl('text', {x:L - 6, y:y(max * f) + 4, class:'axis', 'text-anchor':'end'}); label.textContent = compactMoney(max * f); svg.append(label);
  }
  const band = innerW / list.length, barW = Math.max(3, Math.min(18, (band - 6 - (series.length - 1) * 2) / series.length));
  const groupW = barW * series.length + (series.length - 1) * 2;
  const every = Math.ceil(list.length / Math.max(1, Math.floor(innerW / 34)));
  list.forEach((b, i) => {
    const x0 = L + i * band + (band - groupW) / 2;
    series.forEach((s, j) => {
      const v = b[s]; if (!v) return;
      const h = Math.max(1, innerH - (y(v) - T));
      svg.append(svgEl('path', {d:barPath(x0 + j * (barW + 2), T + innerH - h, barW, h), class:`bar ${s}`}));
    });
    if (i % every === 0) { const label = svgEl('text', {x:L + i * band + band / 2, y:H - 6, class:'axis', 'text-anchor':'middle'}); label.textContent = b.label; svg.append(label); }
    const hit = svgEl('rect', {x:L + i * band, y:T, width:band, height:innerH, class:'hit', tabindex:0, 'aria-label':`${b.title}: ${series.map(s => `${names[s]} ${money(b[s])}`).join(', ')}`});
    const show = () => { svg.querySelectorAll('.hit.active').forEach(el => el.classList.remove('active')); hit.classList.add('active'); const scale = plot.getBoundingClientRect().width / W; showTip(card, (L + i * band + band / 2) * scale + plot.offsetLeft, (T + 4) * scale + plot.offsetTop, b.title, series.map(s => ({key:s, value:money(b[s]), label:names[s]}))); };
    hit.addEventListener('pointerenter', show); hit.addEventListener('focus', show);
    hit.addEventListener('pointerleave', () => { hit.classList.remove('active'); hideTip(card); }); hit.addEventListener('blur', () => { hit.classList.remove('active'); hideTip(card); });
    svg.append(hit);
  });
  plot.replaceChildren(svg);
  $('#flow-table').innerHTML = `<thead><tr><th>Período</th>${series.map(s => `<th>${names[s]}</th>`).join('')}</tr></thead><tbody>${list.map(b => `<tr><td>${escapeHtml(b.title)}</td>${series.map(s => `<td>${escapeHtml(money(b[s]))}</td>`).join('')}</tr>`).join('')}</tbody>`;
}
// Ritmo: total acumulado ao longo do mês (ou ano), comparado ao anterior.
function renderPaceChart(items) {
  const card = $('#pace-card'), plot = $('#pace-chart');
  card.hidden = hist.mode !== 'month' && hist.mode !== 'year';
  if (card.hidden) return;
  const type = hist.type === 'income' ? 'income' : 'expense', today = dateKey();
  const byMonth = hist.mode === 'year';
  const current = rangeFor(hist.mode, hist.anchor), previous = previousRange();
  const steps = byMonth ? 12 : daysBetween(current.from, current.to) + 1;
  const prevSteps = byMonth ? 12 : daysBetween(previous.from, previous.to) + 1;
  const index = date => byMonth ? parseDate(date).getMonth() : parseDate(date).getDate() - 1;
  const cumulate = (list, n) => { const out = Array(n).fill(0); for (const t of list) out[index(t.date)] += t.amount; for (let i = 1; i < n; i++) out[i] += out[i - 1]; return out; };
  const now = cumulate(items.filter(t => t.type === type && t.date <= today), steps);
  const before = cumulate(state.transactions.filter(t => t.type === type && matches(t, previous)), prevSteps);
  // A linha atual para em hoje quando o período ainda está em andamento.
  const lastNow = today < current.from ? -1 : today > current.to ? steps - 1 : index(today);
  const word = type === 'income' ? 'Ganhos' : 'Gastos';
  $('#pace-title').textContent = `Ritmo de ${word.toLowerCase()}`;
  $('#pace-sub').textContent = `Acumulado ${byMonth ? 'mês a mês' : 'dia a dia'}`;
  const prevName = periodName(hist.mode, shiftAnchor(hist.anchor, hist.mode, -1)), curName = periodName();
  $('#pace-legend-now').textContent = curName; $('#pace-legend-before').textContent = prevName;
  const W = Math.max(280, plot.clientWidth || 320), H = 170, L = 44, R = 8, T = 10, B = 24;
  const innerW = W - L - R, innerH = H - T - B, n = Math.max(steps, prevSteps);
  const max = niceMax(Math.max(...now.slice(0, lastNow + 1), ...before, 0));
  const x = i => L + (n === 1 ? innerW / 2 : i / (n - 1) * innerW), y = v => T + innerH - v / max * innerH;
  const svg = svgEl('svg', {viewBox:`0 0 ${W} ${H}`, width:W, height:H, role:'img', 'aria-label':`${word} acumulados: ${curName} comparado a ${prevName}`});
  for (const f of [0, .5, 1]) {
    svg.append(svgEl('line', {x1:L, x2:W - R, y1:y(max * f), y2:y(max * f), class:f ? 'grid' : 'baseline'}));
    const label = svgEl('text', {x:L - 6, y:y(max * f) + 4, class:'axis', 'text-anchor':'end'}); label.textContent = compactMoney(max * f); svg.append(label);
  }
  const ticks = byMonth ? [0, 3, 6, 9, 11] : [0, 9, 19, steps - 1];
  for (const i of ticks) { const label = svgEl('text', {x:x(i), y:H - 6, class:'axis', 'text-anchor':i === 0 ? 'start' : i === n - 1 ? 'end' : 'middle'}); label.textContent = byMonth ? MONTHS_SHORT[i] : String(i + 1); svg.append(label); }
  const line = (values, last, cls) => values.slice(0, last + 1).map((v, i) => `${i ? 'L' : 'M'}${x(i).toFixed(1)},${y(v).toFixed(1)}`).join('');
  svg.append(svgEl('path', {d:line(before, prevSteps - 1), class:'pace before'}));
  if (lastNow >= 0) {
    svg.append(svgEl('path', {d:line(now, lastNow), class:'pace now'}));
    svg.append(svgEl('circle', {cx:x(lastNow), cy:y(now[lastNow]), r:4, class:'pace-dot'}));
  }
  const cross = svgEl('line', {y1:T, y2:T + innerH, class:'crosshair', visibility:'hidden'});
  const dotNow = svgEl('circle', {r:4, class:'pace-dot', visibility:'hidden'}), dotBefore = svgEl('circle', {r:4, class:'pace-dot before', visibility:'hidden'});
  const overlay = svgEl('rect', {x:L, y:T, width:innerW, height:innerH, class:'hit', tabindex:0, 'aria-label':'Use as setas para percorrer os valores'});
  svg.append(cross, dotBefore, dotNow, overlay);
  let at = lastNow >= 0 ? lastNow : n - 1;
  const show = i => {
    at = Math.max(0, Math.min(n - 1, i));
    cross.setAttribute('x1', x(at)); cross.setAttribute('x2', x(at)); cross.setAttribute('visibility', 'visible');
    const rows = [];
    if (at <= lastNow) { dotNow.setAttribute('cx', x(at)); dotNow.setAttribute('cy', y(now[at])); dotNow.setAttribute('visibility', 'visible'); rows.push({key:'now', value:money(now[at]), label:curName}); } else dotNow.setAttribute('visibility', 'hidden');
    if (at < prevSteps) { dotBefore.setAttribute('cx', x(at)); dotBefore.setAttribute('cy', y(before[at])); dotBefore.setAttribute('visibility', 'visible'); rows.push({key:'before', value:money(before[at]), label:prevName}); } else dotBefore.setAttribute('visibility', 'hidden');
    const scale = plot.getBoundingClientRect().width / W;
    showTip(card, x(at) * scale + plot.offsetLeft, (T + 4) * scale + plot.offsetTop, byMonth ? `Até ${MONTHS_SHORT[at]}` : `Até o dia ${at + 1}`, rows);
  };
  const hide = () => { for (const el of [cross, dotNow, dotBefore]) el.setAttribute('visibility', 'hidden'); hideTip(card); };
  overlay.addEventListener('pointermove', event => { const box = overlay.getBoundingClientRect(); show(Math.round((event.clientX - box.left) / box.width * (n - 1))); });
  overlay.addEventListener('pointerleave', hide); overlay.addEventListener('blur', hide);
  overlay.addEventListener('focus', () => show(at));
  overlay.addEventListener('keydown', event => { if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') { event.preventDefault(); show(at + (event.key === 'ArrowRight' ? 1 : -1)); } });
  plot.replaceChildren(svg);
  // Resumo em texto: onde estava o período anterior no mesmo ponto.
  if (lastNow >= 0 && lastNow < prevSteps && before[lastNow]) {
    const diff = now[lastNow] - before[lastNow];
    $('#pace-note').textContent = `${byMonth ? `Até ${MONTHS_SHORT[lastNow]}` : `Até o dia ${lastNow + 1}`}: ${money(now[lastNow])}, ${diff === 0 ? 'igual a' : `${money(Math.abs(diff))} ${diff > 0 ? 'a mais que' : 'a menos que'}`} ${prevName} no mesmo ponto.`;
  } else $('#pace-note').textContent = '';
}
function renderDashboard(range, items) {
  document.querySelectorAll('#dashboard-panel .chart-tip').forEach(tip => tip.hidden = true);
  const today = dateKey(), expenses = items.filter(t => t.type === 'expense'), sums = sumOf(items);
  $('#dashboard-content').hidden = !items.length;
  $('#dashboard-empty').hidden = items.length > 0;
  $('#dashboard-empty').textContent = 'Nenhum lançamento neste período e filtro.';
  if (!items.length) return;
  const biggest = expenses.reduce((a, t) => !a || t.amount > a.amount ? t : a, null);
  const tiles = [
    {label:'Maior gasto', value:biggest ? money(biggest.amount) : '—', sub:biggest ? `${biggest.description} · ${shortDate(biggest.date)}` : 'Sem gastos'},
    {label:'Gasto médio', value:expenses.length ? money(Math.round(sums.expense / expenses.length)) : '—', sub:plural(expenses.length, 'gasto', 'gastos')},
    {label:'Renda comprometida', value:sums.income ? `${Math.round(sums.expense / sums.income * 100)}%` : '—', sub:sums.income ? 'dos ganhos foram gastos' : 'Sem ganhos no período'},
    {label:'Agendados', value:money(items.filter(t => t.date > today && t.type === 'expense').reduce((s, t) => s + t.amount, 0)), sub:plural(items.filter(t => t.date > today).length, 'lançamento futuro', 'lançamentos futuros')}
  ];
  $('#kpis').innerHTML = tiles.map(t => `<div class="kpi"><span>${escapeHtml(t.label)}</span><strong>${escapeHtml(t.value)}</strong><small>${escapeHtml(t.sub)}</small></div>`).join('');
  renderFlowChart(range, items);
  renderPaceChart(items);
}
let resizeTimer;
window.addEventListener('resize', () => { clearTimeout(resizeTimer); resizeTimer = setTimeout(() => { if (hist.tab === 'dashboard' && !$('#history-view').hidden) renderTransactions(); }, 150); });
function renderTransactions() {
  const today = dateKey(), all = sortedTransactions();
  // Tela inicial: só os últimos lançamentos.
  $('#recent-rows').innerHTML = all.slice(0, RECENT_COUNT).map(t => entryHtml(t, today)).join('');
  $('#recent-empty').hidden = all.length > 0;
  $('#see-all').hidden = all.length === 0;
  // Página de lançamentos.
  const {range, items} = filteredItems();
  renderPeriodBar();
  renderCategoryChips(range);
  renderSummary(range, items);
  document.querySelectorAll('[data-tab]').forEach(b => { const on = b.dataset.tab === hist.tab; b.classList.toggle('selected', on); b.setAttribute('aria-selected', on); });
  $('#list-panel').hidden = hist.tab !== 'list';
  $('#analysis-panel').hidden = hist.tab !== 'analysis';
  $('#dashboard-panel').hidden = hist.tab !== 'dashboard';
  const filtered = $('#search').value.trim() || hist.type !== 'all' || hist.categories.size || advancedCount();
  $('#result-sum').innerHTML = filtered ? `${escapeHtml(plural(items.length, 'lançamento encontrado', 'lançamentos encontrados'))} · <button type="button" class="link inline" id="clear-all-filters">Limpar filtros</button>` : '';
  if (hist.tab === 'list') renderList(items);
  else if (hist.tab === 'dashboard') renderDashboard(range, items);
  else renderAnalysis(items);
}
function exportCsv() {
  const {items} = filteredItems(), today = dateKey();
  if (!items.length) { toast('Nada para exportar neste filtro.'); return; }
  const cell = value => { const text = String(value); return /[;"\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text; };
  const rows = [['Data','Tipo','Descrição','Categoria','Valor','Fixo','Situação'], ...items.map(t => [parseDate(t.date).toLocaleDateString('pt-BR'), t.type === 'income' ? 'Ganho' : 'Gasto', t.description, t.category, (t.type === 'income' ? '' : '-') + formatCents(t.amount).replaceAll('.', ''), t.fixed ? 'Sim' : 'Não', t.date > today ? 'Agendado' : 'Realizado'])];
  const blob = new Blob(['﻿' + rows.map(r => r.map(cell).join(';')).join('\r\n')], {type:'text/csv;charset=utf-8'});
  const link = document.createElement('a'), url = URL.createObjectURL(blob);
  const slug = normalize(periodName()).replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  link.href = url; link.download = `semana-lancamentos-${slug || 'periodo'}.csv`; link.click();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
  toast(`${plural(items.length, 'lançamento exportado', 'lançamentos exportados')}.`);
}
// Navegação: tela inicial ↔ página de lançamentos (#lancamentos), com o botão voltar do celular funcionando.
let openedFromHome = false;
function showView() {
  const onHistory = location.hash === '#lancamentos';
  $('#home-view').hidden = onHistory;
  $('#history-view').hidden = !onHistory;
  window.scrollTo({top:0});
}
function resetHistoryFilters() {
  hist = defaultFilters(); visibleCount = PAGE_SIZE; $('#search').value = '';
}
function openDialog(id) { const dialog = $(id); dialog.querySelectorAll('.form-error').forEach(el => el.textContent = ''); dialog.showModal(); }
function updateTransactionTitle() {
  const form = $('#transaction-form');
  const showAllocate = form.elements.type.value === 'income' && Boolean(state.budget);
  $('#allocate-field').hidden = !showAllocate;
  $('#allocate-hint').textContent = showAllocate ? allocateHint(form.elements.allocate.value) : '';
  $('#transaction-title').textContent = form.elements.id.value ? 'Editar lançamento' : form.elements.type.value === 'income' ? 'Novo ganho' : 'Novo gasto';
}
function transactionDialog(id, type) {
  const form = $('#transaction-form'); form.reset();
  form.elements.id.value = '';
  if (type) form.elements.type.value = type;
  form.elements.date.min = state.startedOn; form.elements.date.max = addDays(dateKey(), MAX_SCHEDULE_DAYS); form.elements.date.value = dateKey();
  const transaction = state.transactions.find(t => t.id === id);
  if (transaction) {
    for (const field of ['id','type','description','date']) form.elements[field].value = transaction[field];
    form.elements.amount.value = formatCents(transaction.amount);
  }
  fillCategoryOptions(form.elements.type.value, transaction?.category);
  allocateTouched = Boolean(transaction);
  fillAllocateOptions(transaction ? transaction.allocate ?? 'none' : defaultAllocate(form.elements.category.value));
  $('#delete-transaction').hidden = !transaction;
  updateTransactionTitle();
  updateDateHint(form.elements.date.value);
  openDialog('#transaction-dialog');
  form.elements.amount.focus();
}
// Destino de um ganho: o salário já está na renda fixa; extras são divididos pelas porcentagens ou vão para uma categoria.
let allocateTouched = false;
const defaultAllocate = category => category === 'Salário' ? 'none' : 'split';
function fillAllocateOptions(value) {
  const select = $('#transaction-form').elements.allocate, names = categoriesOf(state).expense;
  const options = [['split', 'Dividir nas categorias (pelas %)'], ...names.map(name => [name, `Tudo para ${name}`]), ['none', 'Não distribuir']];
  if (value && !options.some(([key]) => key === value)) options.splice(options.length - 1, 0, [value, `Tudo para ${value}`]);
  select.innerHTML = options.map(([key, label]) => `<option value="${escapeHtml(key)}">${escapeHtml(label)}</option>`).join('');
  select.value = value || 'split';
}
function allocateHint(value) {
  if (value === 'none') return 'Não altera os limites. Use para o salário, que já entra pela renda mensal do orçamento.';
  if (value === 'split') return 'Aumenta o limite de cada categoria conforme as porcentagens.';
  return `Aumenta só o limite de ${value}.`;
}
function updateDateHint(date) {
  $('#transaction-date-hint').textContent = date > dateKey()
    ? ($('#transaction-form').elements.type.value === 'expense'
      ? (date < nextPayday(dateKey(), state.paydayOverrides)
        ? 'Agendado: já fica reservado e sai do saldo na data.'
        : 'Agendado: será reservado no ciclo do vencimento.')
      : 'Agendado: entra no saldo na data escolhida.')
    : '';
}
function fillSettings() {
  const form = $('#settings-form');
  form.elements.balance.value = formatCents(state.initialBalance);
  form.elements.payday.value = nextPayday(dateKey(), state.paydayOverrides);
  form.elements.payday.min = addDays(dateKey(), 1);
  const next = parseDate(nextPayday(dateKey()));
  form.elements.payday.max = dateKey(new Date(next.getFullYear(), next.getMonth() + 1, 0, 12));
  $('#categories-summary').textContent = categoriesSummary();
  $('#budget-summary').textContent = state.budget ? `Renda ${money(state.budget.income)} · ${plural(Object.keys(state.budget.percents).length, 'categoria', 'categorias')}` : 'Ainda não configurado';
  $('#balance-hint').textContent = `Quanto você tinha em ${parseDate(state.startedOn).toLocaleDateString('pt-BR')}. Mudar recalcula tudo.`;
}
function openSettings() { fillSettings(); openDialog('#settings-dialog'); }
function askConfirmation(title, message) {
  return new Promise(resolve => {
    const dialog = $('#confirm-dialog');
    $('#confirm-title').textContent = title; $('#confirm-message').textContent = message;
    let answer = false;
    $('#confirm-ok').onclick = () => { answer = true; dialog.close(); };
    $('#confirm-cancel').onclick = () => dialog.close();
    dialog.addEventListener('close', () => resolve(answer), {once:true});
    dialog.showModal();
  });
}
function friendlyError(error) {
  const messages = {'auth/invalid-credential':'E-mail ou senha inválidos.','auth/invalid-email':'Informe um e-mail válido.','auth/user-not-found':'E-mail ou senha inválidos.','auth/wrong-password':'E-mail ou senha inválidos.','auth/email-already-in-use':'Este e-mail já tem uma conta. Selecione Entrar.','auth/weak-password':'Use uma senha com pelo menos 6 caracteres.','auth/operation-not-allowed':'O acesso por e-mail e senha ainda precisa ser habilitado no Firebase Authentication.','auth/configuration-not-found':'O acesso ainda precisa ser configurado no Firebase Authentication.','auth/unauthorized-domain':'O domínio deste site ainda precisa ser autorizado no Firebase Authentication.','auth/network-request-failed':'Não foi possível conectar. Verifique sua internet.','auth/too-many-requests':'Muitas tentativas. Aguarde um pouco e tente novamente.','permission-denied':'Não foi possível acessar seus dados. Confira as regras do Firestore no projeto Firebase.','unavailable':'Firebase indisponível. Tente novamente quando estiver conectado.'};
  return messages[error.code] || error.message || 'Não foi possível conectar ao Firebase.';
}
async function activateCloud(adapter) {
  const remote = await adapter.load();
  if (remote) validateState(remote);
  const loadedState = remote || newState();
  const accountState = prepareReservations(loadedState);
  if (!remote || accountState !== loadedState) await adapter.save(accountState);
  cloud = adapter; state = accountState;
  unsubscribeAuth?.();
  unsubscribeAuth = adapter.onSignedOut(showLogin);
  if (location.hash && location.hash !== '#lancamentos') history.replaceState(null, '', location.pathname + location.search);
  render(); showView();
  $('#login-screen').hidden = true;
  $('#overview').hidden = false;
  document.body.dataset.auth = 'authenticated';
  document.title = 'Semana';
  if (!state.budget && !document.querySelector('dialog[open]')) openBudget();
}
function showLogin() {
  unsubscribeAuth?.(); unsubscribeAuth = undefined;
  cloud = null; state = newState();
  resetHistoryFilters();
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  showView();
  setLoginMode(false);
  document.querySelectorAll('dialog[open]').forEach(dialog => dialog.close());
  $('#overview').hidden = true;
  $('#login-screen').hidden = false;
  document.body.dataset.auth = 'signed-out';
  document.title = 'Entrar · Semana';
  $('#login-status').textContent = '';
  $('#login-form').elements.password.value = '';
  $('#transaction-form').reset(); $('#settings-form').reset();
  render();
}
function loginBusy(value) {
  $('#login-form').querySelectorAll('input,button').forEach(element => element.disabled = value);
  $('#login-toggle').disabled = value; $('#reset-password').disabled = value;
}
document.querySelectorAll('[data-quick-type]').forEach(button => button.onclick = () => transactionDialog(undefined, button.dataset.quickType));
$('#welcome-strip').onclick = openSettings;
$('#settings-button').onclick = openSettings;
document.querySelectorAll('[data-close]').forEach(button => button.onclick = () => button.closest('dialog').close());
document.querySelectorAll('dialog').forEach(dialog => dialog.addEventListener('click', event => { if (event.target === dialog) { const r = dialog.getBoundingClientRect(); if (event.clientX < r.left || event.clientX > r.right || event.clientY < r.top || event.clientY > r.bottom) dialog.close(); } }));
function rerenderHistory() { visibleCount = PAGE_SIZE; renderTransactions(); }
function openHistory(setup) {
  resetHistoryFilters(); setup?.(); renderTransactions();
  openedFromHome = true; history.pushState(null, '', '#lancamentos'); showView();
}
document.querySelectorAll('[data-filter]').forEach(button => button.onclick = () => { hist.type = button.dataset.filter; rerenderHistory(); });
document.querySelectorAll('[data-mode]').forEach(button => button.onclick = () => {
  hist.mode = button.dataset.mode;
  if (hist.mode === 'custom' && !hist.from) { const range = rangeFor('month', hist.anchor); hist.from = range.from; hist.to = range.to; }
  rerenderHistory();
});
document.querySelectorAll('[data-tab]').forEach(button => button.onclick = () => { hist.tab = button.dataset.tab; renderTransactions(); });
$('#period-prev').onclick = () => { hist.anchor = shiftAnchor(hist.anchor, hist.mode, -1); rerenderHistory(); };
$('#period-next').onclick = () => { hist.anchor = shiftAnchor(hist.anchor, hist.mode, 1); rerenderHistory(); };
for (const id of ['#range-from', '#range-to']) $(id).addEventListener('change', () => {
  let from = $('#range-from').value, to = $('#range-to').value;
  if (from && to && from > to) [from, to] = [to, from];
  hist.from = from; hist.to = to; rerenderHistory();
});
$('#category-chips').onclick = event => {
  const chip = event.target.closest('button'); if (!chip) return;
  if (chip.hasAttribute('data-category-clear')) hist.categories.clear();
  else { const c = chip.dataset.category; hist.categories.has(c) ? hist.categories.delete(c) : hist.categories.add(c); }
  rerenderHistory();
};
$('#history-view').addEventListener('click', event => {
  if (event.target.closest('#clear-all-filters')) { const {mode, anchor, from, to, tab} = hist; resetHistoryFilters(); Object.assign(hist, {mode, anchor, from, to, tab}); renderTransactions(); return; }
  const category = event.target.closest('[data-rank-category]');
  if (category) { hist.categories = new Set([category.dataset.rankCategory]); hist.tab = 'list'; rerenderHistory(); window.scrollTo({top:0}); return; }
  const search = event.target.closest('[data-rank-search]');
  if (search) { $('#search').value = search.querySelector('.rank-name').textContent; hist.tab = 'list'; rerenderHistory(); window.scrollTo({top:0}); }
});
$('#show-more').onclick = () => { visibleCount += PAGE_SIZE; renderTransactions(); };
$('#search').addEventListener('input', rerenderHistory);
$('#export-csv').onclick = exportCsv;
$('#filters-button').onclick = () => {
  const form = $('#filters-form');
  form.elements.status.value = hist.status; form.elements.fixedOnly.checked = hist.fixedOnly;
  form.elements.min.value = hist.min === null ? '' : formatCents(hist.min);
  form.elements.max.value = hist.max === null ? '' : formatCents(hist.max);
  form.elements.sort.value = hist.sort;
  openDialog('#filters-dialog');
};
for (const name of ['min', 'max']) $('#filters-form').elements[name].addEventListener('input', event => maskMoneyInput(event.target));
$('#filters-form').onsubmit = event => {
  event.preventDefault(); const form = event.currentTarget;
  try {
    const min = form.elements.min.value.trim() ? parseMoney(form.elements.min.value) : null;
    const max = form.elements.max.value.trim() ? parseMoney(form.elements.max.value) : null;
    if (min !== null && max !== null && min > max) throw new Error('O valor mínimo deve ser menor que o máximo.');
    Object.assign(hist, {status:form.elements.status.value, fixedOnly:form.elements.fixedOnly.checked, min, max, sort:form.elements.sort.value});
    $('#filters-dialog').close(); rerenderHistory();
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
};
$('#filters-clear').onclick = () => {
  const {mode, anchor, from, to, tab} = hist; resetHistoryFilters(); Object.assign(hist, {mode, anchor, from, to, tab});
  $('#filters-dialog').close(); renderTransactions();
};
document.querySelectorAll('[data-open-type]').forEach(button => button.onclick = () => openHistory(() => { hist.type = button.dataset.openType; }));
$('#see-all').onclick = event => { event.preventDefault(); openHistory(); };
$('#back-button').onclick = event => {
  event.preventDefault();
  if (openedFromHome) history.back();
  else { history.replaceState(null, '', location.pathname + location.search); showView(); }
};
window.addEventListener('popstate', () => { openedFromHome = false; showView(); });
window.addEventListener('hashchange', showView);
$('#transaction-form').elements.amount.addEventListener('input', event => maskMoneyInput(event.target));
$('#transaction-form').elements.date.addEventListener('input', event => updateDateHint(event.target.value));
$('#transaction-form').addEventListener('change', event => {
  const form = event.currentTarget;
  if (event.target.name === 'allocate') { allocateTouched = true; updateTransactionTitle(); return; }
  if (event.target.name === 'category') { if (!allocateTouched) form.elements.allocate.value = defaultAllocate(form.elements.category.value); updateTransactionTitle(); return; }
  if (event.target.name !== 'type') return;
  const original = state.transactions.find(t => t.id === form.elements.id.value);
  fillCategoryOptions(form.elements.type.value, original?.type === form.elements.type.value ? original.category : undefined);
  if (!allocateTouched) form.elements.allocate.value = defaultAllocate(form.elements.category.value);
  updateTransactionTitle(); updateDateHint(form.elements.date.value);
});
$('#transaction-form').onsubmit = async event => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('[type=submit]'); button.disabled = true;
  try {
    const data = new FormData(form), id = data.get('id') || crypto.randomUUID();
    const entry = {id, type:data.get('type'), description:data.get('description').trim(), category:data.get('category'), date:data.get('date'), amount:parseMoney(data.get('amount'))};
    if (entry.date < state.startedOn || entry.date > addDays(dateKey(), MAX_SCHEDULE_DAYS)) throw new Error('A data deve estar entre o início do histórico e os próximos 10 anos.');
    const next = structuredClone(state), existing = next.transactions.findIndex(t => t.id === id);
    const previous = existing >= 0 ? next.transactions[existing] : null;
    if (entry.type === 'income') {
      const allocate = state.budget ? data.get('allocate') : previous?.allocate;
      if (allocate && allocate !== 'none') entry.allocate = allocate;
    } else {
      // "Gasto fixo" era da divisão por semanas; lançamentos antigos mantêm a marcação.
      if (previous?.fixed) entry.fixed = true;
      if (previous?.reservedFrom && previous.reservedFrom < entry.date) entry.reservedFrom = previous.reservedFrom;
      else if (entry.date > dateKey()) entry.reservedFrom = dateKey();
    }
    if (existing >= 0) next.transactions[existing] = entry; else next.transactions.push(entry);
    next.initialized = true;
    await commit(next); $('#transaction-dialog').close(); toast(entry.type === 'expense' ? 'Gasto salvo.' : !entry.allocate ? 'Ganho salvo.' : entry.allocate === 'split' ? 'Ganho salvo e dividido entre as categorias.' : `Ganho salvo em ${entry.allocate}.`);
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('#delete-transaction').onclick = async () => {
  const id = $('#transaction-form').elements.id.value;
  if (!id || !await askConfirmation('Excluir lançamento?', 'Ele será removido e o saldo recalculado.')) return;
  try {
    const next = structuredClone(state); next.transactions = next.transactions.filter(t => t.id !== id);
    await commit(next); $('#transaction-dialog').close(); toast('Lançamento excluído.');
  } catch (error) { $('#transaction-form .form-error').textContent = error.message; }
};
$('#overview').addEventListener('click', event => {
  const edit = event.target.closest('[data-edit]');
  if (edit) transactionDialog(edit.dataset.edit);
});
$('#settings-form').onsubmit = async event => {
  event.preventDefault(); const form = event.currentTarget; const button = form.querySelector('[type=submit]'); button.disabled = true;
  try {
    const balance = parseMoney(form.elements.balance.value, true), payday = form.elements.payday.value;
    parseDate(payday);
    if (payday <= dateKey() || payday > form.elements.payday.max) throw new Error('Escolha uma data futura até o final do mês de recebimento.');
    if (state.initialized && balance !== state.initialBalance && !await askConfirmation('Alterar saldo inicial?', 'O saldo será recalculado desde o início.')) return;
    const next = structuredClone(state); next.initialBalance = balance; next.initialized = true;
    for (const [month, date] of Object.entries(next.paydayOverrides)) if (date > dateKey()) delete next.paydayOverrides[month];
    next.paydayOverrides[payday.slice(0, 7)] = payday;
    await commit(next); $('#settings-dialog').close(); toast('Ajustes salvos.');
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('#export-button').onclick = () => { download(state); toast('Backup exportado.'); };
// Categorias: gerenciadas em Ajustes, separadas por gastos e ganhos.
let catType = 'expense';
const typeWord = type => type === 'income' ? 'ganho' : 'gasto';
const usageOf = (type, name) => state.transactions.filter(t => t.type === type && t.category === name).length;
function fillCategoryOptions(type, current) {
  const select = $('#transaction-form').elements.category, list = categoriesOf(state)[type];
  // Mantém a categoria de um lançamento antigo mesmo que ela tenha sido removida.
  if (current && !list.includes(current)) list.push(current);
  select.innerHTML = list.map(name => `<option>${escapeHtml(name)}</option>`).join('');
  select.value = current || (type === 'income' && list.includes('Salário') ? 'Salário' : list[0]);
}
function categoriesSummary() {
  const c = categoriesOf(state);
  return `${plural(c.expense.length, 'de gasto', 'de gasto')} · ${plural(c.income.length, 'de ganho', 'de ganho')}`;
}
function renderCategoryManager() {
  document.querySelectorAll('[data-cat-type]').forEach(b => { const on = b.dataset.catType === catType; b.classList.toggle('selected', on); b.setAttribute('aria-selected', on); });
  const list = categoriesOf(state)[catType];
  $('#cat-list').innerHTML = list.map((name, i) => {
    const used = usageOf(catType, name);
    return `<li><button type="button" class="cat-name" data-cat-edit="${escapeHtml(name)}"><strong>${escapeHtml(name)}</strong><small>${used ? plural(used, 'lançamento', 'lançamentos') : 'Sem lançamentos'}</small></button>`
      + `<button type="button" class="icon-button" data-cat-move="${i}" data-dir="-1" aria-label="Subir ${escapeHtml(name)}" ${i === 0 ? 'disabled' : ''}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 15l6-6 6 6"/></svg></button>`
      + `<button type="button" class="icon-button" data-cat-move="${i}" data-dir="1" aria-label="Descer ${escapeHtml(name)}" ${i === list.length - 1 ? 'disabled' : ''}><svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9l6 6 6-6"/></svg></button></li>`;
  }).join('');
  $('#cat-add-name').placeholder = `Nova categoria de ${typeWord(catType)}`;
  $('#categories-summary').textContent = categoriesSummary();
}
function cleanCategoryName(value) {
  const name = value.replace(/\s+/g, ' ').trim();
  if (!name) throw new Error('Informe um nome.');
  if (name.length > MAX_CATEGORY_LENGTH) throw new Error(`Use até ${MAX_CATEGORY_LENGTH} caracteres.`);
  return name;
}
// Salva uma nova lista de categorias (e, se preciso, lançamentos ajustados).
// `moved` leva a porcentagem e o destino dos ganhos de uma categoria de gasto renomeada ou excluída.
async function saveCategories(type, list, mapTransactions, moved = {}) {
  const next = structuredClone(state);
  next.categories = categoriesOf(state); next.categories[type] = list;
  if (mapTransactions) next.transactions = next.transactions.map(mapTransactions);
  if (type === 'expense') {
    next.transactions = next.transactions.map(t => t.allocate && moved[t.allocate] ? {...t, allocate:moved[t.allocate]} : t);
    if (next.budget) {
      const remap = source => {
        const percents = {};
        for (const [name, value] of Object.entries(source)) {
          const target = moved[name] ?? name;
          if (list.includes(target)) percents[target] = (percents[target] || 0) + value;
        }
        return percents;
      };
      next.budget.percents = remap(next.budget.percents);
      for (const cycle of Object.keys(next.budget.cycles ?? {})) next.budget.cycles[cycle] = remap(next.budget.cycles[cycle]);
    }
  }
  await commit(next);
  $('#cat-error').textContent = '';
  renderCategoryManager();
}
$('#categories-button').onclick = () => { catType = 'expense'; renderCategoryManager(); $('#cat-add-name').value = ''; openDialog('#categories-dialog'); };
document.querySelectorAll('[data-cat-type]').forEach(button => button.onclick = () => { catType = button.dataset.catType; $('#cat-error').textContent = ''; renderCategoryManager(); });
$('#cat-add-form').onsubmit = async event => {
  event.preventDefault(); $('#cat-error').textContent = '';
  try {
    const name = cleanCategoryName($('#cat-add-name').value), list = categoriesOf(state)[catType];
    if (list.some(other => sameCategory(other, name))) throw new Error(`Já existe a categoria “${name}”.`);
    if (list.length >= MAX_CATEGORIES) throw new Error(`Limite de ${MAX_CATEGORIES} categorias.`);
    await saveCategories(catType, [...list, name]);
    $('#cat-add-name').value = ''; toast(`Categoria “${name}” adicionada.`);
  } catch (error) { $('#cat-error').textContent = error.message; }
};
$('#cat-list').onclick = async event => {
  const move = event.target.closest('[data-cat-move]');
  if (move) {
    const list = categoriesOf(state)[catType], i = Number(move.dataset.catMove), j = i + Number(move.dataset.dir);
    if (j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    try { await saveCategories(catType, list); $(`[data-cat-move="${j}"][data-dir="${move.dataset.dir}"]`)?.focus(); }
    catch (error) { $('#cat-error').textContent = error.message; }
    return;
  }
  const edit = event.target.closest('[data-cat-edit]');
  if (!edit) return;
  const name = edit.dataset.catEdit, form = $('#category-edit-form'), used = usageOf(catType, name);
  const others = categoriesOf(state)[catType].filter(other => other !== name);
  form.elements.original.value = name; form.elements.name.value = name;
  $('#cat-edit-title').textContent = `Categoria de ${typeWord(catType)}`;
  $('#cat-edit-usage').textContent = used ? `${plural(used, 'lançamento usa', 'lançamentos usam')} esta categoria. Renomear atualiza todos eles.` : 'Nenhum lançamento usa esta categoria.';
  form.elements.moveTo.innerHTML = others.map(other => `<option>${escapeHtml(other)}</option>`).join('');
  form.elements.moveTo.value = others.find(other => sameCategory(other, 'Outros')) ?? others[0] ?? '';
  $('#cat-move-field').hidden = !used || !others.length;
  $('#cat-delete').disabled = !others.length;
  $('#cat-delete').textContent = others.length ? 'Excluir categoria' : 'É preciso ter ao menos uma categoria';
  openDialog('#category-edit-dialog');
};
$('#category-edit-form').onsubmit = async event => {
  event.preventDefault(); const form = event.currentTarget;
  try {
    const original = form.elements.original.value, name = cleanCategoryName(form.elements.name.value), list = categoriesOf(state)[catType];
    if (name === original) { $('#category-edit-dialog').close(); return; }
    if (list.some(other => other !== original && sameCategory(other, name))) throw new Error(`Já existe a categoria “${name}”.`);
    const type = catType;
    await saveCategories(type, list.map(other => other === original ? name : other), t => t.type === type && t.category === original ? {...t, category:name} : t, {[original]:name});
    if (hist.categories.delete(original)) hist.categories.add(name);
    $('#category-edit-dialog').close(); toast('Categoria renomeada.');
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
};
$('#cat-delete').onclick = async () => {
  const form = $('#category-edit-form'), name = form.elements.original.value, type = catType;
  const used = usageOf(type, name), moveTo = form.elements.moveTo.value;
  const percent = type === 'expense' ? state.budget?.percents[name] : 0;
  const message = (used ? `${plural(used, 'lançamento será movido', 'lançamentos serão movidos')} para “${moveTo}”.` : 'Ela deixará de aparecer nas opções.') + (percent ? ` Os ${formatPercent(percent)} do orçamento passam para “${moveTo}”.` : '');
  if (!await askConfirmation(`Excluir “${name}”?`, message)) return;
  try {
    await saveCategories(type, categoriesOf(state)[type].filter(other => other !== name), t => t.type === type && t.category === name ? {...t, category:moveTo} : t, {[name]:moveTo});
    hist.categories.delete(name);
    $('#category-edit-dialog').close(); toast('Categoria excluída.');
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
};
$('#cat-restore').onclick = async () => {
  const resetsBudget = catType === 'expense' && state.budget;
  if (!await askConfirmation('Restaurar categorias padrão?', `As categorias de ${typeWord(catType)} voltam a ser: ${DEFAULT_CATEGORIES[catType].join(', ')}.${resetsBudget ? ' As porcentagens do orçamento também voltam ao padrão.' : ''} Os lançamentos não são alterados.`)) return;
  try {
    await saveCategories(catType, [...DEFAULT_CATEGORIES[catType]]);
    if (resetsBudget) { const next = structuredClone(state); next.budget.percents = {...DEFAULT_PERCENTS}; delete next.budget.cycles; await commit(next); }
    toast('Categorias restauradas.');
  }
  catch (error) { $('#cat-error').textContent = error.message; }
};
// Orçamento por categoria: renda mensal e porcentagens. Na primeira vez, também leva as categorias antigas para as novas.
function parsePercent(text) {
  const value = text.trim().replace('%', '').trim() || '0';
  if (!/^\d{1,3}(?:[.,]\d{1,2})?$/.test(value)) throw new Error('Use porcentagens como 30 ou 12,5.');
  const points = Math.round(Number(value.replace(',', '.')) * 100);
  if (points > 10000) throw new Error('Cada porcentagem vai até 100%.');
  return points;
}
const percentInput = points => (points / 100).toLocaleString('pt-BR', {maximumFractionDigits:2, useGrouping:false});
function readBudgetForm() {
  const form = $('#budget-form'), percents = {};
  form.querySelectorAll('[data-percent]').forEach(input => { percents[input.dataset.percent] = parsePercent(input.value); });
  const mapping = {};
  form.querySelectorAll('[data-map]').forEach(select => { mapping[select.dataset.map] = select.value; });
  return {income:parseMoney(form.elements.income.value, true), percents, mapping};
}
function updateBudgetTotal() {
  const form = $('#budget-form');
  let income = 0, total = 0, valid = true;
  try { income = parseMoney(form.elements.income.value, true); } catch { valid = false; }
  form.querySelectorAll('[data-percent]').forEach(input => {
    let points = 0;
    try { points = parsePercent(input.value); } catch { valid = false; }
    total += points;
    form.querySelector(`[data-amount-for="${CSS.escape(input.dataset.percent)}"]`).textContent = valid ? money(Math.floor(income * points / 10000)) : '';
  });
  $('#budget-total').textContent = `Total: ${formatPercent(total)}${total === 10000 ? '' : ` · ${total < 10000 ? 'faltam' : 'sobram'} ${formatPercent(Math.abs(10000 - total))}`}`;
  $('#budget-total').classList.toggle('off', total !== 10000);
}
function openBudget() {
  const form = $('#budget-form'), activating = !state.budget;
  const names = activating ? [...DEFAULT_CATEGORIES.expense] : categoriesOf(state).expense;
  const cycle = cycleOf(dateKey(), state.paydayOverrides), cycleOnly = Boolean(state.budget?.cycles?.[cycle.start]);
  const percents = activating ? DEFAULT_PERCENTS : cycleOnly ? state.budget.cycles[cycle.start] : state.budget.percents;
  form.elements.cycleOnly.checked = cycleOnly;
  $('#cycle-only-field').hidden = activating;
  $('#cycle-only-hint').textContent = `Vale de ${shortDate(cycle.start)} a ${shortDate(cycle.end)}. Depois voltam as porcentagens de sempre.`;
  form.elements.income.value = formatCents(activating ? DEFAULT_INCOME : state.budget.income);
  $('#budget-title').textContent = activating ? 'Gastos por categoria' : 'Orçamento por categoria';
  $('#budget-intro').textContent = activating
    ? 'O app agora controla seus gastos por categoria, em vez de dividir o dinheiro por semana. Confira os valores e ative.'
    : 'Mudar a renda ou as porcentagens recalcula todos os ciclos desde o início do orçamento.';
  $('#budget-rows').innerHTML = names.map(name => `<li><label class="budget-row"><span class="br-name">${escapeHtml(name)}<small data-amount-for="${escapeHtml(name)}"></small></span><span class="pct-input"><input data-percent="${escapeHtml(name)}" type="text" inputmode="decimal" maxlength="6" autocomplete="off" value="${percentInput(percents[name] || 0)}" aria-label="Porcentagem de ${escapeHtml(name)}"><b aria-hidden="true">%</b></span></label></li>`).join('');
  const legacy = activating ? unmappedCategories(state) : [];
  $('#budget-mapping').hidden = !legacy.length;
  $('#mapping-rows').innerHTML = legacy.map(old => {
    const target = LEGACY_MAPPING[old] ?? 'Conforto', used = state.transactions.filter(t => t.type === 'expense' && t.category === old).length;
    return `<li><label class="budget-row"><span class="br-name">${escapeHtml(old)}<small>${escapeHtml(plural(used, 'lançamento', 'lançamentos'))}</small></span><select data-map="${escapeHtml(old)}" aria-label="Nova categoria para ${escapeHtml(old)}">${names.map(name => `<option${name === target ? ' selected' : ''}>${escapeHtml(name)}</option>`).join('')}</select></label></li>`;
  }).join('');
  $('#budget-submit').textContent = activating ? 'Ativar orçamento por categoria' : 'Salvar orçamento';
  updateBudgetTotal();
  openDialog('#budget-dialog');
}
$('#budget-form').addEventListener('input', event => {
  if (event.target.name === 'income') maskMoneyInput(event.target);
  updateBudgetTotal();
});
$('#budget-form').onsubmit = async event => {
  event.preventDefault(); const form = event.currentTarget, button = $('#budget-submit'); button.disabled = true;
  try {
    const plan = readBudgetForm(), total = Object.values(plan.percents).reduce((sum, value) => sum + value, 0);
    if (!plan.income) throw new Error('Informe sua renda mensal.');
    if (total !== 10000) throw new Error(`A soma das porcentagens precisa dar 100% (está em ${formatPercent(total)}).`);
    if (state.budget) {
      const next = structuredClone(state), {start} = cycleOf(dateKey(), state.paydayOverrides);
      next.budget.income = plan.income;
      if (form.elements.cycleOnly.checked) next.budget.cycles = {...next.budget.cycles, [start]:plan.percents};
      else { next.budget.percents = plan.percents; if (next.budget.cycles) { delete next.budget.cycles[start]; if (!Object.keys(next.budget.cycles).length) delete next.budget.cycles; } }
      await commit(next); $('#budget-dialog').close(); toast(form.elements.cycleOnly.checked ? 'Porcentagens salvas só para este ciclo.' : 'Orçamento salvo.');
    } else {
      const next = applyBudget(state, plan);
      if (state.transactions.length) download(state, `semana-antes-do-orcamento-${dateKey()}.json`);
      await commit(next); hist.categories.clear();
      $('#budget-dialog').close(); fillSettings(); toast('Orçamento por categoria ativado.');
    }
  } catch (error) { form.querySelector('.form-error').textContent = error.message; }
  finally { button.disabled = false; }
};
$('#budget-button').onclick = openBudget;
$('#budget-strip').onclick = openBudget;
$('#buckets').onclick = event => {
  const bucket = event.target.closest('[data-bucket]'); if (!bucket) return;
  const {start, end} = budgetStatus(state, dateKey());
  openHistory(() => { Object.assign(hist, {mode:'custom', from:start, to:end, type:'expense', categories:new Set([bucket.dataset.bucket])}); });
};
$('#wipe-button').onclick = async () => {
  if (!await askConfirmation('Apagar tudo?', 'Todos os lançamentos, o saldo inicial e as datas de recebimento serão apagados. Um backup dos dados atuais será baixado antes.')) return;
  try {
    download(state, `semana-antes-de-apagar-${dateKey()}.json`);
    await commit(newState());
    fillSettings(); toast('Tudo apagado. Informe seu saldo atual para começar.');
  } catch (error) { toast(error.message || 'Não foi possível apagar.'); }
};
$('#import-input').onchange = async event => {
  const file = event.target.files[0]; if (!file) return;
  try {
    if (file.size > 5_000_000) throw new Error('O arquivo deve ter no máximo 5 MB.');
    const imported = prepareReservations(validateState(JSON.parse(await file.text())));
    if (!await askConfirmation('Restaurar backup?', 'Os dados atuais serão exportados como backup e substituídos pelos dados deste arquivo.')) return;
    download(state, `semana-antes-da-importacao-${dateKey()}.json`);
    await commit(imported);
    fillSettings(); toast('Backup restaurado.');
  } catch (error) { toast(error.message || 'Arquivo inválido.'); }
  finally { event.target.value = ''; }
};
$('#login-form').onsubmit = async event => {
  event.preventDefault();
  if (busy) return;
  const form = event.currentTarget;
  busy = true; loginBusy(true);
  form.querySelector('.form-error').textContent = '';
  $('#login-status').textContent = creatingAccount ? 'Criando sua conta…' : 'Entrando…';
  try {
    const {connectCloud} = await import('./cloud.js');
    const adapter = await connectCloud({email:form.elements.email.value.trim(), password:form.elements.password.value, createAccount:creatingAccount});
    await activateCloud(adapter);
    form.elements.password.value = ''; $('#login-status').textContent = '';
  } catch (error) { $('#login-status').textContent = ''; form.querySelector('.form-error').textContent = friendlyError(error); }
  finally { busy = false; loginBusy(false); }
};
function setLoginMode(create) {
  creatingAccount = create;
  $('#login-heading').textContent = creatingAccount ? 'Criar conta' : 'Entrar';
  $('#login-submit').textContent = creatingAccount ? 'Criar conta' : 'Entrar';
  $('#login-toggle').textContent = creatingAccount ? 'Já tenho conta' : 'Criar conta';
  $('#login-form').elements.password.autocomplete = creatingAccount ? 'new-password' : 'current-password';
  $('#reset-password').hidden = creatingAccount;
  $('#login-form .form-error').textContent = ''; $('#login-status').textContent = '';
}
$('#login-toggle').onclick = () => setLoginMode(!creatingAccount);
$('#reset-password').onclick = async () => {
  const form = $('#login-form');
  if (!form.elements.email.reportValidity() || busy) return;
  busy = true; loginBusy(true);
  form.querySelector('.form-error').textContent = ''; $('#login-status').textContent = 'Solicitando recuperação de senha…';
  try {
    const {resetPassword} = await import('./cloud.js');
    await resetPassword(form.elements.email.value.trim());
    $('#login-status').textContent = 'Se houver uma conta com esse e-mail, você receberá as instruções para redefinir a senha.';
  } catch (error) { $('#login-status').textContent = ''; form.querySelector('.form-error').textContent = friendlyError(error); }
  finally { busy = false; loginBusy(false); }
};
$('#logout-button').onclick = async () => {
  if (busy) return toast('Aguarde o salvamento terminar.');
  busy = true; $('#logout-button').disabled = true;
  try {
    await cloud.disconnect(); showLogin();
  } catch (error) { toast(friendlyError(error)); }
  finally { busy = false; $('#logout-button').disabled = false; }
};
let lastDay = dateKey();
setInterval(() => { if (cloud && dateKey() !== lastDay) { lastDay = dateKey(); render(); } }, 30000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && cloud) render(); });
async function resumeCloud() {
  busy = true; loginBusy(true);
  try {
    const {connectCloud} = await import('./cloud.js');
    const adapter = await connectCloud();
    if (adapter) await activateCloud(adapter);
    else showLogin();
  } catch (error) { showLogin(); $('#login-form .form-error').textContent = friendlyError(error); }
  finally { busy = false; loginBusy(false); }
}
resumeCloud();
