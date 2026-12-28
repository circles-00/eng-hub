/** Lets open requests finish, up to a limit. Returns whether they all did. */
export async function stopServer(server: Bun.Server<unknown>, graceMs: number): Promise<boolean> {
  // Bun's stop() stays pending while a handler is stuck, even after stop(true), so don't rely on it.
  const timeout = Promise.withResolvers<false>();
  const timer = setTimeout(() => timeout.resolve(false), graceMs);
  const finished = await Promise.race([server.stop().then(() => true), timeout.promise]);
  clearTimeout(timer);
  return finished;
}
