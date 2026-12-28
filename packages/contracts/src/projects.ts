import { z } from 'zod';
import { doneSchema } from './done';
import { forgeNameSchema } from './forges';
import { machineFolderSchema } from './machines';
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

export const jiraKeysSchema = z
  .array(
    z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-Z][A-Z0-9_]{1,49}$/, 'A Jira project key looks like WEB, as in WEB-123.'),
  )
  .max(20, 'Use at most 20 keys.')
  .transform((keys) => [...new Set(keys)]);

const projectSchema = z.object({
  id: z.string(),
  connectionId: z.string(),
  service: forgeNameSchema,
  /** As the forge writes it. */
  repository: z.string(),
  url: z.string(),
  baseBranch: z.string(),
  /** Of the Jira projects whose tickets it works on. */
  jiraKeys: z.array(z.string()),
  /** Its full path on each machine that has it, by machine ID. */
  checkouts: z.record(z.string(), z.string()),
});

export type Project = z.infer<typeof projectSchema>;

export const listProjectsRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/projects',
  response: z.object({ projects: z.array(projectSchema) }),
} as const satisfies RouteContract;

/** Those that a connection can see and that are not projects yet, the last active ones first. */
export const listRepositoriesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/connections/:connectionId/repositories',
  query: z.object({
    /** Only those of this organization. */
    owner: z
      .string()
      .regex(/^[\w-]{1,100}$/, 'Not a name of an organization.')
      .optional(),
  }),
  response: z.object({ repositories: z.array(z.string()) }),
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
  /** What is left out stays as it is. */
  body: z.object({ baseBranch: branchSchema, jiraKeys: jiraKeysSchema }).partial(),
  response: projectSchema,
} as const satisfies RouteContract;

export const removeProjectRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/projects/:projectId',
  response: doneSchema,
} as const satisfies RouteContract;

const repositoryOnMachineSchema = z.object({
  path: z.string(),
  /** Where it was cloned from. Null when that can't be told. */
  origin: z.object({ host: z.string(), repository: z.string() }).nullable(),
  /** The project that it is. */
  projectId: z.string().nullable(),
  /** A connection to the forge it comes from, to add it as a project with. */
  connectionId: z.string().nullable(),
});

export type RepositoryOnMachine = z.infer<typeof repositoryOnMachineSchema>;

export const findRepositoriesRoute = {
  method: 'GET',
  path: '/api/w/:workspaceId/machines/:machineId/repositories',
  query: z.object({ folder: machineFolderSchema }),
  response: z.object({ repositories: z.array(repositoryOnMachineSchema) }),
  slow: true,
} as const satisfies RouteContract;

export const setCheckoutRoute = {
  method: 'PUT',
  path: '/api/w/:workspaceId/projects/:projectId/checkouts/:machineId',
  body: z.object({ folder: machineFolderSchema }),
  response: projectSchema,
  slow: true,
} as const satisfies RouteContract;

export const removeCheckoutRoute = {
  method: 'DELETE',
  path: '/api/w/:workspaceId/projects/:projectId/checkouts/:machineId',
  response: projectSchema,
} as const satisfies RouteContract;
