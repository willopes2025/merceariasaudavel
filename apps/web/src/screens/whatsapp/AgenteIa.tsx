import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api';
import { ErrorBox, Field, Loading } from '../../components/ui';

export interface Especialista { id: string; nome: string; quando: string; instrucoes: string; conhecimento: string; ativo: boolean }
export interface Licao { quando: string; fazer: string }
export interface ConfigIa {
  ligado: boolean;
  nome: string;
  instrucoes: string;
  conhecimento: string;
  maxRespostas: number;
  maxTransferencias: number;
  esperaMinS: number;
  esperaMaxS: number;
  pausarQuandoEquipeResponde: boolean;
  reserva: boolean;
  reservaMin: number;
  horario: { ativo: boolean; dias: number[]; inicio: string; fim: string; avisoFora: boolean; mensagemFora: string };
  ferramentas: { catalogo: boolean; carrinho: boolean; loja: boolean; conta: boolean; pedidos: boolean; funil: boolean; tarefas: boolean };
  memoriaClientes: boolean;
  baloes: boolean;
  consultor: { ativo: boolean; nome: string; telefone: string };
  especialistas: Especialista[];
  licoes: Licao[];
  ignorados?: string[];
}

const DIAS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
const FERRAMENTAS: Array<[keyof ConfigIa['ferramentas'], string, string]> = [
  ['catalogo', 'Consultar o catálogo', 'Preço, preço de membro, ofertas e o que tem disponível no app.'],
  ['carrinho', 'Montar o carrinho', 'Manda o link da loja online já com os produtos; a cliente finaliza lá.'],
  ['loja', 'Informações da loja', 'Endereço, entrega (bairros, taxa, prazo), clube de membros e campanhas.'],
  ['conta', 'Conta da cliente', 'Se é membro, saldo de cashback e número do cartão (só da própria cliente).'],
  ['pedidos', 'Pedidos da cliente', 'Situação dos últimos pedidos do app e da loja online.'],
  ['funil', 'Mover o lead no funil', 'Põe o card da conversa na etapa certa do funil de Atendimento e vendas.'],
  ['tarefas', 'Deixar tarefa no lead', 'Cria tarefa para a equipe com o resumo, o que a pessoa quer e o próximo passo (sempre que passa para a equipe).'],
];
const chave = (nome: string) => nome.toLowerCase().normalize('NFD').replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30) || 'especialista';

