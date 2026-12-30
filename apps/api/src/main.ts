import 'dotenv/config';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { stripPorts } from './common/forwarded.js';
import { AppModule } from './app.module.js';
import { securityHeaders } from './common/security-headers.js';
import { assertGoLiveReady } from './common/go-live.js';

async function bootstrap() {
  // GO_LIVE=true with a demo setting left: stop here, before any customer is served.
  assertGoLiveReady();
  // rawBody: gateway and store webhooks are signed over the exact bytes they sent.
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { rawBody: true });
  // Packing photos arrive as data URLs (resized on the phone first), so allow up to 6 MB.
  app.useBodyParser('json', { limit: '6mb' });
  app.setGlobalPrefix('api');
  app.use(securityHeaders);
  app.getHttpAdapter().getInstance().disable('x-powered-by');
  // The website forwards /api here, so trust its X-Forwarded-For for the caller's address.
  app.getHttpAdapter().getInstance().set('trust proxy', 'loopback');
  // Audit H4: Azure writes the client as "ip:port" in X-Forwarded-For; without the port, one client is one key.
  app.use((req: { headers: Record<string, string | string[] | undefined> }, _res: unknown, next: () => void) => {
    const xff = req.headers['x-forwarded-for'];
    if (typeof xff === 'string') req.headers['x-forwarded-for'] = stripPorts(xff);
    next();
  });
  app.enableCors({ origin: process.env.WEB_ORIGIN ?? 'http://localhost:3000', credentials: true });
  // API_PORT lets the API run beside the website in one service, where PORT belongs to the website.
  // On a restart Azure sends SIGTERM: finish in-flight requests and close the database cleanly.
  app.enableShutdownHooks();
  await app.listen(process.env.API_PORT ?? process.env.PORT ?? 4000);
}
await bootstrap();

