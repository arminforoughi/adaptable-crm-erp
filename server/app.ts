import Fastify from 'fastify';
import cookie from '@fastify/cookie';
import { registerRoutes,type Options } from './routes.ts';
export type { Options } from './routes.ts';
export async function buildApp(options:Options) {
  const {proxies=0,log=false}=options;
  const app = Fastify({ logger: log ? { level: 'warn' } : false, trustProxy: (_address, hop) => hop < proxies, bodyLimit: 4 * 1024 * 1024 });
  await app.register(cookie);
  app.removeContentTypeParser('text/plain');
  await registerRoutes(app, options);
  return app;
}