/** Configuração completa do agente de IA do WhatsApp: comportamento, horário, ferramentas, conhecimento, especialistas, lições e teste. */
export function AgenteIa() {
  const qc = useQueryClient();
  const cfg = useQuery({ queryKey: ['wa', 'config'], queryFn: () => api<ConfigIa>('/whatsapp/config') });
  const [f, setF] = useState<ConfigIa | null>(null);
  const salvar = useMutation({ mutationFn: (d: ConfigIa) => api<ConfigIa>('/whatsapp/config', { method: 'PUT', json: d }), onSuccess: () => { setF(null); qc.invalidateQueries({ queryKey: ['wa'] }); } });
  if (cfg.isLoading) return <Loading />;
  if (!cfg.data) return <ErrorBox error={cfg.error} />;
  const v = f ?? cfg.data;
  const set = (n: Partial<ConfigIa>) => { salvar.reset(); setF({ ...v, ...n }); };
  const setH = (n: Partial<ConfigIa['horario']>) => set({ horario: { ...v.horario, ...n } });
  return (
    <div className="space-y-4">
      <div className="card space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="font-display text-lg text-ink">Agente de IA</h2>
            <p className="text-sm text-ink-soft">Quando a cliente escreve e ninguém da equipe pegou a conversa, a IA responde. Ela passa para a equipe em reclamação, troca, pagamento, quando pedem uma pessoa e quando não sabe a resposta. Precisa da chave do Claude em <Link className="text-brand underline" to="/configuracoes/integracoes">Configurações → Integrações</Link>.</p>
          </div>
          <label className="flex items-center gap-2 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium"><input type="checkbox" checked={v.ligado} onChange={(e) => set({ ligado: e.target.checked })} /> {v.ligado ? 'Ligado: respondendo as clientes' : 'Desligado'}</label>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Field label="Nome do agente" hint="Como ele se apresenta (ex.: Sol).">
            <input className="input" value={v.nome} onChange={(e) => set({ nome: e.target.value })} />
          </Field>
          <Field label="Respostas seguidas antes de chamar a equipe">
            <input className="input" type="number" min={1} max={40} value={v.maxRespostas} onChange={(e) => set({ maxRespostas: Number(e.target.value) || 1 })} />
          </Field>
          <Field label="Trocas de especialista por conversa" hint="Passou disso, vai para a equipe.">
            <input className="input" type="number" min={0} max={10} value={v.maxTransferencias} onChange={(e) => set({ maxTransferencias: Math.max(0, Number(e.target.value) || 0) })} />
          </Field>
          <div className="space-y-2 pt-6 text-sm">
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.baloes} onChange={(e) => set({ baloes: e.target.checked })} /> Responder em balões, como gente</label>
            <label className="flex items-center gap-2"><input type="checkbox" checked={v.memoriaClientes} onChange={(e) => set({ memoriaClientes: e.target.checked })} /> Lembrar o que cada cliente já conversou</label>
          </div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card space-y-3 p-5">
          <h3 className="font-display text-base text-ink">Tempo e equipe</h3>
          <div className="grid grid-cols-2 gap-3">
            <Field label="Esperar antes de responder: de (s)" hint="Sorteia um tempo entre o mínimo e o máximo. Se a cliente mandar outra mensagem, recomeça e responde tudo junto.">
              <input className="input" type="number" min={1} max={120} value={v.esperaMinS} onChange={(e) => set({ esperaMinS: Number(e.target.value) || 1 })} />
            </Field>
            <Field label="até (s)">
              <input className="input" type="number" min={1} max={180} value={v.esperaMaxS} onChange={(e) => set({ esperaMaxS: Number(e.target.value) || 1 })} />
            </Field>
          </div>
          <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={v.pausarQuandoEquipeResponde} onChange={(e) => set({ pausarQuandoEquipeResponde: e.target.checked })} /> <span>Quando alguém da equipe escreve na conversa (pelo sistema ou pelo celular da loja), a IA para de falar nela. Ela só volta quando alguém clicar em "Devolver para {v.nome || 'a IA'}" na conversa.</span></label>
          <label className="flex items-start gap-2 text-sm"><input className="mt-1" type="checkbox" checked={v.reserva} onChange={(e) => set({ reserva: e.target.checked })} /> <span><b>Modo reserva: a equipe responde primeiro.</b><br /><span className="text-ink-soft">No horário da equipe, a IA só entra se a cliente ficar sem resposta pelo tempo abaixo. Se alguém da equipe escrever, a IA sai daquela conversa e não volta sozinha. Fora do horário, responde normalmente.</span></span></label>
          {v.reserva && (
            <Field label="Minutos sem resposta para a IA entrar">
              <input className="input w-28" type="number" min={1} max={240} value={v.reservaMin} onChange={(e) => set({ reservaMin: Number(e.target.value) || 1 })} />
            </Field>
          )}
          <div className="space-y-2 rounded-lg border border-slate-200 p-3">
            <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={v.horario.ativo} onChange={(e) => setH({ ativo: e.target.checked })} /> Horário da equipe</label>
            {v.horario.ativo && (
              <>
                <div className="flex flex-wrap gap-2">
                  {DIAS.map((d, i) => (
                    <label key={d} className="flex items-center gap-1 text-sm"><input type="checkbox" checked={v.horario.dias.includes(i)} onChange={(e) => setH({ dias: e.target.checked ? [...v.horario.dias, i].sort() : v.horario.dias.filter((x) => x !== i) })} /> {d}</label>
                  ))}
                </div>
                <div className="flex gap-3">
                  <Field label="Das"><input className="input w-32" type="time" value={v.horario.inicio} onChange={(e) => setH({ inicio: e.target.value })} /></Field>
                  <Field label="às"><input className="input w-32" type="time" value={v.horario.fim} onChange={(e) => setH({ fim: e.target.value })} /></Field>
                </div>
                <p className="text-xs text-ink-soft">Fora do horário, a IA continua atendendo e, quando precisa da equipe, avisa quando ela volta.</p>
                <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.horario.avisoFora} onChange={(e) => setH({ avisoFora: e.target.checked })} /> Quando a IA não está atendendo, mandar um aviso fora do horário (uma vez por noite)</label>
                {v.horario.avisoFora && <textarea className="input" rows={3} value={v.horario.mensagemFora} onChange={(e) => setH({ mensagemFora: e.target.value })} />}
              </>
            )}
          </div>
        </div>

        <div className="card space-y-3 p-5">
          <h3 className="font-display text-base text-ink">O que a IA pode fazer</h3>
          {FERRAMENTAS.map(([k, t, d]) => (
            <label key={k} className="flex items-start gap-2 text-sm">
              <input className="mt-1" type="checkbox" checked={v.ferramentas[k]} onChange={(e) => set({ ferramentas: { ...v.ferramentas, [k]: e.target.checked } })} />
              <span><b>{t}</b><br /><span className="text-ink-soft">{d}</span></span>
            </label>
          ))}
          <p className="text-xs text-ink-soft">Chamar a equipe está sempre ligado. Sem o catálogo, a IA não fala de preço: passa para a equipe.</p>
        </div>
      </div>

      <div className="card space-y-3 p-5">
        <h3 className="font-display text-base text-ink">Quando a IA não souber: perguntar para a loja</h3>
        <p className="text-sm text-ink-soft">A IA manda a pergunta, pelo WhatsApp da loja, para a pessoa abaixo e avisa a cliente que já retorna. Quando a pessoa responde a mensagem, a IA volta para a cliente com a resposta e continua a venda. Com mais de uma pergunta em aberto, basta começar a resposta com o número dela (ex.: “#12 entregamos sim”).</p>
        <label className="flex items-center gap-2 text-sm font-medium"><input type="checkbox" checked={v.consultor?.ativo ?? false} onChange={(e) => set({ consultor: { ...(v.consultor ?? { nome: '', telefone: '' }), ativo: e.target.checked } })} /> Perguntar para a loja o que a IA não souber</label>
        {v.consultor?.ativo && (
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Nome"><input className="input" value={v.consultor.nome} onChange={(e) => set({ consultor: { ...v.consultor, nome: e.target.value } })} placeholder="Nirlene" /></Field>
            <Field label="WhatsApp (com DDD)" hint="Diferente do número da loja, que é quem envia a pergunta."><input className="input" inputMode="tel" value={v.consultor.telefone} onChange={(e) => set({ consultor: { ...v.consultor, telefone: e.target.value } })} placeholder="(84) 99999-9999" /></Field>
          </div>
        )}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <div className="card space-y-2 p-5">
          <h3 className="font-display text-base text-ink">Orientações da loja</h3>
          <p className="text-sm text-ink-soft">Tom, o que destacar e o que nunca fazer. Ex.: “Chame a cliente pelo nome”, “Sempre ofereça o kit do mês”, “Nunca prometa entrega no mesmo dia depois das 17h”.</p>
          <textarea className="input" rows={10} value={v.instrucoes} onChange={(e) => set({ instrucoes: e.target.value })} />
        </div>
        <div className="card space-y-2 p-5">
          <h3 className="font-display text-base text-ink">Base de conhecimento</h3>
          <p className="text-sm text-ink-soft">O que a IA precisa saber e não está no sistema: horário da loja, formas de pagamento na loja, políticas de troca, perguntas frequentes, encomendas. Ela responde com o que está aqui; o que não estiver, ela diz que vai confirmar.</p>
          <textarea className="input font-mono text-xs" rows={10} value={v.conhecimento} onChange={(e) => set({ conhecimento: e.target.value })} placeholder={'Horário: seg a sáb, 8h às 19h\nTroca: em até 7 dias com o cupom, produto lacrado\nEncomenda de shakes para festa: 48h de antecedência'} />
          <p className="text-right text-xs text-ink-soft">{v.conhecimento.length.toLocaleString('pt-BR')} / 30.000</p>
        </div>
      </div>

      <Especialistas lista={v.especialistas} mudar={(especialistas) => set({ especialistas })} />
      <Licoes lista={v.licoes} mudar={(licoes) => set({ licoes })} />

      <div className="sticky bottom-0 z-10 flex flex-wrap items-center gap-3 rounded-xl border border-slate-200 bg-white/95 p-3 shadow-sm backdrop-blur">
        <button className="btn-primary" disabled={!f || salvar.isPending} onClick={() => f && salvar.mutate(f)}>{salvar.isPending ? 'Salvando…' : 'Salvar o agente'}</button>
        {f && <button className="btn-ghost" onClick={() => setF(null)}>Descartar mudanças</button>}
        {f && <span className="text-sm text-amber-700">Há mudanças sem salvar (o teste abaixo já usa elas).</span>}
        {salvar.isSuccess && !f && <span className="text-sm text-emerald-700">Salvo. {v.ligado ? 'O agente já atende as próximas mensagens.' : 'O agente está desligado.'}</span>}
        <ErrorBox error={salvar.error} />
      </div>

      <TestarIa config={v} />
    </div>
  );
}

