import { describe, expect, it } from 'vitest';
import { amanha, dentroDaJanela, esperaMs, hojeBR, proximaAbertura } from './ritmo';

const p = { intervalMinS: 90, intervalMaxS: 180, dailyLimit: 100, start: '09:00', end: '17:00', days: [1, 2, 3, 4, 5], batchSize: 10, batchPauseMin: 20 };

describe('ritmo dos disparos', () => {
  it('respeita horário e dias (Brasília)', () => {
    expect(dentroDaJanela(p, new Date('2026-12-21T13:00:00Z'))).toBe(true); // seg 10h
    expect(dentroDaJanela(p, new Date('2026-12-21T20:30:00Z'))).toBe(false); // seg 17h30
    expect(dentroDaJanela(p, new Date('2026-12-26T13:00:00Z'))).toBe(false); // sáb
  });
  it('acha a próxima abertura', () => {
    expect(proximaAbertura(p, new Date('2026-12-21T20:30:00Z'))?.toISOString()).toBe('2026-12-22T12:00:00.000Z');
    expect(proximaAbertura(p, new Date('2026-12-26T13:00:00Z'))?.toISOString()).toBe('2026-12-28T12:00:00.000Z');
    expect(proximaAbertura(p, new Date('2026-12-21T10:00:00Z'))?.toISOString()).toBe('2026-12-21T12:00:00.000Z');
  });
  it('dia e amanhã em Brasília', () => {
    expect(hojeBR(new Date('2026-12-22T02:00:00Z'))).toBe('2026-12-21');
    expect(amanha(new Date('2026-12-21T20:00:00Z')).toISOString()).toBe('2026-12-22T03:00:00.000Z');
  });
  it('intervalo aleatório e pausa do lote', () => {
    for (let i = 0; i < 50; i++) {
      const e = esperaMs(p, false);
      expect(e).toBeGreaterThanOrEqual(90_000);
      expect(e).toBeLessThanOrEqual(180_000);
    }
    expect(esperaMs(p, true)).toBeGreaterThanOrEqual(90_000 + 20 * 60_000);
  });
});
