import type { BroadcastPacing } from '@mercearia/contracts';

/** Brasília (sem horário de verão). */
const FUSO_MS = 3 * 3600_000;
const minutos = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Dia de hoje em Brasília (AAAA-MM-DD). */
export function hojeBR(agora = new Date()) {
  return new Date(agora.getTime() - FUSO_MS).toISOString().slice(0, 10);
}

/** Está no horário e num dia permitido? */
export function dentroDaJanela(p: BroadcastPacing, agora = new Date()) {
  const local = new Date(agora.getTime() - FUSO_MS);
  const min = local.getUTCHours() * 60 + local.getUTCMinutes();
  return p.days.includes(local.getUTCDay()) && min >= minutos(p.start) && min < minutos(p.end);
}

/** Primeiro instante, a partir de `de`, em que pode mandar. Null se a janela é impossível. */
export function proximaAbertura(p: BroadcastPacing, de = new Date()): Date | null {
  if (!p.days.length || minutos(p.end) <= minutos(p.start)) return null;
  if (dentroDaJanela(p, de)) return de;
  const local = new Date(de.getTime() - FUSO_MS);
  for (let d = 0; d <= 8; d++) {
    const dia = new Date(Date.UTC(local.getUTCFullYear(), local.getUTCMonth(), local.getUTCDate() + d));
    if (!p.days.includes(dia.getUTCDay())) continue;
    const abre = new Date(dia.getTime() + minutos(p.start) * 60_000 + FUSO_MS);
    const fecha = new Date(dia.getTime() + minutos(p.end) * 60_000 + FUSO_MS);
    if (fecha <= de) continue;
    return abre > de ? abre : de;
  }
  return null;
}

/** Início do dia seguinte (00:00 de Brasília). */
export function amanha(agora = new Date()) {
  const h = hojeBR(agora);
  return new Date(Date.UTC(Number(h.slice(0, 4)), Number(h.slice(5, 7)) - 1, Number(h.slice(8, 10)) + 1) + FUSO_MS);
}

/** Espera até a próxima mensagem: intervalo aleatório + pausa do lote, se fechou um lote. */
export function esperaMs(p: BroadcastPacing, fechouLote: boolean) {
  const base = (p.intervalMinS + Math.random() * Math.max(0, p.intervalMaxS - p.intervalMinS)) * 1000;
  return base + (fechouLote ? (p.batchPauseMin ?? 0) * 60_000 : 0);
}
