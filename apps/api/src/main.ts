import './config/load-env.js';
import 'reflect-metadata';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { NestFactory } from '@nestjs/core';
import cookieParser from 'cookie-parser';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { apiReference } from '@scalar/nestjs-api-reference';
import { parse, stringify } from 'yaml';
import { AppModule } from './app.module.js';
import { ProblemDetailsFilter } from './common/filters/problem-details.filter.js';

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule);
  app.setGlobalPrefix('api/v1');
  // Behind a proxy (nginx), req.ip is the proxy unless Express knows how many proxies to trust. The limit on
  // student links counts per address. Unset = no proxy: then the header could be faked by anyone.
  if (process.env.TRUST_PROXY) app.set('trust proxy', Number(process.env.TRUST_PROXY));
  app.useGlobalFilters(new ProblemDetailsFilter());
  app.use(cookieParser());
  // CORS for the web app (Vite dev server). CORS_ORIGIN = comma-separated list of allowed origins.
  // credentials: true because the web's axios instance sends withCredentials (so '*' is not allowed).
  const origins = (process.env.CORS_ORIGIN ?? 'http://localhost:5173,http://127.0.0.1:5173')
    .split(',')
    .map((o) => o.trim());
  app.enableCors({ origin: origins, credentials: true, exposedHeaders: ['ETag', 'X-Request-Id'] });

  // Documentation straight from the contract: /openapi.yaml and the reference page at /docs.
  // maxAliasCount -1: the 2.0.0 spec file has YAML anchors (R-001, Q-003); the default limit of 100 crashes startup.
  const spec = parse(
    readFileSync(createRequire(import.meta.url).resolve('@matematika/contracts/openapi.yaml'), 'utf8'),
    { maxAliasCount: -1 }
  );
  spec.servers = [{ url: '/api/v1', description: 'This server' }];
  addCsrfHeaderForDocs(spec);
  const specText = stringify(spec);
  app.use('/openapi.yaml', (_req: unknown, res: { type: (t: string) => { send: (b: string) => void } }) =>
    res.type('application/yaml').send(specText),
  );
  app.use(
    '/docs',
    apiReference({
      url: '/openapi.yaml',
      // Scalar sends the CSRF header with every request (see addCsrfHeaderForDocs), already filled in.
      authentication: { securitySchemes: { csrfHeader: { value: 'XMLHttpRequest' } } },
    }),
  );

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port);
  console.log(`API on http://localhost:${port}/api/v1 · docs on http://localhost:${port}/docs`);
}

/**
 * For the docs page only (the contract file is not changed): the CSRF header X-Requested-With becomes a security
 * scheme on every operation, so Scalar sends it with every request and it need not be typed each time.
 * Public operations (`security: []`, e.g. login) get it too, since the CSRF guard also checks them.
 */
type DocsSpec = {
  components?: { securitySchemes?: Record<string, unknown> };
  security?: Record<string, string[]>[];
  paths?: Record<string, Record<string, { security?: Record<string, string[]>[] }>>;
};
function addCsrfHeaderForDocs(spec: DocsSpec): void {
  spec.components ??= {};
  spec.components.securitySchemes = {
    ...spec.components.securitySchemes,
    csrfHeader: {
      type: 'apiKey',
      in: 'header',
      name: 'X-Requested-With',
      description: 'CSRF header, pre-filled with XMLHttpRequest by this docs page.',
    },
  };
  const withCsrf = (security: Record<string, string[]>[]) =>
    security.length === 0 ? [{ csrfHeader: [] }] : security.map((req) => ({ ...req, csrfHeader: [] }));
  spec.security = withCsrf(spec.security ?? []);
  for (const item of Object.values(spec.paths ?? {})) {
    for (const op of Object.values(item)) {
      if (op && typeof op === 'object' && Array.isArray(op.security)) op.security = withCsrf(op.security);
    }
  }
}

void bootstrap();
