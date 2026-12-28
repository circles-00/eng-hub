import { type ForgeWorld, takeStep } from '../forge-world';

/**
 * Serves a pretend forge on this computer. The world decides which answers go missing. A lost answer
 * looks like the ones that GitHub and GitLab send when their own time limit is over.
 */
export function serveWorld(
  world: ForgeWorld,
  token: string,
  handle: (request: Request, url: URL) => Response | Promise<Response>,
) {
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    async fetch(request) {
      if (request.headers.get('authorization') !== `Bearer ${token}`) {
        return Response.json({ message: 'Bad credentials' }, { status: 401 });
      }
      if (world.outage === 'token_refused') {
        return Response.json({ message: 'Bad credentials' }, { status: 401 });
      }
      if (world.outage === 'down') return lost();
      if (world.outage === 'rate_limited') {
        return Response.json(
          { message: 'You have exceeded a secondary rate limit.' },
          { status: 429, headers: { 'retry-after': '60' } },
        );
      }
      const isQuery = request.method === 'GET' || request.url.endsWith('/graphql');
      const fate = takeStep(world, !isQuery);
      if (fate === 'lost_before') return lost();
      const answer = await handle(request, new URL(request.url));
      return fate === 'lost_after' ? lost() : answer;
    },
  });
  return server;
}

function lost(): Response {
  return new Response('<html>502 Bad Gateway</html>', { status: 502 });
}

export function pageOf<Item>(items: Item[], first: number, after: string | null | undefined) {
  const from = Number(after ?? 0);
  const end = from + first;
  return {
    nodes: items.slice(from, end),
    pageInfo: { hasNextPage: end < items.length, endCursor: String(end) },
  };
}
