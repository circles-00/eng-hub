import { fileURLToPath } from 'node:url';

const hubDir = fileURLToPath(new URL('../apps/hub', import.meta.url));
const webDir = fileURLToPath(new URL('../apps/web', import.meta.url));

const hubPort = findPort();
const hub = Bun.spawn(['bun', '--watch', 'src/main.ts'], {
  cwd: hubDir,
  env: { ...process.env, HUB_HOST: '0.0.0.0', HUB_DEVELOPMENT: 'yes', HUB_PORT: String(hubPort) },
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

/**
 * The same at every start, because terminals that were connected to the hub have it in their
 * settings. The hub can't pick a free one itself, as it would be another after each reload.
 */
function findPort(): number {
  const wanted = Number(process.env.HUB_PORT || 24400);
  try {
    const probe = Bun.listen({ hostname: '0.0.0.0', port: wanted, socket: { data() {} } });
    probe.stop(true);
    return probe.port;
  } catch {
    process.stderr.write(
      `The hub can't use port ${process.env.HUB_PORT || wanted}. Another \`bun dev\` may be running. Set HUB_PORT to another port, or to 0 for any free one. Terminals that are connected need the same port at every start.\n`,
    );
    process.exit(1);
  }
}
