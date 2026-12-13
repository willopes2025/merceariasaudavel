import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { GAME_AIMS, GAME_LEVELS, GAME_LIMITS, PERMISSIONS, formatPhone, gamePrizeKey, type GameGift, type GameOverview, type GamePlay, type GameSettings } from '@mercearia/contracts';
import { api, can } from '../../lib/api';
import { ErrorBox, Field, Loading, PageHeader } from '../../components/ui';

const GAME_PATH = '/jogo';
const when = (iso: string) => new Date(iso).toLocaleString('pt-BR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const day = (iso: string) => new Date(iso).toLocaleDateString('pt-BR');

type Prize = GameSettings['consolation'];

/** Campos comuns de um prêmio (nível ou consolação). */
function PrizeFields<T extends Prize>({ value, onChange, given }: { value: T; onChange: (next: T) => void; given: number }) {
  const set = (patch: Partial<Prize>) => onChange({ ...value, ...patch });
  return (
    <>
      <Field label="Prêmio">
        <input className="input" maxLength={60} value={value.prize} placeholder="Ex.: nome do brinde ou desconto" onChange={(e) => set({ prize: e.target.value })} />
      </Field>
      <Field label="Detalhe (opcional)">
        <input className="input" maxLength={100} value={value.desc} placeholder="Ex.: condições de uso" onChange={(e) => set({ desc: e.target.value })} />
      </Field>
      <div className="grid grid-cols-2 gap-3">
        <Field label="Chance de levar (%)" hint="100 = garantido para quem passar">
          <input className="input" type="number" min={0} max={100} value={value.chance} onChange={(e) => set({ chance: Number(e.target.value) })} />
        </Field>
        <Field label="Estoque" hint={`Vazio = sem limite · já saíram ${given}`}>
          <input className="input" type="number" min={0} value={value.stock ?? ''} placeholder="sem limite" onChange={(e) => set({ stock: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value))) })} />
        </Field>
      </div>
    </>
  );
}

