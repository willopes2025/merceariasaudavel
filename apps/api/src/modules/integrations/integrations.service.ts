import { Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import {
  INTEGRATION_GROUPS,
  INTEGRATION_SECRET_KEYS,
  type IntegrationGroupStatus,
  type IntegrationsReport,
  type IntegrationsSaveInput,
} from '@mercearia/contracts';
import { AuditService } from '../../common/audit.service';
import { cfg, cfgSource, decryptSecret, encryptSecret, secretHint, setIntegrationValues } from '../../common/config/integrations';
import { ForbiddenError } from '../../common/errors/domain-error';
import { PrismaService } from '../../common/prisma/prisma.service';
import type { RequestContext } from '../../common/tenancy/request-context';

const SO_LEITURA = 'As integrações deste servidor são configuradas pela empresa dona da instalação.';

/** Configurações → Integrações: chaves de API e conexões, gravadas no banco (segredos criptografados). */
@Injectable()
export class IntegrationsService implements OnModuleInit {
  private readonly log = new Logger('Integrações');
  private dona: string | null = null;

  constructor(
    private readonly prisma: PrismaService,
    private readonly audit: AuditService,
  ) {}

  async onModuleInit() {
    await this.carregar().catch((e) => this.log.error(`não carregou as integrações: ${(e as Error).message}`));
  }

  /** Empresa dona do servidor: a mais antiga. As chaves valem para a instalação toda. */
  private async empresaDona(): Promise<string | null> {
    if (!this.dona) {
      const t = await this.prisma.tenant.findFirst({ orderBy: { createdAt: 'asc' }, select: { id: true } });
      this.dona = t?.id ?? null;
    }
    return this.dona;
  }

  /** Lê do banco para a memória (fora de requisição: a conexão enxerga a empresa dona). */
  async carregar(): Promise<void> {
    const dona = await this.empresaDona();
    if (!dona) return;
    const linhas = await this.prisma.integrationSetting.findMany({ where: { tenantId: dona } });
    const valores = new Map<string, string>();
    for (const l of linhas) {
      try {
        valores.set(l.key, l.secret ? decryptSecret(l.value) : l.value);
      } catch {
        this.log.error(`${l.key}: não deu para abrir o valor gravado (a SECRETS_KEY/JWT_SECRET mudou?). Grave de novo na tela.`);
      }
    }
    setIntegrationValues(valores);
    if (valores.size) this.log.log(`${valores.size} campo(s) de integração carregado(s) da tela.`);
  }

  private podeEditar(ctx: RequestContext, dona: string | null) {
    return !!dona && ctx.tenantId === dona;
  }

  async report(ctx: RequestContext): Promise<IntegrationsReport> {
    const dona = await this.empresaDona();
    const canEdit = this.podeEditar(ctx, dona);
    const base = (cfg('PUBLIC_URL') ?? '').replace(/\/$/, '');
    const tenant = await this.prisma.tenant.findUnique({ where: { id: ctx.tenantId }, select: { slug: true } });
    const slug = tenant?.slug ?? 'sua-loja';
    const links: Record<string, { label: string; url: string }[]> = {
      whatsapp: [
        { label: 'Webhook da Meta (callback URL)', url: `${base}/v1/whatsapp/meta/${slug}` },
        ...(cfg('WHATSAPP_INBOUND_SECRET') ? [{ label: 'Webhook da Z-API (ao receber)', url: `${base}/v1/whatsapp/in/${slug}/${cfg('WHATSAPP_INBOUND_SECRET')}` }] : []),
      ],
      mercadopago: [{ label: 'URL de notificações (webhook)', url: `${base}/v1/payments/webhook/mercadopago` }],
      cameras: cfg('TRAFFIC_SECRET') ? [{ label: 'Endereço para a câmera/gravador chamar', url: `${base}/v1/traffic/in/${slug}/${cfg('TRAFFIC_SECRET')}` }] : [],
    };
    const groups: IntegrationGroupStatus[] = INTEGRATION_GROUPS.map((g) => {
      const fields = g.fields.map((f) => {
        const v = cfg(f.key);
        return {
          key: f.key,
          set: !!v,
          source: cfgSource(f.key),
          value: !f.secret && canEdit ? (v ?? null) : null,
          hint: f.secret && v && canEdit ? secretHint(v) : null,
        };
      });
      const prov = cfg('WHATSAPP_PROVIDER');
      const exigidos =
        g.id === 'whatsapp' ? (prov === 'meta' ? ['META_WA_PHONE_ID', 'META_WA_TOKEN'] : prov === 'zapi' ? ['ZAPI_INSTANCE_ID', 'ZAPI_TOKEN'] : prov === 'evolution' ? ['EVOLUTION_URL'] : ['WHATSAPP_PROVIDER']) : g.required;
      return { id: g.id, ready: exigidos.every((k) => !!cfg(k)), fields, links: canEdit ? (links[g.id] ?? []) : [] };
    });
    return { canEdit, readOnlyReason: canEdit ? null : SO_LEITURA, groups };
  }

  async save(ctx: RequestContext, d: IntegrationsSaveInput): Promise<IntegrationsReport> {
    const dona = await this.empresaDona();
    if (!this.podeEditar(ctx, dona)) throw new ForbiddenError('INTEGRATIONS_READ_ONLY', SO_LEITURA);
    const mudou: string[] = [];
    for (const [key, raw] of Object.entries(d.values)) {
      const secret = INTEGRATION_SECRET_KEYS.includes(key);
      if (raw === null) {
        const r = await this.prisma.integrationSetting.deleteMany({ where: { tenantId: dona!, key } });
        if (r.count) mudou.push(`${key} (apagado)`);
        continue;
      }
      const v = raw.trim();
      if (!v) continue; // campo deixado em branco: mantém o que está gravado
      const value = secret ? encryptSecret(v) : v;
      await this.prisma.integrationSetting.upsert({
        where: { tenantId_key: { tenantId: dona!, key } },
        create: { tenantId: dona!, key, value, secret, updatedBy: ctx.userId || null },
        update: { value, secret, updatedBy: ctx.userId || null },
      });
      mudou.push(key);
    }
    if (mudou.length) {
      // Só os nomes dos campos: o valor nunca vai para a auditoria.
      await this.audit.record(ctx, 'integrations.update', 'integration_setting', null, { campos: mudou });
      await this.carregar();
    }
    return this.report(ctx);
  }

  /** Gera um segredo aleatório para os endereços de entrada (câmera, Z-API, verificação da Meta). */
  async generate(ctx: RequestContext, key: string): Promise<IntegrationsReport> {
    return this.save(ctx, { values: { [key]: randomBytes(24).toString('base64url') } });
  }
}
