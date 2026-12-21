import { useState } from 'react';
import { DIAS_SEMANA, type Broadcast, type BroadcastPacing } from '@mercearia/contracts';
import { Field } from '../../components/ui';

/** Configuração de envio da tela (padrão igual ao da Aritana). */
export interface ConfigEnvio {
  agendar: boolean;
  quando: string;
  detalhado: boolean;
  min: number;
  max: number;
  limite: string;
  inicio: string;
  fim: string;
  dias: number[];
  lotes: boolean;
  loteTamanho: number;
  lotePausa: number;
  ia: boolean;
}

export function useConfigEnvio() {
  return useState<ConfigEnvio>({ agendar: false, quando: '', detalhado: true, min: 90, max: 180, limite: '100', inicio: '09:00', fim: '17:00', dias: [1, 2, 3, 4, 5], lotes: true, loteTamanho: 10, lotePausa: 20, ia: true });
}

/** Campos para mandar ao POST /broadcasts. */
export function corpoDoEnvio(c: ConfigEnvio) {
  const pacing: BroadcastPacing | null = c.detalhado
    ? { intervalMinS: c.min, intervalMaxS: c.max, dailyLimit: Number(c.limite) || null, start: c.inicio, end: c.fim, days: c.dias, batchSize: c.lotes ? c.loteTamanho : null, batchPauseMin: c.lotes ? c.lotePausa : null }
    : null;
  return { pacing, aiOnReply: c.ia, scheduledAt: c.agendar && c.quando ? new Date(c.quando).toISOString() : null };
}

/** O que está errado na configuração (para travar o botão). */
export function problemaNoEnvio(c: ConfigEnvio): string | null {
  if (c.agendar && !c.quando) return 'Escolha a data e a hora do agendamento.';
  if (c.agendar && new Date(c.quando).getTime() < Date.now()) return 'A data do agendamento já passou.';
  if (!c.detalhado) return null;
  if (c.min < 5 || c.max < c.min) return 'O intervalo máximo tem que ser maior ou igual ao mínimo (mínimo 5 segundos).';
  if (c.fim <= c.inicio) return 'A hora de fim tem que ser depois da hora de início.';
  if (!c.dias.length) return 'Marque pelo menos um dia.';
  if (c.lotes && (c.loteTamanho < 1 || c.lotePausa < 1)) return 'Preencha o tamanho do lote e a pausa.';
  return null;
}

const minutos = (h: string) => Number(h.slice(0, 2)) * 60 + Number(h.slice(3, 5));

/** Quantas mensagens cabem num dia com essa configuração. */
export function capacidadeDia(c: ConfigEnvio) {
  if (!c.detalhado || c.fim <= c.inicio) return null;
  const media = (c.min + c.max) / 2 + (c.lotes && c.loteTamanho ? (c.lotePausa * 60) / c.loteTamanho : 0);
  const cabe = Math.max(1, Math.floor(((minutos(c.fim) - minutos(c.inicio)) * 60) / Math.max(media, 1)));
  return Number(c.limite) ? Math.min(cabe, Number(c.limite)) : cabe;
}

