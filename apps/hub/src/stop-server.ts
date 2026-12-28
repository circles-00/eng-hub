/** Lets open requests finish, up to a limit. Returns whether they all did. */
export async function stopServer(server: Bun.Server<unknown>, graceMs: number): Promise<boolean> {
  // Don't wait for stop() itself: in Bun 1.3.14 it stays pending while a handler is stuck, even
  // after stop(true), and for good once a WebSocket has been open.
  void server.stop();
  const giveUpAt = performance.now() + graceMs;
  while (server.pendingRequests > 0) {
    if (performance.now() >= giveUpAt) return false;
    await Bun.sleep(10);
  }
  return true;
}