function SettingsForm({ initial, given, giftsGiven }: { initial: GameSettings; given: Record<string, number>; giftsGiven: number }) {
  const client = useQueryClient();
  const [form, setForm] = useState(initial);
  const [saved, setSaved] = useState(false);
  useEffect(() => setForm(initial), [initial]);
  const save = useMutation({
    mutationFn: () => api<GameSettings>('/game/settings', { method: 'PUT', json: form }),
    onSuccess: (data) => {
      client.setQueryData(['game-settings'], data);
      setSaved(true);
    },
  });
  const set = (patch: Partial<GameSettings>) => {
    setSaved(false);
    setForm((f) => ({ ...f, ...patch }));
  };
  const setLevel = (i: number, level: GameSettings['levels'][number]) => set({ levels: form.levels.map((l, k) => (k === i ? level : l)) });
  const missing = form.levels.some((l) => l.on && !l.prize.trim());
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        save.mutate();
      }}
    >
      <ErrorBox error={save.error} />
      <div className="card space-y-3 p-4">
        <label className="flex items-center gap-2 text-sm font-medium">
          <input type="checkbox" checked={form.active} onChange={(e) => set({ active: e.target.checked })} />
          Jogo aberto para os clientes
        </label>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Quantas vezes o mesmo celular joga">
            <select className="input" value={form.limit} onChange={(e) => set({ limit: e.target.value as GameSettings['limit'] })}>
              {Object.entries(GAME_LIMITS).map(([k, label]) => (
                <option key={k} value={k}>
                  {label}
                </option>
              ))}
            </select>
          </Field>
          <Field label="Validade do prêmio (dias)">
            <input className="input" type="number" min={1} max={365} value={form.validDays} onChange={(e) => set({ validDays: Number(e.target.value) })} />
          </Field>
        </div>
        <Field label="Chamada da tela inicial">
          <input className="input" maxLength={140} value={form.pitch} onChange={(e) => set({ pitch: e.target.value })} />
        </Field>
        <Field label="Aviso abaixo do celular">
          <input className="input" maxLength={200} value={form.consent} onChange={(e) => set({ consent: e.target.value })} />
        </Field>
        <Field label="Mensagem para quem não ganha nada">
          <input className="input" maxLength={120} value={form.noPrizeMsg} onChange={(e) => set({ noPrizeMsg: e.target.value })} />
        </Field>
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={form.showPrizes} onChange={(e) => set({ showPrizes: e.target.checked })} />
          Mostrar a lista de prêmios na tela inicial
        </label>
      </div>

      <p className="text-sm text-ink-soft">
        A cliente escolhe o nível pelo prêmio que quer e joga só esse nível. Derrubou todos os gulosos, leva o prêmio dele. Nível com prêmio sem estoque aparece como esgotado e não pode ser escolhido.
      </p>
      <div className="grid gap-3 md:grid-cols-2">
        {form.levels.map((level, i) => (
          <section key={i} className="card space-y-3 p-4">
            <div className="flex items-center justify-between gap-2">
              <h2 className="font-semibold">
                Nível {i + 1} · {GAME_LEVELS[i]}
              </h2>
              <label className="flex items-center gap-2 text-sm">
                <input type="checkbox" checked={level.on} onChange={(e) => setLevel(i, { ...level, on: e.target.checked })} />
                Ativo
              </label>
            </div>
            <PrizeFields value={level} onChange={(next) => setLevel(i, next)} given={given[gamePrizeKey(i)] ?? 0} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Tiros">
                <select className="input" value={level.shots} onChange={(e) => setLevel(i, { ...level, shots: Number(e.target.value) })}>
                  {[1, 2, 3, 4, 5].map((n) => (
                    <option key={n} value={n}>
                      {n}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Mira (pontinhos)" hint="Menos mira = mais difícil">
                <select className="input" value={level.aim} onChange={(e) => setLevel(i, { ...level, aim: e.target.value as typeof level.aim })}>
                  {Object.entries(GAME_AIMS).map(([k, label]) => (
                    <option key={k} value={k}>
                      {label}
                    </option>
                  ))}
                </select>
              </Field>
            </div>
          </section>
        ))}
        <section className="card space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Prêmio de consolação</h2>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.consolation.on} onChange={(e) => set({ consolation: { ...form.consolation, on: e.target.checked } })} />
              Ativo
            </label>
          </div>
          <p className="text-xs text-ink-soft">Para quem não vence o nível que escolheu.</p>
          <PrizeFields value={form.consolation} onChange={(next) => set({ consolation: next })} given={given[gamePrizeKey(null)] ?? 0} />
        </section>
        <section className="card space-y-3 p-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-semibold">Presente para outra pessoa</h2>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={form.gift.on} onChange={(e) => set({ gift: { ...form.gift, on: e.target.checked } })} />
              Ativo
            </label>
          </div>
          <p className="text-xs text-ink-soft">Quem ganha um prêmio só vê o código depois de indicar nome e celular de alguém. Essa pessoa ganha este presente, com código próprio, e é avisada pela própria ganhadora no WhatsApp.</p>
          <Field label="Presente">
            <input className="input" maxLength={60} value={form.gift.prize} placeholder="Ex.: nome do brinde ou desconto" onChange={(e) => set({ gift: { ...form.gift, prize: e.target.value } })} />
          </Field>
          <Field label="Detalhe (opcional)">
            <input className="input" maxLength={100} value={form.gift.desc} onChange={(e) => set({ gift: { ...form.gift, desc: e.target.value } })} />
          </Field>
          <Field label="Estoque" hint={`Vazio = sem limite · já saíram ${giftsGiven}. Sem estoque, o código aparece sem pedir presente.`}>
            <input className="input" type="number" min={0} value={form.gift.stock ?? ''} placeholder="sem limite" onChange={(e) => set({ gift: { ...form.gift, stock: e.target.value === '' ? null : Math.max(0, Math.floor(Number(e.target.value))) } })} />
          </Field>
        </section>
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <button className="btn-primary" disabled={save.isPending}>
          {save.isPending ? 'Salvando…' : 'Salvar'}
        </button>
        {saved && <span className="text-sm text-emerald-700">Salvo. Já vale para a próxima partida.</span>}
        {missing && <span className="text-sm text-amber-700">Há nível ativo sem prêmio: quem vencer esse nível leva o prêmio do nível anterior.</span>}
      </div>
    </form>
  );
}

function PlayRow({ play, onChange }: { play: GamePlay; onChange: () => void }) {
  const redeem = useMutation({ mutationFn: (redeemed: boolean) => api(`/game/plays/${play.id}/redeem`, { method: 'POST', json: { redeemed } }), onSuccess: onChange });
  const release = useMutation({ mutationFn: () => api(`/game/plays/${play.id}/release`, { method: 'POST' }), onSuccess: onChange });
  const canManage = can(PERMISSIONS.customerManage);
  const expired = Boolean(play.validUntil && !play.redeemedAt && new Date(play.validUntil).getTime() < Date.now());
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{play.name}</p>
        <p className="text-sm tabular-nums">{formatPhone(play.phone)}</p>
      </div>
      <p className="text-xs text-ink-soft">
        {when(play.createdAt)} · {!play.finished ? 'não terminou a partida' : play.levelCleared > 0 ? `venceu até o nível ${play.levelCleared}` : 'não passou do nível 1'}
        {play.giftTo ? ` · presenteou ${play.giftTo}` : play.giftPending ? ' · falta mandar o presente (ainda não viu o código)' : ''}
        {play.released ? ' · liberada para jogar de novo' : ''}
      </p>
      {play.code && (
        <p className="text-sm">
          <span className={`badge ${play.redeemedAt ? 'bg-emerald-50 text-emerald-700' : expired ? 'bg-slate-100 text-slate-500' : 'bg-amber-100 text-amber-800'}`}>{play.redeemedAt ? 'Entregue' : expired ? 'Vencido' : 'A entregar'}</span>{' '}
          {play.prizeName} · <span className="font-mono font-semibold">{play.code}</span>
          {play.validUntil && !play.redeemedAt ? ` · até ${day(play.validUntil)}` : ''}
        </p>
      )}
      <ErrorBox error={redeem.error ?? release.error} />
      {canManage && (
        <div className="flex flex-wrap gap-2 pt-1">
          {play.code && (!expired || play.redeemedAt) && (
            <button className="btn-ghost px-3 py-1" disabled={redeem.isPending} onClick={() => redeem.mutate(!play.redeemedAt)}>
              {play.redeemedAt ? 'Desfazer entrega' : 'Marcar como entregue'}
            </button>
          )}
          {!play.released && (
            <button className="btn-ghost px-3 py-1" disabled={release.isPending} onClick={() => release.mutate()}>
              Liberar para jogar de novo
            </button>
          )}
        </div>
      )}
    </li>
  );
}

