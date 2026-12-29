import { z } from 'zod';
import { doneSchema } from './done';
import type { RouteContract } from './route';

/** Where the hub serves its MCP tools. */
export const mcpPath = '/mcp';

/** Something outside the hub that may use its tools in one workspace, such as Codex on a laptop. */
const mcpConnectionSchema = z.object({
  id: z.string(),
  name: z.string(),
  createdAt: z.iso.datetime(),
  /** Null when it never was. */
  lastUsedAt: z.iso.datetime().nullable(),
});

export type McpConnection = z.infer<typeof mcpConnectionSchema>;

/** Those that the user made. What the hub gives its own agents is not among them. */
export const listMcpConnectionsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/mcp-connections',
  response: z.object({
    connections: z.array(mcpConnectionSchema),
    /** What the user's own tools have to be told. */
    address: z.url(),
    /** Whether agents on other machines can reach the hub's tools. */
    reachesMachines: z.boolean(),
  }),
} as const satisfies RouteContract;

export const addMcpConnectionRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/mcp-connections',
  body: z.object({
    name: z.string().trim().min(1, 'Enter a name.').max(60, 'Use at most 60 characters.'),
  }),
  /** The only answer that ever has the token. */
  response: z.object({ connection: mcpConnectionSchema, token: z.string() }),
} as const satisfies RouteContract;

export const removeMcpConnectionRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/mcp-connections/:mcpConnectionId',
  response: doneSchema,
} as const satisfies RouteContract;
