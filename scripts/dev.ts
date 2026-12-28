import { fileURLToPath } from 'node:url';

const hubDir = fileURLToPath(new URL('../apps/hub', import.meta.url));
const webDir = fileURLToPath(new URL('../apps/web', import.meta.url));

const hubPort = freePort();
const hub = Bun.spawn(['bun', '--watch', 'src/main.ts'], {
  cwd: hubDir,
  env: { ...process.env, HUB_HOST: '127.0.0.1', HUB_PORT: String(hubPort) },
  stdio: ['inherit', 'inherit', 'inherit'],
});
const web = Bun.spawn(['node_modules/.bin/vite'], {
  cwd: webDir,
  env: { ...process.env, HUB_URL: `http://127.0.0.1:${hubPort}` },
  stdio: ['inherit', 'inherit', 'inherit'],
});

process.once('SIGINT', stop);
process.once('SIGTERM', stop);

await Promise.race([hub.exited, web.exited]);
stop();
await Promise.all([hub.exited, web.exited]);

function stop() {
  hub.kill();
  web.kill();
}

// The hub keeps one port across reloads, so it can't pick a free one itself.
function freePort() {
  const probe = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { data() {} } });
  probe.stop(true);
  return probe.port;
}
