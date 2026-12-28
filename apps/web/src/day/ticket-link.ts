/** For a router link. The site tells apart two tickets that have the same key. */
export function ticketLink(workspaceId: string, ticketKey: string, site?: string | null) {
  return {
    to: '/w/$workspaceId/tickets/$ticketKey',
    params: { workspaceId, ticketKey },
    search: site ? { site } : {},
  } as const;
}
