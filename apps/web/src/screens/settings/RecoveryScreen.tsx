import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { ErrorBox, Field, Loading, PageHeader } from '../../components/ui';

interface Config { recoveryPhone: string | null; recoveryEmail: string | null; whatsappLigado: boolean; emailLigado: boolean }

/** Para onde vai o código de "esqueci a senha". */
export function RecoveryScreen() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['recovery'], queryFn: () => api<Config>('/settings/recovery') });
  const [f, setF] = useState({ recoveryPhone: '', recoveryEmail: '' });
  useEffect(() => {
    if (q.data) setF({ recoveryPhone: q.data.recoveryPhone ?? '', recoveryEmail: q.data.recoveryEmail ?? '' });
  }, [q.data]);
  const salvar = useMutation({ mutationFn: () => api<Config>('/settings/recovery', { method: 'PUT', json: f }), onSuccess: (d) => qc.setQueryData(['recovery'], d) });
  const testar = useMutation({ mutationFn: () => api<{ enviados: string[] }>('/settings/recovery/test', { method: 'POST' }) });
  if (q.isLoading) return <Loading />;
  const c = q.data;
  return (
    <div className="max-w-2xl space-y-4">
      <PageHeader title="Recuperação de senha" subtitle="Quando alguém da equipe clica em “Esqueci a senha” e digita o e-mail ou o CPF, o código de 6 números vem para cá. Quem cuida da loja repassa o código para a pessoa." />
      <ErrorBox error={q.error} />
      <div className="card space-y-4 p-5">
        <Field label="WhatsApp que recebe o código" hint="Celular com DDD, de quem cuida da loja. Use um número diferente do WhatsApp de atendimento da loja (é ele que envia o código).">
          <input className="input" inputMode="tel" value={f.recoveryPhone} onChange={(e) => { salvar.reset(); setF({ ...f, recoveryPhone: e.target.value }); }} placeholder="(84) 99999-9999" />
        </Field>
        {c && f.recoveryPhone && !c.whatsappLigado && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">O WhatsApp da loja está desconectado: enquanto isso o código não sai por WhatsApp. Conecte em <Link className="underline" to="/funil?aba=configurar">Funil › Configurar</Link>.</p>}
        <Field label="E-mail que recebe o código">
          <input className="input" type="email" value={f.recoveryEmail} onChange={(e) => { salvar.reset(); setF({ ...f, recoveryEmail: e.target.value }); }} placeholder="contato@mercearia.com" />
        </Field>
        {c && f.recoveryEmail && !c.emailLigado && <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-800">O e-mail de envio do sistema ainda não está configurado: enquanto isso o código não sai por e-mail. Configure em <Link className="underline" to="/configuracoes/integracoes">Configurações › Integrações</Link> (SMTP).</p>}
        <p className="text-sm text-ink-soft">Cadastre os dois se puder: o código vai pelos dois, e se um falhar o outro chega.</p>
        <ErrorBox error={salvar.error ?? testar.error} />
        <div className="flex flex-wrap items-center gap-2">
          <button className="btn-primary" disabled={salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending ? 'Salvando…' : 'Salvar'}</button>
          <button className="btn-ghost" disabled={testar.isPending || salvar.isPending} onClick={() => testar.mutate()}>{testar.isPending ? 'Enviando…' : 'Mandar um teste'}</button>
          {salvar.isSuccess && <span className="text-sm text-emerald-700">Salvo.</span>}
          {testar.isSuccess && <span className="text-sm text-emerald-700">Teste enviado para {testar.data.enviados.join(' e ')}.</span>}
        </div>
      </div>
    </div>
  );
}
