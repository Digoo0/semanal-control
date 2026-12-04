import test from 'node:test';
import assert from 'node:assert/strict';
import {newState, validateState, budgetStatus, applyBudget, allot, rebalance, unmappedCategories, DEFAULT_CATEGORIES, DEFAULT_PERCENTS, DEFAULT_INCOME, LEGACY_MAPPING} from '../src/budget.js';

const names = [...DEFAULT_CATEGORIES.expense];
const tx = (id, date, type, amount, category, extra = {}) => ({id, date, type, amount, description:'Teste', category, ...extra});
// Conta da versão semanal: categorias antigas, sem orçamento.
const legacy = transactions => ({...newState('2026-11-02'), initialized:true, initialBalance:100000, transactions});
const planned = transactions => applyBudget(legacy(transactions), {income:DEFAULT_INCOME, percents:{...DEFAULT_PERCENTS}}, '2026-12-01');
const byName = status => Object.fromEntries(status.rows.map(r => [r.name, r]));

test('R$ 2.500 com 30/20/10/20/20 vira os limites do ciclo', () => {
  const status = budgetStatus(planned([]), '2026-12-04');
  assert.deepEqual([status.start, status.end], ['2026-12-01', '2026-12-31']);
  assert.deepEqual(status.rows.map(r => r.limit), [75000, 50000, 25000, 50000, 50000]);
  assert.equal(status.available, 250000);
  assert.equal(status.totalPercent, 10000);
});

test('gastos realizados e agendados no ciclo saem da categoria', () => {
  const state = planned([]);
  state.transactions.push(tx('a', '2026-12-02', 'expense', 45000, 'Custos fixos'), tx('b', '2026-12-20', 'expense', 30090, 'Custos fixos', {reservedFrom:'2026-12-02'}), tx('c', '2026-12-03', 'expense', 6000, 'Prazeres'));
  const rows = byName(budgetStatus(state, '2026-12-04'));
  assert.deepEqual([rows['Custos fixos'].spent, rows['Custos fixos'].scheduled, rows['Custos fixos'].over, rows['Custos fixos'].remaining], [45000, 30090, 90, 0]);
  // Os R$ 0,90 que passaram saem igualmente das outras quatro.
  assert.deepEqual([rows.Metas.shared, rows.Prazeres.shared, rows.Conforto.shared, rows.Investimentos.shared], [-23, -23, -22, -22]);
  assert.equal(rows.Prazeres.remaining, 43977);
  assert.equal(budgetStatus(state, '2026-12-04').available, 250000 - 45000 - 30090 - 6000);
});

test('sobras acumulam; excesso do ciclo é coberto pelas outras antes de passar adiante', () => {
  const state = planned([]);
  state.transactions.push(tx('a', '2026-12-05', 'expense', 20000, 'Prazeres'), tx('b', '2026-12-06', 'expense', 60000, 'Conforto'));
  const dec = byName(budgetStatus(state, '2026-12-20'));
  assert.deepEqual([dec.Conforto.over, dec.Conforto.remaining], [10000, 0]);
  assert.deepEqual([dec['Custos fixos'].remaining, dec.Metas.remaining, dec.Prazeres.remaining, dec.Investimentos.remaining], [72500, 22500, 27500, 47500]);
  const rows = byName(budgetStatus(state, '2027-01-05'));
  assert.deepEqual([rows.Prazeres.carried, rows.Prazeres.limit], [27500, 77500]);
  assert.deepEqual([rows.Conforto.carried, rows.Conforto.limit], [0, 50000]);
  assert.equal(rows.Metas.limit, 47500);
});

test('ganho extra é dividido pelas porcentagens; salário não', () => {
  const state = planned([]);
  state.transactions.push(tx('s', '2026-12-01', 'income', 250000, 'Salário'), tx('e', '2026-12-03', 'income', 30000, 'Outros', {allocate:'split'}));
  const rows = byName(budgetStatus(state, '2026-12-04'));
  assert.deepEqual(names.map(n => rows[n].extra), [9000, 6000, 3000, 6000, 6000]);
  assert.deepEqual(names.map(n => rows[n].limit), [84000, 56000, 28000, 56000, 56000]);
});

test('ganho extra pode ir inteiro para uma categoria', () => {
  const state = planned([]);
  state.transactions.push(tx('e', '2026-12-03', 'income', 30000, 'Outros', {allocate:'Investimentos'}));
  const rows = byName(budgetStatus(state, '2026-12-04'));
  assert.equal(rows.Investimentos.limit, 80000);
  assert.equal(rows.Conforto.limit, 50000);
});

test('ganho extra futuro só entra na data', () => {
  const state = planned([]);
  state.transactions.push(tx('e', '2026-12-10', 'income', 30000, 'Outros', {allocate:'split'}));
  assert.equal(budgetStatus(state, '2026-12-09').available, 250000);
  assert.equal(budgetStatus(state, '2026-12-10').available, 280000);
});

