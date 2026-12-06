import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api';
import { ErrorBox } from './ui';

interface Situacao {
  configurado: boolean;
  porToken: boolean;
  instancia: string | null;
  estado: string;
  numero: string | null;
  perfil: string | null;
  erro: string | null;
}
interface Conexao {
  estado: string;
  qrcode: string | null;
  codigo: string | null;
}

const fone = (n: string) => (n.length >= 12 ? `+${n.slice(0, 2)} (${n.slice(2, 4)}) ${n.slice(4, -4)}-${n.slice(-4)}` : n);

/** Conectar o número da loja pela Evolution API: QR Code ou código de pareamento (sem QR). */
export function EvolutionConnect() {
  const qc = useQueryClient();
  const [modo, setModo] = useState<'qr' | 'codigo'>('qr');
  const [telefone, setTelefone] = useState('');
  const [con, setCon] = useState<Conexao | null>(null);
  const aguardando = !!con && con.estado !== 'open';
  const st = useQuery({
    queryKey: ['evolution'],
    queryFn: () => api<Situacao>('/whatsapp/evolution'),
    refetchInterval: aguardando ? 3000 : false,
  });
  useEffect(() => {
    if (st.data?.estado === 'open' && con) {
      setCon(null);
      qc.invalidateQueries({ queryKey: ['whatsapp-status'] });
    }
  }, [st.data?.estado]); // eslint-disable-line react-hooks/exhaustive-deps
  const conectar = useMutation({
    mutationFn: () => api<Conexao>('/whatsapp/evolution/connect', { method: 'POST', json: modo === 'codigo' ? { telefone } : {} }),
    onSuccess: (r) => { setCon(r.estado === 'open' ? null : r); qc.invalidateQueries({ queryKey: ['evolution'] }); },
  });
  const sair = useMutation({
    mutationFn: () => api<Situacao>('/whatsapp/evolution/logout', { method: 'POST' }),
    onSuccess: (r) => { setCon(null); qc.setQueryData(['evolution'], r); },
  });
  const recriar = useMutation({
    mutationFn: () => api<Conexao>('/whatsapp/evolution/reset', { method: 'POST' }),
    onSuccess: (r) => { setCon(r); qc.invalidateQueries({ queryKey: ['evolution'] }); },
  });
  const s = st.data;
  if (!s) return <ErrorBox error={st.error} />;
  if (!s.configurado) return <p className="text-sm text-ink-soft">Escolha "Evolution API" como provedor e salve: o servidor de WhatsApp da própria VPS já vem pronto.</p>;
  const conectado = s.estado === 'open';
  const ocupado = conectar.isPending || sair.isPending || recriar.isPending;
  return (
    <div className="space-y-3 rounded-lg border border-slate-200 p-4 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="font-medium text-ink">Número da loja (Evolution · instância {s.instancia})</span>
        <span className={`rounded-full px-2 py-0.5 text-xs ${conectado ? 'bg-emerald-100 text-emerald-800' : s.estado === 'connecting' ? 'bg-amber-100 text-amber-800' : 'bg-slate-100 text-slate-600'}`}>
          {conectado ? 'conectado' : s.estado === 'connecting' ? 'aguardando o celular' : 'desconectado'}
        </span>
      </div>
      <ErrorBox error={conectar.error ?? sair.error ?? recriar.error} />
      {s.erro && <div className="rounded-lg bg-amber-50 px-3 py-2 text-amber-800">{s.erro}</div>}

      {conectado ? (
        <div className="space-y-2">
          <p className="text-ink">
            ✓ Conectado{s.perfil ? ` como ${s.perfil}` : ''}{s.numero ? ` · ${fone(s.numero)}` : ''}. As mensagens já entram no Atendimento.
          </p>
          <div className="flex flex-wrap gap-2">
            <button className="btn-ghost" disabled={ocupado} onClick={() => conectar.mutate()}>Reapontar recebimento</button>
            <button className="btn-ghost" disabled={ocupado} onClick={() => { if (confirm('Desconectar o WhatsApp da loja? Para voltar, é preciso ler o QR Code de novo.')) sair.mutate(); }}>Desconectar</button>
          </div>
        </div>
      ) : (
        <div className="space-y-3">
          <div className="flex gap-4">
            <label className="flex items-center gap-2"><input type="radio" checked={modo === 'qr'} onChange={() => setModo('qr')} /> Ler QR Code</label>
            <label className="flex items-center gap-2"><input type="radio" checked={modo === 'codigo'} onChange={() => setModo('codigo')} /> Sem QR (código no celular)</label>
          </div>
          {modo === 'codigo' && (
            <div>
              <label className="mb-1 block text-ink">Número do WhatsApp da loja (com DDD)</label>
              <input className="input w-64" placeholder="84 98180-5060" value={telefone} onChange={(e) => setTelefone(e.target.value)} />
            </div>
          )}
          <div className="flex flex-wrap gap-2">
            <button className="btn-primary" disabled={ocupado || (modo === 'codigo' && telefone.replace(/\D/g, '').length < 10)} onClick={() => conectar.mutate()}>
              {conectar.isPending ? 'Gerando…' : modo === 'qr' ? (con?.qrcode ? 'Gerar outro QR' : 'Mostrar QR Code') : 'Gerar código'}
            </button>
            {!s.porToken && <button className="btn-ghost" disabled={ocupado} onClick={() => { if (confirm('Apagar a sessão no servidor e começar do zero? Use quando o QR não conecta ou a conexão travou.')) recriar.mutate(); }}>Reconectar do zero</button>}
          </div>
          {con?.qrcode && (
            <div className="flex flex-col items-start gap-2">
              <img src={con.qrcode.startsWith('data:') ? con.qrcode : `data:image/png;base64,${con.qrcode}`} alt="QR Code do WhatsApp" className="h-64 w-64 rounded border border-slate-200 bg-white p-2" />
              <p className="text-ink-soft">No celular da loja: WhatsApp › <b>Aparelhos conectados</b> › <b>Conectar um aparelho</b> e aponte para o QR. Ele vence em cerca de 40 segundos: se vencer, gere outro.</p>
            </div>
          )}
          {con?.codigo && (
            <div className="space-y-1">
              <p className="font-mono text-3xl tracking-widest text-ink">{con.codigo.replace(/(.{4})(?=.)/, '$1-')}</p>
              <p className="text-ink-soft">No celular da loja: WhatsApp › <b>Aparelhos conectados</b> › <b>Conectar um aparelho</b> › <b>Conectar com número de telefone</b> e digite este código.</p>
            </div>
          )}
          {con && !con.qrcode && !con.codigo && <p className="text-ink-soft">O servidor ainda não gerou o {modo === 'qr' ? 'QR' : 'código'}. Clique de novo em alguns segundos.</p>}
          {aguardando && <p className="text-xs text-ink-soft">Esperando o celular conectar… esta tela atualiza sozinha.</p>}
        </div>
      )}
    </div>
  );
}