function GiftRow({ gift, onChange }: { gift: GameGift; onChange: () => void }) {
  const redeem = useMutation({ mutationFn: (redeemed: boolean) => api(`/game/gifts/${gift.id}/redeem`, { method: 'POST', json: { redeemed } }), onSuccess: onChange });
  const expired = !gift.redeemedAt && new Date(gift.validUntil).getTime() < Date.now();
  return (
    <li className="space-y-1 py-3">
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <p className="font-medium">{gift.name}</p>
        <p className="text-sm tabular-nums">{formatPhone(gift.phone)}</p>
      </div>
      <p className="text-xs text-ink-soft">
        {when(gift.createdAt)} · presente de {gift.fromName}
      </p>
      <p className="text-sm">
        <span className={`badge ${gift.redeemedAt ? 'bg-emerald-50 text-emerald-700' : expired ? 'bg-slate-100 text-slate-500' : 'bg-amber-100 text-amber-800'}`}>{gift.redeemedAt ? 'Entregue' : expired ? 'Vencido' : 'A entregar'}</span> {gift.prizeName} ·{' '}
        <span className="font-mono font-semibold">{gift.code}</span>
        {!gift.redeemedAt ? ` · até ${day(gift.validUntil)}` : ''}
      </p>
      <ErrorBox error={redeem.error} />
      {can(PERMISSIONS.customerManage) && (!expired || gift.redeemedAt) && (
        <button className="btn-ghost px-3 py-1" disabled={redeem.isPending} onClick={() => redeem.mutate(!gift.redeemedAt)}>
          {gift.redeemedAt ? 'Desfazer entrega' : 'Marcar como entregue'}
        </button>
      )}
    </li>
  );
}

