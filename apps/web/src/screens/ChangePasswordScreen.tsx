import { useState, type FormEvent } from 'react';
import { passwordChangeSchema, type SessionUser } from '@mercearia/contracts';
import { api } from '../lib/api';
import { BrandMark } from '../brand/Brand';
import { ErrorBox, Field } from '../components/ui';

/**
 * Troca da senha pela própria pessoa. `forced`: primeiro acesso com a senha provisória gerada pelo sistema
 * (tela cheia, nada do sistema abre antes).
 */
export function ChangePasswordScreen({ forced, user, onDone, onSignOut }: { forced?: boolean; user?: SessionUser; onDone: (u: SessionUser) => void; onSignOut?: () => void }) {
  const [atual, setAtual] = useState('');
  const [nova, setNova] = useState('');
  const [repete, setRepete] = useState('');
  const [erro, setErro] = useState<unknown>(null);
  const [ok, setOk] = useState(false);
  const [busy, setBusy] = useState(false);

  async function submit(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (nova !== repete) return setErro(new Error('A confirmação não é igual à nova senha.'));
    const p = passwordChangeSchema.safeParse({ currentPassword: atual, newPassword: nova });
    if (!p.success) return setErro(new Error(p.error.issues[0]?.message));
    setBusy(true);
    try {
      const u = await api<SessionUser>('/auth/password', { method: 'POST', json: p.data });
      setAtual('');
      setNova('');
      setRepete('');
      setOk(true);
      onDone(u);
    } catch (err) {
      setErro(err);
    } finally {
      setBusy(false);
    }
  }

  const form = (
    <form onSubmit={submit} className="card w-full max-w-sm space-y-4 p-7">
      <div>
        <h1 className="font-display text-2xl font-semibold text-ink">{forced ? 'Crie a sua senha' : 'Minha senha'}</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {forced ? `${user?.name ? `Olá, ${user.name.split(' ')[0]}! ` : ''}Você entrou com a senha provisória. Crie uma senha só sua para continuar.` : 'Troque a sua senha de acesso.'}
        </p>
      </div>
      <Field label={forced ? 'Senha provisória (a que você recebeu)' : 'Senha atual'}>
        <input className="input" type="password" autoComplete="current-password" value={atual} onChange={(e) => setAtual(e.target.value)} autoFocus />
      </Field>
      <Field label="Nova senha" hint="Mínimo de 8 caracteres. Não use a mesma de outros sites.">
        <input className="input" type="password" autoComplete="new-password" value={nova} onChange={(e) => setNova(e.target.value)} />
      </Field>
      <Field label="Repita a nova senha">
        <input className="input" type="password" autoComplete="new-password" value={repete} onChange={(e) => setRepete(e.target.value)} />
      </Field>
      <ErrorBox error={erro} />
      {ok && !forced && <p className="text-sm text-emerald-700">Senha trocada.</p>}
      <button className="btn-primary w-full" disabled={busy}>{busy ? 'Salvando…' : 'Salvar senha'}</button>
      {forced && onSignOut && (
        <button type="button" className="w-full text-center text-sm text-ink-soft hover:text-ink" onClick={onSignOut}>Sair</button>
      )}
    </form>
  );
  if (!forced) return <div className="max-w-sm">{form}</div>;
  return (
    <div className="relative flex min-h-full items-center justify-center overflow-hidden bg-cream px-4 py-10">
      <BrandMark className="pointer-events-none absolute -left-40 -top-40 h-[30rem] w-[30rem] opacity-[0.07]" />
      {form}
    </div>
  );
}
