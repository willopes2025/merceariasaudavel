import { useState, type FormEvent } from 'react';
import type { LoginResult } from '@mercearia/contracts';
import { api, session } from '../lib/api';
import { ErrorBox, Field } from '../components/ui';

/**
 * Esqueci a senha: e-mail ou CPF → código de 6 números no WhatsApp/e-mail de recuperação da empresa → nova senha.
 * Com o código certo, a pessoa já entra no sistema.
 */
export function EsqueciSenha({ emailInicial, onVoltar, onEntrou }: { emailInicial: string; onVoltar: () => void; onEntrou: () => void }) {
  const [etapa, setEtapa] = useState<'login' | 'codigo'>('login');
  const [login, setLogin] = useState(emailInicial);
  const [aviso, setAviso] = useState('');
  const [codigo, setCodigo] = useState('');
  const [senha, setSenha] = useState('');
  const [senha2, setSenha2] = useState('');
  const [erro, setErro] = useState<unknown>(null);
  const [ocupado, setOcupado] = useState(false);

  async function pedir(e?: FormEvent) {
    e?.preventDefault();
    setErro(null);
    if (login.trim().length < 3) return setErro(new Error('Digite o seu e-mail ou CPF.'));
    setOcupado(true);
    try {
      const r = await api<{ mensagem: string }>('/auth/forgot', { method: 'POST', json: { login } });
      setAviso(r.mensagem);
      setEtapa('codigo');
    } catch (err) {
      setErro(err);
    } finally {
      setOcupado(false);
    }
  }

  async function trocar(e: FormEvent) {
    e.preventDefault();
    setErro(null);
    if (!/^\d{6}$/.test(codigo.trim())) return setErro(new Error('O código tem 6 números.'));
    if (senha.length < 8) return setErro(new Error('A nova senha tem pelo menos 8 caracteres.'));
    if (senha !== senha2) return setErro(new Error('As duas senhas não são iguais.'));
    setOcupado(true);
    try {
      const r = await api<LoginResult>('/auth/reset', { method: 'POST', json: { login, code: codigo.trim(), newPassword: senha } });
      session.save(r.accessToken, r.user);
      onEntrou();
    } catch (err) {
      setErro(err);
    } finally {
      setOcupado(false);
    }
  }

  return (
    <div className="card space-y-4 p-7 shadow-xl shadow-brand/10">
      <div className="text-center">
        <h1 className="font-display text-2xl font-semibold text-ink">Esqueci a senha</h1>
        <p className="mt-1 text-sm text-ink-soft">
          {etapa === 'login' ? 'O código vai para o WhatsApp ou o e-mail da empresa. Peça para quem cuida da loja.' : aviso}
        </p>
      </div>
      {etapa === 'login' ? (
        <form onSubmit={pedir} className="space-y-4">
          <Field label="Seu e-mail ou CPF">
            <input className="input" autoComplete="username" autoFocus value={login} onChange={(e) => setLogin(e.target.value)} placeholder="nome@email.com ou 000.000.000-00" />
          </Field>
          <ErrorBox error={erro} />
          <button className="btn-primary w-full py-2.5 text-base" disabled={ocupado}>{ocupado ? 'Enviando…' : 'Enviar código'}</button>
          <button type="button" className="w-full text-center text-sm text-brand underline" onClick={() => { if (login.trim().length < 3) return setErro(new Error('Digite o seu e-mail ou CPF.')); setErro(null); setAviso('Digite o código que você recebeu e a nova senha.'); setEtapa('codigo'); }}>Já tenho um código</button>
        </form>
      ) : (
        <form onSubmit={trocar} className="space-y-4">
          <Field label="Código de 6 números">
            <input className="input text-center text-lg tracking-[0.4em]" inputMode="numeric" autoComplete="one-time-code" maxLength={6} autoFocus value={codigo} onChange={(e) => setCodigo(e.target.value.replace(/\D/g, ''))} />
          </Field>
          <Field label="Nova senha" hint="Pelo menos 8 caracteres.">
            <input className="input" type="password" autoComplete="new-password" value={senha} onChange={(e) => setSenha(e.target.value)} />
          </Field>
          <Field label="Repita a nova senha">
            <input className="input" type="password" autoComplete="new-password" value={senha2} onChange={(e) => setSenha2(e.target.value)} />
          </Field>
          <ErrorBox error={erro} />
          <button className="btn-primary w-full py-2.5 text-base" disabled={ocupado}>{ocupado ? 'Salvando…' : 'Trocar a senha e entrar'}</button>
          <button type="button" className="w-full text-center text-sm text-brand underline" disabled={ocupado} onClick={() => void pedir()}>Mandar outro código</button>
        </form>
      )}
      <button type="button" className="w-full text-center text-sm text-ink-soft underline" onClick={onVoltar}>Voltar para o login</button>
    </div>
  );
}
