import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ETAPAS_AUTO, TRIGGER_ACTIONS, TRIGGER_EVENTS, type FunnelRow, type TriggerAction, type TriggerRow, type TriggerSaveInput } from '@mercearia/contracts';
import { api } from '../../lib/api';
import { Drawer, ErrorBox, Field, Loading } from '../../components/ui';

type Etapa = { id?: string; name: string; color: string; outcome: 'aberta' | 'ganho' | 'perdido'; key?: string | null };

/** Etapas do funil e os gatilhos automáticos. */
export function FunnelSettings({ funil, onClose }: { funil: FunnelRow; onClose: () => void }) {
  const [aba, setAba] = useState<'gatilhos' | 'etapas'>('gatilhos');
  return (
    <Drawer title={`${funil.name}: etapas e gatilhos`} onClose={onClose} wide>
      <div className="mb-4 flex gap-2 border-b border-slate-200">
        {(['gatilhos', 'etapas'] as const).map((k) => (
          <button key={k} onClick={() => setAba(k)} className={`-mb-px border-b-2 px-4 py-2 text-sm font-medium ${aba === k ? 'border-brand text-brand' : 'border-transparent text-ink-soft hover:text-ink'}`}>
            {k === 'gatilhos' ? 'Gatilhos (automações)' : 'Etapas'}
          </button>
        ))}
      </div>
      {aba === 'etapas' ? <Etapas funil={funil} /> : <Gatilhos funil={funil} />}
    </Drawer>
  );
}

export function Etapas({ funil }: { funil: FunnelRow }) {
  const qc = useQueryClient();
  const [lista, setLista] = useState<Etapa[]>(funil.stages.map((s) => ({ id: s.id, name: s.name, color: s.color, outcome: s.outcome, key: s.key })));
  const auto = new Set(ETAPAS_AUTO[funil.kind] ?? []);
  const salvar = useMutation({ mutationFn: () => api<FunnelRow[]>(`/funnels/${funil.id}/stages`, { method: 'PUT', json: { stages: lista.map(({ id, name, color, outcome }) => ({ id, name, color, outcome })) } }), onSuccess: (d) => qc.setQueryData(['funis'], d) });
  const mudar = (i: number, p: Partial<Etapa>) => setLista(lista.map((e, j) => (j === i ? { ...e, ...p } : e)));
  const trocar = (i: number, j: number) => { const n = [...lista]; [n[i], n[j]] = [n[j]!, n[i]!]; setLista(n); };
  return (
    <div className="space-y-3 text-sm">
      <p className="text-ink-soft">As etapas marcadas com ⚙ são as que o sistema usa para mover os cards sozinho: dá para renomear e mudar a cor, mas não apagar.</p>
      {lista.map((e, i) => (
        <div key={e.id ?? `n${i}`} className="flex flex-wrap items-center gap-2">
          <input type="color" className="h-9 w-10 rounded border border-slate-200" value={e.color} onChange={(x) => mudar(i, { color: x.target.value })} />
          <input className="input w-56" value={e.name} onChange={(x) => mudar(i, { name: x.target.value })} />
          <select className="input w-32" value={e.outcome} onChange={(x) => mudar(i, { outcome: x.target.value as Etapa['outcome'] })}>
            <option value="aberta">em aberto</option>
            <option value="ganho">ganho</option>
            <option value="perdido">perdido</option>
          </select>
          {e.key && auto.has(e.key) && <span title="Etapa usada pelo sistema">⚙</span>}
          <button className="btn-ghost px-2" disabled={i === 0} onClick={() => trocar(i, i - 1)}>↑</button>
          <button className="btn-ghost px-2" disabled={i === lista.length - 1} onClick={() => trocar(i, i + 1)}>↓</button>
          {!(e.key && auto.has(e.key)) && <button className="text-xs text-red-700 hover:underline" onClick={() => setLista(lista.filter((_, j) => j !== i))}>remover</button>}
        </div>
      ))}
      <button className="btn-ghost" onClick={() => setLista([...lista, { name: 'Nova etapa', color: '#8a9bb0', outcome: 'aberta' }])}>+ Etapa</button>
      <ErrorBox error={salvar.error} />
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={salvar.isPending} onClick={() => salvar.mutate()}>Salvar etapas</button>
        {salvar.isSuccess && <span className="text-emerald-700">Salvo.</span>}
      </div>
    </div>
  );
}