function Especialistas({ lista, mudar }: { lista: Especialista[]; mudar: (l: Especialista[]) => void }) {
  const [aberto, setAberto] = useState<string | null>(null);
  const sugeridos = useMutation({ mutationFn: () => api<Especialista[]>('/whatsapp/config/especialistas-sugeridos'), onSuccess: (s) => mudar([...lista, ...s.filter((x) => !lista.some((e) => e.id === x.id))]) });
  const editar = (i: number, n: Partial<Especialista>) => mudar(lista.map((e, j) => (j === i ? { ...e, ...n } : e)));
  const novo = () => {
    let id = 'novo';
    for (let n = 2; lista.some((e) => e.id === id); n++) id = `novo${n}`;
    mudar([...lista, { id, nome: 'Novo especialista', quando: '', instrucoes: '', conhecimento: '', ativo: true }]);
    setAberto(id);
  };
  return (
    <div className="card space-y-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-base text-ink">Especialistas</h3>
          <p className="text-sm text-ink-soft">A IA começa na recepção e, pelo assunto, segue como o especialista certo, com instruções e conhecimento próprios. Sem especialistas, ela atende tudo sozinha.</p>
        </div>
        <div className="flex gap-2">
          <button className="btn-ghost" disabled={sugeridos.isPending} onClick={() => sugeridos.mutate()}>Usar os sugeridos</button>
          <button className="btn-ghost" onClick={novo}>+ Especialista</button>
        </div>
      </div>
      {!lista.length && <p className="text-sm text-ink-soft">Nenhum especialista. Os sugeridos são: Produtos e compras, Pedidos e entregas, Shakes e sorvetes, e Parceiros e profissionais.</p>}
      {lista.map((e, i) => (
        <div key={i} className={`rounded-lg border ${e.ativo ? 'border-slate-200' : 'border-dashed border-slate-300 opacity-70'}`}>
          <div className="flex flex-wrap items-center gap-3 px-3 py-2">
            <button className="flex-1 text-left" onClick={() => setAberto(aberto === e.id ? null : e.id)}>
              <span className="font-medium">{e.nome}</span> <span className="text-xs text-ink-soft">{e.quando ? `· ${e.quando.slice(0, 90)}${e.quando.length > 90 ? '…' : ''}` : '· diga quando ele atende'}</span>
            </button>
            <label className="flex items-center gap-1 text-sm"><input type="checkbox" checked={e.ativo} onChange={(x) => editar(i, { ativo: x.target.checked })} /> ativo</label>
            <button className="text-xs text-brand underline" onClick={() => { const c = { ...e, id: chave(`${e.id}_copia`), nome: `${e.nome} (cópia)`, ativo: false }; mudar([...lista.slice(0, i + 1), c, ...lista.slice(i + 1)]); }}>duplicar</button>
            <button className="text-xs text-red-700 underline" onClick={() => mudar(lista.filter((_, j) => j !== i))}>remover</button>
          </div>
          {aberto === e.id && (
            <div className="grid gap-3 border-t border-slate-200 p-3 lg:grid-cols-2">
              <Field label="Nome"><input className="input" value={e.nome} onChange={(x) => editar(i, { nome: x.target.value, ...(e.id.startsWith('novo') ? { id: chave(x.target.value) } : {}) })} /></Field>
              <Field label="Chave" hint="Identifica o especialista nas conversas."><input className="input font-mono" value={e.id} onChange={(x) => { editar(i, { id: chave(x.target.value) }); setAberto(chave(x.target.value)); }} /></Field>
              <Field label="Quando ele atende" hint="A recepção encaminha por isto. Seja específico sobre os assuntos."><textarea className="input" rows={3} value={e.quando} onChange={(x) => editar(i, { quando: x.target.value })} /></Field>
              <Field label="Instruções"><textarea className="input" rows={3} value={e.instrucoes} onChange={(x) => editar(i, { instrucoes: x.target.value })} /></Field>
              <div className="lg:col-span-2"><Field label="Conhecimento só deste especialista"><textarea className="input font-mono text-xs" rows={4} value={e.conhecimento} onChange={(x) => editar(i, { conhecimento: x.target.value })} /></Field></div>
            </div>
          )}
        </div>
      ))}
    </div>
  );
}

