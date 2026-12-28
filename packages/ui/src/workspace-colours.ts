/** Set one as `data-workspace-colour` to get `--workspace` and `--workspace-text` inside it. */
export const workspaceColours = ['rust', 'ochre', 'moss', 'teal', 'plum', 'slate'] as const;

export type WorkspaceColour = (typeof workspaceColours)[number];
