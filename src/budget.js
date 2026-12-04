export const MAX_CENTS = 100_000_000_000;
export const MAX_SCHEDULE_DAYS = 3650;
export function dateKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
export function parseDate(key) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(key)) throw new Error('Data inválida.');
  const date = new Date(`${key}T12:00:00`);
  if (!Number.isFinite(+date) || dateKey(date) !== key) throw new Error('Data inválida.');
  return date;
}
export function addDays(key, days) { const date = parseDate(key); date.setDate(date.getDate() + days); return dateKey(date); }
export function paydayForMonth(year, month, overrides = {}) {
  const first = new Date(year, month, 1, 12);
  const monthKey = dateKey(first).slice(0, 7);
  if (overrides[monthKey]) { parseDate(overrides[monthKey]); return overrides[monthKey]; }
  while ([0, 6].includes(first.getDay())) first.setDate(first.getDate() + 1);
  return dateKey(first);
}
export function nextPayday(today, overrides = {}) {
  const date = parseDate(today);
  const current = paydayForMonth(date.getFullYear(), date.getMonth(), overrides);
  return current > today ? current : paydayForMonth(date.getFullYear(), date.getMonth() + 1, overrides);
}
export function cycleStartFor(day, overrides = {}) {
  const date = parseDate(day);
  const current = paydayForMonth(date.getFullYear(), date.getMonth(), overrides);
  return current <= day ? current : paydayForMonth(date.getFullYear(), date.getMonth() - 1, overrides);
}
export function periodsBetween(today, payday) {
  const periods = [];
  let start = today;
  while (start < payday) {
    const day = parseDate(start).getDay();
    const nextMonday = addDays(start, day === 0 ? 1 : 8 - day);
    const endExclusive = nextMonday < payday ? nextMonday : payday;
    periods.push({start, end: addDays(endExclusive, -1)});
    start = endExclusive;
  }
  return periods;
}
export function distribute(total, count) {
  if (!count) return [];
  if (total < 0) return [total, ...Array(count - 1).fill(0)];
  const base = Math.floor(total / count), rest = total % count;
  return Array.from({length: count}, (_, i) => base + (i < rest ? 1 : 0));
}
export const MAX_CATEGORY_LENGTH = 40, MAX_CATEGORIES = 50;
export const DEFAULT_CATEGORIES = Object.freeze({expense:['Custos fixos', 'Conforto', 'Metas', 'Prazeres', 'Investimentos'], income:['Salário', 'Outros']});
// Porcentagens em centésimos de ponto (3000 = 30%).
export const DEFAULT_PERCENTS = Object.freeze({'Custos fixos':3000, 'Conforto':2000, 'Metas':1000, 'Prazeres':2000, 'Investimentos':2000});
export const DEFAULT_INCOME = 250000;
// Sugestão para levar categorias da versão semanal para o orçamento por categoria.
export const LEGACY_MAPPING = Object.freeze({'Casa':'Custos fixos', 'Alimentação':'Custos fixos', 'Transporte':'Conforto', 'Saúde':'Conforto', 'Outros':'Conforto', 'Lazer':'Prazeres'});
// Categorias da conta; contas antigas (sem o campo) usam as padrão.
export function categoriesOf(state) {
  return {expense:[...(state.categories?.expense ?? DEFAULT_CATEGORIES.expense)], income:[...(state.categories?.income ?? DEFAULT_CATEGORIES.income)]};
}
export const sameCategory = (a, b) => a.trim().toLocaleLowerCase('pt-BR') === b.trim().toLocaleLowerCase('pt-BR');
export function newState(today = dateKey()) {
  return {version: 1, startedOn: today, initialBalance: 0, transactions: [], paydayOverrides: {}, initialized: false};
}
export function validateState(state, today = dateKey()) {
  if (!state || state.version !== 1 || typeof state.initialized !== 'boolean') throw new Error('Arquivo de dados incompatível.');
  parseDate(state.startedOn);
  if (state.startedOn > today || state.startedOn < addDays(today, -36525)) throw new Error('Data inicial inválida.');
  if (!Number.isSafeInteger(state.initialBalance) || Math.abs(state.initialBalance) > MAX_CENTS) throw new Error('Saldo inválido.');
  if (!Array.isArray(state.transactions) || state.transactions.length > 10000) throw new Error('Lançamentos inválidos.');
  const ids = new Set();
  for (const t of state.transactions) {
    if (typeof t.id !== 'string' || !t.id || ids.has(t.id)) throw new Error('Identificador inválido.');
    ids.add(t.id); parseDate(t.date);
    if (t.date < state.startedOn || t.date > addDays(today, MAX_SCHEDULE_DAYS) || !['income', 'expense'].includes(t.type) || !Number.isSafeInteger(t.amount) || t.amount <= 0 || t.amount > MAX_CENTS || typeof t.description !== 'string' || !t.description.trim() || t.description.length > 100 || typeof t.category !== 'string' || !t.category.trim() || t.category.length > MAX_CATEGORY_LENGTH) throw new Error('Lançamento inválido.');
    if (t.fixed !== undefined && (t.fixed !== true || t.type !== 'expense')) throw new Error('Gasto fixo inválido.');
    if (t.allocate !== undefined && (t.type !== 'income' || typeof t.allocate !== 'string' || !t.allocate.trim() || t.allocate.length > MAX_CATEGORY_LENGTH)) throw new Error('Destino do ganho inválido.');
    if (t.reservedFrom !== undefined) {
      parseDate(t.reservedFrom);
      if (t.type !== 'expense' || t.reservedFrom < state.startedOn || t.reservedFrom >= t.date) throw new Error('Reserva inválida.');
    }
  }
  if (state.categories !== undefined) {
    if (!state.categories || typeof state.categories !== 'object' || Array.isArray(state.categories)) throw new Error('Categorias inválidas.');
    for (const type of ['expense', 'income']) {
      const list = state.categories[type];
      if (!Array.isArray(list) || !list.length || list.length > MAX_CATEGORIES) throw new Error('Categorias inválidas.');
      list.forEach((name, i) => {
        if (typeof name !== 'string' || !name.trim() || name !== name.trim() || name.length > MAX_CATEGORY_LENGTH || list.findIndex(other => sameCategory(other, name)) !== i) throw new Error('Categorias inválidas.');
      });
    }
  }
  if (state.budget !== undefined) {
    const plan = state.budget;
    if (!plan || typeof plan !== 'object' || Array.isArray(plan) || !Number.isSafeInteger(plan.income) || plan.income < 0 || plan.income > MAX_CENTS || !plan.percents || typeof plan.percents !== 'object' || Array.isArray(plan.percents)) throw new Error('Orçamento inválido.');
    parseDate(plan.since);
    const names = categoriesOf(state).expense;
    const checkPercents = percents => {
      if (!percents || typeof percents !== 'object' || Array.isArray(percents)) throw new Error('Orçamento inválido.');
      let sum = 0;
      for (const [name, value] of Object.entries(percents)) {
        if (!names.includes(name) || !Number.isSafeInteger(value) || value < 0 || value > 10000) throw new Error('Orçamento inválido.');
        sum += value;
      }
      if (sum > 10000) throw new Error('As porcentagens do orçamento passam de 100%.');
    };
    checkPercents(plan.percents);
    // Porcentagens que valem só para um ciclo, indexadas pela data de início dele.
    if (plan.cycles !== undefined) {
      if (!plan.cycles || typeof plan.cycles !== 'object' || Array.isArray(plan.cycles)) throw new Error('Orçamento inválido.');
      for (const [cycle, percents] of Object.entries(plan.cycles)) { parseDate(cycle); checkPercents(percents); }
    }
  }
  if (!state.paydayOverrides || typeof state.paydayOverrides !== 'object' || Array.isArray(state.paydayOverrides)) throw new Error('Recebimento inválido.');
  for (const [month, day] of Object.entries(state.paydayOverrides)) {
    parseDate(day);
    if (day.slice(0, 7) !== month) throw new Error('O recebimento deve ocorrer no mês escolhido.');
  }
  return state;
}
export function prepareReservations(state, today = dateKey()) {
  let changed = false;
  const transactions = state.transactions.map(t => {
    if (t.type !== 'expense' || t.date <= today || t.reservedFrom) return t;
    changed = true;
    return {...t, reservedFrom:today};
  });
  return changed ? {...state, transactions} : state;
}
export function calculate(state, today = dateKey()) {
  validateState(state, today);
  let total = state.initialBalance, reserved = 0, allocated = [];
  const events = new Map(), reservationStarts = new Map();
  for (const t of state.transactions) {
    if (!events.has(t.date)) events.set(t.date, []);
    events.get(t.date).push(t);
    const recorded = t.type === 'expense' ? t.reservedFrom ?? (t.date > today ? today : undefined) : undefined;
    if (recorded) {
      const cycleStart = cycleStartFor(t.date, state.paydayOverrides);
      const start = recorded > cycleStart ? recorded : cycleStart;
      if (start <= today) reservationStarts.set(start, (reservationStarts.get(start) || 0) + t.amount);
    }
  }
  const distributable = () => reserved > 0 ? Math.max(0, total - reserved) : total;
  for (let day = state.startedOn; day <= today; day = addDays(day, 1)) {
    const date = parseDate(day);
    const isPayday = paydayForMonth(date.getFullYear(), date.getMonth(), state.paydayOverrides) === day;
    reserved += reservationStarts.get(day) || 0;
    if (day === state.startedOn || date.getDay() === 1 || isPayday || reservationStarts.has(day)) allocated = distribute(distributable(), periodsBetween(day, nextPayday(day, state.paydayOverrides)).length);
    for (const t of events.get(day) || []) {
      total += t.type === 'income' ? t.amount : -t.amount;
      if (t.type === 'income') allocated = distribute(distributable(), allocated.length);
      else if (t.reservedFrom && t.reservedFrom < t.date) reserved -= t.amount;
      // Gasto fixo (aluguel, fatura…): sai igualmente de todas as semanas até o próximo recebimento.
      else if (t.fixed) distribute(t.amount, allocated.length).forEach((share, i) => { allocated[i] -= share; });
      else allocated[0] -= t.amount;
    }
  }
  const payday = nextPayday(today, state.paydayOverrides);
  const periods = periodsBetween(today, payday).map((period, i) => ({...period, amount: allocated[i] ?? 0}));
  const month = today.slice(0, 7);
  const monthEntries = state.transactions.filter(t => t.date.startsWith(month) && t.date <= today);
  return {total, reserved, available:Math.max(0, total - reserved), shortfall:reserved > 0 ? Math.max(0, reserved - total) : 0, payday, periods, income: monthEntries.filter(t => t.type === 'income').reduce((sum, t) => sum + t.amount, 0), expense: monthEntries.filter(t => t.type === 'expense').reduce((sum, t) => sum + t.amount, 0)};
}

