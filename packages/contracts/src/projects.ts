import { z } from 'zod';
import { doneSchema } from './done';
import { forgeNameSchema } from './forges';
import type { RouteContract } from './route';

export const repositorySchema = z
  .string()
  .trim()
  .max(255, 'This is too long to be a repository.')
  .regex(/^[\w.-]+(\/[\w.-]+)+$/, 'Write it as owner/name, or group/subgroup/name on GitLab.')
  .refine((path) => !path.split('/').some((part) => /^\.+$/.test(part)), 'Not a repository.');

export const branchSchema = z
  .string()
  .trim()
  .min(1, 'Enter a branch.')
  .max(255, 'This is too long to be a branch.')
  .regex(/^[^\s~^:?*[\\]+$/, 'A branch has no spaces or any of ~ ^ : ? * [ \\');

const projectSchema = z.object({
  id: z.string(),
  connectionId: z.string(),
  service: forgeNameSchema,
  /** As the forge writes it. */
  repository: z.string(),
  url: z.string(),
  baseBranch: z.string(),
});

export type Project = z.infer<typeof projectSchema>;

export const listProjectsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/projects',
  response: z.object({ projects: z.array(projectSchema) }),
} as const satisfies RouteContract;

export const addProjectRoute = {
  method: 'POST',
  path: '/api/w/:workspaceId/projects',
  body: z.object({
    connectionId: z.string(),
    repository: repositorySchema,
    /** The repository's own default branch when left out. */
    baseBranch: branchSchema.optional(),
  }),
  response: projectSchema,
} as const satisfies RouteContract;

export const changeProjectRoute = {
  method: 'PATCH',
  path: '/api/w/:workspaceId/projects/:projectId',
  body: z.object({ baseBranch: branchSchema }),
  response: projectSchema,
} as const satisfies RouteContract;

export const removeProjectRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/projects/:projectId',
  response: doneSchema,
} as const satisfies RouteContract;
