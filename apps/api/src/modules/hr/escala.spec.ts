import { describe, expect, it } from 'vitest';
import { turnoDoDia } from './hr.service';

const semana = (marca: string) => ['dom', 'seg', 'ter', 'qua', 'qui', 'sex', 'sab'].map((d) => `${marca}-${d}`);

describe('turnoDoDia', () => {
  it('escala semanal usa o dia da semana', () => {
    expect(turnoDoDia(semana('a'), null, '2026-12-03')).toBe('a-qui');
  });
  it('rodízio de 2 semanas alterna a partir do domingo de início, também antes dele', () => {
    const dias = [...semana('s1'), ...semana('s2')];
    const ini = new Date('2026-11-29T00:00:00Z');
    expect(turnoDoDia(dias, ini, '2026-12-03')).toBe('s1-qui');
    expect(turnoDoDia(dias, ini, '2026-12-10')).toBe('s2-qui');
    expect(turnoDoDia(dias, ini, '2026-12-17')).toBe('s1-qui');
    expect(turnoDoDia(dias, ini, '2026-11-26')).toBe('s2-qui');
  });
  it('folga vira null', () => {
    expect(turnoDoDia([null, 'x', 'x', 'x', 'x', 'x', null], null, '2026-11-29')).toBeNull();
  });
});
