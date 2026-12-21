import { useEffect, useMemo, useState, type DragEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { DEAL_FIELDS, formatMoney, type BroadcastPreview, type CrmSummary, type DealCard, type DealDetail, type DealTaskRow, type FunnelRow } from '@mercearia/contracts';
import { api, can } from '../../lib/api';
import { Drawer, Empty, ErrorBox, Field, Loading, PageHeader } from '../../components/ui';
import { Disparos } from '../broadcast/BroadcastScreen';
import { corpoDoAnexo, MensagemComAnexo, Modelos, type Anexo } from '../broadcast/Modelos';
import { corpoDoEnvio, problemaNoEnvio, QuandoEComo, useConfigEnvio } from '../broadcast/Envio';
import { Atendimento, Configurar as ConfigurarIa, type Status } from '../whatsapp/WhatsappScreen';
import { Etapas, Gatilhos } from './FunnelSettings';
import { Avatar, fone, tempo, useFunis } from './deal';

const ABAS = [
  ['funis', 'Funis'],
  ['conversas', 'Conversas'],
  ['tarefas', 'Tarefas'],
  ['gatilhos', 'Gatilhos'],
  ['disparos', 'Disparos'],
  ['lote', 'Envios em lote'],
  ['modelos', 'Modelos'],
  ['configurar', 'Configurar'],
] as const;
type Aba = (typeof ABAS)[number][0];
const CAMPOS_NO_CARD = DEAL_FIELDS.filter((f) => f.showOnCard);

/** Central de CRM (no modelo da Aritana): funis, conversas, tarefas, gatilhos, disparos, envios em lote e configuração. */
export function FunnelScreen() {
  const [params, setParams] = useSearchParams();
  const aba = (ABAS.some(([k]) => k === params.get('aba')) ? params.get('aba') : 'funis') as Aba;
  const resumo = useQuery({ queryKey: ['crm-resumo'], queryFn: () => api<CrmSummary>('/funnels/summary'), refetchInterval: 30_000 });
  const funis = useFunis();
  const [funilId, setFunilId] = useState<string | null>(() => localStorage.getItem('mercearia.funil'));
  const funil = funis.data?.find((f) => f.id === funilId) ?? funis.data?.[0] ?? null;
  useEffect(() => {
    if (funil) localStorage.setItem('mercearia.funil', funil.id);
  }, [funil?.id]); // eslint-disable-line react-hooks/exhaustive-deps
  const r = resumo.data;
  const visiveis = ABAS.filter(([k]) => (k === 'disparos' || k === 'lote' || k === 'modelos' ? can('campaign.manage') : k === 'configurar' || k === 'gatilhos' ? can('settings.manage') : true));

  const pills = (
    <div className="flex flex-wrap gap-2">
      {funis.data?.map((f) => (
        <button key={f.id} onClick={() => setFunilId(f.id)} className={`rounded-full px-4 py-1.5 text-sm ${f.id === funil?.id ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-slate-300 hover:ring-brand'}`}>
          {f.name}
        </button>
      ))}
    </div>
  );

  return (
    <div className="space-y-4">
      <PageHeader
        title="CRM"
        subtitle={r ? `${r.waiting} na fila de espera · ${r.mine} conversa(s) com você${r.lateTasks ? ` · ${r.lateTasks} tarefa(s) atrasada(s)` : ''}` : 'Funis, conversas e tarefas da loja'}
      />
      <div className="flex gap-1 overflow-x-auto border-b border-slate-200">
        {visiveis.map(([k, t]) => (
          <button key={k} onClick={() => setParams(k === 'funis' ? {} : { aba: k })} className={`-mb-px flex shrink-0 items-center gap-1.5 border-b-2 px-4 py-2 text-sm font-medium ${aba === k ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}>
            {t}
            {k === 'conversas' && !!r?.openConversations && <span className="rounded-full bg-brand px-1.5 text-xs text-white">{r.openConversations}</span>}
            {k === 'tarefas' && !!r?.openTasks && <span className={`rounded-full px-1.5 text-xs text-white ${r.lateTasks ? 'bg-red-600' : 'bg-slate-400'}`}>{r.openTasks}</span>}
          </button>
        ))}
      </div>
      <ErrorBox error={funis.error} />
      {funis.isLoading ? (
        <Loading />
      ) : aba === 'funis' ? (
        funil && <Quadro funil={funil} pills={pills} />
      ) : aba === 'conversas' ? (
        <Conversas />
      ) : aba === 'tarefas' ? (
        <TarefasAba />
      ) : aba === 'gatilhos' ? (
        <div className="max-w-4xl space-y-4">{pills}{funil && <Gatilhos key={funil.id} funil={funil} />}</div>
      ) : aba === 'disparos' ? (
        <div className="max-w-6xl"><p className="mb-3 text-sm text-ink-soft">Mensagem de WhatsApp para um grupo de clientes (membros, sumidos, aniversariantes…) e quanto voltou em venda.</p><Disparos /></div>
      ) : aba === 'lote' ? (
        <EnvioLote funis={funis.data ?? []} />
      ) : aba === 'modelos' ? (
        <Modelos />
      ) : (
        <ConfigurarAba funis={funis.data ?? []} />
      )}
    </div>
  );
}

// ───────────── Funis (quadro) ─────────────

function Quadro({ funil, pills }: { funil: FunnelRow; pills: React.ReactNode }) {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [busca, setBusca] = useState('');
  const [resp, setResp] = useState('');
  const [novo, setNovo] = useState<string | null>(null);
  const chave = ['funil', funil.id, busca, resp];
  const cards = useQuery({ queryKey: chave, queryFn: () => api<DealCard[]>(`/funnels/${funil.id}/deals?busca=${encodeURIComponent(busca)}&responsavel=${resp}`), refetchInterval: 30_000 });
  const mover = useMutation({
    mutationFn: (d: { id: string; stageId: string }) => api<DealDetail>(`/funnels/deals/${d.id}`, { method: 'PATCH', json: { stageId: d.stageId } }),
    onMutate: (d) => qc.setQueryData<DealCard[]>(chave, (xs) => xs?.map((c) => (c.id === d.id ? { ...c, stageId: d.stageId, stageEnteredAt: new Date().toISOString() } : c))),
    onSettled: () => { void qc.invalidateQueries({ queryKey: ['funis'] }); void qc.invalidateQueries({ queryKey: ['funil'] }); },
  });
  const sync = useMutation({ mutationFn: () => api('/funnels/sync', { method: 'POST' }), onSuccess: () => qc.invalidateQueries() });
  const [arrastando, setArrastando] = useState<string | null>(null);
  const [sobre, setSobre] = useState<string | null>(null);
  const porEtapa = useMemo(() => {
    const m = new Map<string, DealCard[]>();
    for (const c of cards.data ?? []) m.set(c.stageId, [...(m.get(c.stageId) ?? []), c]);
    return m;
  }, [cards.data]);
  const pode = can('customer.manage');
  const soltar = (e: DragEvent, stageId: string) => {
    e.preventDefault();
    setSobre(null);
    const id = e.dataTransfer.getData('text/plain') || arrastando;
    setArrastando(null);
    const c = cards.data?.find((x) => x.id === id);
    if (c && c.stageId !== stageId) mover.mutate({ id: c.id, stageId });
  };
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        {pills}
        <span className="flex-1" />
        <input className="input w-56" placeholder="Buscar nome, telefone…" value={busca} onChange={(e) => setBusca(e.target.value)} />
        <select className="input w-48" value={resp} onChange={(e) => setResp(e.target.value)}>
          <option value="">Todos os responsáveis</option>
          <option value="eu">Os meus</option>
          <option value="ninguem">Sem responsável</option>
        </select>
        {pode && <button className="btn-ghost" disabled={sync.isPending} onClick={() => sync.mutate()} title="Os funis andam sozinhos (atendimento a cada 30 s; clientes e parceiros todo dia às 6h). Este botão atualiza agora.">{sync.isPending ? 'Atualizando…' : '↻ Atualizar'}</button>}
      </div>
      {funil.description && <p className="text-xs text-ink-soft">{funil.description}</p>}
      <ErrorBox error={cards.error ?? mover.error ?? sync.error} />
      <div className="flex gap-3 overflow-x-auto pb-4">
        {funil.stages.map((s) => {
          const lista = porEtapa.get(s.id) ?? [];
          const total = lista.reduce((t, c) => t + c.value, 0);
          return (
            <div
              key={s.id}
              className={`flex w-80 shrink-0 flex-col rounded-xl bg-[#efe7dc] ${sobre === s.id ? 'ring-2 ring-brand' : ''}`}
              onDragOver={(e) => { if (pode) { e.preventDefault(); setSobre(s.id); } }}
              onDragLeave={() => setSobre((x) => (x === s.id ? null : x))}
              onDrop={(e) => soltar(e, s.id)}
            >
              <div className="rounded-t-xl border-t-4 px-3 pb-2 pt-3" style={{ borderColor: s.color }}>
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-semibold text-ink">{s.name}</p>
                    <p className="text-xs text-ink-soft">{lista.length} card(s){total > 0 ? ` · ${formatMoney(total)}` : ''}</p>
                  </div>
                  {pode && <button className="grid h-8 w-8 place-items-center rounded-lg bg-white text-ink shadow-sm hover:text-brand" title={`Novo card em "${s.name}"`} onClick={() => setNovo(s.id)}>+</button>}
                </div>
              </div>
              <div className="flex max-h-[68vh] min-h-24 flex-col gap-2 overflow-y-auto p-2">
                {cards.isLoading && <Loading />}
                {!cards.isLoading && !lista.length && <p className="py-6 text-center text-sm text-ink-soft">Arraste cards para cá</p>}
                {lista.map((c) => (
                  <button
                    key={c.id}
                    draggable={pode}
                    onDragStart={(e) => { e.dataTransfer.setData('text/plain', c.id); setArrastando(c.id); }}
                    onClick={() => navigate(`/funil/card/${c.id}`)}
                    className={`rounded-lg bg-white p-3 text-left text-sm shadow-sm ring-1 ring-transparent hover:ring-brand ${arrastando === c.id ? 'opacity-50' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="font-medium text-ink">{c.title}</span>
                      {c.unread > 0 && <span className="grid h-6 min-w-6 shrink-0 place-items-center rounded-full bg-red-600 px-1.5 text-xs font-semibold text-white">{c.unread}</span>}
                    </div>
                    {c.phone && <p className="text-xs text-ink-soft">{fone(c.phone)}</p>}
                    {CAMPOS_NO_CARD.filter((f) => c.extra[f.key]).map((f) => (
                      <p key={f.key} className="mt-1 text-xs text-ink-soft">{f.label}: <b className="font-medium text-ink">{c.extra[f.key]}</b></p>
                    ))}
                    {c.extra.interesse && <p className="mt-1 truncate text-xs text-ink-soft">Interesse: <b className="font-medium text-ink">{c.extra.interesse}</b></p>}
                    {c.tags.length > 0 && (
                      <div className="mt-2 flex flex-wrap gap-1">
                        {c.tags.slice(0, 3).map((t) => <span key={t} className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] text-amber-900">{t}</span>)}
                      </div>
                    )}
                    <div className="mt-2 flex items-center gap-2 text-xs text-ink-soft">
                      {c.openTasks > 0 && <span className={c.lateTasks ? 'text-red-700' : ''}>☑ {c.openTasks}</span>}
                      {c.value > 0 && <span className="text-ink">{formatMoney(c.value)}</span>}
                      <span className="flex-1" />
                      <span title="Tempo nesta etapa">{tempo(c.stageEnteredAt)}</span>
                      <Avatar nome={c.assignedName} />
                    </div>
                  </button>
                ))}
              </div>
            </div>
          );
        })}
      </div>
      {novo && <NovoCard funil={funil} stageId={novo} onClose={() => setNovo(null)} onCriado={(id) => navigate(`/funil/card/${id}`)} />}
    </div>
  );
}

function NovoCard({ funil, stageId, onClose, onCriado }: { funil: FunnelRow; stageId: string; onClose: () => void; onCriado: (id: string) => void }) {
  const [f, setF] = useState({ title: '', phone: '', value: '', stageId, note: '' });
  const criar = useMutation({
    mutationFn: () => api<DealDetail>('/funnels/deals', { method: 'POST', json: { funnelId: funil.id, stageId: f.stageId, title: f.title, phone: f.phone || null, value: Number(f.value.replace(',', '.')) || 0, note: f.note || undefined } }),
    onSuccess: (d) => onCriado(d.id),
  });
  return (
    <Drawer title={`Novo card · ${funil.name}`} onClose={onClose}>
      <div className="space-y-4">
        <Field label="Nome"><input className="input" autoFocus value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} placeholder="Ex.: Ana (quer kit de presente)" /></Field>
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

// ───────────── Conversas ─────────────

function Conversas() {
  const st = useQuery({ queryKey: ['wa', 'status'], queryFn: () => api<Status>('/whatsapp/status') });
  if (!st.data) return <><ErrorBox error={st.error} /><Loading /></>;
  return (
    <div className="space-y-2">
      {!st.data.ligado && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">O WhatsApp ainda não está conectado. {can('settings.manage') ? <Link className="underline" to="/configuracoes/integracoes">Conectar em Integrações</Link> : 'Peça para a gestão conectar.'}</div>}
      <Atendimento status={st.data} />
    </div>
  );
}

// ───────────── Tarefas ─────────────

function TarefasAba() {
  const qc = useQueryClient();
  const navigate = useNavigate();
  const [todas, setTodas] = useState(false);
  const q = useQuery({ queryKey: ['funil-tarefas', todas], queryFn: () => api<DealTaskRow[]>(`/funnels/tasks${todas ? '?todas=1' : ''}`), refetchInterval: 60_000 });
  const feita = useMutation({ mutationFn: (id: string) => api(`/funnels/tasks/${id}`, { method: 'PATCH', json: { done: true } }), onSuccess: () => { void qc.invalidateQueries({ queryKey: ['funil-tarefas'] }); void qc.invalidateQueries({ queryKey: ['crm-resumo'] }); } });
  const agora = new Date();
  const fimHoje = new Date(agora);
  fimHoje.setHours(23, 59, 59, 999);
  const grupos: Array<[string, DealTaskRow[]]> = [
    ['Atrasadas', []],
    ['Hoje', []],
    ['Próximas', []],
    ['Sem prazo', []],
  ];
  for (const t of q.data ?? []) {
    const d = t.dueAt ? new Date(t.dueAt) : null;
    grupos[!d ? 3 : d < agora ? 0 : d <= fimHoje ? 1 : 2]![1].push(t);
  }
  return (
    <div className="max-w-4xl space-y-4">
      <div className="flex gap-2">
        <button className={`rounded-full px-4 py-1.5 text-sm ${!todas ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-slate-300'}`} onClick={() => setTodas(false)}>Minhas</button>
        <button className={`rounded-full px-4 py-1.5 text-sm ${todas ? 'bg-brand text-white' : 'bg-white text-ink ring-1 ring-slate-300'}`} onClick={() => setTodas(true)}>De todo mundo</button>
      </div>
      <ErrorBox error={q.error ?? feita.error} />
      {q.isLoading && <Loading />}
      {!q.isLoading && !q.data?.length && <Empty>Nenhuma tarefa em aberto. As tarefas são criadas no card (ou pelos gatilhos).</Empty>}
      {grupos.filter(([, xs]) => xs.length).map(([nome, xs]) => (
        <section key={nome} className="space-y-2">
          <h3 className={`text-sm font-semibold ${nome === 'Atrasadas' ? 'text-red-700' : 'text-ink'}`}>{nome} ({xs.length})</h3>
          {xs.map((t) => (
            <div key={t.id} className="card flex items-center gap-3 p-3 text-sm">
              {can('customer.manage') && <input type="checkbox" className="h-4 w-4" title="Marcar como feita" onChange={() => feita.mutate(t.id)} />}
              <button className="min-w-0 flex-1 text-left" onClick={() => navigate(`/funil/card/${t.dealId}`)}>
                <p className="font-medium text-ink">{t.title}</p>
                <p className="text-xs text-ink-soft">{t.dealTitle}{t.dueAt ? ` · ${new Date(t.dueAt).toLocaleString('pt-BR', { dateStyle: 'short', timeStyle: 'short' })}` : ''}{todas && t.assignedName ? ` · ${t.assignedName}` : ''}</p>
              </button>
            </div>
          ))}
        </section>
      ))}
    </div>
  );
}

// ───────────── Envios em lote ─────────────

function EnvioLote({ funis }: { funis: FunnelRow[] }) {
  const qc = useQueryClient();
  const [funilId, setFunilId] = useState(funis[0]?.id ?? '');
  const funil = funis.find((f) => f.id === funilId);
  const [etapas, setEtapas] = useState<string[]>([]);
  const [nome, setNome] = useState('');
  const [msg, setMsg] = useState('Oi, {nome}! ');
  const [anexo, setAnexo] = useState<Anexo>(null);
  const [envio, setEnvio] = useConfigEnvio();
  const [ok, setOk] = useState<string | null>(null);
  const segment = { kind: 'funil' as const, days: 60, funnelId: funilId, stageIds: etapas };
  const previa = useQuery({ queryKey: ['lote-previa', funilId, etapas], queryFn: () => api<BroadcastPreview>('/broadcasts/preview', { method: 'POST', json: segment }), enabled: !!funilId });
  const enviar = useMutation({
    mutationFn: () => api<{ id: string; total: number }>('/broadcasts', { method: 'POST', json: { name: nome || `Lote · ${funil?.name}`, message: msg, segment, ...corpoDoAnexo(anexo), ...corpoDoEnvio(envio) } }),
    onSuccess: (r) => { setOk(`${envio.agendar ? 'Envio agendado' : 'Envio começou'} para ${r.total} pessoa(s). Acompanhe, pause ou cancele na aba Disparos.`); void qc.invalidateQueries({ queryKey: ['disparos'] }); },
  });
  return (
    <div className="max-w-3xl space-y-4 text-sm">
      <p className="text-ink-soft">Mande a mesma mensagem para os cards de um funil (todas as etapas ou só as que você marcar; os perdidos ficam fora). Vai um por um, no ritmo das configurações de envio, e fica registrado na conversa de cada pessoa. Quem pediu para não receber fica fora.</p>
      <Field label="Funil">
        <select className="input" value={funilId} onChange={(e) => { setFunilId(e.target.value); setEtapas([]); }}>{funis.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
      </Field>
      {funil && (
        <fieldset>
          <legend className="label">Etapas (nenhuma marcada = todas, menos perdidos)</legend>
          <div className="flex flex-wrap gap-2">
            {funil.stages.filter((s) => s.outcome !== 'perdido').map((s) => (
              <label key={s.id} className={`flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1 ring-1 ${etapas.includes(s.id) ? 'bg-brand text-white ring-brand' : 'bg-white ring-slate-300'}`}>
                <input type="checkbox" className="hidden" checked={etapas.includes(s.id)} onChange={() => setEtapas(etapas.includes(s.id) ? etapas.filter((x) => x !== s.id) : [...etapas, s.id])} />
                {s.name} ({s.count})
              </label>
            ))}
          </div>
        </fieldset>
      )}
      <Field label="Nome do envio (para achar depois)"><input className="input" value={nome} onChange={(e) => setNome(e.target.value)} placeholder={`Lote · ${funil?.name ?? ''}`} /></Field>
      <MensagemComAnexo msg={msg} setMsg={setMsg} anexo={anexo} setAnexo={setAnexo} hint="{nome} vira o primeiro nome e {cashback} o saldo de cashback da cliente." />
      <div className="rounded-lg bg-slate-50 p-3">
        {previa.isLoading ? 'Contando…' : previa.data ? <><b>{previa.data.count}</b> pessoa(s) recebem.{previa.data.sample.length ? ` Ex.: ${previa.data.sample.map((s) => s.name).join(', ')}.` : ''}</> : null}
      </div>
      <QuandoEComo c={envio} set={setEnvio} total={previa.data?.count} />
      <ErrorBox error={previa.error ?? enviar.error} />
      {ok && <p className="text-emerald-700">{ok}</p>}
      <button className="btn-primary" disabled={!previa.data?.count || (!anexo && msg.trim().length < 5) || !!problemaNoEnvio(envio) || enviar.isPending} onClick={() => { if (confirm(`${envio.agendar ? 'Agendar' : 'Começar'} o envio para ${previa.data?.count} pessoa(s)?`)) enviar.mutate(); }}>{envio.agendar ? 'Agendar envio' : 'Começar envio'}</button>
    </div>
  );
}

// ───────────── Configurar ─────────────

function ConfigurarAba({ funis }: { funis: FunnelRow[] }) {
  const qc = useQueryClient();
  const [sel, setSel] = useState(funis[0]?.id ?? '');
  const funil = funis.find((f) => f.id === sel) ?? funis[0];
  const [nome, setNome] = useState('');
  const novo = useMutation({ mutationFn: () => api<FunnelRow[]>('/funnels', { method: 'POST', json: { name: nome } }), onSuccess: (d) => { qc.setQueryData(['funis'], d); setNome(''); setSel(d[d.length - 1]!.id); } });
  const st = useQuery({ queryKey: ['wa', 'status'], queryFn: () => api<Status>('/whatsapp/status') });
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <section className="card space-y-4 p-5">
        <h2 className="font-display text-lg text-ink">Funis e etapas</h2>
        <div className="flex flex-wrap gap-2">
          {funis.map((f) => <button key={f.id} onClick={() => setSel(f.id)} className={`rounded-full px-3 py-1 text-sm ${f.id === funil?.id ? 'bg-brand text-white' : 'bg-white ring-1 ring-slate-300'}`}>{f.name}</button>)}
        </div>
        {funil && <Etapas key={funil.id} funil={funil} />}
        <div className="flex gap-2 border-t border-slate-200 pt-4">
          <input className="input" placeholder="Nome do funil novo (ex.: Encomendas e kits)" value={nome} onChange={(e) => setNome(e.target.value)} />
          <button className="btn-ghost shrink-0" disabled={nome.trim().length < 2 || novo.isPending} onClick={() => novo.mutate()}>Criar funil</button>
        </div>
        <ErrorBox error={novo.error} />
      </section>
      <section className="space-y-4">
        <div className="card space-y-2 p-5 text-sm">
          <h2 className="font-display text-lg text-ink">WhatsApp e integrações</h2>
          <p className="text-ink-soft">Conectar o número (Evolution por QR Code, Z-API ou Meta), chave do Claude e e-mail ficam em Integrações.</p>
          <Link className="btn-ghost inline-block" to="/configuracoes/integracoes">Abrir Integrações</Link>
        </div>
        {st.data && <ConfigurarIa status={st.data} />}
      </section>
    </div>
  );
}
