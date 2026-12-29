import type { MachineTerminal, MachineTerminals, TerminalSpace, TerminalTab } from '@eng/contracts';

/** What the page shows. Any of it may be gone by now. */
export interface Place {
  space: string;
  tab: string;
  terminal: string;
}

export interface Shown {
  space: TerminalSpace;
  tab: TerminalTab;
  terminal: string;
}

const first = (space: TerminalSpace, tab = space.tabs[0]): Shown | undefined => {
  const terminal = tab?.zoomed ?? tab?.columns[0]?.[0];
  return tab && terminal ? { space, tab, terminal } : undefined;
};

/** The place, or the closest to it that is still there. */
export function findPlace(spaces: readonly TerminalSpace[], place: Partial<Place>) {
  const tabs = spaces.flatMap((space) => space.tabs.map((tab) => ({ space, tab })));
  const holds = ({ columns }: TerminalTab) =>
    columns.some((column) => column.some((id) => id === place.terminal));
  const at = tabs.find(({ tab }) => holds(tab));
  if (at && place.terminal) {
    // Another page zoomed one, and then the others can't be seen here either.
    return { ...at, terminal: at.tab.zoomed ?? place.terminal };
  }
  const near = tabs.find(({ tab }) => tab.id === place.tab);
  if (near) return first(near.space, near.tab);
  const space = spaces.find(({ id }) => id === place.space) ?? spaces[0];
  return space && first(space);
}

/** The last part of a folder. */
const folderName = (path: string) => path.replace(/\/+$/, '').split('/').at(-1) || path;

export function titleOf(
  { terminals }: Pick<MachineTerminals, 'terminals'>,
  id: string | undefined,
): string {
  const terminal = terminals.find((each) => each.id === id);
  return terminal ? titleOfTerminal(terminal) : 'Terminal';
}

export const titleOfTerminal = ({ kind, title, running }: MachineTerminal) =>
  kind === 'agent' ? title : running ? `${running} in ${folderName(title)}` : folderName(title);

export const tabName = (all: Pick<MachineTerminals, 'terminals'>, { name, columns }: TerminalTab) =>
  name ?? titleOf(all, columns[0]?.[0]);

export const spaceName = (
  all: Pick<MachineTerminals, 'terminals'>,
  { name, tabs }: TerminalSpace,
) => name ?? titleOf(all, tabs[0]?.columns[0]?.[0]);

/** Tells apart what has the same name, by its position. */
export function placeText(
  { spaces }: Pick<MachineTerminals, 'spaces'>,
  { space, tab, terminal }: { space: TerminalSpace; tab?: TerminalTab; terminal?: string },
): string {
  const inTab = tab?.columns.flat() ?? [];
  const parts = [
    (!tab || spaces.length > 1) && `Space ${spaces.indexOf(space) + 1}`,
    tab && `Tab ${space.tabs.indexOf(tab) + 1}`,
    terminal && inTab.length > 1 && `${inTab.indexOf(terminal) + 1} of ${inTab.length}`,
  ];
  return parts.filter(Boolean).join(', ');
}
