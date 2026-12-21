import { Body, Controller, Delete, Get, Injectable, Param, ParseUUIDPipe, Post, Put, Res } from '@nestjs/common';
import type { Response } from 'express';
import { PERMISSIONS, WA_MEDIA_MAX, waTemplateSchema, type WaMediaInput, type WaMediaKind, type WaTemplate, type WaTemplateInput } from '@mercearia/contracts';
import { AuditService } from '../../common/audit.service';
import { Ctx, RequiresPermission } from '../../common/auth/decorators';
import { DomainError, NotFoundError } from '../../common/errors/domain-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';
import { ZodValidationPipe } from '../../common/validation/zod-validation.pipe';

const uuid = new ParseUUIDPipe();

/** Anexo recebido da tela: confere tamanho e tipo. */
export function lerAnexo(m: WaMediaInput): { kind: WaMediaKind; name: string; mime: string; data: Buffer } {
  const data = Buffer.from(m.data, 'base64');
  if (!data.length) throw new DomainError('MEDIA_EMPTY', 'O arquivo veio vazio.');
  if (data.length > WA_MEDIA_MAX) throw new DomainError('MEDIA_TOO_BIG', 'O arquivo passa de 16 MB. Diminua o vídeo ou mande um link.');
  const mime = m.mime.toLowerCase();
  const esperado = { imagem: /^image\//, video: /^video\//, audio: /^audio\//, documento: /./ }[m.kind];
  if (!esperado.test(mime)) throw new DomainError('MEDIA_KIND', 'O tipo do arquivo não bate com o anexo escolhido.');
  return { kind: m.kind, name: m.name.replace(/[\\/]/g, '_'), mime, data };
}

/** Modelos de mensagem (texto + anexo) para disparos, envios em lote e conversas. */
@Injectable()
export class TemplatesService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  private sem = { id: true, name: true, text: true, mediaKind: true, mediaName: true, mediaMime: true, mediaSize: true, updatedAt: true } as const;

  private dto(t: { id: string; name: string; text: string; mediaKind: string | null; mediaName: string | null; mediaMime: string | null; mediaSize: number | null; updatedAt: Date }): WaTemplate {
    return {
      id: t.id,
      name: t.name,
      text: t.text,
      media: t.mediaKind ? { kind: t.mediaKind as WaMediaKind, name: t.mediaName ?? 'arquivo', mime: t.mediaMime ?? 'application/octet-stream', size: t.mediaSize ?? 0 } : null,
      updatedAt: t.updatedAt.toISOString(),
    };
  }

  async list(ctx: RequestContext): Promise<WaTemplate[]> {
    const rows = await this.prisma.waTemplate.findMany({ where: { tenantId: ctx.tenantId }, orderBy: { name: 'asc' }, select: this.sem });
    return rows.map((r) => this.dto(r));
  }

  private midia(m: WaTemplateInput['media']) {
    if (m === undefined) return {};
    if (m === null) return { mediaKind: null, mediaName: null, mediaMime: null, mediaData: null, mediaSize: null };
    const a = lerAnexo(m);
    return { mediaKind: a.kind, mediaName: a.name, mediaMime: a.mime, mediaData: new Uint8Array(a.data), mediaSize: a.data.length };
  }

  async create(ctx: RequestContext, d: WaTemplateInput) {
    if (!d.text && !d.media) throw new DomainError('TEMPLATE_EMPTY', 'Escreva o texto ou anexe um arquivo.');
    const t = await this.prisma.waTemplate.create({ data: { tenantId: ctx.tenantId, name: d.name, text: d.text, ...this.midia(d.media) }, select: this.sem });
    await this.audit.record(ctx, 'template.create', 'wa_template', t.id, { nome: d.name });
    return this.dto(t);
  }

  async update(ctx: RequestContext, id: string, d: WaTemplateInput) {
    const atual = await this.prisma.waTemplate.findFirst({ where: { id, tenantId: ctx.tenantId }, select: { id: true } });
    if (!atual) throw new NotFoundError('modelo', id);
    const t = await this.prisma.waTemplate.update({ where: { id }, data: { name: d.name, text: d.text, ...this.midia(d.media) }, select: this.sem });
    await this.audit.record(ctx, 'template.update', 'wa_template', id, { nome: d.name });
    return this.dto(t);
  }

  async remove(ctx: RequestContext, id: string) {
    const r = await this.prisma.waTemplate.deleteMany({ where: { id, tenantId: ctx.tenantId } });
    if (!r.count) throw new NotFoundError('modelo', id);
    await this.audit.record(ctx, 'template.delete', 'wa_template', id);
    return { ok: true };
  }

  /** Conteúdo do anexo (para o disparo e para a prévia na tela). */
  async anexo(tenantId: string, id: string) {
    const t = await this.prisma.waTemplate.findFirst({ where: { id, tenantId }, select: { mediaKind: true, mediaName: true, mediaMime: true, mediaData: true } });
    if (!t) throw new NotFoundError('modelo', id);
    return t.mediaKind && t.mediaData ? { kind: t.mediaKind as WaMediaKind, name: t.mediaName ?? 'arquivo', mime: t.mediaMime ?? 'application/octet-stream', data: Buffer.from(t.mediaData) } : null;
  }

  async texto(tenantId: string, id: string) {
    const t = await this.prisma.waTemplate.findFirst({ where: { id, tenantId }, select: { text: true } });
    if (!t) throw new NotFoundError('modelo', id);
    return t.text;
  }
}

@Controller('message-templates')
export class TemplatesController {
  constructor(private readonly t: TemplatesService) {}

  @RequiresPermission(PERMISSIONS.customerView)
  @Get()
  list(@Ctx() ctx: RequestContext) {
    return this.t.list(ctx);
  }

  @RequiresPermission(PERMISSIONS.campaignManage)
  @Post()
  create(@Ctx() ctx: RequestContext, @Body(new ZodValidationPipe(waTemplateSchema)) d: WaTemplateInput) {
    return this.t.create(ctx, d);
  }

  @RequiresPermission(PERMISSIONS.campaignManage)
  @Put(':id')
  update(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Body(new ZodValidationPipe(waTemplateSchema)) d: WaTemplateInput) {
    return this.t.update(ctx, id, d);
  }

  @RequiresPermission(PERMISSIONS.campaignManage)
  @Delete(':id')
  remove(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string) {
    return this.t.remove(ctx, id);
  }

  @RequiresPermission(PERMISSIONS.customerView)
  @Get(':id/media')
  async media(@Ctx() ctx: RequestContext, @Param('id', uuid) id: string, @Res() res: Response) {
    const a = await this.t.anexo(ctx.tenantId, id);
    if (!a) throw new NotFoundError('anexo do modelo', id);
    res.setHeader('content-type', a.mime);
    res.setHeader('content-disposition', `inline; filename="${encodeURIComponent(a.name)}"`);
    res.setHeader('cache-control', 'private, max-age=300');
    res.send(a.data);
  }
}
