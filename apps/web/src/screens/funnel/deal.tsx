import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { CUSTOMER_GOALS, DEAL_FIELDS, DEAL_TAGS, formatMoney, type DealDetail, type FunnelRow } from '@mercearia/contracts';
import { api, can } from '../../lib/api';

/** Peças do card do lead (varejo), usadas na ficha do card e ao lado da conversa do WhatsApp. */

export const tempo = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h < 1 ? 'agora' : h < 24 ? `${Math.floor(h)} h` : h < 48 ? 'ontem' : `${Math.floor(h / 24)} d`;
};
export const fone = (p: string | null) => (p && p.length >= 12 ? `(${p.slice(2, 4)}) ${p.slice(4, -4)}-${p.slice(-4)}` : (p ?? ''));
export const iniciais = (n: string | null) => (n ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join('');
const data = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');
const dataHora = (iso: string) => new Date(iso).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' });

export function Avatar({ nome, title }: { nome: string | null; title?: string }) {
  return (
    <span title={title ?? nome ?? 'Sem responsável'} className={`grid h-7 w-7 shrink-0 place-items-center rounded-full text-xs font-semibold ${nome ? 'bg-brand text-white' : 'bg-slate-300 text-white'}`}>
      {nome ? iniciais(nome) : '?'}
    </span>
  );
}

export function useEquipe() {
  return useQuery({ queryKey: ['equipe'], queryFn: () => api<Array<{ id: string; name: string }>>('/team'), staleTime: 5 * 60_000 });
}

export function useFunis() {
  return useQuery({ queryKey: ['funis'], queryFn: () => api<FunnelRow[]>('/funnels') });
}

/** Um card: carrega, e as mutações que atualizam o card e o quadro. */
export function useDeal(id: string) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ['card', id], queryFn: () => api<DealDetail>(`/funnels/deals/${id}`), refetchInterval: 30_000 });
  const atualizar = (x: DealDetail) => {
    qc.setQueryData(['card', id], x);
    void qc.invalidateQueries({ queryKey: ['funil'] });
    void qc.invalidateQueries({ queryKey: ['funis'] });
    void qc.invalidateQueries({ queryKey: ['funil-tarefas'] });
    void qc.invalidateQueries({ queryKey: ['crm-resumo'] });
    void qc.invalidateQueries({ queryKey: ['lead'] });
  };
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api<DealDetail>(`/funnels/deals/${id}`, { method: 'PATCH', json: b }), onSuccess: atualizar });
  return { d, patch, atualizar };
}

