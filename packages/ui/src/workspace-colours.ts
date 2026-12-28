export const workspaceColours = [
  'cobalt',
  'teal',
  'indigo',
  'plum',
  'magenta',
  'graphite',
] as const;

export type WorkspaceColour = (typeof workspaceColours)[number];

/** Colours the whole page, so that dialogs and menus follow too. */
export function applyWorkspaceColour(colour: WorkspaceColour): void {
  document.documentElement.dataset.workspaceColour = colour;
}
