import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { userCreateSchema, userUpdateSchema, type RoleRow, type Store, type UserRow } from '@mercearia/contracts';
import { api, session } from '../../lib/api';
import { Drawer, Empty, ErrorBox, Field, Loading, PageHeader, Status } from '../../components/ui';

export function UsersScreen() {
  const client = useQueryClient();
  const users = useQuery({ queryKey: ['users'], queryFn: () => api<UserRow[]>('/users') });
  const roles = useQuery({ queryKey: ['roles'], queryFn: () => api<RoleRow[]>('/roles') });
  const stores = useQuery({ queryKey: ['stores'], queryFn: () => api<Store[]>('/stores') });
  const [editing, setEditing] = useState<UserRow | 'new' | null>(null);
  const [senha, setSenha] = useState<UserRow | null>(null);
  const storeName = (id: string) => stores.data?.find((s) => s.id === id)?.name ?? '';

  return (
    <div className="max-w-5xl">
      <PageHeader
        title="Usuários"
        subtitle="Quem acessa o sistema, com que papel e em quais lojas."
        action={<button className="btn-primary" onClick={() => setEditing('new')}>Novo usuário</button>}
      />
      <div className="card overflow-x-auto">
        {users.isLoading ? (
          <Loading />
        ) : !users.data?.length ? (
          <Empty>Nenhum usuário.</Empty>
        ) : (
          <table className="table">
            <thead>
              <tr>
                <th>Nome</th>
                <th>Papel</th>
                <th>Lojas</th>
                <th>Último acesso</th>
                <th>Situação</th>
              </tr>
            </thead>
            <tbody>
              {users.data.map((u) => (
                <tr key={u.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setEditing(u)}>
                  <td>
                    <p className="font-medium">{u.name}</p>
                    <p className="text-xs text-ink-soft">{u.email}</p>
                  </td>
                  <td>{u.roleName ?? '—'}</td>
                  <td>{u.storeIds.length ? u.storeIds.map(storeName).join(', ') : 'Todas'}</td>
                  <td className="text-ink-soft">{u.lastLoginAt ? new Date(u.lastLoginAt).toLocaleString('pt-BR') : 'Nunca'}</td>
                  <td>
                    <Status active={u.active} />
                    {u.active && u.mustChangePassword && <p className="mt-1 text-xs text-amber-700">aguardando 1º acesso</p>}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editing && (
        <UserForm
          user={editing === 'new' ? null : editing}
          roles={roles.data ?? []}
          stores={stores.data ?? []}
          onClose={() => setEditing(null)}
          onSaved={(u) => {
            void client.invalidateQueries({ queryKey: ['users'] });
            setEditing(null);
            if (u.tempPassword) setSenha(u);
          }}
        />
      )}
      {senha && <TempPassword user={senha} onClose={() => setSenha(null)} />}
    </div>
  );
}

function UserForm({
  user,
  roles,
  stores,
  onClose,
  onSaved,
}: {
  user: UserRow | null;
  roles: RoleRow[];
  stores: Store[];
  onClose: () => void;
  onSaved: (u: UserRow) => void;
}) {
  const isSelf = user?.id === session.user()?.id;
  const [form, setForm] = useState({
    name: user?.name ?? '',
    email: user?.email ?? '',
    whatsapp: user?.whatsapp ?? '',
    password: '',
    roleCode: user?.roleCode ?? 'seller',
    storeIds: user?.storeIds ?? [],
    active: user?.active ?? true,
  });
  const [error, setError] = useState<unknown>(null);
  const [reset, setReset] = useState(false);
  const save = useMutation({
    mutationFn: (body: unknown) => api<UserRow>(user ? `/users/${user.id}` : '/users', { method: user ? 'PUT' : 'POST', json: body }),
    onSuccess: onSaved,
    onError: setError,
  });
  const role = roles.find((r) => r.code === form.roleCode);

  function submit(e: FormEvent) {
    e.preventDefault();
    const payload = { ...form, whatsapp: form.whatsapp || null, password: form.password || undefined, ...(user && reset && !form.password ? { resetPassword: true } : {}) };
    const parsed = user ? userUpdateSchema.safeParse(payload) : userCreateSchema.safeParse(payload);
    if (!parsed.success) return setError(new Error(parsed.error.issues[0]?.message));
    setError(null);
    save.mutate(parsed.data);
  }

  const toggleStore = (id: string) =>
    setForm({ ...form, storeIds: form.storeIds.includes(id) ? form.storeIds.filter((s) => s !== id) : [...form.storeIds, id] });

  return (
    <Drawer title={user ? 'Editar usuário' : 'Novo usuário'} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label="Nome">
          <input className="input" value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} autoFocus />
        </Field>
        <Field label="E-mail (login)">
          <input className="input" type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} />
        </Field>
        <Field label="WhatsApp">
          <input className="input" value={form.whatsapp} onChange={(e) => setForm({ ...form, whatsapp: e.target.value })} />
        </Field>
        {user ? (
          isSelf ? (
            <p className="text-sm text-ink-soft">Para trocar a sua senha, clique no seu nome, no alto da tela.</p>
          ) : (
            <label className="flex items-start gap-2 text-sm">
              <input type="checkbox" className="mt-0.5" checked={reset} onChange={(e) => setReset(e.target.checked)} />
              <span>
                <span className="font-medium text-ink">Gerar nova senha provisória</span>
                <span className="block text-xs text-ink-soft">Para quem esqueceu a senha. O sistema mostra a senha nova uma vez, e a pessoa cria a dela no próximo acesso.</span>
              </span>
            </label>
          )
        ) : (
          <p className="rounded-lg bg-slate-50 px-3 py-2 text-sm text-ink-soft">
            A senha é gerada pelo sistema e aparece depois de salvar, para você enviar à pessoa. No primeiro acesso ela cria a senha dela.
          </p>
        )}
        <Field label="Papel" hint={role?.description ?? undefined}>
          <select className="input" value={form.roleCode} disabled={isSelf} onChange={(e) => setForm({ ...form, roleCode: e.target.value })}>
            {roles.map((r) => (
              <option key={r.code} value={r.code}>
                {r.name}
              </option>
            ))}
          </select>
        </Field>
        <fieldset>
          <legend className="label">Lojas</legend>
          <p className="mb-2 text-xs text-ink-soft">Nenhuma marcada = todas as lojas.</p>
          <div className="space-y-1">
            {stores.map((s) => (
              <label key={s.id} className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={form.storeIds.includes(s.id)} onChange={() => toggleStore(s.id)} />
                {s.name}
              </label>
            ))}
          </div>
        </fieldset>
        {user && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={form.active} disabled={isSelf} onChange={(e) => setForm({ ...form, active: e.target.checked })} />
            Acesso ativo
          </label>
        )}
        <ErrorBox error={error} />
        <button className="btn-primary w-full" disabled={save.isPending}>
          {save.isPending ? 'Salvando…' : 'Salvar'}
        </button>
      </form>
    </Drawer>
  );
}

/** Senha provisória gerada pelo sistema: aparece uma vez, para copiar ou mandar pelo WhatsApp. */
function TempPassword({ user, onClose }: { user: UserRow; onClose: () => void }) {
  const [copiado, setCopiado] = useState(false);
  const endereco = window.location.origin;
  const texto = `Olá, ${user.name.split(' ')[0]}! Seu acesso ao sistema da ${session.user()?.tenantName ?? 'loja'}:\n${endereco}\nE-mail: ${user.email}\nSenha provisória: ${user.tempPassword}\nNo primeiro acesso, o sistema pede para você criar a sua senha.`;
  const fone = (user.whatsapp ?? '').replace(/\D/g, '');
  const wa = fone ? `https://wa.me/${fone.length <= 11 ? `55${fone}` : fone}?text=${encodeURIComponent(texto)}` : null;
  return (
    <Drawer title="Senha provisória" onClose={onClose}>
      <div className="space-y-4 text-sm">
        <p>Acesso de <b>{user.name}</b> ({user.email}). Esta senha aparece <b>só agora</b>: envie para a pessoa.</p>
        <p className="select-all rounded-lg bg-slate-100 px-4 py-3 text-center font-mono text-2xl tracking-wider text-ink">{user.tempPassword}</p>
        <div className="flex flex-wrap gap-2">
          <button className="btn-primary" onClick={() => { void navigator.clipboard?.writeText(texto); setCopiado(true); }}>{copiado ? 'Copiado ✓' : 'Copiar mensagem com o acesso'}</button>
          {wa && <a className="btn-ghost" href={wa} target="_blank" rel="noreferrer">Enviar pelo WhatsApp</a>}
        </div>
        <p className="text-xs text-ink-soft">No primeiro acesso, o sistema pede para a pessoa criar a senha dela. Se ela perder esta, abra o usuário e marque "Gerar nova senha provisória".</p>
        <button className="btn-ghost w-full" onClick={onClose}>Fechar</button>
      </div>
    </Drawer>
  );
}
