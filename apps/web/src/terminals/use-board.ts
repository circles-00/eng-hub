import {
  type Agent,
  changeTerminalsRoute,
  closeTerminalsRoute,
  type MachineTerminal,
  type MachineTerminals,
  type RunningInTerminal,
  readTerminalsRoute,
  shellPath,
  type TerminalChange,
  terminalPath,
} from '@eng/contracts';
import { copyText } from '@eng/ui';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { useMeantPresses } from '../agents/use-meant-presses';
import { addressOf } from '../hub/call-hub';
import { hubQuery, useHubRequest } from '../hub/queries';
import { randomId } from '../shared/random-id';
import { findPlace, type Place } from './places';
import type { TerminalHandle } from './terminal-pane';

/** Another device, or the terminals themselves, may have changed something. */
const lookEveryMs = 2_000;

export type Closing = 'terminal' | 'tab' | 'space';

export type BoardDialog =
  | { is: 'switch' | 'keys' }
  | { is: 'rename'; what: Closing; id: string }
  | { is: 'move'; what: Closing; id: string }
  | { is: 'stop'; agentId: string }
  | { is: 'copy'; text: string }
  | { is: 'close'; what: Closing; id: string; running: RunningInTerminal[]; isNew: boolean };

interface BoardOptions {
  workspaceId: string;
  machineId: string;
  device: string;
  /** The one that the page is of. It is shown first, also before the rest is known. */
  agent?: Agent;
  /** False in a workspace that is archived. */
  canType: boolean;
  /** Whether the terminals are on the screen. */
  isOn: boolean;
  isTouch: boolean;
}

