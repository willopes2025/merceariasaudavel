import { useEffect, useRef, useState } from 'react';

interface Detector {
  detect(source: HTMLVideoElement): Promise<Array<{ rawValue: string }>>;
}
declare global {
  interface Window {
    BarcodeDetector?: new (o?: { formats?: string[] }) => Detector;
  }
}

/**
 * Lê código de barras pela câmera do celular ou do computador. Usa o leitor do próprio navegador (Chrome/Android) e,
 * onde ele não existe (iPhone), carrega um leitor em JavaScript. Fecha sozinho na primeira leitura.
 */
export function CameraScanner({ onDetected, onClose }: { onDetected: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const [erro, setErro] = useState('');
  // A função muda a cada desenho da tela; a câmera não pode reiniciar por isso.
  const cb = useRef(onDetected);
  cb.current = onDetected;
  useEffect(() => {
    let parar = false;
    let stream: MediaStream | null = null;
    let pararZxing: (() => void) | null = null;
    const achou = (code: string) => {
      if (parar) return;
      parar = true;
      navigator.vibrate?.(80);
      cb.current(code.trim());
    };
    (async () => {
      try {
        if (window.BarcodeDetector) {
          stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
          if (!video.current) return;
          video.current.srcObject = stream;
          await video.current.play();
          const det = new window.BarcodeDetector({ formats: ['ean_13', 'ean_8', 'upc_a', 'upc_e', 'code_128', 'code_39', 'itf', 'qr_code'] });
          const loop = async () => {
            if (parar || !video.current) return;
            try {
              const r = await det.detect(video.current);
              if (r[0]?.rawValue) return achou(r[0].rawValue);
            } catch {
              /* quadro ainda não pronto */
            }
            setTimeout(loop, 150);
          };
          void loop();
        } else {
          const { BrowserMultiFormatReader } = await import('@zxing/browser');
          const leitor = new BrowserMultiFormatReader();
          const ctrl = await leitor.decodeFromConstraints({ video: { facingMode: 'environment' } }, video.current!, (res) => {
            if (res) achou(res.getText());
          });
          pararZxing = () => ctrl.stop();
        }
      } catch (e) {
        const nome = (e as Error).name;
        setErro(nome === 'NotAllowedError' ? 'Permita o uso da câmera no navegador para ler o código.' : nome === 'NotFoundError' ? 'Nenhuma câmera encontrada neste aparelho.' : 'Não deu para abrir a câmera. Abra o sistema pelo endereço com https e tente de novo.');
      }
    })();
    return () => {
      parar = true;
      stream?.getTracks().forEach((t) => t.stop());
      pararZxing?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-black/80 p-4" onClick={onClose}>
      <div className="w-full max-w-md space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="relative overflow-hidden rounded-xl bg-black">
          <video ref={video} className="aspect-[3/4] w-full object-cover" muted playsInline />
          <div className="pointer-events-none absolute inset-x-8 top-1/2 h-0.5 -translate-y-1/2 bg-red-500/80 shadow-[0_0_8px_rgba(239,68,68,0.9)]" />
        </div>
        {erro ? <p className="rounded-lg bg-red-50 p-3 text-sm text-red-700">{erro}</p> : <p className="text-center text-sm text-white">Aponte a câmera para o código de barras.</p>}
        <button className="btn-ghost w-full bg-white" onClick={onClose}>Fechar</button>
      </div>
    </div>
  );
}
