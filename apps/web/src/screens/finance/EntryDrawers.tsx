import { useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { INSTALLMENT_SCOPES, formatMoney, type InstallmentScope } from '@mercearia/contracts';
import { api } from '../../lib/api';
import { Drawer, ErrorBox, Field } from '../../components/ui';

/** Um lançamento de contas a pagar ou a receber (avulso), para editar, confirmar ou excluir. */
export interface Lancamento {
  id: string;
  description: string;
  amount: number;
  dueDate: string;
  forecast: boolean;
  groupId: string | null;
  installment: number | null;
  installments: number | null;
}

/** "Aluguel (3/12)" → "Aluguel": a descrição sem o número da parcela. */
const semParcela = (d: string) => d.replace(/ \(\d+\/\d+\)$/, '');

export function Parcela({ e }: { e: Pick<Lancamento, 'installment' | 'installments'> }) {
  return e.installment && e.installments ? <span className="badge bg-slate-100 text-slate-600">parcela {e.installment}/{e.installments}</span> : null;
}

export function PrevisaoBadge() {
  return <span className="badge border border-dashed border-amber-400 bg-amber-50 text-amber-800" title="Valor estimado: confirme quando souber o valor real">Previsão</span>;
}

function Escopo({ e, value, onChange, verbo }: { e: Lancamento; value: InstallmentScope; onChange: (s: InstallmentScope) => void; verbo: string }) {
  if (!e.groupId) return null;
  return (
    <fieldset className="space-y-1">
      <legend className="label">{verbo} quais parcelas?</legend>
      {(Object.keys(INSTALLMENT_SCOPES) as InstallmentScope[]).map((k) => (
        <label key={k} className="flex items-center gap-2 text-sm">
          <input type="radio" checked={value === k} onChange={() => onChange(k)} />
          {k === 'uma' ? `Só esta (${e.installment}/${e.installments})` : k === 'proximas' ? `Esta e as próximas (${e.installment} a ${e.installments})` : `Todas as ${e.installments} parcelas`}
        </label>
      ))}
    </fieldset>
  );
}

const reais = (v: string) => Number(v.replace(/\./g, '').replace(',', '.'));

/** Editar valor, vencimento, descrição e se é previsão (uma, as próximas ou todas as parcelas em aberto). */
export function EditarLancamento({ base, e, onClose, onDone }: { base: '/payables' | '/receivables'; e: Lancamento; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({ description: semParcela(e.description), amount: e.amount.toFixed(2).replace('.', ','), dueDate: e.dueDate, forecast: e.forecast });
  const [scope, setScope] = useState<InstallmentScope>('uma');
  const salvar = useMutation({
    mutationFn: () => {
      const corpo: Record<string, unknown> = { scope };
      if (f.description.trim() !== semParcela(e.description)) corpo.description = f.description.trim();
      if (reais(f.amount) !== e.amount) corpo.amount = reais(f.amount);
      if (f.dueDate !== e.dueDate) corpo.dueDate = f.dueDate;
      if (f.forecast !== e.forecast) corpo.forecast = f.forecast;
      return api(`${base}/${e.id}`, { method: 'PUT', json: corpo });
    },
    onSuccess: onDone,
  });
  return (
    <Drawer title="Editar lançamento" onClose={onClose}>
      <div className="space-y-4">
        <Field label="Descrição"><input className="input" value={f.description} onChange={(x) => setF({ ...f, description: x.target.value })} /></Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor (R$)"><input className="input tabular-nums" inputMode="decimal" value={f.amount} onChange={(x) => setF({ ...f, amount: x.target.value })} /></Field>
          <Field label="Vencimento" hint={e.groupId && scope !== 'uma' ? 'As outras parcelas andam o mesmo tanto de dias.' : undefined}><input type="date" className="input" value={f.dueDate} onChange={(x) => setF({ ...f, dueDate: x.target.value })} /></Field>
        </div>
        <TipoLancamento forecast={f.forecast} onChange={(v) => setF({ ...f, forecast: v })} />
        <Escopo e={e} value={scope} onChange={setScope} verbo="Mudar" />
        <ErrorBox error={salvar.error} />
        <button className="btn-primary w-full" disabled={salvar.isPending} onClick={() => salvar.mutate()}>Salvar</button>
      </div>
    </Drawer>
  );
}

/** A previsão virou real: confirma com o valor e a data de verdade. */
export function ConfirmarPrevisao({ base, e, onClose, onDone }: { base: '/payables' | '/receivables'; e: Lancamento; onClose: () => void; onDone: () => void }) {
  const [amount, setAmount] = useState(e.amount.toFixed(2).replace('.', ','));
  const [dueDate, setDueDate] = useState(e.dueDate);
  const [scope, setScope] = useState<InstallmentScope>('uma');
  const ok = useMutation({
    mutationFn: () => api(`${base}/${e.id}/confirm`, { method: 'POST', json: { scope, ...(reais(amount) !== e.amount ? { amount: reais(amount) } : {}), ...(dueDate !== e.dueDate ? { dueDate } : {}) } }),
    onSuccess: onDone,
  });
  return (
    <Drawer title="Confirmar como valor real" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm">{e.description} · previsto <strong>{formatMoney(e.amount)}</strong></p>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Valor real (R$)"><input className="input tabular-nums" inputMode="decimal" value={amount} onChange={(x) => setAmount(x.target.value)} autoFocus /></Field>
          <Field label="Vencimento real"><input type="date" className="input" value={dueDate} onChange={(x) => setDueDate(x.target.value)} /></Field>
        </div>
        <Escopo e={e} value={scope} onChange={setScope} verbo="Confirmar" />
        <p className="text-xs text-ink-soft">Ao confirmar, sai de "Previsão" e passa a contar nos totais, no DRE e nos avisos de vencimento.</p>
        <ErrorBox error={ok.error} />
        <button className="btn-primary w-full" disabled={ok.isPending} onClick={() => ok.mutate()}>Confirmar como real</button>
      </div>
    </Drawer>
  );
}

/** Excluir de vez: a parcela, as próximas ou todas. */
export function ExcluirLancamento({ base, e, onClose, onDone }: { base: '/payables' | '/receivables'; e: Lancamento; onClose: () => void; onDone: () => void }) {
  const [scope, setScope] = useState<InstallmentScope>('uma');
  const [res, setRes] = useState<string | null>(null);
  const x = useMutation({
    mutationFn: () => api<{ deleted: number; keptPaid?: number; keptReceived?: number }>(`${base}/${e.id}?scope=${scope}`, { method: 'DELETE' }),
    onSuccess: (r) => {
      const mantidas = r.keptPaid ?? r.keptReceived ?? 0;
      if (mantidas) setRes(`${r.deleted} excluída(s). ${mantidas} já ${base === '/payables' ? 'paga(s)' : 'recebida(s)'} ficou(aram): desfaça a baixa antes, se quiser excluir.`);
      else onDone();
    },
  });
  return (
    <Drawer title="Excluir lançamento" onClose={res ? onDone : onClose}>
      <div className="space-y-4">
        <p className="text-sm">{e.description} · <strong>{formatMoney(e.amount)}</strong></p>
        <Escopo e={e} value={scope} onChange={setScope} verbo="Excluir" />
        <p className="text-xs text-ink-soft">Excluir apaga de vez (diferente de "Cancelar", que guarda o histórico).</p>
        <ErrorBox error={x.error} />
        {res ? (
          <>
            <p className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{res}</p>
            <button className="btn-primary w-full" onClick={onDone}>Fechar</button>
          </>
        ) : (
          <button className="btn-primary w-full bg-red-700 hover:bg-red-800" disabled={x.isPending} onClick={() => x.mutate()}>
            {scope === 'todas' ? 'Excluir todas as parcelas' : scope === 'proximas' ? 'Excluir esta e as próximas' : 'Excluir'}
          </button>
        )}
      </div>
    </Drawer>
  );
}

/** Real ou previsão (no cadastro e na edição). */
export function TipoLancamento({ forecast, onChange }: { forecast: boolean; onChange: (v: boolean) => void }) {
  return (
    <fieldset>
      <legend className="label">Tipo</legend>
      <div className="flex gap-2">
        <button type="button" className={`flex-1 rounded-lg px-3 py-2 text-sm ring-1 ${!forecast ? 'bg-brand text-white ring-brand' : 'bg-white ring-slate-300'}`} onClick={() => onChange(false)}>
          Valor real
        </button>
        <button type="button" className={`flex-1 rounded-lg px-3 py-2 text-sm ring-1 ${forecast ? 'bg-amber-500 text-white ring-amber-500' : 'bg-white ring-slate-300'}`} onClick={() => onChange(true)}>
          Previsão
        </button>
      </div>
      {forecast && <p className="mt-1 text-xs text-ink-soft">Valor estimado: aparece separado, fica fora do DRE e você confirma depois com o valor real.</p>}
    </fieldset>
  );
}

/** Repetir/parcelar no cadastro. */
export function Repeticao({ repeat, split, onChange }: { repeat: string; split: 'repetir' | 'parcelar'; onChange: (r: string, s: 'repetir' | 'parcelar') => void }) {
  const n = Number(repeat) || 1;
  return (
    <fieldset className="space-y-2">
      <legend className="label">Repetição</legend>
      <div className="flex flex-wrap gap-2">
        {([['1', 'repetir', 'Só uma vez'], [n > 1 ? repeat : '2', 'repetir', 'Repetir o valor todo mês'], [n > 1 ? repeat : '2', 'parcelar', 'Parcelar o total']] as const).map(([r, s, t]) => {
          const ativo = r === '1' ? n === 1 : n > 1 && split === s;
          return (
            <button key={t} type="button" className={`rounded-full px-3 py-1 text-sm ring-1 ${ativo ? 'bg-brand text-white ring-brand' : 'bg-white ring-slate-300'}`} onClick={() => onChange(r, s)}>
              {t}
            </button>
          );
        })}
      </div>
      {n > 1 && (
        <label className="flex items-center gap-2 text-sm">
          {split === 'parcelar' ? 'Em' : 'Por'}
          <input className="input w-20" type="number" min={2} max={60} value={repeat} onChange={(e) => onChange(e.target.value, split)} />
          {split === 'parcelar' ? 'parcelas mensais (o valor informado é o total)' : 'meses (o valor informado é o de cada mês)'}
        </label>
      )}
    </fieldset>
  );
}