// Project only registered transactions after today; today's movements are already in the balance.
export function projectPeriods(state, today = dateKey(), unit = 'weeks', currentTotal) {
  if (!['weeks', 'months'].includes(unit)) throw new Error('Período de previsão inválido.');
  if (currentTotal === undefined) currentTotal = calculate(state, today).total;
  const scheduled = state.transactions.filter(t => t.date > today).slice().sort((a, b) => a.date.localeCompare(b.date));
  const count = unit === 'weeks' ? 8 : 6;
  const periods = [];
  let start = today, balance = currentTotal, index = 0;
  for (let i = 0; i < count; i++) {
    const date = parseDate(start);
    const next = unit === 'weeks'
      ? addDays(start, date.getDay() === 0 ? 1 : 8 - date.getDay())
      : dateKey(new Date(date.getFullYear(), date.getMonth() + 1, 1, 12));
    const end = addDays(next, -1);
    let income = 0, expense = 0, entries = 0;
    while (index < scheduled.length && scheduled[index].date <= end) {
      const transaction = scheduled[index++];
      if (transaction.type === 'income') income += transaction.amount;
      else expense += transaction.amount;
      entries++;
    }
    const opening = balance;
    balance += income - expense;
    periods.push({start, end, opening, income, expense, balance, entries});
    start = next;
  }
  return periods;
}

