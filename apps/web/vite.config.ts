import type { ClientRequest, IncomingMessage } from 'node:http';
import { isIPv4 } from 'node:net';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { defineConfig, type ProxyOptions, searchForWorkspaceRoot } from 'vite';

const hubUrl = process.env.HUB_URL;
const repository = searchForWorkspaceRoot(import.meta.dirname);

export default defineConfig({
  plugins: [react()],
  // The hub's content policy refuses data: URLs, so fonts and images stay files.
  build: { assetsInlineLimit: 0 },
  server: {
    host: '0.0.0.0',
    // The network can reach this server, and by default it hands out all of the repository,
    // with the databases in `data/`.
    fs: { allow: ['apps/web', 'packages', 'node_modules'].map((path) => join(repository, path)) },
    ...(hubUrl && { proxy: { '/api': throughProxy(hubUrl) } }),
  },
});

/**
 * The hub trusts only pages from this computer, and its cookie needs HTTPS. In development, pages
 * opened at this computer's IP address over HTTP count too. Names don't, because any site can
 * point its own name here.
 */
function throughProxy(target: string): ProxyOptions {
  const ask = (request: ClientRequest, { headers }: IncomingMessage) => {
    if (!isFromNetwork(headers.host)) return;
    if (headers.origin === `http://${headers.host}`) {
      request.setHeader('host', new URL(target).host);
      request.setHeader('origin', target);
    }
    const cookie = headers.cookie?.replace(/(^|; )eng-session=/, '$1__Host-eng-session=');
    if (cookie) request.setHeader('cookie', cookie);
  };
  return {
    target,
    ws: true,
    configure(proxy) {
      proxy.on('proxyReq', ask);
      proxy.on('proxyReqWs', ask);
      proxy.on('proxyRes', ({ headers }, { headers: { host } }) => {
        if (!isFromNetwork(host)) return;
        headers['set-cookie'] = headers['set-cookie']?.map((cookie) =>
          cookie.replace(/^__Host-/, '').replace(/; Secure/i, ''),
        );
      });
    },
  };
}

function isFromNetwork(host: string | undefined): boolean {
  const name = host?.split(':')[0] ?? '';
  return isIPv4(name) && name !== '127.0.0.1';
}