/** The terminals of a workspace on a machine, and what the page does with them. */
export function useBoard(options: BoardOptions) {
  const { workspaceId, machineId, agent, isOn } = options;
  const isOutside = agent?.outside ?? false;
  const params = { workspaceId, machineId };
  const queryClient = useQueryClient();
  const reading = hubQuery(readTerminalsRoute, { params });
  const query = useQuery({
    ...reading,
    enabled: isOn && !isOutside,
    refetchInterval: lookEveryMs,
    meta: { isBackground: true },
  });
  const change = useHubRequest(changeTerminalsRoute);
  const close = useHubRequest(closeTerminalsRoute);
  const [place, setPlace] = useState<Partial<Place>>({ ...(agent && { terminal: agent.id }) });
  const [focused, setFocused] = useState<string>();
  const [dialog, setDialog] = useState<BoardDialog>();
  const [isFinding, setFinding] = useState(false);
  const [problem, setProblem] = useState<string>();
  const handles = useRef(new Map<string, TerminalHandle>());

  const all = isKnown(query.data, agent, place) ? query.data : agent && onlyOf(agent);
  const shown = all && findPlace(all.spaces, place);
  const current = all?.terminals.find(({ id }) => id === shown?.terminal);
  // Once one is closed, another one is in front, and the next press may still be for the first.
  const { isMeant } = useMeantPresses(shown?.terminal);
  const isBusy = change.isPending || close.isPending;
  const canArrange = options.canType && !isOutside;

  async function keep(now: MachineTerminals) {
    // One that was asked before this would bring back what was there.
    await queryClient.cancelQueries({ queryKey: reading.queryKey });
    queryClient.setQueryData(reading.queryKey, now);
  }

  function act(wanted: TerminalChange, onDone?: () => void) {
    if (isBusy || !canArrange) return;
    setProblem(undefined);
    change.mutate(
      { params, body: wanted },
      {
        onError: ({ message }) => setProblem(message),
        async onSuccess(now) {
          await keep(now);
          onDone?.();
        },
      },
    );
  }

  /** With where it is, so that another one there is next once it is gone. */
  function stayAt(terminal: string | undefined) {
    if (shown && terminal) setPlace({ space: shown.space.id, tab: shown.tab.id, terminal });
  }

  function goInto(id: string) {
    setPlace({ terminal: id });
    if (!options.isTouch) setFocused(id);
  }

  return {
    ...options,
    query,
    all,
    shown,
    current,
    isBusy,
    /** Move, open and close them. Typing is also possible in one that was started elsewhere. */
    canArrange,
    isOutside,
    dialog,
    setDialog,
    closeDialog: () => setDialog(undefined),
    isFinding,
    setFinding,
    problem,
    setProblem,
    act,
    goTo: setPlace,
    focused,
    /** The user is in it. Being drawn again, as by zoom, must not take the focus once more. */
    enter(id: string) {
      setFocused(undefined);
      stayAt(id);
    },

    open(where: 'right' | 'below' | 'tab' | 'space') {
      const id = randomId();
      act({ do: 'open', id, from: shown?.terminal ?? null, place: where }, () => {
        goInto(id);
      });
    },
    /** What is typed after this is meant for it. */
    goInto,
    zoom() {
      if (!shown) return;
      const { tab, terminal } = shown;
      act({ do: 'zoom', id: terminal, on: tab.zoomed === null });
    },
    /** Asks first when something runs in it. The hub looks again when that is confirmed. */
    close(what: Closing) {
      const id = shown && (what === 'terminal' ? shown.terminal : shown[what].id);
      if (!all || !shown || !id || isBusy || !canArrange || !isMeant()) return;
      const inside = what === 'space' ? shown.space.tabs : what === 'tab' ? [shown.tab] : [];
      const ids = what === 'terminal' ? [id] : inside.flatMap(({ columns }) => columns.flat());
      const [only] = all.terminals.filter((each) => ids.includes(each.id));
      if (ids.length === 1 && only?.kind === 'agent') {
        return setDialog({ is: 'stop', agentId: only.id });
      }
      closeById({ what, id });
    },
    closeById,

    address: ({ id, kind }: MachineTerminal) =>
      kind === 'agent'
        ? addressOf(terminalPath, { workspaceId, agentId: id })
        : addressOf(shellPath, { workspaceId, machineId, shellId: id }),
    handleOf: (id: string) => (handle: TerminalHandle | null) => {
      if (handle) handles.current.set(id, handle);
      else handles.current.delete(id);
    },
    /** Of the current one. */
    handle: () => handles.current.get(shown?.terminal ?? ''),
    /** What the user marked, or all of it to choose from. False when there is more to do. */
    async copy(): Promise<boolean> {
      const handle = handles.current.get(shown?.terminal ?? '');
      if (!handle) return false;
      const marked = handle.selection();
      if (marked !== '' && (await copyText(marked))) return true;
      setDialog({ is: 'copy', text: marked || handle.text() });
      return false;
    },
  };

  function closeById({
    accepted,
    ...closing
  }: {
    what: Closing;
    id: string;
    accepted?: RunningInTerminal[] | undefined;
  }) {
    setProblem(undefined);
    close.mutate(
      { params, body: { ...closing, accepted: accepted ?? [] } },
      {
        onError({ message }) {
          setDialog(undefined);
          setProblem(message);
        },
        async onSuccess(answer) {
          if (!answer.closed) {
            return setDialog({
              ...{ is: 'close', ...closing, running: answer.running },
              isNew: accepted !== undefined,
            });
          }
          stayAt(shown?.terminal);
          await keep(answer.now);
          setDialog(undefined);
        },
      },
    );
  }
}

export type Board = ReturnType<typeof useBoard>;

/** The page of an agent shows that one until its place is known. */
function isKnown(
  data: MachineTerminals | undefined,
  agent: Agent | undefined,
  { terminal }: Partial<Place>,
): data is MachineTerminals {
  if (!data) return false;
  return !agent || agent.id !== terminal || data.terminals.some(({ id }) => id === terminal);
}

const onlyOf = ({ id, title }: Agent): MachineTerminals => ({
  spaces: [{ id, name: null, tabs: [{ id, name: null, columns: [[id]], zoomed: null }] }],
  terminals: [{ id, kind: 'agent', title, running: null }],
});