export function Gatilhos({ funil }: { funil: FunnelRow }) {
  const qc = useQueryClient();
  const gs = useQuery({ queryKey: ['gatilhos', funil.id], queryFn: () => api<TriggerRow[]>(`/funnels/${funil.id}/triggers`) });
  const [editar, setEditar] = useState<TriggerRow | 'novo' | null>(null);
  const ligar = useMutation({
    mutationFn: (g: TriggerRow) => api<TriggerRow[]>(`/funnels/triggers/${g.id}`, { method: 'PUT', json: { funnelId: g.funnelId, stageId: g.stageId, name: g.name, event: g.event, hours: g.hours, actions: g.actions, active: !g.active } }),
    onSuccess: (d) => qc.setQueryData(['gatilhos', funil.id], d),
  });
  const etapa = (id: string | null) => funil.stages.find((s) => s.id === id)?.name ?? '';
  if (editar) return <EditorGatilho funil={funil} g={editar === 'novo' ? null : editar} onVoltar={() => setEditar(null)} />;
  return (
    <div className="space-y-3 text-sm">
      <p className="text-ink-soft">
        Quando acontece algo no funil, o sistema faz as ações em ordem, com esperas. Os gatilhos que vêm prontos estão <b>desligados</b>: leia a mensagem, ajuste e ligue.
        Use <code>{'{primeiro_nome}'}</code> e <code>{'{nome}'}</code> na mensagem. Gatilho de etapa para sozinho se o card sair da etapa antes de terminar.
      </p>
      <ErrorBox error={gs.error ?? ligar.error} />
      {gs.isLoading && <Loading />}
      {gs.data?.map((g) => (
        <div key={g.id} className="flex items-start justify-between gap-3 rounded-lg border border-slate-200 p-3">
          <div>
            <p className="font-medium text-ink">{g.name}</p>
            <p className="text-xs text-ink-soft">
              {g.event === 'entrou_etapa' ? `Entrou em "${etapa(g.stageId)}"` : g.event === 'sem_resposta' ? `Sem resposta há ${g.hours} h${g.stageId ? ` em "${etapa(g.stageId)}"` : ''}` : 'Card criado'}
              {' → '}
              {g.actions.map((a) => (a.type === 'esperar' ? `esperar ${a.minutes >= 1440 ? `${Math.round(a.minutes / 1440)} d` : a.minutes >= 60 ? `${Math.round(a.minutes / 60)} h` : `${a.minutes} min`}` : TRIGGER_ACTIONS[a.type].charAt(0).toLowerCase() + TRIGGER_ACTIONS[a.type].slice(1))).join(', ')}
            </p>
            {(g.runs.pendentes > 0 || g.runs.feitos > 0 || g.runs.erros > 0) && (
              <p className="text-xs text-ink-soft">{g.runs.feitos} feito(s) · {g.runs.pendentes} na fila{g.runs.erros ? ` · ${g.runs.erros} com erro` : ''}</p>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-2">
            <label className="flex items-center gap-1 text-xs"><input type="checkbox" checked={g.active} disabled={ligar.isPending} onChange={() => ligar.mutate(g)} /> {g.active ? 'ligado' : 'desligado'}</label>
            <button className="btn-ghost" onClick={() => setEditar(g)}>Editar</button>
          </div>
        </div>
      ))}
      <button className="btn-primary" onClick={() => setEditar('novo')}>Novo gatilho</button>
    </div>
  );
}

const ACAO_PADRAO: Record<TriggerAction['type'], () => TriggerAction> = {
  esperar: () => ({ type: 'esperar', minutes: 60 }),
  enviar_whatsapp: () => ({ type: 'enviar_whatsapp', text: 'Oi, {primeiro_nome}! ' }),
  mover_etapa: () => ({ type: 'mover_etapa', stageId: '' }),
  criar_tarefa: () => ({ type: 'criar_tarefa', title: 'Falar com {nome}', dueHours: 24 }),
  atribuir: () => ({ type: 'atribuir', userId: '' }),
  nota: () => ({ type: 'nota', text: '' }),
};

function EditorGatilho({ funil, g, onVoltar }: { funil: FunnelRow; g: TriggerRow | null; onVoltar: () => void }) {
  const qc = useQueryClient();
  const equipe = useQuery({ queryKey: ['equipe'], queryFn: () => api<Array<{ id: string; name: string }>>('/team'), staleTime: 5 * 60_000 });
  const [f, setF] = useState<TriggerSaveInput>(
    g ? { funnelId: funil.id, stageId: g.stageId, name: g.name, event: g.event, hours: g.hours, actions: g.actions, active: g.active } : { funnelId: funil.id, stageId: funil.stages[0]?.id ?? null, name: '', event: 'entrou_etapa', hours: 24, actions: [ACAO_PADRAO.enviar_whatsapp()], active: false },
  );
  const salvar = useMutation({
    mutationFn: () => api<TriggerRow[]>(g ? `/funnels/triggers/${g.id}` : '/funnels/triggers', { method: g ? 'PUT' : 'POST', json: f }),
    onSuccess: (d) => { qc.setQueryData(['gatilhos', funil.id], d); onVoltar(); },
  });
  const excluir = useMutation({ mutationFn: () => api<TriggerRow[]>(`/funnels/triggers/${g!.id}`, { method: 'DELETE' }), onSuccess: (d) => { qc.setQueryData(['gatilhos', funil.id], d); onVoltar(); } });
  const acao = (i: number, a: TriggerAction) => setF({ ...f, actions: f.actions.map((x, j) => (j === i ? a : x)) });
  const minutos = (m: number) => (m % 1440 === 0 ? { n: m / 1440, u: 1440 } : m % 60 === 0 ? { n: m / 60, u: 60 } : { n: m, u: 1 });
  return (
    <div className="space-y-4 text-sm">
      <button className="text-ink-soft hover:text-ink" onClick={onVoltar}>← Voltar</button>
      <Field label="Nome do gatilho"><input className="input" value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="Ex.: Lembrete de recompra" /></Field>
      <div className="grid gap-3 sm:grid-cols-2">
        <Field label="Quando">
          <select className="input" value={f.event} onChange={(e) => setF({ ...f, event: e.target.value as TriggerSaveInput['event'] })}>
            {Object.entries(TRIGGER_EVENTS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        {f.event !== 'card_criado' && (
          <Field label={f.event === 'sem_resposta' ? 'Só na etapa (opcional)' : 'Etapa'}>
            <select className="input" value={f.stageId ?? ''} onChange={(e) => setF({ ...f, stageId: e.target.value || null })}>
              {f.event === 'sem_resposta' && <option value="">Qualquer etapa em aberto</option>}
              {funil.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </Field>
        )}
        {f.event === 'sem_resposta' && (
          <Field label="Horas sem a cliente responder"><input className="input" type="number" min={1} value={f.hours ?? 24} onChange={(e) => setF({ ...f, hours: Number(e.target.value) || 1 })} /></Field>
        )}
      </div>
      <div className="space-y-2">
        <p className="font-medium text-ink">Ações, em ordem</p>
        {f.actions.map((a, i) => (
          <div key={i} className="space-y-2 rounded-lg border border-slate-200 p-3">
            <div className="flex items-center gap-2">
              <span className="text-ink-soft">{i + 1}.</span>
              <select className="input w-64" value={a.type} onChange={(e) => acao(i, ACAO_PADRAO[e.target.value as TriggerAction['type']]())}>
                {Object.entries(TRIGGER_ACTIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
              <button className="ml-auto text-xs text-red-700 hover:underline" onClick={() => setF({ ...f, actions: f.actions.filter((_, j) => j !== i) })}>remover</button>
            </div>
            {a.type === 'esperar' && (() => {
              const m = minutos(a.minutes);
              return (
                <div className="flex gap-2">
                  <input className="input w-24" type="number" min={1} value={m.n} onChange={(e) => acao(i, { type: 'esperar', minutes: Math.max(1, Number(e.target.value) || 1) * m.u })} />
                  <select className="input w-32" value={m.u} onChange={(e) => acao(i, { type: 'esperar', minutes: m.n * Number(e.target.value) })}>
                    <option value={1}>minutos</option><option value={60}>horas</option><option value={1440}>dias</option>
                  </select>
                </div>
              );
            })()}
            {(a.type === 'enviar_whatsapp' || a.type === 'nota') && <textarea className="input" rows={3} value={a.text} onChange={(e) => acao(i, { ...a, text: e.target.value })} />}
            {a.type === 'mover_etapa' && (
              <select className="input" value={a.stageId} onChange={(e) => acao(i, { ...a, stageId: e.target.value })}>
                <option value="">Escolha a etapa…</option>
                {funil.stages.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
            )}
            {a.type === 'criar_tarefa' && (
              <div className="flex flex-wrap gap-2">
                <input className="input flex-1" value={a.title} onChange={(e) => acao(i, { ...a, title: e.target.value })} />
                <label className="flex items-center gap-1">prazo <input className="input w-20" type="number" min={0} value={a.dueHours} onChange={(e) => acao(i, { ...a, dueHours: Number(e.target.value) || 0 })} /> h</label>
              </div>
            )}
            {a.type === 'atribuir' && (
              <select className="input" value={a.userId} onChange={(e) => acao(i, { ...a, userId: e.target.value })}>
                <option value="">Escolha a pessoa…</option>
                {equipe.data?.map((u) => <option key={u.id} value={u.id}>{u.name}</option>)}
              </select>
            )}
          </div>
        ))}
        <button className="btn-ghost" onClick={() => setF({ ...f, actions: [...f.actions, ACAO_PADRAO.esperar()] })}>+ Ação</button>
      </div>
      <label className="flex items-center gap-2"><input type="checkbox" checked={f.active} onChange={(e) => setF({ ...f, active: e.target.checked })} /> Gatilho ligado</label>
      <ErrorBox error={salvar.error ?? excluir.error} />
      <div className="flex items-center gap-3">
        <button className="btn-primary" disabled={salvar.isPending} onClick={() => salvar.mutate()}>Salvar gatilho</button>
        {g && <button className="text-xs text-red-700 hover:underline" onClick={() => { if (confirm('Apagar este gatilho?')) excluir.mutate(); }}>Apagar</button>}
      </div>
    </div>
  );
}