// Divide um valor pelas porcentagens das categorias, sem perder centavos.
export function allot(amount, names, percents) {
  const share = new Map(names.map(name => [name, Math.floor(amount * (percents[name] || 0) / 10000)]));
  const total = Math.floor(amount * names.reduce((sum, name) => sum + (percents[name] || 0), 0) / 10000);
  let rest = total - [...share.values()].reduce((sum, value) => sum + value, 0);
  for (const name of names) { if (rest <= 0) break; if (percents[name]) { share.set(name, share.get(name) + 1); rest--; } }
  return share;
}
export function cycleOf(day, overrides = {}) {
  const start = cycleStartFor(day, overrides);
  return {start, end:addDays(nextPayday(start, overrides), -1)};
}
// Excesso de uma categoria é descontado igualmente das outras (as que zeram param de contribuir).
// Retorna quanto cada categoria recebeu (+) ou cedeu (−). O total é conservado.
export function rebalance(balances) {
  const moves = new Map([...balances.keys()].map(name => [name, 0]));
  let deficit = 0;
  for (const [name, value] of balances) if (value < 0) { deficit -= value; moves.set(name, -value); }
  if (!deficit) return moves;
  let donors = [...balances].filter(([, value]) => value > 0).map(([name, value]) => ({name, value})).sort((a, b) => a.value - b.value);
  const capacity = donors.reduce((sum, d) => sum + d.value, 0);
  if (capacity < deficit) {
    // Não há saldo suficiente: as outras zeram e o que falta continua na primeira categoria negativa.
    const first = [...balances].find(([, value]) => value < 0)[0];
    moves.set(first, moves.get(first) - (deficit - capacity));
    deficit = capacity;
  }
  let left = deficit;
  while (left > 0 && donors.length) {
    const share = Math.floor(left / donors.length), extra = left % donors.length;
    const smallest = donors[0];
    if (smallest.value <= share) { moves.set(smallest.name, -smallest.value); left -= smallest.value; donors = donors.slice(1); continue; }
    donors.forEach((d, i) => { const take = share + (i < extra ? 1 : 0); moves.set(d.name, -take); });
    left = 0;
  }
  return moves;
}
// Orçamento por categoria: cada ciclo de recebimento soma a renda fixa dividida pelas porcentagens,
// mais os ganhos extras marcados para distribuir. No fim de cada ciclo (e no atual), o excesso de uma
// categoria é coberto igualmente pelas outras. O que sobra passa para o ciclo seguinte.
export function budgetStatus(state, today = dateKey()) {
  const plan = state.budget;
  if (!plan) return null;
  const overrides = state.paydayOverrides, names = categoriesOf(state).expense;
  const first = cycleStartFor(plan.since, overrides), {start, end} = cycleOf(today, overrides);
  const cycles = [];
  for (let cycle = first; cycle <= start; cycle = nextPayday(cycle, overrides)) cycles.push(cycle);
  const percentsOf = cycle => plan.cycles?.[cycle] ?? plan.percents;
  const blank = () => ({allotted:0, extra:0, spent:0, scheduled:0});
  const perCycle = cycles.map(cycle => { const base = allot(plan.income, names, percentsOf(cycle)); return new Map(names.map(name => [name, {...blank(), allotted:base.get(name)}])); });
  const known = new Set(names);
  const slot = (index, name) => {
    known.add(name);
    const map = perCycle[index];
    if (!map.has(name)) map.set(name, blank());
    return map.get(name);
  };
  for (const t of state.transactions) {
    if (t.date < first || t.date > end || (t.type === 'income' && (!t.allocate || t.date > today))) continue;
    const index = cycles.indexOf(cycleStartFor(t.date, overrides));
    if (index < 0) continue;
    if (t.type === 'income') {
      const shares = t.allocate === 'split' ? allot(t.amount, names, percentsOf(cycles[index])) : new Map([[t.allocate, t.amount]]);
      for (const [name, value] of shares) if (value) slot(index, name).extra += value;
    } else if (t.date > today) slot(index, t.category).scheduled += t.amount;
    else slot(index, t.category).spent += t.amount;
  }
  const carry = new Map([...known].map(name => [name, 0]));
  let rows = [];
  cycles.forEach((cycle, index) => {
    const balances = new Map([...known].map(name => {
      const s = perCycle[index].get(name) ?? blank();
      return [name, carry.get(name) + s.allotted + s.extra - s.spent - s.scheduled];
    }));
    const moves = rebalance(balances);
    if (index === cycles.length - 1) {
      rows = [...known].map(name => {
        const s = perCycle[index].get(name) ?? blank();
        const limit = carry.get(name) + s.allotted + s.extra;
        return {name, percent:percentsOf(start)[name] || 0, planned:names.includes(name), carried:carry.get(name), ...s, limit, over:Math.max(0, -(balances.get(name))), shared:moves.get(name), remaining:balances.get(name) + moves.get(name)};
      }).filter(r => r.planned || r.carried || r.extra || r.spent || r.scheduled || r.shared);
    } else for (const name of known) carry.set(name, balances.get(name) + moves.get(name));
  });
  return {start, end, since:first, income:plan.income, cycleOnly:Boolean(plan.cycles?.[start]), totalPercent:names.reduce((sum, name) => sum + (percentsOf(start)[name] || 0), 0), rows, available:rows.reduce((sum, r) => sum + r.remaining, 0)};
}
// Categorias de gasto usadas em lançamentos que não existem na nova lista.
export function unmappedCategories(state, names = DEFAULT_CATEGORIES.expense) {
  return [...new Set(state.transactions.filter(t => t.type === 'expense' && !names.includes(t.category)).map(t => t.category))];
}
// Ativa o orçamento por categoria: troca as categorias de gasto e move os lançamentos antigos.
export function applyBudget(state, {income, percents, mapping = {}}, today = dateKey()) {
  const names = [...DEFAULT_CATEGORIES.expense];
  const next = structuredClone(state);
  next.categories = {expense:names, income:categoriesOf(state).income};
  next.transactions = next.transactions.map(t => t.type === 'expense' && !names.includes(t.category) && names.includes(mapping[t.category]) ? {...t, category:mapping[t.category]} : t);
  next.budget = {income, percents:{...percents}, since:cycleStartFor(today, state.paydayOverrides)};
  return validateState(next, today);
}
