import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { DealCard, DealDetail } from '@mercearia/contracts';
import { api, can } from '../../lib/api';
import { ErrorBox, Loading } from '../../components/ui';
import { AbasCard, Chevrons, Negocio, tempo, useDeal, useFunis } from './deal';

type CardDaConversa = DealCard & { funnelName: string; stageName: string };

/** Card do lead ao lado do chat: escolhe entre os cards da pessoa, mostra etapas, dados, histórico, tarefas e compras. */
export function LeadPanel({ conversationId }: { conversationId: string }) {
  const qc = useQueryClient();
  const cards = useQuery({ queryKey: ['lead', conversationId], queryFn: () => api<CardDaConversa[]>(`/funnels/conversation/${conversationId}`), refetchInterval: 30_000 });
  const funis = useFunis();
  const [sel, setSel] = useState<string | null>(null);
  const [funilNovo, setFunilNovo] = useState('');
  const criar = useMutation({
    mutationFn: () => {
      const f = funis.data?.find((x) => x.id === funilNovo) ?? funis.data?.[0];
      return api<DealDetail>('/funnels/deals', { method: 'POST', json: { funnelId: f!.id, title: 'Novo lead', conversationId } });
    },
    onSuccess: (d) => { setSel(d.id); void qc.invalidateQueries({ queryKey: ['lead', conversationId] }); },
  });
  if (cards.isLoading) return <aside className="card p-4"><Loading /></aside>;
  const lista = cards.data ?? [];
  const atual = lista.find((c) => c.id === sel) ?? lista[0] ?? null;
  return (
    <aside className="card flex max-h-[calc(100vh-230px)] flex-col overflow-hidden">
      <ErrorBox error={cards.error ?? criar.error} />
      {lista.length > 1 && (
        <div className="flex shrink-0 gap-1 overflow-x-auto border-b border-slate-200 p-2">
          {lista.map((c) => (
            <button key={c.id} onClick={() => setSel(c.id)} className={`shrink-0 rounded-full px-2.5 py-1 text-xs ${c.id === atual?.id ? 'bg-brand text-white' : 'bg-cream text-ink-soft'}`} title={`${c.funnelName} › ${c.stageName}`}>
              {c.funnelName.split(' ')[0]} · {c.stageName}
            </button>
          ))}
        </div>
      )}
      {atual ? (
        <CardLateral key={atual.id} id={atual.id} />
      ) : (
        <div className="space-y-3 p-4 text-sm">
          <p className="font-medium text-ink">Card do lead</p>
          <p className="text-ink-soft">Esta conversa ainda não tem card no funil.</p>
          {can('customer.manage') && funis.data && (
            <div className="space-y-2">
              <select className="input" value={funilNovo || funis.data[0]?.id} onChange={(e) => setFunilNovo(e.target.value)}>
                {funis.data.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}
              </select>
              <button className="btn-primary w-full" disabled={criar.isPending} onClick={() => criar.mutate()}>Criar card</button>
            </div>
          )}
        </div>
      )}
    </aside>
  );
}

function CardLateral({ id }: { id: string }) {
  const { d, patch, atualizar } = useDeal(id);
  const funis = useFunis();
  const x = d.data;
  const funil = funis.data?.find((f) => f.id === x?.funnelId);
  if (!x || !funil) return <div className="p-4"><ErrorBox error={d.error} /><Loading /></div>;
  return (
    <div className="flex-1 space-y-3 overflow-y-auto p-3">
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0">
          <input key={x.title} className="w-full bg-transparent font-display text-base text-ink outline-none" defaultValue={x.title} disabled={!can('customer.manage')} onBlur={(e) => { if (e.target.value.trim().length >= 2 && e.target.value !== x.title) patch.mutate({ title: e.target.value.trim() }); }} />
          <p className="text-xs text-ink-soft">
            <span className={`mr-1 rounded px-1.5 py-0.5 text-[10px] font-semibold uppercase ${x.status === 'ganho' ? 'bg-emerald-100 text-emerald-800' : x.status === 'perdido' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>{x.status}</span>
            na etapa há {tempo(x.stageEnteredAt)}
          </p>
        </div>
        <Link className="shrink-0 text-xs text-brand underline" to={`/funil/card/${x.id}`}>abrir ficha</Link>
      </div>
      <ErrorBox error={patch.error} />
      <Chevrons funil={funil} deal={x} compacto onMover={(stageId) => patch.mutate({ stageId })} />
      <AbasCard deal={x} onAtualizar={atualizar} />
      <details className="rounded-lg border border-slate-200 p-2" open>
        <summary className="cursor-pointer text-xs font-semibold uppercase tracking-wider text-ink-soft">Dados do card e da cliente</summary>
        <div className="mt-2"><Negocio funil={funil} deal={x} patch={(b) => patch.mutate(b)} /></div>
      </details>
    </div>
  );
}
