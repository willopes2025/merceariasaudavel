import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SUPPORT_CATEGORIES, SUPPORT_STATUS, type SupportCategory, type SupportTicketDetail, type SupportTicketRow } from '@mercearia/contracts';
import { api } from '../../lib/api';
import { formatDateTime } from '../../components/format';
import { Drawer, Empty, ErrorBox, Field, Loading, PageHeader } from '../../components/ui';

const COR: Record<string, string> = {
  enviando: 'bg-slate-100 text-slate-700',
  aberto: 'bg-sky-50 text-sky-800',
  andamento: 'bg-amber-50 text-amber-800',
  aguardando_cliente: 'bg-red-50 text-red-700',
  resolvido: 'bg-emerald-50 text-emerald-800',
  fechado: 'bg-slate-100 text-slate-500',
};

/** Suporte da Wide: abrir chamado e acompanhar as respostas. Os chamados aparecem direto no Hub da Wide. */
export function SupportScreen() {
  const [novo, setNovo] = useState(false);
  const [aberto, setAberto] = useState<string | null>(null);
  const lista = useQuery({ queryKey: ['suporte'], queryFn: () => api<SupportTicketRow[]>('/support/tickets'), refetchInterval: 60_000 });
  const rows = lista.data ?? [];
  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader
        title="Suporte da Wide"
        subtitle="Algo não funciona, uma dúvida ou um pedido de melhoria no sistema: abra um chamado. Ele chega direto para a equipe da Wide, e as respostas aparecem aqui."
        action={<button className="btn-primary" onClick={() => setNovo(true)}>Abrir chamado</button>}
      />
      <ErrorBox error={lista.error} />
      {lista.isLoading ? <Loading /> : !rows.length ? (
        <Empty>Nenhum chamado ainda. Quando precisar, clique em “Abrir chamado”.</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead><tr><th>Nº</th><th>Assunto</th><th>Situação</th><th>Aberto por</th><th>Atualizado</th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.id} className="cursor-pointer hover:bg-cream/60" onClick={() => setAberto(t.id)}>
                  <td className="tabular-nums">{t.hubNumber ? `#${t.hubNumber}` : <span className="text-ink-soft">—</span>}</td>
                  <td>
                    <span className="font-medium">{t.subject}</span>
                    {t.urgent && <span className="badge ml-2 bg-red-50 text-red-700">urgente</span>}
                    <div className="text-xs text-ink-soft">{SUPPORT_CATEGORIES[t.category]}</div>
                  </td>
                  <td><span className={`badge ${COR[t.status] ?? ''}`}>{SUPPORT_STATUS[t.status]}</span></td>
                  <td className="text-sm">{t.createdByName ?? '—'}</td>
                  <td className="whitespace-nowrap text-sm text-ink-soft">{formatDateTime(t.updatedAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {novo && <NovoChamado onClose={() => setNovo(false)} onCriado={(id) => { setNovo(false); setAberto(id); }} />}
      {aberto && <Chamado id={aberto} onClose={() => setAberto(null)} />}
    </div>
  );
}

function NovoChamado({ onClose, onCriado }: { onClose: () => void; onCriado: (id: string) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ subject: '', description: '', category: 'duvida' as SupportCategory, urgent: false });
  const criar = useMutation({ mutationFn: () => api<SupportTicketDetail>('/support/tickets', { method: 'POST', json: f }), onSuccess: (t) => { qc.invalidateQueries({ queryKey: ['suporte'] }); onCriado(t.id); } });
  return (
    <Drawer title="Abrir chamado" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Tipo">
          <select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as SupportCategory })}>
            {Object.entries(SUPPORT_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Assunto">
          <input className="input" maxLength={120} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="Ex.: Cupom não sai na impressora" />
        </Field>
        <Field label="Conte o que aconteceu" hint="Em qual tela, o que você fez e o que apareceu. Quanto mais detalhe, mais rápido a Wide resolve.">
          <textarea className="input" rows={8} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={f.urgent} onChange={(e) => setF({ ...f, urgent: e.target.checked })} /> Urgente: está parando a loja (caixa, vendas, nota fiscal)</label>
        <ErrorBox error={criar.error} />
        <div className="flex gap-2">
          <button className="btn-primary" disabled={criar.isPending} onClick={() => criar.mutate()}>{criar.isPending ? 'Enviando…' : 'Enviar para a Wide'}</button>
          <button className="btn-ghost" onClick={onClose}>Cancelar</button>
        </div>
      </div>
    </Drawer>
  );
}

function Chamado({ id, onClose }: { id: string; onClose: () => void }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState('');
  const q = useQuery({ queryKey: ['suporte', id], queryFn: () => api<SupportTicketDetail>(`/support/tickets/${id}`), refetchInterval: 30_000 });
  const responder = useMutation({ mutationFn: () => api<SupportTicketDetail>(`/support/tickets/${id}/messages`, { method: 'POST', json: { text: texto } }), onSuccess: (d) => { setTexto(''); qc.setQueryData(['suporte', id], d); qc.invalidateQueries({ queryKey: ['suporte'] }); } });
  const t = q.data;
  return (
    <Drawer title={t ? `${t.hubNumber ? `#${t.hubNumber} · ` : ''}${t.subject}` : 'Chamado'} onClose={onClose} wide>
      {q.isLoading || !t ? <Loading /> : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`badge ${COR[t.status] ?? ''}`}>{SUPPORT_STATUS[t.status]}</span>
            <span className="text-ink-soft">{SUPPORT_CATEGORIES[t.category]} · aberto por {t.createdByName ?? '—'} em {formatDateTime(t.createdAt)}</span>
          </div>
          {t.status === 'enviando' && <div className="rounded-lg border border-slate-200 bg-cream/60 px-3 py-2 text-sm">Enviando para a Wide. Em alguns minutos o chamado ganha número e entra na fila da equipe.</div>}
          {t.status === 'aguardando_cliente' && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">A Wide está esperando uma resposta sua.</div>}
          <div className="space-y-2 rounded-lg bg-cream/40 p-3">
            <Bolha autor="loja" nome={t.createdByName} em={t.createdAt} texto={t.description} />
            {t.messages.map((m) => <Bolha key={m.id} autor={m.author} nome={m.name} em={m.createdAt} texto={m.text} pendente={m.pending} />)}
          </div>
          {t.status !== 'fechado' ? (
            <>
              <textarea className="input" rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Responder para a Wide" />
              <ErrorBox error={responder.error} />
              <button className="btn-primary" disabled={!texto.trim() || responder.isPending} onClick={() => responder.mutate()}>Enviar resposta</button>
            </>
          ) : (
            <p className="text-sm text-ink-soft">Chamado fechado. Se precisar de novo, abra outro.</p>
          )}
        </div>
      )}
    </Drawer>
  );
}

function Bolha({ autor, nome, em, texto, pendente }: { autor: 'loja' | 'wide'; nome: string | null; em: string; texto: string; pendente?: boolean }) {
  return (
    <div className={`flex ${autor === 'loja' ? 'justify-end' : 'justify-start'}`}>
      <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm ${autor === 'loja' ? 'bg-white' : 'border border-brand/20 bg-brand/5'}`}>
        <div className="mb-0.5 text-[11px] font-semibold text-ink-soft">{autor === 'wide' ? `Wide${nome && nome !== 'Wide' ? ` · ${nome}` : ''}` : (nome ?? 'Loja')} · {formatDateTime(em)}{pendente ? ' · enviando' : ''}</div>
        <div className="whitespace-pre-wrap">{texto}</div>
      </div>
    </div>
  );
}
