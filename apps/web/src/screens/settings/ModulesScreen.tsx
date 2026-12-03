import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Modules } from '@mercearia/contracts';
import { api } from '../../lib/api';
import { ErrorBox, Loading, PageHeader } from '../../components/ui';

const ITENS: Array<{ key: keyof Modules; title: string; on: string; off: string }> = [
  { key: 'clube', title: 'Clube e cashback', on: 'O caixa identifica a cliente para dar o preço de membro e o cashback. O app e a loja online mostram o clube.', off: 'Todo mundo paga o preço normal e ninguém ganha cashback. O menu "Clube e cashback" some. Os cadastros e saldos continuam guardados, caso o clube volte.' },
  { key: 'preparo', title: 'Tela de preparo', on: 'Shake e sorvete vendidos no balcão e os pedidos do app aparecem na tela de preparo.', off: 'A venda do balcão não vira pedido e o menu "Tela de preparo" some.' },
  { key: 'totem', title: 'Totem de autoatendimento', on: 'A cliente pode pedir sozinha pelo totem da loja.', off: 'O totem não aceita pedidos.' },
];

/** Liga e desliga as partes do sistema que a loja usa, para a equipe ver só o que importa. */
export function ModulesScreen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['modulos'], queryFn: () => api<Modules>('/settings/modules') });
  const [m, setM] = useState<Modules | null>(null);
  useEffect(() => { if (q.data) setM(q.data); }, [q.data]);
  const salvar = useMutation({ mutationFn: (v: Modules) => api<Modules>('/settings/modules', { method: 'PUT', json: v }), onSuccess: () => qc.invalidateQueries() });
  return (
    <div className="max-w-3xl space-y-4">
      <PageHeader title="Módulos da loja" subtitle="Desligue o que a loja não usa: o menu fica mais simples e o caixa para de pedir o que não existe. Dá para religar quando quiser." />
      <ErrorBox error={q.error ?? salvar.error} />
      {!m ? <Loading /> : ITENS.map((i) => (
        <label key={i.key} className="card flex cursor-pointer items-start gap-4 p-4">
          <input type="checkbox" className="mt-1 h-5 w-5" checked={m[i.key]} disabled={salvar.isPending} onChange={(e) => { const v = { ...m, [i.key]: e.target.checked }; setM(v); salvar.mutate(v); }} />
          <span>
            <span className="block font-medium text-ink">{i.title} <span className={`ml-2 rounded-full px-2 py-0.5 text-xs ${m[i.key] ? 'bg-emerald-100 text-emerald-800' : 'bg-slate-100 text-slate-600'}`}>{m[i.key] ? 'ligado' : 'desligado'}</span></span>
            <span className="block text-sm text-ink-soft">{m[i.key] ? i.on : i.off}</span>
          </span>
        </label>
      ))}
    </div>
  );
}
