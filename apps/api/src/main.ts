import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import { AppModule } from './app.module';
import { StorefrontService } from './modules/storefront/storefront.service';

/** BigInt do Postgres precisa virar número no JSON — senão o Express estoura. */
(BigInt.prototype as unknown as { toJSON: () => number }).toJSON = function toJSON(this: bigint) {
  return Number(this);
};

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: false, rawBody: true });

  // Atrás do Caddy: IP e protocolo do cliente vêm dos cabeçalhos X-Forwarded-*.
  app.set('trust proxy', 'loopback, uniquelocal');
  app.useBodyParser('json', { limit: '26mb' });
  app.useBodyParser('urlencoded', { limit: '15mb', extended: true });

  app.setGlobalPrefix('v1');
  app.enableCors({ origin: true, credentials: true });
  // Cabeçalhos básicos de segurança (o login usa token no cabeçalho, não cookie).
  app.use((_req: unknown, res: { setHeader: (k: string, v: string) => void }, next: () => void) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    res.setHeader('X-Frame-Options', 'SAMEORIGIN');
    res.setHeader('Permissions-Policy', 'camera=(self), microphone=(self), geolocation=(self)');
    next();
  });

  const swagger = new DocumentBuilder()
    .setTitle('Mercearia API')
    .setDescription('Sistema da Mercearia Saudável: loja, clube e app do cliente')
    .setVersion('0.1')
    .addBearerAuth()
    .build();
  SwaggerModule.setup('v1/docs', app, SwaggerModule.createDocument(app, swagger));

  serveWebApps(app);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  new Logger('Bootstrap').log(`Mercearia API em http://localhost:${port}/v1 (docs em /v1/docs)`);
}

/**
 * Em produção o mesmo processo serve a API e o sistema web (como no Soul ERP):
 *
 *   /        → sistema (apps/web)
 *   /v1      → API
 *
 * O app da loja (PWA) entra em /loja numa fase seguinte, do mesmo jeito.
 */
function serveWebApps(app: NestExpressApplication): void {
  const publicDir = process.env.PUBLIC_DIR ?? join(__dirname, '..', 'public');
  if (!existsSync(publicDir)) return;

  const bundles = [
    { dir: join(publicDir, 'loja'), prefix: '/loja' },
    { dir: join(publicDir, 'web'), prefix: '/' },
  ].filter((bundle) => existsSync(bundle.dir));

  for (const bundle of bundles) {
    // Arquivos com hash no nome podem ficar no cache por 1 ano. O cabeçalho sai daqui (e não do proxy) para que
    // uma resposta de erro do proxy, durante a atualização, nunca seja guardada como se fosse o arquivo.
    app.useStaticAssets(bundle.dir, {
      prefix: bundle.prefix,
      index: false,
      setHeaders: (res, caminho) => {
        if (/[\\/]assets[\\/]/.test(caminho)) res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
      },
    });
  }

  // Loja online: robots, sitemap e páginas da vitrine com título, descrição,
  // foto e dados estruturados (Google, WhatsApp e Instagram leem sem rodar o app).
  const storefront = app.get(StorefrontService);
  const indexCache = new Map<string, string>();
  app.use(async (request: Request, response: Response, next: NextFunction) => {
    if (request.method !== 'GET') return next();
    try {
      if (request.path === '/robots.txt') return response.type('text/plain').send(storefront.robots());
      if (request.path === '/sitemap.xml') return response.type('application/xml').send(await storefront.sitemap());
      if (!request.path.startsWith('/loja')) return next();
      const meta = await storefront.pageMeta(request.path);
      const bundle = bundles.find((b) => b.prefix === '/');
      if (!meta || !bundle) return next();
      let html = indexCache.get(bundle.dir);
      if (!html) indexCache.set(bundle.dir, (html = readFileSync(join(bundle.dir, 'index.html'), 'utf8')));
      return response.type('text/html').send(storefront.inject(html, meta));
    } catch {
      return next();
    }
  });

  // Jogo do estilingue: página própria (um arquivo só, sem o sistema), em /jogo.
  const web = bundles.find((b) => b.prefix === '/');
  const gamePage = web ? join(web.dir, 'jogo', 'index.html') : null;
  if (gamePage && existsSync(gamePage)) {
    app.use((request: Request, response: Response, next: NextFunction) => {
      if (request.method !== 'GET' || (request.path !== '/jogo' && request.path !== '/jogo/')) return next();
      response.setHeader('Cache-Control', 'no-cache');
      return response.sendFile(gamePage);
    });
  }

  // Rota de aplicação (/configuracoes/lojas) devolve o index.html — sem isso,
  // recarregar a página daria 404.
  app.use((request: Request, response: Response, next: NextFunction) => {
    if (request.method !== 'GET' || request.path.startsWith('/v1')) return next();
    const bundle = bundles.find((candidate) => (candidate.prefix === '/' ? true : request.path.startsWith(candidate.prefix)));
    if (!bundle) return next();
    return response.sendFile(join(bundle.dir, 'index.html'));
  });

  new Logger('Bootstrap').log(`Servindo ${bundles.length} aplicação(ões) web de ${publicDir}`);
}

void bootstrap();
