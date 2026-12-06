import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { SUPPORT_CATEGORIES, SUPPORT_STATUS, type SupportCategory, type SupportTicketDetail, type SupportTicketRow } from '@mercearia/contracts';
import { api } from '../../lib/api';
import { formatDateTime } from '../../components/format';
import { Drawer, Empty, ErrorBox, Field, Loading, PageHeader } from '../../components/ui';

const COR: Record<string, string> = {
  aberto: 'bg-sky-50 text-sky-800',
  andamento: 'bg-amber-50 text-amber-800',
  aguardando_cliente: 'bg-red-50 text-red-700',
  resolvido: 'bg-emerald-50 text-emerald-800',
  fechado: 'bg-slate-100 text-slate-500',
};
const CAT = SUPPORT_CATEGORIES as Record<string, string>;
const ST = SUPPORT_STATUS as Record<string, string>;
interface Anexo { nome: string; base64: string; tipo: string | null }
const MAX_MB = 5;

/** Lê arquivos escolhidos (até 5, 5 MB cada) em base64 para ir junto do chamado. */
async function lerArquivos(lista: FileList | null): Promise<Anexo[]> {
  const fs = Array.from(lista ?? []).slice(0, 5);
  for (const f of fs) if (f.size > MAX_MB * 1024 * 1024) throw new Error(`"${f.name}" passa de ${MAX_MB} MB.`);
  return Promise.all(
    fs.map(
      (f) =>
        new Promise<Anexo>((ok, erro) => {
          const r = new FileReader();
          r.onload = () => ok({ nome: f.name, base64: String(r.result).split(',')[1] ?? '', tipo: f.type || null });
          r.onerror = () => erro(new Error(`Não consegui ler "${f.name}".`));
          r.readAsDataURL(f);
        }),
    ),
  );
}

