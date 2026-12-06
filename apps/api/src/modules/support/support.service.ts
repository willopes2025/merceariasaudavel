import { BadRequestException, Injectable, ServiceUnavailableException } from '@nestjs/common';
import type { SupportReplyInput, SupportTicketDetail, SupportTicketInput, SupportTicketRow } from '@mercearia/contracts';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';

/**
 * Suporte da Wide: os chamados vivem no Hub (hub.wideic.com). Este sistema só abre, lista, responde e cancela
 * pela ponte do suporte, com a mesma chave da ponte da implantação (HUB_CHAVE). A chave nunca vai para a tela.
 */
@Injectable()
export class SupportService {
  constructor(private readonly prisma: PrismaService) {}

  private async hub<T>(caminho: string, corpo?: unknown): Promise<T> {
    const chave = process.env.HUB_CHAVE?.trim();
    if (!chave) throw new ServiceUnavailableException('O suporte ainda não está ligado ao Hub da Wide (falta a chave da ponte). Fale com a Wide pelo WhatsApp.');
    const base = (process.env.HUB_URL || 'https://hub.wideic.com').replace(/\/$/, '');
    let r: Response;
    try {
      r = await fetch(`${base}/v1/ponte/suporte${caminho}`, {
        method: corpo ? 'POST' : 'GET',
        headers: { 'x-hub-chave': chave, 'content-type': 'application/json', 'user-agent': 'Mercearia/1.0' },
        body: corpo ? JSON.stringify(corpo) : undefined,
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      throw new ServiceUnavailableException('Não consegui falar com o Hub da Wide agora. Tente de novo em instantes.');
    }
    const t = await r.text();
    let j: any = null; // eslint-disable-line @typescript-eslint/no-explicit-any
    try {
      j = t ? JSON.parse(t) : null;
    } catch {
      /* resposta não-JSON */
    }
    if (!r.ok) {
      const msg = String(j?.message ?? j?.mensagem ?? j?.error?.message ?? 'O Hub da Wide recusou o pedido.');
      if (r.status === 401) throw new ServiceUnavailableException('A ponte com o Hub da Wide não está ativa (chave não reconhecida). Fale com a Wide.');
      if (r.status === 404 && /Cannot (GET|POST) \/v1\/ponte/.test(t)) throw new ServiceUnavailableException('O Hub da Wide ainda está sendo atualizado para receber chamados por aqui. Enquanto isso, fale com a Wide pelo WhatsApp.');
      if (r.status >= 500) throw new ServiceUnavailableException('O Hub da Wide está fora do ar agora. Tente de novo em instantes.');
      throw new BadRequestException(Array.isArray(msg) ? msg.join(' ') : msg);
    }
    return j as T;
  }

  private async quem(ctx: RequestContext) {
    const u = await this.prisma.appUser.findUnique({ where: { id: ctx.userId }, select: { name: true, email: true } });
    return { nome: u?.name ?? null, email: u?.email ?? null };
  }

  listar() {
    return this.hub<SupportTicketRow[]>('/chamados');
  }

  ver(numero: number) {
    return this.hub<SupportTicketDetail>(`/chamados/${numero}`);
  }

  async abrir(ctx: RequestContext, d: SupportTicketInput) {
    const u = await this.quem(ctx);
    return this.hub<{ numero: number }>('/chamados', {
      titulo: d.subject,
      descricao: d.description,
      categoria: d.category,
      prioridade: d.urgent ? 'urgente' : 'media',
      solicitante: u.nome,
      contato: u.email,
      tela: d.screen ?? null,
      anexos: d.attachments,
    });
  }

  async responder(ctx: RequestContext, numero: number, d: SupportReplyInput) {
    const u = await this.quem(ctx);
    await this.hub(`/chamados/${numero}/responder`, { texto: d.text, nome: u.nome, anexos: d.attachments });
    return this.ver(numero);
  }

  async cancelar(ctx: RequestContext, numero: number, motivo: string | null) {
    const u = await this.quem(ctx);
    await this.hub(`/chamados/${numero}/cancelar`, { motivo, nome: u.nome });
    return this.ver(numero);
  }
}
