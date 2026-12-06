import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { INTEGRATION_GROUPS, type IntegrationFieldDef, type IntegrationFieldStatus, type IntegrationsReport } from '@mercearia/contracts';
import { api } from '../../lib/api';
import { ErrorBox, Loading, PageHeader } from '../../components/ui';
import { EvolutionConnect } from '../../components/EvolutionConnect';

const ORIGEM: Record<string, string> = { tela: 'gravado aqui', env: 'vem do servidor (.env)' };

/** Configurações → Integrações: onde a gestão cola as chaves de API de cada serviço. */
export function IntegrationsScreen() {
  const q = useQuery({ queryKey: ['integracoes'], queryFn: () => api<IntegrationsReport>('/settings/integrations') });
  const [aberto, setAberto] = useState<string | null>(null);
  if (q.isLoading) return <Loading />;
  const r = q.data;
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader
        title="Integrações"
        subtitle="Chaves de API e conexões com os serviços de fora. As chaves ficam criptografadas e nunca aparecem inteiras de novo: para trocar, cole a nova por cima."
      />
      <ErrorBox error={q.error} />
      {r?.readOnlyReason && <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">{r.readOnlyReason}</div>}
      {r &&
        INTEGRATION_GROUPS.map((g) => {
          const st = r.groups.find((x) => x.id === g.id)!;
          const open = aberto === g.id;
          return (
            <div key={g.id} className="card">
              <button type="button" className="flex w-full items-center justify-between gap-4 p-4 text-left" onClick={() => setAberto(open ? null : g.id)}>
                <span>
                  <span className="block font-medium text-ink">{g.title}</span>
                  <span className="block text-sm text-ink-soft">{g.description}</span>
                </span>
                <span className={`shrink-0 rounded-full px-2 py-0.5 text-xs ${st.ready ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{st.ready ? 'conectado' : 'não configurado'}</span>
              </button>
              {open && <Grupo id={g.id} fields={g.fields} status={st.fields} links={st.links} canEdit={!!r.canEdit} />}
            </div>
          );
        })}
      <div className="card p-4 text-sm text-ink-soft">
        <b className="text-ink">Nota fiscal (Focus NFe):</b> os tokens de cada loja ficam em{' '}
        <Link className="text-brand underline" to="/configuracoes/fiscal">Configurações → Nota fiscal</Link>.
      </div>
    </div>
  );
}

function Grupo({ id, fields, status, links, canEdit }: { id: string; fields: IntegrationFieldDef[]; status: IntegrationFieldStatus[]; links: { label: string; url: string }[]; canEdit: boolean }) {
  const qc = useQueryClient();
  const [vals, setVals] = useState<Record<string, string>>({});
  const [ok, setOk] = useState(false);
  const atualizar = (d: IntegrationsReport) => {
    qc.setQueryData(['integracoes'], d);
    qc.invalidateQueries({ queryKey: ['setup'] });
  };
  const salvar = useMutation({
    mutationFn: (values: Record<string, string | null>) => api<IntegrationsReport>('/settings/integrations', { method: 'PUT', json: { values } }),
    onSuccess: (d) => { atualizar(d); setVals({}); setOk(true); setTimeout(() => setOk(false), 2500); },
  });
  const gerar = useMutation({
    mutationFn: (key: string) => api<IntegrationsReport>('/settings/integrations/generate', { method: 'POST', json: { key } }),
    onSuccess: atualizar,
  });
  const provedor = vals.WHATSAPP_PROVIDER ?? status.find((s) => s.key === 'WHATSAPP_PROVIDER')?.value ?? '';
  const visivel = (k: string) => id !== 'whatsapp' || k === 'WHATSAPP_PROVIDER' || (provedor === 'meta' ? k.startsWith('META_') : provedor === 'zapi' ? k.startsWith('ZAPI_') || k === 'WHATSAPP_INBOUND_SECRET' : provedor === 'evolution' ? k.startsWith('EVOLUTION_') : false);
  const sujo = Object.values(vals).some((v) => v.trim());
  return (
    <div className="space-y-3 border-t border-slate-200 p-4">
      <ErrorBox error={salvar.error ?? gerar.error} />
      {fields.filter((f) => visivel(f.key)).map((f) => {
        const s = status.find((x) => x.key === f.key)!;
        return (
          <div key={f.key}>
            <label className="mb-1 block text-sm font-medium text-ink">{f.label}</label>
            <div className="flex gap-2">
              {f.options ? (
                <select className="input flex-1" disabled={!canEdit} value={vals[f.key] ?? s.value ?? ''} onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}>
                  <option value="">Escolha…</option>
                  {f.options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                </select>
              ) : (
                <input
                  className="input flex-1 font-mono text-sm"
                  type={f.secret ? 'password' : 'text'}
                  autoComplete="off"
                  disabled={!canEdit}
                  placeholder={f.secret ? (s.set ? `configurado ${s.hint ?? ''} — cole outra para trocar` : f.placeholder ?? 'cole aqui') : f.placeholder}
                  value={vals[f.key] ?? (f.secret ? '' : s.value ?? '')}
                  onChange={(e) => setVals({ ...vals, [f.key]: e.target.value })}
                />
              )}
              {canEdit && f.generate && (
                <button type="button" className="btn-ghost" disabled={gerar.isPending} onClick={() => { if (!s.set || confirm('Gerar um segredo novo? O endereço antigo para de funcionar e precisa ser trocado no serviço.')) gerar.mutate(f.key); }}>
                  {s.set ? 'Gerar novo' : 'Gerar'}
                </button>
              )}
              {canEdit && s.source === 'tela' && (
                <button type="button" className="btn-ghost" disabled={salvar.isPending} onClick={() => { if (confirm('Apagar este valor da tela?')) salvar.mutate({ [f.key]: null }); }}>Apagar</button>
              )}
            </div>
            <p className="mt-1 text-xs text-ink-soft">
              {s.set ? <span className="text-emerald-700">✓ {ORIGEM[s.source ?? ''] ?? 'configurado'}</span> : 'vazio'}
              {f.help ? ` · ${f.help}` : ''}
            </p>
          </div>
        );
      })}
      {id === 'whatsapp' && status.find((x) => x.key === 'WHATSAPP_PROVIDER')?.value === 'evolution' && <EvolutionConnect />}
      {links.length > 0 && (
        <div className="rounded-lg bg-slate-50 p-3 text-sm">
          <p className="mb-1 font-medium text-ink">Endereços para colar no painel do serviço</p>
          {links.map((l) => (
            <div key={l.label} className="mt-1">
              <span className="text-ink-soft">{l.label}: </span>
              <code className="break-all text-xs">{l.url}</code>{' '}
              <button type="button" className="text-xs text-brand underline" onClick={() => navigator.clipboard?.writeText(l.url)}>copiar</button>
            </div>
          ))}
        </div>
      )}
      {canEdit && (
        <div className="flex items-center gap-3">
          <button type="button" className="btn-primary" disabled={!sujo || salvar.isPending} onClick={() => salvar.mutate(Object.fromEntries(Object.entries(vals).filter(([, v]) => v.trim())))}>
            {salvar.isPending ? 'Salvando…' : 'Salvar'}
          </button>
          {ok && <span className="text-sm text-emerald-700">Salvo. Já está valendo.</span>}
        </div>
      )}
    </div>
  );
}
