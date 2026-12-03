import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { formatMoney, todayBR, type CommissionConfig, type SellerCommissionRow } from '@mercearia/contracts';
import { api, can } from '../../lib/api';
import { Empty, ErrorBox, Field, Loading, PageHeader } from '../../components/ui';
import { pct } from '../../components/format';

/** Comissão da equipe: vendas de cada pessoa no caixa e o percentual do cadastro de funcionário. */
export function CommissionScreen() {
  const hoje = todayBR();
  const [de, setDe] = useState(`${hoje.slice(0, 7)}-01`);
  const [ate, setAte] = useState(hoje);
  const q = useQuery({ queryKey: ['comissao-vendedor', de, ate], queryFn: () => api<SellerCommissionRow[]>(`/reports/seller-commission?from=${de}&to=${ate}`), enabled: de <= ate });
  const rows = q.data ?? [];
  const total = rows.reduce((s, r) => s + r.total, 0);
  return (
    <div className="max-w-4xl space-y-4">
      <PageHeader title="Comissões da equipe" subtitle="Quanto cada pessoa vendeu no caixa e a comissão. Com faixas de meta, vale em cada mês o percentual da maior faixa atingida; sem faixa atingida, o percentual do cadastro. Venda cancelada e taxa de entrega não contam." />
      <Faixas />
      <ErrorBox error={q.error} />
      <div className="card flex flex-wrap items-end gap-3 p-4">
        <Field label="De"><input type="date" className="input w-40" value={de} onChange={(e) => e.target.value && setDe(e.target.value)} /></Field>
        <Field label="Até"><input type="date" className="input w-40" value={ate} onChange={(e) => e.target.value && setAte(e.target.value)} /></Field>
      </div>
      <div className="card overflow-x-auto">
        {q.isLoading ? <Loading /> : !rows.length ? <Empty>Sem vendas no período.</Empty> : (
          <table className="table">
            <thead><tr><th>Pessoa</th><th className="text-right">Vendas</th><th className="text-right">Total vendido</th><th className="text-right">Participação</th><th>Faixa</th><th className="text-right">%</th><th className="text-right">Comissão</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.userId}>
                  <td>{r.name}{!r.employeeId && <span className="ml-2 text-xs text-amber-700">sem cadastro de funcionário</span>}</td>
                  <td className="text-right tabular-nums">{r.sales}</td>
                  <td className="text-right tabular-nums">{formatMoney(r.total)}</td>
                  <td className="text-right tabular-nums">{total ? pct((r.total / total) * 100) : '—'}</td>
                  <td className="text-xs text-ink-soft">{r.tiers.join(' · ') || '—'}</td>
                  <td className="text-right tabular-nums">{r.pct ? pct(r.pct) : '—'}</td>
                  <td className="text-right tabular-nums font-medium">{formatMoney(r.commission)}</td>
                </tr>
              ))}
              <tr className="border-t-2 border-slate-300 font-medium"><td>Total</td><td className="text-right tabular-nums">{rows.reduce((s, r) => s + r.sales, 0)}</td><td className="text-right tabular-nums">{formatMoney(total)}</td><td /><td /><td /><td className="text-right tabular-nums">{formatMoney(rows.reduce((s, r) => s + r.commission, 0))}</td></tr>
            </tbody>
          </table>
        )}
      </div>
      <p className="text-sm text-ink-soft">O percentual de cada pessoa fica em <Link className="text-brand hover:underline" to="/funcionarios">Funcionários</Link> (campo "Comissão sobre vendas"), e o funcionário precisa estar ligado ao usuário que vende no caixa. Para pagar, lance em Contas a pagar na conta de salários e comissões.</p>
    </div>
  );
}

const paraNumero = (v: string) => Number(v.replace(/\./g, '').replace(',', '.')) || 0;

/** Faixas de meta (ex.: prata, ouro, diamante) com o percentual de comissão de cada uma. */
function Faixas() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['comissao-faixas'], queryFn: () => api<CommissionConfig>('/commission-config') });
  const [scope, setScope] = useState<CommissionConfig['scope']>('vendedor');
  const [tiers, setTiers] = useState<Array<{ name: string; target: string; pct: string }>>([]);
  useEffect(() => {
    if (q.data) {
      setScope(q.data.scope);
      setTiers(q.data.tiers.map((t) => ({ name: t.name, target: String(t.target).replace('.', ','), pct: String(t.pct).replace('.', ',') })));
    }
  }, [q.data]);
  const salvar = useMutation({
    mutationFn: () => api('/commission-config', { method: 'PUT', json: { scope, tiers: tiers.filter((t) => t.name.trim()).map((t) => ({ name: t.name.trim(), target: paraNumero(t.target), pct: paraNumero(t.pct) })) } }),
    onSuccess: () => { qc.invalidateQueries({ queryKey: ['comissao-faixas'] }); qc.invalidateQueries({ queryKey: ['comissao-vendedor'] }); },
  });
  const gestao = can('finance.manage');
  const mexer = (i: number, campo: 'name' | 'target' | 'pct', v: string) => setTiers(tiers.map((t, n) => (n === i ? { ...t, [campo]: v } : t)));
  if (q.isLoading) return null;
  return (
    <div className="card space-y-3 p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-display text-lg text-ink">Faixas de meta do mês</h2>
        <label className="flex items-center gap-2 text-sm">A faixa é medida pelo
          <select className="input w-56" disabled={!gestao} value={scope} onChange={(e) => setScope(e.target.value as CommissionConfig['scope'])}>
            <option value="vendedor">total de cada pessoa</option>
            <option value="loja">total da loja (vale para todos)</option>
          </select>
        </label>
      </div>
      {!tiers.length && <p className="text-sm text-ink-soft">Sem faixas: a comissão usa o percentual de cada funcionário.</p>}
      {tiers.map((t, i) => (
        <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
          <input className="input w-36" placeholder="Nome (ex.: Prata)" disabled={!gestao} value={t.name} onChange={(e) => mexer(i, 'name', e.target.value)} />
          vendeu a partir de R$ <input className="input w-32 text-right" inputMode="decimal" placeholder="0,00" disabled={!gestao} value={t.target} onChange={(e) => mexer(i, 'target', e.target.value)} />
          no mês ganha <input className="input w-20 text-right" inputMode="decimal" disabled={!gestao} value={t.pct} onChange={(e) => mexer(i, 'pct', e.target.value)} />%
          {gestao && <button className="text-xs text-red-600" onClick={() => setTiers(tiers.filter((_, n) => n !== i))}>Tirar</button>}
        </div>
      ))}
      <ErrorBox error={salvar.error} />
      {gestao && (
        <div className="flex gap-2">
          <button className="btn-ghost" onClick={() => setTiers([...tiers, { name: '', target: '', pct: '' }])}>+ Faixa</button>
          <button className="btn-primary" disabled={salvar.isPending} onClick={() => salvar.mutate()}>Salvar faixas</button>
        </div>
      )}
    </div>
  );
}
