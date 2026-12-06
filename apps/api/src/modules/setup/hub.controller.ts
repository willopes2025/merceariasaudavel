import { Body, Controller, Get, Headers, Param, Post, UnauthorizedException } from '@nestjs/common';
import { createHash, timingSafeEqual } from 'node:crypto';
import { z } from 'zod';
import { SETUP_STATUS, type SetupStatus } from '@mercearia/contracts';
import { Public } from '../../common/auth/decorators';
import { PrismaService } from '../../common/prisma/prisma.service';
import { setContext } from '../../common/tenancy/request-context';
import { SetupService } from './setup.service';

/**
 * Ponte com o Hub da Wide (hub.wideic.com): o Hub lê as pendências de implantação no mesmo formato desta tela
 * e marca a situação de cada item. Só com a chave HUB_CHAVE (cabeçalho x-hub-chave); sem a variável, fica desligado.
 */
const SITUACAO: Record<SetupStatus, 'ok' | 'andamento' | 'pendente' | 'na'> = { pendente: 'pendente', recebido: 'andamento', concluido: 'ok', nao_se_aplica: 'na' };
const corpo = z.object({ valor: z.enum(Object.keys(SETUP_STATUS) as [SetupStatus, ...SetupStatus[]]), nota: z.string().max(2000).optional().nullable(), por: z.string().max(120).optional() });

@Controller('hub/implantacao')
export class HubImplantacaoController {
  constructor(
    private readonly setup: SetupService,
    private readonly prisma: PrismaService,
  ) {}

  private conferir(chave?: string) {
    const certa = process.env.HUB_CHAVE?.trim();
    if (!certa) throw new UnauthorizedException('Ponte com o Hub desligada (falta HUB_CHAVE).');
    const a = createHash('sha256').update(certa).digest();
    const b = createHash('sha256').update(chave ?? '').digest();
    if (!timingSafeEqual(a, b)) throw new UnauthorizedException('Chave do Hub inválida.');
  }

  /** Abre o contexto da organização (a Mercearia tem uma só) como o primeiro administrador. */
  private async contexto() {
    const tenantId = process.env.HUB_TENANT_ID?.trim() || (await this.prisma.tenant.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } }))?.id;
    if (!tenantId) throw new UnauthorizedException('Nenhuma organização cadastrada.');
    const u = await this.prisma.appUser.findFirst({ where: { tenantId, status: 'active' }, orderBy: { createdAt: 'asc' }, select: { id: true } });
    const ctx = { tenantId, userId: u?.id ?? '', storeIds: [], permissions: ['*'] };
    setContext(ctx);
    return ctx;
  }

  @Get()
  @Public()
  async ler(@Headers('x-hub-chave') chave?: string) {
    this.conferir(chave);
    const r = await this.setup.report(await this.contexto());
    const base = (process.env.PUBLIC_URL || 'https://mercearia.wideic.com').replace(/\/$/, '');
    return {
      sistema: 'Mercearia Saudável',
      tela: `${base}/configuracoes/implantacao`,
      feitos: r.done,
      total: r.total,
      grupos: r.groups.map((g) => ({
        nome: g.group,
        dica: g.hint ?? null,
        itens: g.items.map((i) => ({
          chave: i.key,
          titulo: i.title,
          descricao: null,
          status: SITUACAO[i.status],
          rotulo: SETUP_STATUS[i.status],
          valor: i.status,
          detalhe: i.detected,
          link: i.path ? `${base}${i.path}` : null,
          editavel: true,
          nota: i.note,
          por: i.updatedBy,
          em: i.updatedAt,
        })),
      })),
      opcoes: Object.entries(SETUP_STATUS).map(([valor, rotulo]) => ({ valor, rotulo })),
    };
  }

  @Post(':chave')
  @Public()
  async marcar(@Headers('x-hub-chave') chave: string | undefined, @Param('chave') key: string, @Body() body: unknown) {
    this.conferir(chave);
    const d = corpo.parse(body);
    const ctx = await this.contexto();
    const nota = d.nota === undefined ? (await this.prisma.setupItem.findFirst({ where: { tenantId: ctx.tenantId, key }, select: { note: true } }))?.note ?? null : d.nota;
    return this.setup.update(ctx, key, { status: d.valor, note: nota ?? undefined } as never);
  }
}
