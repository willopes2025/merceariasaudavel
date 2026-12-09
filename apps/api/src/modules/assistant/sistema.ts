import { BadRequestException, Injectable, RequestMethod } from '@nestjs/common';
import { METHOD_METADATA, PATH_METADATA } from '@nestjs/common/constants';
import { DiscoveryService, MetadataScanner } from '@nestjs/core';
import { JwtService } from '@nestjs/jwt';
import { PERMISSIONS_KEY, PUBLIC_KEY } from '../../common/auth/decorators';
import type { TokenPayload } from '../../common/auth/token-payload';
import { can, type AssistantUser } from './user';

export interface Rota {
  metodo: string;
  caminho: string;
  permissoes: string[];
  tela: string;
}

const METODO: Record<number, string> = { [RequestMethod.GET]: 'GET', [RequestMethod.POST]: 'POST', [RequestMethod.PUT]: 'PUT', [RequestMethod.PATCH]: 'PATCH', [RequestMethod.DELETE]: 'DELETE' };

/** O que o assistente nunca mexe pela API genérica: login e senhas, ele mesmo, e chaves de integração (quem cola é a pessoa). */
const BLOQUEADO = [/^\/auth(\/|$)/, /^\/assistant(\/|$)/, /^\/shop\//, /^\/whatsapp\/(in|meta|evolution)\/[^/]+\/[^/]+/, /^\/health/];
const SO_LEITURA = [/^\/integrations(\/|$)/, /^\/settings\/recovery(\/|$)/, /\/password(\/|$)/];

const junta = (...p: string[]) => `/${p.map((x) => x.replace(/^\/+|\/+$/g, '')).filter(Boolean).join('/')}`;

/**
 * Acesso do Assistente a todo o sistema: as mesmas rotas que as telas usam, com as permissões
 * de quem está falando com ele (o guarda de cada rota confere tudo, como numa tela).
 */
@Injectable()
export class SistemaApi {
  private cache?: Rota[];

  constructor(
    private readonly discovery: DiscoveryService,
    private readonly scanner: MetadataScanner,
    private readonly jwt: JwtService,
  ) {}

  rotas(): Rota[] {
    if (this.cache) return this.cache;
    const out: Rota[] = [];
    for (const w of this.discovery.getControllers()) {
      const cls = w.metatype as (new (...a: unknown[]) => unknown) | undefined;
      if (!cls || !w.instance) continue;
      const base = ([] as string[]).concat(Reflect.getMetadata(PATH_METADATA, cls) ?? '')[0] ?? '';
      const classePublica = Reflect.getMetadata(PUBLIC_KEY, cls);
      const permClasse: string[] = Reflect.getMetadata(PERMISSIONS_KEY, cls) ?? [];
      const proto = Object.getPrototypeOf(w.instance);
      for (const nome of this.scanner.getAllMethodNames(proto)) {
        const h = proto[nome];
        const caminho = Reflect.getMetadata(PATH_METADATA, h);
        const metodo = METODO[Reflect.getMetadata(METHOD_METADATA, h) as number];
        if (caminho === undefined || !metodo) continue;
        if (classePublica || Reflect.getMetadata(PUBLIC_KEY, h)) continue;
        for (const c of ([] as string[]).concat(caminho)) {
          const p = junta(base, c);
          if (BLOQUEADO.some((r) => r.test(p))) continue;
          out.push({ metodo, caminho: p, permissoes: Reflect.getMetadata(PERMISSIONS_KEY, h) ?? permClasse, tela: cls.name.replace(/Controller$/, '') });
        }
      }
    }
    return (this.cache = out.sort((a, b) => a.caminho.localeCompare(b.caminho) || a.metodo.localeCompare(b.metodo)));
  }

  /** Rotas que esta pessoa pode usar. */
  doUsuario(u: AssistantUser, busca?: string) {
    const b = busca?.toLowerCase().trim();
    return this.rotas()
      .filter((r) => r.permissoes.every((p) => can(u, p)))
      .filter((r) => !b || `${r.tela} ${r.caminho}`.toLowerCase().includes(b))
      .map((r) => `${r.metodo} ${r.caminho}${r.metodo !== 'GET' && SO_LEITURA.some((x) => x.test(r.caminho)) ? ' (só leitura pelo assistente)' : ''}`);
  }

  validar(metodo: string, caminho: string) {
    const [p] = caminho.split('?');
    if (!/^\/[\w\-./%]*$/.test(p!) || p!.includes('..')) throw new BadRequestException('Caminho inválido. Use o caminho da rota, ex.: /products?search=whey');
    if (BLOQUEADO.some((r) => r.test(p!))) throw new BadRequestException('Essa parte do sistema o assistente não mexe (login, senhas e o próprio assistente).');
    if (metodo !== 'GET' && SO_LEITURA.some((r) => r.test(p!))) throw new BadRequestException('Chaves, senhas e integrações a pessoa altera pela tela de Configurações; o assistente só consulta.');
  }

  /** Chama a rota como se fosse a pessoa, pela própria API (com todas as validações e permissões). */
  async chamar(u: AssistantUser, metodo: string, caminho: string, corpo?: unknown) {
    this.validar(metodo, caminho);
    const payload: TokenPayload = { sub: u.id, tenantId: u.ctx.tenantId, storeIds: u.ctx.storeIds, permissions: u.ctx.permissions };
    const token = await this.jwt.signAsync(payload, { expiresIn: '5m' });
    const res = await fetch(`http://127.0.0.1:${process.env.PORT ?? 3000}/v1${caminho}`, {
      method: metodo,
      headers: { authorization: `Bearer ${token}`, ...(corpo !== undefined ? { 'content-type': 'application/json' } : {}) },
      body: corpo !== undefined && metodo !== 'GET' ? JSON.stringify(corpo) : undefined,
      signal: AbortSignal.timeout(60_000),
    });
    const tipo = res.headers.get('content-type') ?? '';
    const texto = await res.text();
    let dados: unknown = texto;
    if (tipo.includes('json')) {
      try {
        dados = JSON.parse(texto);
      } catch {
        /* fica o texto */
      }
    } else if (!tipo.startsWith('text/')) dados = `[arquivo ${tipo || 'binário'}, ${texto.length} bytes]`;
    const json = typeof dados === 'string' ? dados : JSON.stringify(dados);
    return { status: res.status, ok: res.ok, resposta: json.length > 24_000 ? `${json.slice(0, 24_000)}… [cortado: use filtros ou paginação na consulta]` : dados };
  }
}