test('divisão não perde centavos', () => {
  for (const amount of [1, 7, 99, 12345, 250001]) {
    const shares = allot(amount, names, DEFAULT_PERCENTS);
    assert.equal([...shares.values()].reduce((s, v) => s + v, 0), amount);
  }
});

test('migração move categorias antigas e preserva saldo e lançamentos', () => {
  const old = legacy([tx('1', '2026-11-10', 'expense', 1000, 'Lazer'), tx('2', '2026-12-02', 'expense', 2000, 'Casa'), tx('3', '2026-12-02', 'expense', 500, 'Pets'), tx('4', '2026-12-01', 'income', 250000, 'Salário')]);
  assert.deepEqual(unmappedCategories(old), ['Lazer', 'Casa', 'Pets']);
  const next = applyBudget(old, {income:DEFAULT_INCOME, percents:{...DEFAULT_PERCENTS}, mapping:{...LEGACY_MAPPING, Pets:'Conforto'}}, '2026-12-04');
  assert.deepEqual(next.transactions.map(t => t.category), ['Prazeres', 'Custos fixos', 'Conforto', 'Salário']);
  assert.deepEqual(next.transactions.map(t => t.amount), old.transactions.map(t => t.amount));
  assert.equal(next.initialBalance, old.initialBalance);
  assert.equal(next.version, 1);
  assert.equal(next.budget.since, '2026-12-01');
  assert.deepEqual(next.categories.expense, names);
  assert.equal(old.transactions[0].category, 'Lazer');
  // Gasto de antes do início do orçamento não conta; o do ciclo atual conta.
  const rows = byName(budgetStatus(next, '2026-12-04'));
  assert.equal(rows.Prazeres.remaining, 50000);
  assert.equal(rows['Custos fixos'].spent, 2000);
});

test('categoria sem orçamento aparece separada quando tem gastos', () => {
  const state = planned([]);
  state.transactions.push(tx('x', '2026-12-02', 'expense', 500, 'Antiga'));
  const row = byName(budgetStatus(state, '2026-12-04')).Antiga;
  assert.equal(row.planned, false);
  assert.deepEqual([row.over, row.remaining], [500, 0]);
});

test('valida orçamento e destino do ganho', () => {
  const state = planned([]);
  assert.throws(() => validateState({...state, budget:{...state.budget, percents:{...DEFAULT_PERCENTS, Metas:2000}}}, '2026-12-04'), /passam de 100%/);
  assert.throws(() => validateState({...state, budget:{...state.budget, percents:{Inexistente:100}}}, '2026-12-04'), /Orçamento inválido/);
  assert.throws(() => validateState({...state, budget:{...state.budget, income:-1}}, '2026-12-04'), /Orçamento inválido/);
  assert.throws(() => validateState({...state, transactions:[tx('1', '2026-12-02', 'expense', 100, 'Metas', {allocate:'split'})]}, '2026-12-04'), /Destino/);
  assert.doesNotThrow(() => validateState({...state, transactions:[tx('1', '2026-12-02', 'income', 100, 'Outros', {allocate:'split'})]}, '2026-12-04'));
});

test('redistribuição é igual entre as outras e para nas que zeram', () => {
  const moves = rebalance(new Map([['A', -300], ['B', 50], ['C', 1000], ['D', 1000]]));
  assert.deepEqual([...moves.values()], [300, -50, -125, -125]);
  const short = rebalance(new Map([['A', -500], ['B', 100], ['C', 200]]));
  assert.deepEqual([...short.values()], [300, -100, -200]);
  assert.deepEqual([...rebalance(new Map([['A', 10], ['B', 0]])).values()], [0, 0]);
});

test('porcentagens só de um ciclo valem naquele ciclo e depois voltam ao padrão', () => {
  const state = planned([]);
  state.budget.cycles = {'2026-12-01':{'Custos fixos':3500, 'Conforto':2500, 'Metas':1500, 'Prazeres':2500, 'Investimentos':0}};
  validateState(state, '2026-12-04');
  const dec = budgetStatus(state, '2026-12-04');
  assert.equal(dec.cycleOnly, true);
  assert.deepEqual(dec.rows.map(r => r.limit), [87500, 62500, 37500, 62500, 0]);
  assert.deepEqual(dec.rows.map(r => r.percent), [3500, 2500, 1500, 2500, 0]);
  const jan = budgetStatus(state, '2027-01-05');
  assert.equal(jan.cycleOnly, false);
  assert.deepEqual(jan.rows.map(r => r.allotted), [75000, 50000, 25000, 50000, 50000]);
  assert.equal(byName(jan).Investimentos.limit, 50000);
  assert.throws(() => validateState({...state, budget:{...state.budget, cycles:{'2026-12-01':{Metas:20000}}}}, '2026-12-04'), /Orçamento inválido|passam/);
});