/** Jogo do estilingue: link da página, níveis e prêmios, e quem jogou. */
export function GameScreen() {
  const client = useQueryClient();
  const canConfig = can(PERMISSIONS.campaignManage);
  const [tab, setTab] = useState<'plays' | 'settings'>('plays');
  const [typed, setTyped] = useState('');
  const [q, setQ] = useState('');
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setQ(typed.trim()), 300);
    return () => clearTimeout(t);
  }, [typed]);
  const overview = useQuery({ queryKey: ['game-plays', q], queryFn: () => api<GameOverview>(`/game/plays${q ? `?q=${encodeURIComponent(q)}` : ''}`), placeholderData: (prev) => prev });
  const settings = useQuery({ queryKey: ['game-settings'], queryFn: () => api<GameSettings>('/game/settings'), enabled: canConfig });
  const link = `${window.location.origin}${GAME_PATH}`;
  const data = overview.data;
  return (
    <div className="max-w-5xl space-y-4">
      <PageHeader title="Jogo do estilingue" subtitle="A cliente dá nome e celular, escolhe o nível pelo prêmio que quer e ganha se derrubar todos os gulosos. Mostre o código no caixa para entregar." />
      <div className="card flex flex-wrap items-center gap-3 p-4">
        <div className="min-w-0 flex-1">
          <p className="text-xs font-medium uppercase tracking-wide text-ink-soft">Link do jogo</p>
          <a className="break-all font-medium text-brand underline" href={GAME_PATH} target="_blank" rel="noreferrer">
            {link}
          </a>
        </div>
        <button
          className="btn-ghost px-3 py-1"
          onClick={() =>
            navigator.clipboard
              .writeText(link)
              .then(() => setCopied(true))
              .catch(() => setCopied(false))
          }
        >
          {copied ? 'Copiado' : 'Copiar link'}
        </button>
      </div>
      {can(PERMISSIONS.customerManage) && <InviteForm onSent={() => void client.invalidateQueries({ queryKey: ['game-plays'] })} />}
      {canConfig && (
        <div className="flex gap-2">
          <button className={tab === 'plays' ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab('plays')}>
            Participantes
          </button>
          <button className={tab === 'settings' ? 'btn-primary' : 'btn-ghost'} onClick={() => setTab('settings')}>
            Níveis e prêmios
          </button>
        </div>
      )}
      {tab === 'settings' && canConfig ? (
        settings.isLoading ? (
          <Loading />
        ) : settings.data ? (
          <SettingsForm initial={settings.data} given={data?.given ?? {}} giftsGiven={data?.giftsGiven ?? 0} />
        ) : (
          <ErrorBox error={settings.error} />
        )
      ) : (
        <>
          <ErrorBox error={overview.error} />
          {!data ? (
            <Loading />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  ['cadastros', data.totals.signups],
                  ['partidas terminadas', data.totals.finished],
                  ['prêmios (entregues)', `${data.totals.prizes} (${data.totals.redeemed})`],
                  ['presentes (entregues)', `${data.totals.gifts} (${data.totals.giftsRedeemed})`],
                ].map(([label, value]) => (
                  <div key={label} className="card p-3 text-center">
                    <p className="text-2xl font-semibold tabular-nums">{value}</p>
                    <p className="text-xs text-ink-soft">{label}</p>
                  </div>
                ))}
              </div>
              <div className="card p-4">
                <h2 className="mb-2 font-semibold">Quem passou de cada nível</h2>
                <ul className="space-y-1 text-sm">
                  {data.levels.map((l, i) => (
                    <li key={i} className="flex justify-between gap-3">
                      <span>
                        Nível {i + 1} · {GAME_LEVELS[i]}
                      </span>
                      <span className="tabular-nums text-ink-soft">{l.tried ? `${l.passed} de ${l.tried} (${Math.round((l.passed / l.tried) * 100)}%)` : 'ninguém tentou ainda'}</span>
                    </li>
                  ))}
                </ul>
                <p className="mt-2 text-xs text-ink-soft">Se um nível estiver fácil ou difícil demais, mude os tiros ou a mira dele em Níveis e prêmios.</p>
              </div>
              <div className="card p-4">
                <input className="input" placeholder="Buscar por nome, celular ou código (prêmio ou presente)" value={typed} onChange={(e) => setTyped(e.target.value)} />
                {data.gifts.length > 0 && (
                  <>
                    <h2 className="mt-4 font-semibold">Presentes</h2>
                    <ul className="divide-y divide-slate-100">
                      {data.gifts.map((g) => (
                        <GiftRow key={g.id} gift={g} onChange={() => client.invalidateQueries({ queryKey: ['game-plays'] })} />
                      ))}
                    </ul>
                    <h2 className="mt-4 font-semibold">Quem jogou</h2>
                  </>
                )}
                {data.plays.length ? (
                  <ul className="divide-y divide-slate-100">
                    {data.plays.map((p) => (
                      <PlayRow key={p.id} play={p} onChange={() => client.invalidateQueries({ queryKey: ['game-plays'] })} />
                    ))}
                  </ul>
                ) : (
                  <p className="py-8 text-center text-sm text-ink-soft">{q ? 'Nada encontrado.' : 'Ninguém jogou ainda. Quem jogar aparece aqui.'}</p>
                )}
              </div>
            </>
          )}
        </>
      )}
    </div>
  );
}

