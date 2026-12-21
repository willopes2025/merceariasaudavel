import { useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { WA_MEDIA_KINDS, WA_MEDIA_MAX, type WaMediaInput, type WaMediaKind, type WaTemplate } from '@mercearia/contracts';
import { api, session } from '../../lib/api';
import { Drawer, Empty, ErrorBox, Field, Loading } from '../../components/ui';
import { formatDateTime } from '../../components/format';

const ICONE: Record<WaMediaKind, string> = { imagem: '📷', video: '🎬', audio: '🎤', documento: '📄' };
const ACEITA = 'image/*,video/*,audio/*,.pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.txt,.csv,.zip';

export function tipoDoArquivo(mime: string): WaMediaKind {
  if (mime.startsWith('image/')) return 'imagem';
  if (mime.startsWith('video/')) return 'video';
  if (mime.startsWith('audio/')) return 'audio';
  return 'documento';
}

export function tamanho(bytes: number) {
  return bytes >= 1024 * 1024 ? `${(bytes / 1024 / 1024).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

/** Lê o arquivo escolhido e devolve o anexo em base64 (até 16 MB). */
export function lerArquivo(f: File): Promise<WaMediaInput> {
  if (f.size > WA_MEDIA_MAX) return Promise.reject(new Error(`"${f.name}" tem ${tamanho(f.size)}. O limite do WhatsApp é 16 MB.`));
  return new Promise((ok, erro) => {
    const r = new FileReader();
    r.onload = () => {
      const url = String(r.result);
      const mime = f.type || 'application/octet-stream';
      ok({ kind: tipoDoArquivo(mime), name: f.name, mime, data: url.slice(url.indexOf(',') + 1) });
    };
    r.onerror = () => erro(new Error('Não consegui ler o arquivo.'));
    r.readAsDataURL(f);
  });
}

async function abrirAnexoDoModelo(id: string) {
  const r = await fetch(`${import.meta.env.VITE_API_URL ?? "/v1"}/message-templates/${id}/media`, { headers: { authorization: `Bearer ${session.token() ?? ''}` } });
  if (!r.ok) return alert('Não consegui abrir o anexo.');
  window.open(URL.createObjectURL(await r.blob()), '_blank');
}

/** O que vai junto da mensagem: o anexo de um modelo ou um arquivo escolhido agora. */
export type Anexo = { de: 'modelo'; templateId: string; kind: WaMediaKind; name: string } | { de: 'arquivo'; media: WaMediaInput } | null;

/** Campos para mandar ao POST /broadcasts. */
export function corpoDoAnexo(a: Anexo) {
  return a?.de === 'modelo' ? { templateId: a.templateId } : a?.de === 'arquivo' ? { media: a.media } : {};
}

/** Escolher modelo + anexar arquivo, usado em Disparos e Envios em lote. */
export function MensagemComAnexo({ msg, setMsg, anexo, setAnexo, hint }: { msg: string; setMsg: (s: string) => void; anexo: Anexo; setAnexo: (a: Anexo) => void; hint: string }) {
  const modelos = useQuery({ queryKey: ['modelos'], queryFn: () => api<WaTemplate[]>('/message-templates') });
  const [erro, setErro] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const [modeloId, setModeloId] = useState('');
  function usarModelo(id: string) {
    setModeloId(id);
    const t = modelos.data?.find((m) => m.id === id);
    if (!t) return;
    setMsg(t.text);
    setAnexo(t.media ? { de: 'modelo', templateId: t.id, kind: t.media.kind, name: t.media.name } : null);
  }
  const info = anexo?.de === 'modelo' ? { kind: anexo.kind, name: anexo.name } : anexo?.de === 'arquivo' ? { kind: anexo.media.kind, name: anexo.media.name } : null;
  return (
    <div className="space-y-3">
      <Field label="Usar um modelo" hint={modelos.data && !modelos.data.length ? 'Nenhum modelo salvo ainda. Crie na aba Modelos.' : undefined}>
        <select className="input" value={modeloId} onChange={(e) => usarModelo(e.target.value)}>
          <option value="">Escrever do zero</option>
          {modelos.data?.map((m) => <option key={m.id} value={m.id}>{m.name}{m.media ? ` · ${ICONE[m.media.kind]} ${WA_MEDIA_KINDS[m.media.kind]}` : ''}</option>)}
        </select>
      </Field>
      <Field label="Mensagem" hint={hint}><textarea className="input h-36" value={msg} onChange={(e) => setMsg(e.target.value)} maxLength={1500} /></Field>
      <div className="flex flex-wrap items-center gap-2">
        {info ? (
          <span className="inline-flex items-center gap-2 rounded-full bg-cream px-3 py-1 text-sm">
            {ICONE[info.kind]} {info.name}
            <button type="button" className="text-red-600 hover:underline" onClick={() => setAnexo(null)}>tirar</button>
          </span>
        ) : (
          <button type="button" className="btn-ghost" onClick={() => input.current?.click()}>📎 Anexar foto, vídeo, áudio ou documento</button>
        )}
        <input ref={input} type="file" className="hidden" accept={ACEITA} onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setErro(null);
          lerArquivo(f).then((media) => setAnexo({ de: 'arquivo', media }), (x: Error) => setErro(x.message));
        }} />
      </div>
      {info?.kind === 'audio' && <p className="text-xs text-ink-soft">O áudio chega como mensagem de voz; o texto (se tiver) vai logo depois, separado.</p>}
      {info && info.kind !== 'audio' && <p className="text-xs text-ink-soft">O texto vai como legenda do arquivo.</p>}
      {erro && <p className="text-sm text-red-700">{erro}</p>}
    </div>
  );
}

/** Aba Modelos: mensagens prontas (texto + anexo) para reaproveitar nos envios. */
export function Modelos() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['modelos'], queryFn: () => api<WaTemplate[]>('/message-templates') });
  const [editar, setEditar] = useState<WaTemplate | 'novo' | null>(null);
  const apagar = useMutation({ mutationFn: (id: string) => api(`/message-templates/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: ['modelos'] }) });
  return (
    <div className="max-w-5xl space-y-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm text-ink-soft">Mensagens prontas com texto e, se quiser, uma foto, vídeo, áudio ou documento. Escolha o modelo na hora de fazer um disparo ou envio em lote.</p>
        <button className="btn-primary shrink-0" onClick={() => setEditar('novo')}>Novo modelo</button>
      </div>
      <ErrorBox error={q.error ?? apagar.error} />
      <div className="card overflow-x-auto">
        {q.isLoading ? <Loading /> : !q.data?.length ? <Empty>Nenhum modelo ainda.</Empty> : (
          <table className="table">
            <thead><tr><th>Modelo</th><th>Texto</th><th>Anexo</th><th /></tr></thead>
            <tbody>
              {q.data.map((m) => (
                <tr key={m.id}>
                  <td><button className="text-left font-medium text-brand hover:underline" onClick={() => setEditar(m)}>{m.name}</button><div className="text-xs text-ink-soft">{formatDateTime(m.updatedAt)}</div></td>
                  <td className="max-w-md truncate text-sm">{m.text || '—'}</td>
                  <td className="text-sm">{m.media ? <button className="hover:underline" onClick={() => void abrirAnexoDoModelo(m.id)}>{ICONE[m.media.kind]} {m.media.name} <span className="text-ink-soft">({tamanho(m.media.size)})</span></button> : '—'}</td>
                  <td className="text-right"><button className="text-sm text-red-600 hover:underline" onClick={() => confirm(`Apagar o modelo "${m.name}"?`) && apagar.mutate(m.id)}>Apagar</button></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {editar && <Editor modelo={editar === 'novo' ? null : editar} onClose={() => setEditar(null)} onDone={() => { setEditar(null); void qc.invalidateQueries({ queryKey: ['modelos'] }); }} />}
    </div>
  );
}

function Editor({ modelo, onClose, onDone }: { modelo: WaTemplate | null; onClose: () => void; onDone: () => void }) {
  const [nome, setNome] = useState(modelo?.name ?? '');
  const [texto, setTexto] = useState(modelo?.text ?? 'Oi, {nome}! ');
  // undefined = mantém o anexo que já tem; null = tira; objeto = novo arquivo
  const [novo, setNovo] = useState<WaMediaInput | null | undefined>(undefined);
  const [erro, setErro] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const atual = novo === undefined ? modelo?.media ?? null : novo ? { kind: novo.kind, name: novo.name, size: Math.round((novo.data.length * 3) / 4) } : null;
  const salvar = useMutation({
    mutationFn: () => api(modelo ? `/message-templates/${modelo.id}` : '/message-templates', { method: modelo ? 'PUT' : 'POST', json: { name: nome, text: texto, ...(novo !== undefined ? { media: novo } : {}) } }),
    onSuccess: onDone,
  });
  return (
    <Drawer title={modelo ? 'Editar modelo' : 'Novo modelo'} onClose={onClose} wide>
      <div className="space-y-4">
        <Field label="Nome do modelo"><input className="input" value={nome} onChange={(e) => setNome(e.target.value)} placeholder="Ex.: Convite parceiros dezembro" autoFocus /></Field>
        <Field label="Texto" hint="Use {nome} para o primeiro nome e {cashback} para o saldo de cashback. Pode deixar vazio se for só o arquivo."><textarea className="input h-40" value={texto} onChange={(e) => setTexto(e.target.value)} maxLength={1500} /></Field>
        <div className="space-y-2">
          <div className="label">Anexo</div>
          {atual ? (
            <div className="flex flex-wrap items-center gap-3 rounded-lg bg-cream/60 p-3 text-sm">
              <span>{ICONE[atual.kind]} {atual.name} <span className="text-ink-soft">({tamanho(atual.size)})</span></span>
              <button type="button" className="text-brand hover:underline" onClick={() => input.current?.click()}>trocar</button>
              <button type="button" className="text-red-600 hover:underline" onClick={() => setNovo(null)}>tirar</button>
            </div>
          ) : (
            <button type="button" className="btn-ghost" onClick={() => input.current?.click()}>📎 Anexar foto, vídeo, áudio ou documento</button>
          )}
          <input ref={input} type="file" className="hidden" accept={ACEITA} onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (!f) return;
            setErro(null);
            lerArquivo(f).then(setNovo, (x: Error) => setErro(x.message));
          }} />
          <p className="text-xs text-ink-soft">Até 16 MB. Foto, vídeo e documento levam o texto como legenda; áudio chega como mensagem de voz e o texto vai em seguida.</p>
          {erro && <p className="text-sm text-red-700">{erro}</p>}
        </div>
        <ErrorBox error={salvar.error} />
        <button className="btn-primary w-full" disabled={nome.trim().length < 2 || (!texto.trim() && !atual) || salvar.isPending} onClick={() => salvar.mutate()}>{salvar.isPending ? 'Salvando…' : 'Salvar modelo'}</button>
      </div>
    </Drawer>
  );
}
