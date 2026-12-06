import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { formatMoney, type DealCard, type DealDetail, type DealTaskRow, type FunnelRow } from '@mercearia/contracts';
import { api, can } from '../../lib/api';
import { Drawer, Empty, ErrorBox, Field, Loading, PageHeader } from '../../components/ui';
import { FunnelSettings } from './FunnelSettings';

const tempo = (iso: string) => {
  const h = (Date.now() - new Date(iso).getTime()) / 3_600_000;
  return h < 1 ? 'agora' : h < 24 ? `${Math.floor(h)} h` : `${Math.floor(h / 24)} d`;
};
const fone = (p: string | null) => (p && p.length >= 12 ? `(${p.slice(2, 4)}) ${p.slice(4, -4)}-${p.slice(-4)}` : (p ?? ''));
const iniciais = (n: string | null) => (n ?? '').split(/\s+/).filter(Boolean).slice(0, 2).map((x) => x[0]!.toUpperCase()).join('');

/** Funil (CRM) no modelo da Aritana: quadro por etapa, cards que andam sozinhos, tarefas e gatilhos. */
export function FunnelScreen() {
  const qc = useQueryClient();
  const funis = useQuery({ queryKey: ['funis'], queryFn: () => api<FunnelRow[]>('/funnels') });
  const [funilId, setFunilId] = useState<string | null>(() => localStorage.getItem('mercearia.funil'));
  const funil = funis.data?.find((f) => f.id === funilId) ?? funis.data?.[0] ?? null;
  useEffect(() => {
    if (funil) localStorage.setItem('mercearia.funil', funil.id);
  }, [funil?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const [busca, setBusca] = useState('');
  const [resp, setResp] = useState('');
  const [aberto, setAberto] = useState<string | null>(null);
  const [novo, setNovo] = useState(false);
  const [config, setConfig] = useState(false);
  const [tarefas, setTarefas] = useState(false);
  const cards = useQuery({
    queryKey: ['funil', funil?.id, busca, resp],
    queryFn: () => api<DealCard[]>(`/funnels/${funil!.id}/deals?busca=${encodeURIComponent(busca)}&responsavel=${resp}`),
    enabled: !!funil,
    refetchInterval: 30_000,
  });
  const minhas = useQuery({ queryKey: ['funil-tarefas'], queryFn: () => api<DealTaskRow[]>('/funnels/tasks'), refetchInterval: 60_000 });
  const mover = useMutation({
    mutationFn: (d: { id: string; stageId: string }) => api<DealDetail>(`/funnels/deals/${d.id}`, { method: 'PATCH', json: { stageId: d.stageId } }),
    onMutate: (d) => {
      qc.setQueryData<DealCard[]>(['funil', funil?.id, busca, resp], (xs) => xs?.map((c) => (c.id === d.id ? { ...c, stageId: d.stageId, stageEnteredAt: new Date().toISOString() } : c)));
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['funis'] }).then(() => qc.invalidateQueries({ queryKey: ['funil'] })),
  });
  const sync = useMutation({ mutationFn: () => api('/funnels/sync', { method: 'POST' }), onSuccess: () => qc.invalidateQueries() });
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const porEtapa = useMemo(() => {
    const m = new Map<string, DealCard[]>();
    for (const c of cards.data ?? []) m.set(c.stageId, [...(m.get(c.stageId) ?? []), c]);
    return m;
  }, [cards.data]);
  const gestao = can('settings.manage');
  const podeMexer = can('customer.manage');
  const atrasadas = (minhas.data ?? []).filter((t) => t.dueAt && new Date(t.dueAt) < new Date()).length;

  const soltar = (e: DragEvent, stageId: string) => {
    e.preventDefault();
    setSobre(null);
    const id = e.dataTransfer.getData('text/plain') || arrastando;
    setArrastando(null);
    const c = cards.data?.find((x) => x.id === id);
    if (c && c.stageId !== stageId) mover.mutate({ id: c.id, stageId });
  };

  if (funis.isLoading) return <Loading />;
  return (
    <div className="space-y-4">
      <PageHeader
        title="Funil"
        subtitle={funil?.description ?? 'Cards de cada cliente e parceiro, do primeiro contato à recompra.'}
        action={
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" onClick={() => setTarefas(true)}>
              Tarefas{minhas.data?.length ? ` (${minhas.data.length})` : ''}
              {atrasadas > 0 && <span className="ml-1 rounded-full bg-red-100 px-1.5 text-xs text-red-700">{atrasadas} atrasada(s)</span>}
            </button>
            {podeMexer && <button className="btn-ghost" disabled={sync.isPending} onClick={() => sync.mutate()} title="Os funis andam sozinhos (atendimento a cada 30 s; clientes e parceiros todo dia às 6h). Este botão atualiza agora.">{sync.isPending ? 'Atualizando…' : 'Atualizar agora'}</button>}
            {gestao && <button className="btn-ghost" onClick={() => setConfig(true)}>Etapas e gatilhos</button>}
            {podeMexer && funil && <button className="btn-primary" onClick={() => setNovo(true)}>Novo card</button>}
          </div>
        }
      />
      <ErrorBox error={funis.error ?? cards.error ?? mover.error ?? sync.error} />
      <div className="flex flex-wrap items-center gap-2 border-b border-slate-200">
        {funis.data?.map((f) => (
          <button key={f.id} onClick={() => setFunilId(f.id)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${f.id === funil?.id ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}>
            {f.name}
          </button>
        ))}
      </div>
      <div className="flex flex-wrap gap-2">
        <input className="input max-w-xs" placeholder="Buscar por nome ou telefone" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <select className="input w-44" value={resp} onChange={(e) => setResp(e.target.value)}>
          <option value="">Todos os cards</option>
          <option value="eu">Os meus</option>
          <option value="ninguem">Sem responsável</option>
        </select>
      </div>
      {!funil ? (
        <Empty>Nenhum funil.</Empty>
      ) : (
        <div className="flex gap-3 overflow-x-auto pb-4">
          {funil.stages.map((s) => {
            const lista = porEtapa.get(s.id) ?? [];
            const total = lista.reduce((t, c) => t + c.value, 0);
            return (
              <div
                key={s.id}
                className={`flex w-72 shrink-0 flex-col rounded-xl bg-slate-50 ${sobre === s.id ? 'ring-2 ring-brand' : ''}`}
                onDragOver={(e) => { if (podeMexer) { e.preventDefault(); setSobre(s.id); } }}
                onDragLeave={() => setSobre((x) => (x === s.id ? null : x))}
                onDrop={(e) => soltar(e, s.id)}
              >
                <div className="border-t-4 px-3 py-2" style={{ borderColor: s.color }}>
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-medium text-ink">{s.name}</span>
                    <span className="text-xs text-ink-soft">{lista.length}</span>
                  </div>
                  {total > 0 && <span className="text-xs text-ink-soft">{formatMoney(total)}</span>}
                </div>
                <div className="flex max-h-[70vh] min-h-24 flex-col gap-2 overflow-y-auto p-2">
                  {cards.isLoading && <Loading />}
                  {lista.map((c) => (
                    <button
                      key={c.id}
                      draggable={podeMexer}
                      onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); setArrastando(c.id); }}
                      onClick={() => setAberto(c.id)}
                      className={`rounded-lg border border-slate-200 bg-white p-3 text-left text-sm shadow-sm hover:border-brand ${arrastando === c.id ? 'opacity-50' : ''}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="font-medium text-ink">{c.title}</span>
                        {c.assignedName && <span className="shrink-0 rounded-full bg-brand/10 px-1.5 text-xs text-brand" title={c.assignedName}>{iniciais(c.assignedName)}</span>}
                      </div>
                      {c.phone && <p className="text-xs text-ink-soft">{fone(c.phone)}</p>}
                      <div className="mt-1 flex flex-wrap items-center gap-2 text-xs text-ink-soft">
                        {c.value > 0 && <span className="text-ink">{formatMoney(c.value)}</span>}
                        <span title="Tempo nesta etapa">⏱ {tempo(c.stageEnteredAt)}</span>
                        {c.unread > 0 && <span className="rounded-full bg-emerald-100 px-1.5 text-emerald-800">{c.unread} nova(s)</span>}
                        {c.lateTasks > 0 ? <span className="rounded-full bg-red-100 px-1.5 text-red-700">tarefa atrasada</span> : c.openTasks > 0 ? <span>☐ {c.openTasks}</span> : null}
                      </div>
                    </button>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}
      {aberto && <DealDrawer id={aberto} funil={funil!} onClose={() => setAberto(null)} />}
      {novo && funil && <NovoCard funil={funil} onClose={() => setNovo(false)} onCriado={(id) => { setNovo(false); setAberto(id); }} />}
      {config && funil && <FunnelSettings funil={funil} onClose={() => setConfig(false)} />}
      {tarefas && <Tarefas lista={minhas.data ?? []} onAbrir={(id) => { setTarefas(false); setAberto(id); }} onClose={() => setTarefas(false)} />}
    </div>
  );
}

function useEquipe() {
  return useQuery({ queryKey: ['equipe'], queryFn: () => api<Array<{ id: string; name: string }>>('/team'), staleTime: 5 * 60_000 });
}

function DealDrawer({ id, funil, onClose }: { id: string; funil: FunnelRow; onClose: () => void }) {
  const qc = useQueryClient();
  const d = useQuery({ queryKey: ['card', id], queryFn: () => api<DealDetail>(`/funnels/deals/${id}`) });
  const equipe = useEquipe();
  const [nota, setNota] = useState('');
  const [tarefa, setTarefa] = useState({ title: '', due: '' });
  const [valor, setValor] = useState<string | null>(null);
  const [motivo, setMotivo] = useState<string | null>(null);
  const atualizar = (x: DealDetail) => {
    qc.setQueryData(['card', id], x);
    void qc.invalidateQueries({ queryKey: ['funil'] });
    void qc.invalidateQueries({ queryKey: ['funis'] });
    void qc.invalidateQueries({ queryKey: ['funil-tarefas'] });
  };
  const patch = useMutation({ mutationFn: (b: Record<string, unknown>) => api<DealDetail>(`/funnels/deals/${id}`, { method: 'PATCH', json: b }), onSuccess: atualizar });
  const addNota = useMutation({ mutationFn: () => api<DealDetail>(`/funnels/deals/${id}/notes`, { method: 'POST', json: { text: nota } }), onSuccess: (x) => { setNota(''); atualizar(x); } });
  const addTarefa = useMutation({
    mutationFn: () => api<DealDetail>(`/funnels/deals/${id}/tasks`, { method: 'POST', json: { title: tarefa.title, dueAt: tarefa.due ? new Date(tarefa.due).toISOString() : null } }),
    onSuccess: (x) => { setTarefa({ title: '', due: '' }); atualizar(x); },
  });
  const feita = useMutation({ mutationFn: (t: { id: string; done: boolean }) => api<DealDetail>(`/funnels/tasks/${t.id}`, { method: 'PATCH', json: { done: t.done } }), onSuccess: atualizar });
  const excluir = useMutation({ mutationFn: () => api(`/funnels/deals/${id}`, { method: 'DELETE' }), onSuccess: () => { void qc.invalidateQueries(); onClose(); } });
  const pode = can('customer.manage');
  const x = d.data;
  return (
    <Drawer title={x?.title ?? 'Card'} onClose={onClose} wide>
      {!x ? (
        <><ErrorBox error={d.error} /><Loading /></>
      ) : (
        <div className="space-y-5 text-sm">
          <ErrorBox error={patch.error ?? addNota.error ?? addTarefa.error ?? feita.error ?? excluir.error} />
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Etapa">
              <select className="input" disabled={!pode} value={x.stageId} onChange={(e) => {
                const s = funil.stages.find((y) => y.id === e.target.value);
                if (s?.outcome === 'perdido') setMotivo('');
                patch.mutate({ stageId: e.target.value });
              }}>
                {funil.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            </Field>
            <Field label="Responsável">
              <select className="input" disabled={!pode} value={x.assignedTo ?? ''} onChange={(e) => patch.mutate({ assignedTo: e.target.value || null })}>
                <option value="">Ninguém</option>
                {equipe.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            </Field>
            <Field label="Valor (R$)">
              <input className="input" inputMode="decimal" disabled={!pode} value={valor ?? String(x.value).replace('.', ',')} onChange={(e) => setValor(e.target.value)} onBlur={() => { if (valor !== null) { patch.mutate({ value: Number(valor.replace(/\./g, '').replace(',', '.')) || 0 }); setValor(null); } }} />
            </Field>
            <Field label="Telefone">
              <p className="py-2 text-ink">{x.phone ? fone(x.phone) : '—'}</p>
            </Field>
          </div>
          {(motivo !== null || x.status === 'perdido') && (
            <Field label="Motivo da perda">
              <input className="input" disabled={!pode} placeholder="Ex.: achou caro, comprou em outro lugar" value={motivo ?? x.lostReason ?? ''} onChange={(e) => setMotivo(e.target.value)} onBlur={() => { if (motivo !== null) patch.mutate({ lostReason: motivo || null }); }} />
            </Field>
          )}
          <div className="flex flex-wrap gap-2">
            {x.conversationId && <Link className="btn-ghost" to={`/whatsapp?c=${x.conversationId}`}>Abrir conversa{x.unread ? ` (${x.unread} nova)` : ''}</Link>}
            {x.customerId && <Link className="btn-ghost" to={`/clientes/${x.customerId}`}>Ficha da cliente{x.customerName ? `: ${x.customerName}` : ''}</Link>}
            {x.partnerId && <Link className="btn-ghost" to="/parceiros">Parceiro{x.partnerName ? `: ${x.partnerName}` : ''}</Link>}
          </div>
          {x.others.length > 0 && (
            <p className="text-xs text-ink-soft">Também está em: {x.others.map((o) => `${o.funnelName} › ${o.stageName}`).join(' · ')}</p>
          )}

          <section className="space-y-2">
            <h3 className="font-medium text-ink">Tarefas</h3>
            {x.tasks.length === 0 && <p className="text-ink-soft">Nenhuma tarefa.</p>}
            {x.tasks.map((t) => (
              <label key={t.id} className={`flex items-start gap-2 ${t.doneAt ? 'text-ink-soft line-through' : ''}`}>
                <input type="checkbox" className="mt-0.5" disabled={!pode} checked={!!t.doneAt} onChange={(e) => feita.mutate({ id: t.id, done: e.target.checked })} />
                <span>
                  {t.title}
                  {t.dueAt && <span className={`ml-2 text-xs ${!t.doneAt && new Date(t.dueAt) < new Date() ? 'text-red-700' : 'text-ink-soft'}`}>{new Date(t.dueAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>}
                  {t.assignedName && <span className="ml-2 text-xs text-ink-soft">· {t.assignedName}</span>}
                </span>
              </label>
            ))}
            {pode && (
              <div className="flex flex-wrap gap-2">
                <input className="input min-w-48 flex-1" placeholder="Nova tarefa (ex.: ligar amanhã)" value={tarefa.title} onChange={(e) => setTarefa({ ...tarefa, title: e.target.value })} />
                <input className="input w-52" type="datetime-local" value={tarefa.due} onChange={(e) => setTarefa({ ...tarefa, due: e.target.value })} />
                <button className="btn-ghost" disabled={tarefa.title.trim().length < 2 || addTarefa.isPending} onClick={() => addTarefa.mutate()}>Adicionar</button>
              </div>
            )}
          </section>

          <section className="space-y-2">
            <h3 className="font-medium text-ink">Linha do tempo</h3>
            {pode && (
              <div className="flex gap-2">
                <textarea className="input flex-1" rows={2} placeholder="Escrever uma nota" value={nota} onChange={(e) => setNota(e.target.value)} />
                <button className="btn-primary self-end" disabled={!nota.trim() || addNota.isPending} onClick={() => addNota.mutate()}>Anotar</button>
              </div>
            )}
            <ul className="space-y-2">
              {x.events.map((e) => (
                <li key={e.id} className={`rounded-lg px-3 py-2 ${e.kind === 'nota' ? 'bg-amber-50' : 'bg-slate-50'}`}>
                  <p className="whitespace-pre-wrap text-ink">{e.text}</p>
                  <p className="text-xs text-ink-soft">{new Date(e.createdAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}{e.userName ? ` · ${e.userName}` : e.kind === 'gatilho' ? ' · gatilho' : e.kind === 'etapa' || e.kind === 'sistema' ? ' · sistema' : ''}</p>
                </li>
              ))}
            </ul>
          </section>
          {can('settings.manage') && (
            <button className="text-xs text-red-700 hover:underline" onClick={() => { if (confirm('Apagar este card e toda a linha do tempo dele?')) excluir.mutate(); }}>Apagar card</button>
          )}
        </div>
      )}
    </Drawer>
  );
}

function NovoCard({ funil, onClose, onCriado }: { funil: FunnelRow; onClose: () => void; onCriado: (id: string) => void }) {
  const [f, setF] = useState({ title: '', phone: '', value: '', stageId: funil.stages[0]?.id ?? '', note: '' });
  const criar = useMutation({
    mutationFn: () => api<DealDetail>('/funnels/deals', { method: 'POST', json: { funnelId: funil.id, stageId: f.stageId, title: f.title, phone: f.phone || null, value: Number(f.value.replace(',', '.')) || 0, note: f.note || undefined } }),
    onSuccess: (d) => onCriado(d.id),
  });
  return (
    <Drawer title={`Novo card · ${funil.name}`} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Nome"><input className="input" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Dra. Ana (nutricionista)" /></Field>
        <Field label="WhatsApp" hint="Se for de uma cliente cadastrada, o card liga na ficha e na conversa dela."><input className="input" value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="84 99999-0000" /></Field>
        <Field label="Etapa">
          <select className="input" value={f.stageId} onChange={(e) => setF({ ...f, stageId: e.target.value })}>{funil.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
        </Field>
        <Field label="Valor (R$, opcional)"><input className="input" inputMode="decimal" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></Field>
        <Field label="Nota (opcional)"><textarea className="input" rows={3} value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} /></Field>
        <ErrorBox error={criar.error} />
        <button className="btn-primary w-full" disabled={f.title.trim().length < 2 || criar.isPending} onClick={() => criar.mutate()}>{criar.isPending ? 'Criando…' : 'Criar card'}</button>
      </div>
    </Drawer>
  );
}

function Tarefas({ lista, onAbrir, onClose }: { lista: DealTaskRow[]; onAbrir: (dealId: string) => void; onClose: () => void }) {
  return (
    <Drawer title="Minhas tarefas" onClose={onClose}>
      {lista.length === 0 ? (
        <Empty>Nenhuma tarefa em aberto.</Empty>
      ) : (
        <ul className="space-y-2 text-sm">
          {lista.map((t) => (
            <li key={t.id}>
              <button className="w-full rounded-lg border border-slate-200 p-3 text-left hover:border-brand" onClick={() => onAbrir(t.dealId)}>
                <p className="font-medium text-ink">{t.title}</p>
                <p className="text-xs text-ink-soft">
                  {t.dealTitle}
                  {t.dueAt && <span className={new Date(t.dueAt) < new Date() ? ' text-red-700' : ''}> · {new Date(t.dueAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}</span>}
                </p>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Drawer>
  );
}