/** Manda o jogo para o WhatsApp de alguém: a pessoa já fica cadastrada e o link abre com nome e celular preenchidos. */
function InviteForm({ onSent }: { onSent: () => void }) {
  const [name, setName] = useState('');
  const [phone, setPhone] = useState('');
  const [ok, setOk] = useState<string | null>(null);
  const send = useMutation({
    mutationFn: () => api<{ ok: true; link: string }>('/game/invite', { method: 'POST', json: { name, phone } }),
    onSuccess: () => {
      setOk(`Jogo enviado para ${name.split(' ')[0]}.`);
      setName('');
      setPhone('');
      onSent();
    },
  });
  return (
    <form
      className="card space-y-3 p-4"
      onSubmit={(e) => {
        e.preventDefault();
        setOk(null);
        send.mutate();
      }}
    >
      <div>
        <h2 className="font-semibold">Mandar o jogo pelo WhatsApp</h2>
        <p className="text-sm text-ink-soft">A pessoa recebe o link no WhatsApp da loja, já com nome e celular preenchidos. Ela fica cadastrada como cliente e entra no funil (ou se junta ao card que já existir).</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Nome">
          <input className="input" value={name} onChange={(e) => setName(e.target.value)} maxLength={60} required minLength={2} placeholder="Nome da pessoa" />
        </Field>
        <Field label="WhatsApp com DDD">
          <input className="input" value={phone} onChange={(e) => setPhone(e.target.value)} inputMode="numeric" maxLength={20} required placeholder="(84) 90000-0000" />
        </Field>
        <button className="btn-primary" disabled={send.isPending}>
          {send.isPending ? 'Mandando…' : 'Mandar o jogo'}
        </button>
      </div>
      {ok && <p className="text-sm text-emerald-700">{ok}</p>}
      {send.error && <ErrorBox error={send.error} />}
    </form>
  );
}
