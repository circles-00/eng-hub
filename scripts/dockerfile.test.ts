import { expect, test } from 'bun:test';

test('the image installs with the package.json of every workspace package', async () => {
  const cwd = `${import.meta.dir}/..`;
  const dockerfile = await Bun.file(`${cwd}/Dockerfile`).text();
  const copied = [...dockerfile.matchAll(/^COPY (\S+\/package\.json) (\S+)$/gm)];
  const manifests = new Bun.Glob('{apps,packages}/*/package.json').scanSync({ cwd });
  expect(copied.map(([, from]) => from ?? '').sort()).toEqual([...manifests].sort());
  for (const [, from, to] of copied) expect(to).toBe(from);
});
