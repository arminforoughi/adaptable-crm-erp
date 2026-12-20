import { Container, getContainer } from '@cloudflare/containers';

const keys = [
  'APP_URL',
  'DATABASE_URL',
  'WORKOS_CLIENT_ID',
  'WORKOS_API_KEY',
  'WORKOS_COOKIE_PASSWORD',
  'WORKOS_OWNER_EMAIL',
  'FIREWORKS_API_KEY',
  'NEXUS_MODEL',
] as const;
type Env = Record<(typeof keys)[number], string> & { STUDIO: DurableObjectNamespace<Studio> };

export class Studio extends Container<Env> {
  defaultPort = 3000;
  sleepAfter = '10m';
  envVars = Object.fromEntries(keys.map((k) => [k, this.env[k]]));
}

export default {
  async fetch(request: Request, env: Env) {
    if (keys.some((k) => !env[k])) return new Response('Studio configuration incomplete', { status: 503 });
    if (new URL(request.url).origin !== new URL(env.APP_URL).origin)
      return new Response('Use the configured studio address', { status: 403 });
    return getContainer(env.STUDIO, 'primary').fetch(request);
  },
} satisfies ExportedHandler<Env>;
