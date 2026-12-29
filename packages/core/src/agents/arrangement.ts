import type { Arrangement, TerminalChange, TerminalSpace, TerminalTab } from '@eng/contracts';

/** Undefined when something that it names is not there. */
type Changed = Arrangement | undefined;
type Move = Exclude<TerminalChange, { do: 'open' }>;

/**
 * The arrangement that was kept, for the terminals that are there now. One without a place gets a
 * space, so an agent has one from its start. Every page sees the same, also before it is kept.
 */
export function arrange(kept: Arrangement | null, live: readonly string[]): Arrangement {
  const left = new Set(live);
  const spaces = (kept?.spaces ?? []).flatMap((space) => {
    const tabs = space.tabs.flatMap((tab) => {
      const columns = tab.columns
        .map((column) => column.filter((id) => left.delete(id)))
        .filter((column) => column.length > 0);
      return columns.length > 0 ? [withColumns(tab, columns)] : [];
    });
    return tabs.length > 0 ? [{ ...space, tabs }] : [];
  });
  for (const id of left) {
    const space = spaces.find((each) => each.id === id);
    const tab = spaces.flatMap(({ tabs }) => tabs).find((each) => each.id === id);
    // An agent that goes on comes back to the shells that were beside it.
    if (tab) tab.columns.unshift([id]);
    else if (space) space.tabs.unshift(tabOf(id, id));
    else spaces.push(spaceOf(id, id));
  }
  return { spaces };
}

/** Puts a terminal that is new beside another one, or in a tab or a space of its own. */
export function place(
  before: Arrangement,
  id: string,
  { from, place: where }: Pick<Extract<TerminalChange, { do: 'open' }>, 'from' | 'place'>,
): Changed {
  if (where === 'space') return move(before, id, { space: null }, id);
  const of = from === null ? undefined : findTab(before, from);
  if (!of || from === null) return undefined;
  const to = where === 'tab' ? { space: of.space.id } : { side: where, of: from };
  return move(before, id, to, id);
}

/** `newId` names what comes to be. */
export function rearrange(before: Arrangement, change: Move, newId: string): Changed {
  switch (change.do) {
    case 'rename': {
      const { what, id } = change;
      const name = change.name || null;
      if (terminalsOf(before, { what, id }).length === 0) return undefined;
      const rename = <Named extends { id: string }>(each: Named) =>
        each.id === id ? { ...each, name } : each;
      return what === 'tab' ? changeTabs(before, rename) : { spaces: before.spaces.map(rename) };
    }
    case 'zoom': {
      const found = findTab(before, change.id);
      if (!found) return undefined;
      // Another one may have been zoomed meanwhile, which stays.
      const zoomed = change.on
        ? change.id
        : found.tab.zoomed === change.id
          ? null
          : found.tab.zoomed;
      return changeTabs(before, (tab) => (tab === found.tab ? { ...tab, zoomed } : tab));
    }
    case 'move':
      if (!findTab(before, change.id)) return undefined;
      return move(before, change.id, change.to, newId);
    case 'move_tab': {
      const { id, to } = change;
      const tab = before.spaces.flatMap(({ tabs }) => tabs).find((each) => each.id === id);
      if (!tab) return undefined;
      if ('before' in to && to.before === id) return before;
      const rest = {
        spaces: before.spaces.map((space) => ({
          ...space,
          tabs: space.tabs.filter((each) => each !== tab),
        })),
      };
      const after = 'before' in to ? putBefore(rest, tab, to.before) : putIn(rest, tab, to, newId);
      return after && withoutEmpty(after);
    }
  }
}

/** The terminals of one, a tab or a space. */
export function terminalsOf(
  { spaces }: Arrangement,
  { what, id }: { what: 'terminal' | 'tab' | 'space'; id: string },
): string[] {
  const all = spaces.flatMap(({ id: space, tabs }) => tabs.map((tab) => ({ space, tab })));
  return all.flatMap(({ space, tab }) => {
    const ids = tab.columns.flat();
    if (what === 'terminal') return ids.filter((each) => each === id);
    return (what === 'tab' ? tab.id : space) === id ? ids : [];
  });
}

function move(
  before: Arrangement,
  id: string,
  to: Extract<TerminalChange, { do: 'move' }>['to'],
  newId: string,
): Changed {
  if ('of' in to && to.of === id) return before;
  const without = changeTabs(before, (tab) => {
    const columns = tab.columns.map((column) => column.filter((each) => each !== id));
    return columns.flat().length === tab.columns.flat().length
      ? tab
      : withColumns(
          tab,
          columns.filter((column) => column.length > 0),
        );
  });
  if ('space' in to) {
    const after = putIn(without, tabOf(newId, id), to, newId);
    return after && withoutEmpty(after);
  }
  const target = findTab(without, to.of)?.tab;
  if (!target) return undefined;
  const columns = target.columns.flatMap((column) => {
    if (!column.includes(to.of)) return [column];
    if (to.side === 'right') return [column, [id]];
    return [column.toSpliced(column.indexOf(to.of) + 1, 0, id)];
  });
  // What was put beside another one has to show.
  const after = changeTabs(without, (tab) =>
    tab === target ? { ...tab, columns, zoomed: null } : tab,
  );
  return withoutEmpty(after);
}

/** At the end of a space, or in a new one. */
function putIn(
  { spaces }: Arrangement,
  tab: TerminalTab,
  { space: spaceId }: { space: string | null },
  newId: string,
): Changed {
  if (spaceId === null) {
    return { spaces: [...spaces, { id: newId, name: null, tabs: [tab] }] };
  }
  if (!spaces.some(({ id }) => id === spaceId)) return undefined;
  return {
    spaces: spaces.map((space) =>
      space.id === spaceId ? { ...space, tabs: [...space.tabs, tab] } : space,
    ),
  };
}

function putBefore({ spaces }: Arrangement, tab: TerminalTab, before: string): Changed {
  if (!spaces.some(({ tabs }) => tabs.some(({ id }) => id === before))) return undefined;
  return {
    spaces: spaces.map((space) => ({
      ...space,
      tabs: space.tabs.flatMap((each) => (each.id === before ? [tab, each] : [each])),
    })),
  };
}

const tabOf = (id: string, terminal: string): TerminalTab => ({
  ...{ id, name: null, columns: [[terminal]], zoomed: null },
});

const spaceOf = (id: string, terminal: string): TerminalSpace => ({
  ...{ id, name: null, tabs: [tabOf(id, terminal)] },
});

function withColumns(tab: TerminalTab, columns: string[][]): TerminalTab {
  const zoomed = tab.zoomed !== null && columns.flat().includes(tab.zoomed) ? tab.zoomed : null;
  return { ...tab, columns, zoomed };
}

const changeTabs = (
  { spaces }: Arrangement,
  change: (tab: TerminalTab) => TerminalTab,
): Arrangement => ({
  spaces: spaces.map((space) => ({ ...space, tabs: space.tabs.map(change) })),
});

const withoutEmpty = ({ spaces }: Arrangement): Arrangement => ({
  spaces: spaces
    .map((space) => ({ ...space, tabs: space.tabs.filter(({ columns }) => columns.length > 0) }))
    .filter(({ tabs }) => tabs.length > 0),
});

function findTab({ spaces }: Arrangement, terminal: string) {
  for (const space of spaces) {
    const tab = space.tabs.find(({ columns }) => columns.flat().includes(terminal));
    if (tab) return { space, tab };
  }
  return undefined;
}
