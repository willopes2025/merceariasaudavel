import { Link, useNavigate, useParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, can } from '../../lib/api';
import { ErrorBox, Loading } from '../../components/ui';
import { Chat, type Status } from '../whatsapp/WhatsappScreen';
import { AbasCard, Chevrons, Negocio, fone, tempo, useDeal, useFunis } from './deal';

/** Ficha do card (no modelo da Aritana): etapas em setas, dados do negócio à esquerda e Conversa/Histórico/Tarefas/Compras à direita. */
export function DealPage() {
  const { id = '' } = useParams();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { d, patch, atualizar } = useDeal(id);
  const funis = useFunis();
  const wa = useQuery({ queryKey: ['wa', 'status'], queryFn: () => api<Status>('/whatsapp/status') });
  const conversar = useMutation({
    // Abre a conversa e liga ao card (a busca pelos cards da conversa liga quem tem o mesmo telefone).
    mutationFn: async () => {
      const c = await api<{ id: string }>('/whatsapp/conversations', { method: 'POST', json: { phone: d.data!.phone } });
      await api(`/funnels/conversation/${c.id}`);
      return c;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: ['card', id] }),
  });
  const excluir = useMutation({ mutationFn: () => api(`/funnels/deals/${id}`, { method: 'DELETE' }), onSuccess: () => { void qc.invalidateQueries(); navigate('/funil'); } });
  const x = d.data;
  const funil = funis.data?.find((f) => f.id === x?.funnelId);
  if (!x || !funil) return <><ErrorBox error={d.error ?? funis.error} /><Loading /></>;

  const conversa = x.conversationId && wa.data ? (
    <div className="h-[calc(100vh-330px)] min-h-[420px]"><Chat id={x.conversationId} status={wa.data} /></div>
  ) : (
    <div className="card space-y-3 p-6 text-sm">
      <p className="text-ink-soft">{x.phone ? 'Ainda não há conversa no WhatsApp com este número.' : 'Este card não tem telefone.'}</p>
      {x.phone && can('customer.manage') && (
        <button className="btn-primary" disabled={conversar.isPending} onClick={() => conversar.mutate()}>
          Começar conversa
        </button>
      )}
      <ErrorBox error={conversar.error} />
    </div>
  );

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-ink-soft">
            <Link className="hover:underline" to="/funil">CRM</Link> › {funil.name}
          </p>
          <input
            key={x.title}
            className="w-full bg-transparent font-display text-2xl text-ink outline-none"
            defaultValue={x.title}
            disabled={!can('customer.manage')}
            onBlur={(e) => { if (e.target.value.trim().length >= 2 && e.target.value !== x.title) patch.mutate({ title: e.target.value.trim() }); }}
          />
          <p className="text-sm text-ink-soft">
            <span className={`mr-2 rounded px-2 py-0.5 text-xs font-semibold uppercase ${x.status === 'ganho' ? 'bg-emerald-100 text-emerald-800' : x.status === 'perdido' ? 'bg-red-100 text-red-700' : 'bg-slate-100 text-slate-600'}`}>{x.status}</span>
            na etapa há {tempo(x.stageEnteredAt)} · criado {new Date(x.createdAt).toLocaleDateString('pt-BR')}
            {x.source ? ` · origem: ${x.source}` : ''}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {x.phone && <a className="btn-primary" href={`tel:+${x.phone}`}>📞 Ligar {fone(x.phone)}</a>}
          {x.customerId && <Link className="btn-ghost" to={`/clientes/${x.customerId}`}>Ficha da cliente</Link>}
          {can('settings.manage') && <button className="btn-ghost text-red-700" disabled={excluir.isPending} onClick={() => { if (confirm('Apagar este card e toda a linha do tempo dele?')) excluir.mutate(); }}>Apagar</button>}
        </div>
      </div>
      <ErrorBox error={patch.error ?? excluir.error} />
      <Chevrons funil={funil} deal={x} onMover={(stageId) => patch.mutate({ stageId })} />
      <div className="grid items-start gap-4 lg:grid-cols-[340px_minmax(0,1fr)]">
        <section className="card p-4"><Negocio funil={funil} deal={x} patch={(b) => patch.mutate(b)} /></section>
        <section className="min-w-0"><AbasCard deal={x} onAtualizar={atualizar} conversa={conversa} /></section>
      </div>
    </div>
  );
}