function Licoes({ lista, mudar }: { lista: Licao[]; mudar: (l: Licao[]) => void }) {
  const [n, setN] = useState<Licao>({ quando: '', fazer: '' });
  return (
    <div className="card space-y-3 p-5">
      <div>
        <h3 className="font-display text-base text-ink">Lições da equipe</h3>
        <p className="text-sm text-ink-soft">Correções que a IA segue sempre: “quando acontecer isto, faça aquilo”. Use quando ela errar uma resposta.</p>
      </div>
      {lista.map((l, i) => (
        <div key={i} className="flex items-start gap-2 rounded-lg bg-cream/60 px-3 py-2 text-sm">
          <span className="flex-1"><b>Quando</b> {l.quando} → {l.fazer}</span>
          <button className="text-xs text-red-700 underline" onClick={() => mudar(lista.filter((_, j) => j !== i))}>remover</button>
        </div>
      ))}
      <div className="grid gap-2 md:grid-cols-[1fr_1fr_auto]">
        <input className="input" placeholder="Quando… (ex.: perguntarem se tem whey vegano)" value={n.quando} onChange={(e) => setN({ ...n, quando: e.target.value })} />
        <input className="input" placeholder="Faça… (ex.: ofereça o Vegan Protein da Essential)" value={n.fazer} onChange={(e) => setN({ ...n, fazer: e.target.value })} />
        <button className="btn-ghost" disabled={n.quando.trim().length < 3 || n.fazer.trim().length < 3} onClick={() => { mudar([...lista, { quando: n.quando.trim(), fazer: n.fazer.trim() }]); setN({ quando: '', fazer: '' }); }}>Adicionar</button>
      </div>
    </div>
  );
}

