import test from 'node:test';
import assert from 'node:assert/strict';
import {newState, validateState, categoriesOf, DEFAULT_CATEGORIES} from '../src/budget.js';

const today = '2026-12-02';
const base = () => ({...newState('2026-12-01'), initialized:true});

test('contas sem categorias usam as padrão', () => {
  assert.deepEqual(categoriesOf(base()), {expense:[...DEFAULT_CATEGORIES.expense], income:[...DEFAULT_CATEGORIES.income]});
});
test('aceita categorias personalizadas e lançamentos com categoria removida', () => {
  const state = {...base(), categories:{expense:['Mercado', 'Pets'], income:['Freela']}, transactions:[{id:'1', type:'expense', date:'2026-12-01', amount:100, description:'Ração', category:'Lazer'}]};
  assert.equal(validateState(state, today), state);
  assert.deepEqual(categoriesOf(state).expense, ['Mercado', 'Pets']);
});
test('rejeita listas vazias, nomes repetidos e nomes inválidos', () => {
  for (const categories of [{expense:[], income:['A']}, {expense:['Casa', 'casa'], income:['A']}, {expense:[' Casa'], income:['A']}, {expense:['x'.repeat(41)], income:['A']}, {expense:['A']}, []]) {
    assert.throws(() => validateState({...base(), categories}, today), /Categorias inválidas/);
  }
});
test('rejeita lançamento sem categoria', () => {
  assert.throws(() => validateState({...base(), transactions:[{id:'1', type:'expense', date:'2026-12-01', amount:100, description:'X', category:' '}]}, today), /Lançamento inválido/);
});