export function QuandoEComo({ c, set, total }: { c: ConfigEnvio; set: (c: ConfigEnvio) => void; total?: number }) {
  const [aberto, setAberto] = useState(false);
  const cap = capacidadeDia(c);
  const erro = problemaNoEnvio(c);
  return (
    <div className="space-y-4">
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Quando e como</div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.agendar} onChange={(e) => set({ ...c, agendar: e.target.checked })} /> <b>Agendar envio</b> <span className="text-ink-soft">(defina data e hora para começar sozinho)</span></label>
        {c.agendar && <input type="datetime-local" className="input max-w-xs" value={c.quando} onChange={(e) => set({ ...c, quando: e.target.value })} />}
        <button type="button" className="btn-ghost !px-3 !py-1 text-xs" onClick={() => setAberto(!aberto)}>{aberto ? '▾' : '▸'} Configurações de envio</button>
        {!aberto && <p className="text-xs text-ink-soft">{resumoRitmo(c)}</p>}
        {aberto && (
          <div className="space-y-3 rounded-lg border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.detalhado} onChange={(e) => set({ ...c, detalhado: e.target.checked })} /> Intervalo, horário, dias e limite <span className="text-ink-soft">(recomendado no QR code, imita uma pessoa enviando)</span></label>
            {c.detalhado ? (
              <>
                <div className="grid gap-3 sm:grid-cols-3">
                  <Field label="Intervalo mínimo (seg)"><input type="number" min={5} className="input" value={c.min} onChange={(e) => set({ ...c, min: Number(e.target.value) })} /></Field>
                  <Field label="Intervalo máximo (seg)"><input type="number" min={5} className="input" value={c.max} onChange={(e) => set({ ...c, max: Number(e.target.value) })} /></Field>
                  <Field label="Limite diário de mensagens" hint="Vazio = sem limite"><input type="number" min={1} className="input" value={c.limite} onChange={(e) => set({ ...c, limite: e.target.value })} /></Field>
                  <Field label="Hora início"><input type="time" className="input" value={c.inicio} onChange={(e) => set({ ...c, inicio: e.target.value })} /></Field>
                  <Field label="Hora fim"><input type="time" className="input" value={c.fim} onChange={(e) => set({ ...c, fim: e.target.value })} /></Field>
                </div>
                <div>
                  <div className="label">Dias permitidos</div>
                  <div className="flex flex-wrap gap-3">
                    {[1, 2, 3, 4, 5, 6, 0].map((d) => (
                      <label key={d} className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={c.dias.includes(d)} onChange={(e) => set({ ...c, dias: e.target.checked ? [...c.dias, d] : c.dias.filter((x) => x !== d) })} /> {DIAS_SEMANA[d]}</label>
                    ))}
                  </div>
                </div>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.lotes} onChange={(e) => set({ ...c, lotes: e.target.checked })} /> <b>Disparo em lotes</b> <span className="text-ink-soft">(envia X mensagens, pausa por Y minutos e repete)</span></label>
                {c.lotes && (
                  <div className="grid gap-3 sm:grid-cols-3">
                    <Field label="Mensagens por lote"><input type="number" min={1} className="input" value={c.loteTamanho} onChange={(e) => set({ ...c, loteTamanho: Number(e.target.value) })} /></Field>
                    <Field label="Pausa entre lotes (min)"><input type="number" min={1} className="input" value={c.lotePausa} onChange={(e) => set({ ...c, lotePausa: Number(e.target.value) })} /></Field>
                  </div>
                )}
              </>
            ) : (
              <p className="text-sm text-ink-soft">Envio rápido: uma mensagem a cada poucos segundos, a qualquer hora. Use só para grupos pequenos.</p>
            )}
          </div>
        )}
        {cap && <p className="text-xs text-ink-soft">Cerca de {cap} mensagem(ns) por dia{total ? ` · ${total} pessoa(s) levam uns ${Math.ceil(total / cap)} dia(s) de envio` : ''}.</p>}
        {erro && <p className="text-sm text-red-700">{erro}</p>}
      </div>
      <div className="space-y-2">
        <div className="text-xs font-semibold uppercase tracking-wide text-ink-soft">Quando responderem</div>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={c.ia} onChange={(e) => set({ ...c, ia: e.target.checked })} /> <b>A IA atende quem responder</b> <span className="text-ink-soft">(até alguém da equipe assumir; desmarcado, a conversa fica para a equipe)</span></label>
      </div>
    </div>
  );
}

function resumoRitmo(c: ConfigEnvio) {
  if (!c.detalhado) return 'Envio rápido, sem horário.';
  const dias = [1, 2, 3, 4, 5, 6, 0].filter((d) => c.dias.includes(d)).map((d) => DIAS_SEMANA[d]).join(', ');
  return `${c.min}–${c.max}s entre mensagens, ${c.inicio}–${c.fim} (${dias})${Number(c.limite) ? `, até ${c.limite}/dia` : ''}${c.lotes ? `, lotes de ${c.loteTamanho} com pausa de ${c.lotePausa} min` : ''}.`;
}

/** Linha de resumo de um disparo já criado. */
export function resumoDisparo(b: Broadcast) {
  const p = b.pacing;
  const partes = [p ? `${p.intervalMinS}–${p.intervalMaxS}s, ${p.start}–${p.end}${p.dailyLimit ? `, até ${p.dailyLimit}/dia` : ''}${p.batchSize ? `, lotes de ${p.batchSize} (pausa ${p.batchPauseMin} min)` : ''}` : 'envio rápido'];
  if (b.aiOnReply) partes.push('IA nas respostas');
  if (b.status === 'agendado' && b.scheduledAt) partes.push(`começa ${new Date(b.scheduledAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}`);
  if (b.status === 'enviando' && b.nextAt && new Date(b.nextAt) > new Date()) partes.push(`próxima ${new Date(b.nextAt).toLocaleString('pt-BR', { weekday: 'short', hour: '2-digit', minute: '2-digit' })}`);
  return partes.join(' · ');
}