interface MsgTeste { de: 'cliente' | 'ia' | 'equipe'; texto: string; quem?: string; ferramentas?: Array<{ ferramenta: string; resultado: string; simulada: boolean }>; passos?: string[] }
interface RespostaTeste { resposta: string; baloes: string[]; passar: boolean; motivo: string | null; especialista: { id: string; nome: string } | null; transferencias: number; ferramentas: Array<{ ferramenta: string; resultado: string; simulada: boolean }>; passos: string[]; foraDoHorario: boolean }

/** Conversa de teste: a equipe escreve como cliente e vê o que a IA faria. Nada vai para o WhatsApp. */
function TestarIa({ config }: { config: ConfigIa }) {
  const [msgs, setMsgs] = useState<MsgTeste[]>([]);
  const [texto, setTexto] = useState('');
  const [esp, setEsp] = useState<string>('');
  const [transf, setTransf] = useState(0);
  const enviar = useMutation({
    mutationFn: (lista: MsgTeste[]) => api<RespostaTeste>('/whatsapp/config/test', { method: 'POST', json: { mensagens: lista.filter((m) => m.de !== 'equipe').map((m) => ({ de: m.de, texto: m.texto })), especialistaId: esp || null, transferencias: transf, config } }),
    onSuccess: (r, lista) => {
      const novas: MsgTeste[] = [...lista];
      const quem = r.especialista?.nome ?? 'Recepção';
      r.baloes.forEach((b, i) => novas.push(i === 0 ? { de: 'ia', texto: b, quem, ferramentas: r.ferramentas, passos: r.passos } : { de: 'ia', texto: b, quem }));
      if (r.passar) novas.push({ de: 'equipe', texto: `A IA passaria a conversa para a equipe: ${r.motivo ?? ''}` });
      setMsgs(novas);
      setEsp(r.especialista?.id ?? '');
      setTransf(r.transferencias);
    },
  });
  const mandar = () => {
    if (!texto.trim() || enviar.isPending) return;
    const lista: MsgTeste[] = [...msgs, { de: 'cliente', texto: texto.trim() }];
    setMsgs(lista);
    setTexto('');
    enviar.mutate(lista);
  };
  return (
    <div className="card space-y-3 p-5">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="font-display text-base text-ink">Testar a IA antes de soltar</h3>
          <p className="text-sm text-ink-soft">Escreva como se fosse uma cliente e veja o que ela responderia, qual especialista atende, o que consultou e quando passaria para a equipe. Usa as mudanças ainda não salvas. Nada vai para o WhatsApp.</p>
        </div>
        <div className="flex items-end gap-2">
          <Field label="Começar no especialista">
            <select className="input" value={esp} onChange={(e) => { setEsp(e.target.value); setTransf(0); }}>
              <option value="">Recepção</option>
              {config.especialistas.filter((e) => e.ativo).map((e) => <option key={e.id} value={e.id}>{e.nome}</option>)}
            </select>
          </Field>
          <button className="btn-ghost mb-0.5" onClick={() => { setMsgs([]); setEsp(''); setTransf(0); enviar.reset(); }}>Recomeçar</button>
        </div>
      </div>
      <div className="max-h-[420px] space-y-2 overflow-y-auto rounded-lg bg-[#efeae2] p-3">
        {!msgs.length && <p className="text-center text-sm text-ink-soft">Ex.: “Oi, vocês têm whey sem lactose?” ou “Meu pedido ainda não chegou”.</p>}
        {msgs.map((m, i) => (
          <div key={i} className={`flex ${m.de === 'cliente' ? 'justify-end' : 'justify-start'}`}>
            <div className={`max-w-[80%] rounded-lg px-3 py-2 text-sm shadow-sm ${m.de === 'cliente' ? 'bg-[#d9fdd3]' : m.de === 'equipe' ? 'border border-red-200 bg-red-50 text-red-800' : 'bg-white'}`}>
              {m.de === 'ia' && <div className="mb-0.5 text-[11px] font-semibold text-ink-soft">⚡ {config.nome} · {m.quem}</div>}
              <div className="whitespace-pre-wrap">{m.texto}</div>
              {!!(m.passos?.length || m.ferramentas?.length) && (
                <details className="mt-1 text-[11px] text-ink-soft">
                  <summary className="cursor-pointer">O que ela fez</summary>
                  {m.passos?.map((p, j) => <div key={`p${j}`}>• {p}</div>)}
                  {m.ferramentas?.map((t, j) => <div key={`f${j}`} className="break-all">• {t.ferramenta}{t.simulada ? ' (simulado)' : ''}: {t.resultado.slice(0, 200)}</div>)}
                </details>
              )}
            </div>
          </div>
        ))}
        {enviar.isPending && <p className="text-xs text-ink-soft">{config.nome} está digitando…</p>}
      </div>
      <ErrorBox error={enviar.error} />
      <div className="flex gap-2">
        <input className="input" value={texto} placeholder="Escreva como a cliente" onChange={(e) => setTexto(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') mandar(); }} />
        <button className="btn-primary" disabled={!texto.trim() || enviar.isPending} onClick={mandar}>Enviar</button>
      </div>
    </div>
  );
}
