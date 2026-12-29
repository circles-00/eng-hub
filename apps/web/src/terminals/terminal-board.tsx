import { Button, ButtonLink, Notice } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { Bot, X } from 'lucide-react';
import { BoardDialogs } from './board-dialogs';
import { KeyBar } from './key-bar';
import { titleOfTerminal } from './places';
import { ShellInput } from './shell-input';
import { TerminalBar } from './terminal-bar';
import { TerminalPane } from './terminal-pane';
import styles from './terminals.module.css';
import type { Board } from './use-board';
import { useKeys } from './use-keys';

/** The terminals in the current tab, with their controls above them where there is room. */
export function TerminalBoard({ board, isPhone }: { board: Board; isPhone: boolean }) {
  const { all, shown, isOutside } = board;
  useBoardKeys(board);
  const columns = shown?.tab.zoomed ? [[shown.tab.zoomed]] : (shown?.tab.columns ?? []);
  const isAlone = columns.flat().length === 1;
  return (
    <>
      {!isPhone && <TerminalBar board={board} isPhone={false} />}
      {!isPhone && <BoardProblem board={board} />}
      <div className={styles.panes}>
        {columns.map((column) => (
          <div key={column[0]} className={styles.column}>
            {column.map((id) => {
              const terminal = all?.terminals.find((each) => each.id === id);
              if (!terminal) return null;
              return (
                <TerminalPane
                  key={id}
                  address={board.address(terminal)}
                  title={isAlone ? undefined : titleOfTerminal(terminal)}
                  device={board.device}
                  isActive={!isAlone && shown?.terminal === id}
                  canType={board.canType && !board.isTouch}
                  keepsSize={isOutside}
                  takesFocus={board.focused === id}
                  onEnter={() => board.enter(id)}
                  handle={board.handleOf(id)}
                />
              );
            })}
          </div>
        ))}
      </div>
      <BoardDialogs board={board} />
    </>
  );
}

/** Below the terminals: what a keyboard would do, and on phones also the controls. */
export function TerminalControls({ board, isPhone }: { board: Board; isPhone: boolean }) {
  const { current, canType, isTouch, handle, agent, workspaceId } = board;
  return (
    <>
      {isPhone && <BoardProblem board={board} />}
      {isPhone && <TerminalBar board={board} isPhone />}
      {canType && <KeyBar onKey={(text) => handle()?.send({ type: 'keys', text })} />}
      {current?.kind === 'agent' && current.id !== agent?.id && (
        <ButtonLink
          icon={Bot}
          link={
            <Link
              to="/w/$workspaceId/agents/$agentId"
              params={{ workspaceId, agentId: current.id }}
            />
          }
        >
          Open this agent
        </ButtonLink>
      )}
      {canType && isTouch && current?.kind === 'shell' && (
        <ShellInput key={current.id} onSend={(input) => handle()?.send(input)} />
      )}
    </>
  );
}

function BoardProblem({ board: { problem, setProblem } }: { board: Board }) {
  if (!problem) return null;
  return (
    <div className={styles.problem}>
      <Notice
        kind="error"
        title={problem}
        action={
          <Button icon={X} onClick={() => setProblem(undefined)}>
            Dismiss
          </Button>
        }
      />
    </div>
  );
}

function useBoardKeys(board: Board) {
  const { all, shown, open, zoom, close, goTo, setDialog, handle } = board;
  const spaces = all?.spaces ?? [];
  const tabs = shown?.space.tabs ?? [];
  const inTab = shown?.tab.columns.flat() ?? [];
  const goToTab = (step: number) => {
    const tab = after(tabs, shown?.tab, step);
    if (tab && tab !== shown?.tab) goTo({ tab: tab.id });
  };
  const goToSpace = (step: number) => {
    const space = after(spaces, shown?.space, step);
    if (space && space !== shown?.space) goTo({ space: space.id });
  };
  const goToTerminal = (step: number) => {
    const terminal = after(inTab, shown?.terminal, step);
    if (terminal) goTo({ terminal });
  };
  const ask = (is: 'rename' | 'move', what: 'terminal' | 'tab' | 'space') => {
    if (!shown || !board.canArrange) return;
    setDialog({ is, what, id: what === 'terminal' ? shown.terminal : shown[what].id });
  };
  const keys = {
    i: () => handle()?.focus(),
    t: () => open('tab'),
    s: () => open('space'),
    r: () => open('right'),
    b: () => open('below'),
    z: zoom,
    ']': () => goToTab(1),
    '[': () => goToTab(-1),
    '}': () => goToSpace(1),
    '{': () => goToSpace(-1),
    n: () => goToTerminal(1),
    p: () => goToTerminal(-1),
    m: () => ask('move', 'terminal'),
    M: () => ask('move', 'tab'),
    e: () => ask('rename', 'tab'),
    E: () => ask('rename', 'space'),
    x: () => close('terminal'),
    X: () => close('tab'),
    Q: () => close('space'),
    y: () => void board.copy(),
    '/': () => board.setFinding(true),
    '?': () => setDialog({ is: 'keys' }),
  };
  // What is typed while a new terminal opens is meant for that.
  useKeys(board.isBusy || board.focused ? {} : keys);
}

/** The next one, and after the last one the first. */
const after = <Item,>(items: readonly Item[], current: Item | undefined, step: number) =>
  items.at((items.indexOf(current as Item) + step) % items.length);