/** Suporte da Wide: abrir chamado e acompanhar as respostas. Os chamados vivem no Hub da Wide. */
export function SupportScreen() {
  const [novo, setNovo] = useState(false);
  const [aberto, setAberto] = useState<number | null>(null);
  const lista = useQuery({ queryKey: ['suporte'], queryFn: () => api<SupportTicketRow[]>('/support/tickets'), refetchInterval: 60_000 });
  const rows = lista.data ?? [];
  const esperando = rows.filter((t) => t.status === 'aguardando_cliente').length;
  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader
        title="Suporte da Wide"
        subtitle="Algo não funciona, uma dúvida ou um pedido de melhoria no sistema: abra um chamado. Ele chega direto para a equipe da Wide, e as respostas aparecem aqui."
        action={<button className="btn-primary" onClick={() => setNovo(true)}>Abrir chamado</button>}
      />
      {esperando > 0 && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">A Wide está esperando sua resposta em {esperando} chamado{esperando > 1 ? 's' : ''}.</div>}
      <ErrorBox error={lista.error} />
      {lista.isLoading ? <Loading /> : !rows.length ? (
        !lista.error && <Empty>Nenhum chamado ainda. Quando precisar, clique em “Abrir chamado”.</Empty>
      ) : (
        <div className="card overflow-x-auto">
          <table className="table">
            <thead><tr><th>Nº</th><th>Assunto</th><th>Situação</th><th>Aberto por</th><th>Atualizado</th></tr></thead>
            <tbody>
              {rows.map((t) => (
                <tr key={t.numero} className="cursor-pointer hover:bg-cream/60" onClick={() => setAberto(t.numero)}>
                  <td className="tabular-nums">#{t.numero}</td>
                  <td>
                    <span className="font-medium">{t.titulo}</span>
                    {t.prioridade === 'urgente' && <span className="badge ml-2 bg-red-50 text-red-700">urgente</span>}
                    {t.ultimo_autor === 'wide' && !['resolvido', 'fechado'].includes(t.status) && <span className="badge ml-2 bg-brand/10 text-brand">resposta da Wide</span>}
                    <div className="text-xs text-ink-soft">{CAT[t.categoria] ?? t.categoria} · {t.mensagens} mensage{t.mensagens === 1 ? 'm' : 'ns'}</div>
                  </td>
                  <td><span className={`badge ${COR[t.status] ?? ''}`}>{ST[t.status] ?? t.status}</span></td>
                  <td className="text-sm">{t.solicitante ?? '—'}</td>
                  <td className="whitespace-nowrap text-sm text-ink-soft">{formatDateTime(t.atualizado_em)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {novo && <NovoChamado onClose={() => setNovo(false)} onCriado={(n) => { setNovo(false); setAberto(n); }} />}
      {aberto && <Chamado numero={aberto} onClose={() => setAberto(null)} />}
    </div>
  );
}

function NovoChamado({ onClose, onCriado }: { onClose: () => void; onCriado: (numero: number) => void }) {
  const qc = useQueryClient();
  const [f, setF] = useState({ subject: '', description: '', category: 'duvida' as SupportCategory, urgent: false, screen: '' });
  const [arquivos, setArquivos] = useState<FileList | null>(null);
  const criar = useMutation({
    mutationFn: async () => api<{ numero: number }>('/support/tickets', { method: 'POST', json: { ...f, screen: f.screen || null, attachments: await lerArquivos(arquivos) } }),
    onSuccess: (t) => { qc.invalidateQueries({ queryKey: ['suporte'] }); onCriado(t.numero); },
  });
  return (
    <Drawer title="Abrir chamado" onClose={onClose}>
      <div className="space-y-3">
        <Field label="Tipo">
          <select className="input" value={f.category} onChange={(e) => setF({ ...f, category: e.target.value as SupportCategory })}>
            {Object.entries(SUPPORT_CATEGORIES).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </Field>
        <Field label="Assunto">
          <input className="input" maxLength={150} value={f.subject} onChange={(e) => setF({ ...f, subject: e.target.value })} placeholder="Ex.: Cupom não sai na impressora" />
        </Field>
        <Field label="Conte o que aconteceu" hint="O que você fez, o que apareceu e o que esperava. Quanto mais detalhe, mais rápido a Wide resolve.">
          <textarea className="input" rows={7} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Em qual tela? (opcional)">
          <input className="input" value={f.screen} onChange={(e) => setF({ ...f, screen: e.target.value })} placeholder="Ex.: Caixa, Contas a pagar, WhatsApp" />
        </Field>
        <Field label="Prints ou arquivos (opcional)" hint={`Até 5 arquivos de até ${MAX_MB} MB.`}>
          <input className="input" type="file" multiple accept="image/*,application/pdf,.txt,.csv,.xlsx" onChange={(e) => setArquivos(e.target.files)} />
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

function Chamado({ numero, onClose }: { numero: number; onClose: () => void }) {
  const qc = useQueryClient();
  const [texto, setTexto] = useState('');
  const [arquivos, setArquivos] = useState<FileList | null>(null);
  const [cancelando, setCancelando] = useState(false);
  const [motivo, setMotivo] = useState('');
  const q = useQuery({ queryKey: ['suporte', numero], queryFn: () => api<SupportTicketDetail>(`/support/tickets/${numero}`), refetchInterval: 30_000 });
  const pronto = (d: SupportTicketDetail) => { qc.setQueryData(['suporte', numero], d); qc.invalidateQueries({ queryKey: ['suporte'] }); };
  const responder = useMutation({
    mutationFn: async () => api<SupportTicketDetail>(`/support/tickets/${numero}/messages`, { method: 'POST', json: { text: texto, attachments: await lerArquivos(arquivos) } }),
    onSuccess: (d) => { setTexto(''); setArquivos(null); pronto(d); },
  });
  const cancelar = useMutation({ mutationFn: () => api<SupportTicketDetail>(`/support/tickets/${numero}/cancel`, { method: 'POST', json: { reason: motivo || null } }), onSuccess: (d) => { setCancelando(false); pronto(d); } });
  const t = q.data;
  return (
    <Drawer title={t ? `#${t.numero} · ${t.titulo}` : `Chamado #${numero}`} onClose={onClose} wide>
      <ErrorBox error={q.error} />
      {q.isLoading || !t ? (!q.error && <Loading />) : (
        <div className="space-y-3">
          <div className="flex flex-wrap items-center gap-2 text-sm">
            <span className={`badge ${COR[t.status] ?? ''}`}>{ST[t.status] ?? t.status}</span>
            <span className="text-ink-soft">{CAT[t.categoria] ?? t.categoria} · aberto por {t.solicitante ?? '—'} em {formatDateTime(t.criado_em)}</span>
          </div>
          {t.status === 'aguardando_cliente' && <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">A Wide está esperando uma resposta sua.</div>}
          <div className="space-y-2 rounded-lg bg-cream/40 p-3">
            {t.mensagens.map((m, i) => (
              <div key={i} className={`flex ${m.autor === 'cliente' ? 'justify-end' : 'justify-start'}`}>
                <div className={`max-w-[85%] rounded-lg px-3 py-2 text-sm shadow-sm ${m.autor === 'cliente' ? 'bg-white' : m.autor === 'wide' ? 'border border-brand/20 bg-brand/5' : 'bg-slate-50 text-ink-soft'}`}>
                  <div className="mb-0.5 text-[11px] font-semibold text-ink-soft">{m.autor === 'wide' ? `Wide${m.nome && m.nome !== 'Wide' ? ` · ${m.nome}` : ''}` : m.autor === 'sistema' ? 'Sistema' : (m.nome ?? 'Loja')} · {formatDateTime(m.em)}</div>
                  <div className="whitespace-pre-wrap">{m.texto}</div>
                </div>
              </div>
            ))}
          </div>
          {t.arquivos.length > 0 && (
            <div className="text-sm">
              <p className="font-medium">Arquivos</p>
              {t.arquivos.map((a, i) => <a key={i} className="mr-3 text-brand underline" href={a.url} target="_blank" rel="noreferrer">{a.nome}</a>)}
            </div>
          )}
          {t.status !== 'fechado' ? (
            <>
              <textarea className="input" rows={4} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Responder para a Wide" />
              <input className="input" type="file" multiple accept="image/*,application/pdf,.txt,.csv,.xlsx" onChange={(e) => setArquivos(e.target.files)} aria-label="Anexar arquivos" />
              <ErrorBox error={responder.error ?? cancelar.error} />
              <div className="flex flex-wrap gap-2">
                <button className="btn-primary" disabled={!texto.trim() || responder.isPending} onClick={() => responder.mutate()}>{responder.isPending ? 'Enviando…' : 'Enviar resposta'}</button>
                {!cancelando && <button className="btn-ghost" onClick={() => setCancelando(true)}>Cancelar chamado</button>}
              </div>
              {cancelando && (
                <div className="space-y-2 rounded-lg border border-slate-200 p-3">
                  <Field label="Por que cancelar? (opcional)"><input className="input" value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Ex.: resolvi sozinha, abri por engano" /></Field>
                  <div className="flex gap-2">
                    <button className="btn-primary" disabled={cancelar.isPending} onClick={() => cancelar.mutate()}>Confirmar cancelamento</button>
                    <button className="btn-ghost" onClick={() => setCancelando(false)}>Voltar</button>
                  </div>
                </div>
              )}
            </>
          ) : (
            <p className="text-sm text-ink-soft">Chamado fechado. Se precisar de novo, abra outro.</p>
          )}
        </div>
      )}
    </Drawer>
  );
}