/** Etapas em setas (clicar move o card). */
export function Chevrons({ funil, deal, onMover, compacto }: { funil: FunnelRow; deal: DealDetail; onMover: (stageId: string) => void; compacto?: boolean }) {
  const idx = funil.stages.findIndex((s) => s.id === deal.stageId);
  const pode = can('customer.manage');
  return (
    <div className={`flex overflow-x-auto pb-1 ${compacto ? 'gap-0.5' : 'gap-1'}`}>
      {funil.stages.map((s, i) => {
        const atual = s.id === deal.stageId;
        const passou = i < idx && s.outcome === 'aberta';
        return (
          <button
            key={s.id}
            disabled={!pode || atual}
            onClick={() => onMover(s.id)}
            title={s.name}
            style={{ clipPath: i === 0 ? 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%)' : 'polygon(0 0, calc(100% - 10px) 0, 100% 50%, calc(100% - 10px) 100%, 0 100%, 10px 50%)', ...(atual ? { background: s.color } : {}) }}
            className={`min-w-0 shrink-0 truncate font-medium ${compacto ? 'max-w-[7.5rem] px-4 py-1.5 text-[11px]' : 'max-w-[10rem] px-6 py-2.5 text-sm'} ${atual ? 'text-white' : passou ? 'bg-brand/15 text-ink' : 'bg-slate-100 text-ink-soft hover:bg-slate-200'}`}
          >
            {s.name}
          </button>
        );
      })}
    </div>
  );
}

/** Coluna "Negócio (card)": etapa, responsável, valor, campos de varejo, etiquetas e a cliente. */
export function Negocio({ funil, deal, patch }: { funil: FunnelRow; deal: DealDetail; patch: (b: Record<string, unknown>) => void }) {
  const equipe = useEquipe();
  const pode = can('customer.manage');
  const [valor, setValor] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const [tag, setTag] = useState('');
  const etapa = funil.stages.find((s) => s.id === deal.stageId);
  const linha = (rotulo: string, conteudo: React.ReactNode) => (
    <div className="grid grid-cols-[minmax(0,9rem)_1fr] items-center gap-2 border-b border-slate-100 py-1.5">
      <span className="text-ink-soft">{rotulo}</span>
      <div className="min-w-0">{conteudo}</div>
    </div>
  );
  const c = deal.customer;
  return (
    <div className="space-y-4 text-sm">
      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-soft">Negócio (card)</p>
        {linha('Funil', <span className="text-ink">{deal.funnelName}</span>)}
        {linha('Etapa', <span className="font-medium" style={{ color: etapa?.color }}>{etapa?.name}</span>)}
        {linha(
          'Responsável',
          <select className="w-full bg-transparent text-ink outline-none" disabled={!pode} value={deal.assignedTo ?? ''} onChange={(e) => patch({ assignedTo: e.target.value || null })}>
            <option value="">Ninguém</option>
            {equipe.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
          </select>,
        )}
        {linha(
          'Valor (R$)',
          <input className="w-full bg-transparent text-ink outline-none" inputMode="decimal" disabled={!pode} value={valor ?? deal.value.toFixed(2).replace('.', ',')} onChange={(e) => setValor(e.target.value)} onBlur={() => { if (valor !== null) { patch({ value: Number(valor.replace(/\./g, '').replace(',', '.')) || 0 }); setValor(null); } }} />,
        )}
        {linha('Telefone', deal.phone ? <a className="text-ink hover:underline" href={`tel:+${deal.phone}`}>{fone(deal.phone)}</a> : <span className="text-ink-soft">—</span>)}
        {DEAL_FIELDS.map((f) =>
          linha(
            f.label,
            f.options ? (
              <select className="w-full bg-transparent text-ink outline-none" disabled={!pode} value={deal.extra[f.key] ?? ''} onChange={(e) => patch({ extra: { [f.key]: e.target.value } })}>
                <option value="">—</option>
                {f.options.map((o) => <option key={o}>{o}</option>)}
                {deal.extra[f.key] && !f.options.includes(deal.extra[f.key]!) && <option>{deal.extra[f.key]}</option>}
              </select>
            ) : (
              <input key={deal.extra[f.key] ?? ''} className="w-full bg-transparent text-ink outline-none placeholder:text-ink-soft" disabled={!pode} placeholder="—" defaultValue={deal.extra[f.key] ?? ''} onBlur={(e) => { if (e.target.value !== (deal.extra[f.key] ?? '')) patch({ extra: { [f.key]: e.target.value } }); }} />
            ),
          ),
        )}
        {deal.status === 'perdido' &&
          linha('Motivo da perda', <input className="w-full bg-transparent text-ink outline-none placeholder:text-ink-soft" disabled={!pode} placeholder="Ex.: achou caro" value={motivo ?? deal.lostReason ?? ''} onChange={(e) => setMotivo(e.target.value)} onBlur={() => { if (motivo !== null) { patch({ lostReason: motivo || null }); setMotivo(null); } }} />)}
      </div>

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-soft">Etiquetas</p>
        <div className="flex flex-wrap gap-1">
          {deal.tags.map((t) => (
            <span key={t} className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-xs text-amber-900">
              {t}
              {pode && <button aria-label={`Tirar ${t}`} onClick={() => patch({ tags: deal.tags.filter((x) => x !== t) })}>×</button>}
            </span>
          ))}
        </div>
        {pode && (
          <div className="mt-1 flex gap-1">
            <input className="input py-1 text-xs" list="etiquetas-card" placeholder="+ etiqueta" value={tag} onChange={(e) => setTag(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && tag.trim()) { patch({ tags: [...deal.tags, tag.trim()] }); setTag(''); } }} />
            <datalist id="etiquetas-card">{DEAL_TAGS.map((t) => <option key={t} value={t} />)}</datalist>
          </div>
        )}
      </div>

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wider text-ink-soft">Cliente</p>
        {c ? (
          <>
            {linha('Nome', <Link className="text-brand hover:underline" to={`/clientes/${c.id}`}>{c.name}</Link>)}
            {linha('Clube', c.isMember ? <span className="text-emerald-700">Membro{c.memberCode ? ` · ${c.memberCode}` : ''}</span> : <span className="text-ink-soft">Não é membro</span>)}
            {c.cashback > 0 && linha('Cashback', <span className="text-ink">{formatMoney(c.cashback)}</span>)}
            {linha('Objetivo', <span className="text-ink">{c.goal ? (CUSTOMER_GOALS[c.goal as keyof typeof CUSTOMER_GOALS] ?? c.goal) : '—'}</span>)}
            {c.birthDate && linha('Aniversário', <span className="text-ink">{c.birthDate.slice(8, 10)}/{c.birthDate.slice(5, 7)}</span>)}
            {c.partnerName && linha('Indicada por', <span className="text-ink">{c.partnerName}</span>)}
            {linha('Compras', <span className="text-ink">{c.purchases} · {formatMoney(c.totalSpent)}</span>)}
          </>
        ) : (
          <p className="text-ink-soft">Sem cadastro ligado. {deal.conversationId ? 'Use "Vincular cliente" na conversa.' : ''}</p>
        )}
      </div>
      {deal.others.length > 0 && <p className="text-xs text-ink-soft">Também está em: {deal.others.map((o) => `${o.funnelName} › ${o.stageName}`).join(' · ')}</p>}
    </div>
  );
}

/** Histórico com notas (a nota é escrita aqui e fica marcada em amarelo). */
export function Historico({ deal, onAtualizar }: { deal: DealDetail; onAtualizar: (d: DealDetail) => void }) {
  const [nota, setNota] = useState('');
  const add = useMutation({ mutationFn: () => api<DealDetail>(`/funnels/deals/${deal.id}/notes`, { method: 'POST', json: { text: nota } }), onSuccess: (x) => { setNota(''); onAtualizar(x); } });
  const [so, setSo] = useState<'tudo' | 'notas'>('tudo');
  const lista = deal.events.filter((e) => so === 'tudo' || e.kind === 'nota');
  return (
    <div className="space-y-3 text-sm">
      {can('customer.manage') && (
        <div className="space-y-2">
          <textarea className="input" rows={3} placeholder="Escrever uma nota (o que ela pediu, preferências, combinados…)" value={nota} onChange={(e) => setNota(e.target.value)} />
          <div className="flex items-center gap-2">
            <button className="btn-primary" disabled={!nota.trim() || add.isPending} onClick={() => add.mutate()}>Salvar nota</button>
            <span className="flex-1" />
            <button className={`text-xs ${so === 'tudo' ? 'font-semibold text-ink' : 'text-ink-soft'}`} onClick={() => setSo('tudo')}>Tudo</button>
            <button className={`text-xs ${so === 'notas' ? 'font-semibold text-ink' : 'text-ink-soft'}`} onClick={() => setSo('notas')}>Só notas</button>
          </div>
        </div>
      )}
      <ul className="space-y-2">
        {lista.map((e) => (
          <li key={e.id} className={`rounded-lg px-3 py-2 ${e.kind === 'nota' ? 'border border-amber-200 bg-amber-50' : 'bg-slate-50'}`}>
            <p className="whitespace-pre-wrap text-ink">{e.kind === 'nota' ? '📝 ' : e.kind === 'gatilho' ? '⚡ ' : e.kind === 'tarefa' ? '☑ ' : ''}{e.text}</p>
            <p className="text-xs text-ink-soft">{dataHora(e.createdAt)}{e.userName ? ` · ${e.userName}` : e.kind === 'gatilho' ? ' · gatilho' : ' · sistema'}</p>
          </li>
        ))}
        {!lista.length && <li className="text-ink-soft">Nada por aqui ainda.</li>}
      </ul>
    </div>
  );
}

export function Tarefas({ deal, onAtualizar }: { deal: DealDetail; onAtualizar: (d: DealDetail) => void }) {
  const equipe = useEquipe();
  const [t, setT] = useState({ title: '', due: '', assignedTo: '' });
  const add = useMutation({
    mutationFn: () => api<DealDetail>(`/funnels/deals/${deal.id}/tasks`, { method: 'POST', json: { title: t.title, dueAt: t.due ? new Date(t.due).toISOString() : null, assignedTo: t.assignedTo || null } }),
    onSuccess: (x) => { setT({ title: '', due: '', assignedTo: '' }); onAtualizar(x); },
  });
  const feita = useMutation({ mutationFn: (x: { id: string; done: boolean }) => api<DealDetail>(`/funnels/tasks/${x.id}`, { method: 'PATCH', json: { done: x.done } }), onSuccess: onAtualizar });
  const pode = can('customer.manage');
  const atalho = (h: number) => {
    const d = new Date(Date.now() + h * 3_600_000);
    d.setMinutes(0, 0, 0);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
  };
  return (
    <div className="space-y-3 text-sm">
      {pode && (
        <div className="space-y-2 rounded-lg border border-slate-200 p-3">
          <input className="input" placeholder="Nova tarefa (ex.: ligar para oferecer o whey novo)" value={t.title} onChange={(e) => setT({ ...t, title: e.target.value })} />
          <div className="flex flex-wrap items-center gap-2">
            <input className="input w-52" type="datetime-local" value={t.due} onChange={(e) => setT({ ...t, due: e.target.value })} />
            <button className="text-xs text-brand underline" onClick={() => setT({ ...t, due: atalho(2) })}>daqui 2 h</button>
            <button className="text-xs text-brand underline" onClick={() => setT({ ...t, due: atalho(24) })}>amanhã</button>
            <button className="text-xs text-brand underline" onClick={() => setT({ ...t, due: atalho(24 * 7) })}>1 semana</button>
            <select className="input w-44" value={t.assignedTo} onChange={(e) => setT({ ...t, assignedTo: e.target.value })}>
              <option value="">Para mim</option>
              {equipe.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
            </select>
            <button className="btn-primary" disabled={t.title.trim().length < 2 || add.isPending} onClick={() => add.mutate()}>Criar</button>
          </div>
        </div>
      )}
      {deal.tasks.length === 0 && <p className="text-ink-soft">Nenhuma tarefa.</p>}
      {deal.tasks.map((x) => {
        const atrasada = !x.doneAt && x.dueAt && new Date(x.dueAt) < new Date();
        return (
          <label key={x.id} className={`flex items-start gap-2 rounded-lg px-3 py-2 ${atrasada ? 'bg-red-50' : 'bg-slate-50'} ${x.doneAt ? 'text-ink-soft line-through' : ''}`}>
            <input type="checkbox" className="mt-0.5" disabled={!pode} checked={!!x.doneAt} onChange={(e) => feita.mutate({ id: x.id, done: e.target.checked })} />
            <span>
              {x.title}
              <span className={`block text-xs ${atrasada ? 'text-red-700' : 'text-ink-soft'}`}>
                {x.dueAt ? dataHora(x.dueAt) : 'sem prazo'}{x.assignedName ? ` · ${x.assignedName}` : ''}{atrasada ? ' · atrasada' : ''}
              </span>
            </span>
          </label>
        );
      })}
    </div>
  );
}

/** Compras da cliente: o que ela leva, quanto gasta e o que está na hora de repor. */
export function Compras({ deal }: { deal: DealDetail }) {
  const c = deal.customer;
  if (!c) return <p className="text-sm text-ink-soft">Sem cliente cadastrada neste card. Vincule a cliente na conversa para ver as compras.</p>;
  if (!c.purchases) return <p className="text-sm text-ink-soft">{c.name} ainda não comprou.</p>;
  const caixa = (rotulo: string, v: string) => (
    <div className="rounded-lg bg-slate-50 p-3">
      <p className="text-xs text-ink-soft">{rotulo}</p>
      <p className="font-display text-lg text-ink">{v}</p>
    </div>
  );
  return (
    <div className="space-y-4 text-sm">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        {caixa('Compras', String(c.purchases))}
        {caixa('Total gasto', formatMoney(c.totalSpent))}
        {caixa('Ticket médio', formatMoney(c.avgTicket))}
        {caixa('Última compra', c.lastPurchase ? data(c.lastPurchase) : '—')}
      </div>
      {c.repurchase.length > 0 && (
        <div>
          <p className="mb-1 font-medium text-ink">Hora de repor</p>
          <ul className="space-y-1">
            {c.repurchase.map((r) => (
              <li key={r.productName} className={`flex justify-between rounded-lg px-3 py-1.5 ${r.late ? 'bg-red-50 text-red-800' : 'bg-amber-50 text-amber-900'}`}>
                <span>{r.productName}</span>
                <span>{r.late ? 'passou de ' : 'por volta de '}{data(`${r.dueDate}T12:00:00`)}</span>
              </li>
            ))}
          </ul>
        </div>
      )}
      <div>
        <p className="mb-1 font-medium text-ink">Últimas compras</p>
        <ul className="divide-y divide-slate-100">
          {c.recentSales.map((v) => (
            <li key={v.id} className="py-2">
              <div className="flex justify-between">
                <span className="text-ink">Venda nº {v.number} · {data(v.date)} · {v.channel}</span>
                <span className="font-medium text-ink">{formatMoney(v.total)}</span>
              </div>
              <p className="text-xs text-ink-soft">{v.items}</p>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** Abas Histórico / Tarefas / Compras (e Conversa, quando a ficha mostra o chat). */
export function AbasCard({ deal, onAtualizar, conversa }: { deal: DealDetail; onAtualizar: (d: DealDetail) => void; conversa?: React.ReactNode }) {
  const abas = [...(conversa ? [['conversa', 'Conversa'] as const] : []), ['historico', `Histórico (${deal.events.length})`] as const, ['tarefas', `Tarefas${deal.openTasks ? ` (${deal.openTasks})` : ''}`] as const, ['compras', 'Compras'] as const];
  const [aba, setAba] = useState<string>(abas[0]![0]);
  return (
    <div className="flex min-h-0 flex-col">
      <div className="mb-3 flex gap-1 overflow-x-auto border-b border-slate-200">
        {abas.map(([k, t]) => (
          <button key={k} onClick={() => setAba(k)} className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm font-medium ${aba === k ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}>
            {t}
            {k === 'tarefas' && deal.lateTasks > 0 && <span className="ml-1 rounded-full bg-red-100 px-1.5 text-xs text-red-700">{deal.lateTasks}</span>}
          </button>
        ))}
      </div>
      {aba === 'conversa' && conversa}
      {aba === 'historico' && <Historico deal={deal} onAtualizar={onAtualizar} />}
      {aba === 'tarefas' && <Tarefas deal={deal} onAtualizar={onAtualizar} />}
      {aba === 'compras' && <Compras deal={deal} />}
    </div>
  );
}
