import { IconButton, Menu, MenuChoices, MenuItem, MenuSeparator } from '@eng/ui';
import {
  ArrowRightLeft,
  Check,
  ChevronDown,
  Columns2,
  Copy,
  Ellipsis,
  Keyboard,
  Layers,
  Maximize2,
  Pencil,
  Plus,
  Rows2,
  Search,
  SquareTerminal,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { FindBar } from './find-bar';
import { spaceName, tabName } from './places';
import styles from './terminals.module.css';
import type { Board } from './use-board';

/** On phones the tabs are behind one button, as only one of them has room. */
export function TerminalBar({ board, isPhone }: { board: Board; isPhone: boolean }) {
  const { all, shown, isBusy, canArrange, open, zoom, isFinding, setFinding } = board;
  const isZoomed = shown?.tab.zoomed != null;
  const isAlone = shown?.tab.columns.flat().length === 1;
  const spaces = all?.spaces ?? [];
  const current = useRef<HTMLButtonElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: moves when another tab is in front
  useEffect(() => {
    current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [shown?.tab.id, shown?.space.tabs.length]);
  const position = shown ? shown.space.tabs.indexOf(shown.tab) + 1 : 0;

  if (isFinding) {
    return (
      <div className={styles.bar} data-top={!isPhone || undefined}>
        <FindBar board={board} />
      </div>
    );
  }

  return (
    <div
      className={styles.bar}
      data-top={!isPhone || undefined}
      role="toolbar"
      aria-label="Terminals"
      aria-busy={isBusy}
    >
      {isPhone && all && shown && (
        <button
          type="button"
          className={styles.chooser}
          onClick={() => board.setDialog({ is: 'switch' })}
        >
          <span>{tabName(all, shown.tab)}</span>
          {shown.space.tabs.length > 1 && `${position} of ${shown.space.tabs.length}`}
          <ChevronDown size={16} aria-hidden />
        </button>
      )}
      {!isPhone && all && shown && spaces.length > 1 && (
        <Menu
          trigger={
            <button type="button" className={styles.chooser} aria-label="Space">
              <Layers size={16} aria-hidden />
              <span>{spaceName(all, shown.space)}</span>
              <ChevronDown size={16} aria-hidden />
            </button>
          }
        >
          <MenuChoices
            label="Space"
            options={spaces.map((space) => ({ value: space.id, label: spaceName(all, space) }))}
            value={shown.space.id}
            onChange={(space) => board.goTo({ space })}
          />
        </Menu>
      )}
      {!isPhone && all && (
        <nav className={styles.tabs} aria-label="Terminal tabs">
          {shown?.space.tabs.map((tab) => (
            <button
              key={tab.id}
              ref={tab === shown.tab ? current : undefined}
              type="button"
              className={styles.tab}
              aria-current={tab === shown.tab || undefined}
              onClick={() => board.goTo({ tab: tab.id })}
            >
              <SquareTerminal size={16} aria-hidden />
              <span>{tabName(all, tab)}</span>
            </button>
          ))}
          {canArrange && (
            <IconButton label="New tab" icon={Plus} disabled={isBusy} onClick={() => open('tab')} />
          )}
        </nav>
      )}
      {canArrange && !isPhone && (
        <>
          <IconButton
            label="Split right"
            icon={Columns2}
            disabled={isBusy}
            onClick={() => open('right')}
          />
          <IconButton
            label="Split below"
            icon={Rows2}
            disabled={isBusy}
            onClick={() => open('below')}
          />
          <IconButton
            label="Zoom"
            icon={Maximize2}
            aria-pressed={isZoomed}
            disabled={isBusy || isAlone}
            onClick={zoom}
          />
        </>
      )}
      {canArrange && isPhone && (
        <Menu trigger={<IconButton label="Open a shell" icon={Plus} disabled={isBusy} />}>
          <MenuItem icon={Plus} onSelect={() => open('tab')}>
            New tab
          </MenuItem>
          <MenuItem icon={Columns2} onSelect={() => open('right')}>
            Split right
          </MenuItem>
          <MenuItem icon={Rows2} onSelect={() => open('below')}>
            Split below
          </MenuItem>
          <MenuItem icon={Layers} onSelect={() => open('space')}>
            New space
          </MenuItem>
        </Menu>
      )}
      <IconButton label="Search" icon={Search} onClick={() => setFinding(true)} />
      <CopyButton board={board} />
      {canArrange && shown && <MoreMenu board={board} isPhone={isPhone} />}
    </div>
  );
}

function CopyButton({ board }: { board: Board }) {
  const [isCopied, setCopied] = useState(false);
  useEffect(() => {
    if (!isCopied) return;
    const timer = setTimeout(() => setCopied(false), 2_000);
    return () => clearTimeout(timer);
  }, [isCopied]);
  return (
    <>
      <IconButton
        label={isCopied ? 'Copied' : 'Copy'}
        icon={isCopied ? Check : Copy}
        // The focus stays in the terminal, with what is marked there.
        onPointerDown={(event) => event.preventDefault()}
        onClick={async () => setCopied(await board.copy())}
      />
      <span role="status" className={styles.told}>
        {isCopied && 'Copied'}
      </span>
    </>
  );
}

/** What is needed less often. */
function MoreMenu({ board, isPhone }: { board: Board; isPhone: boolean }) {
  const { shown, setDialog, zoom, close, open } = board;
  if (!shown) return null;
  const { space, tab, terminal } = shown;
  const isAlone = tab.columns.flat().length === 1;
  return (
    <Menu trigger={<IconButton label="More for terminals" icon={Ellipsis} />}>
      {isPhone && !isAlone && (
        <MenuItem icon={Maximize2} onSelect={zoom}>
          {tab.zoomed === null ? 'Zoom' : 'Zoom out'}
        </MenuItem>
      )}
      {!isPhone && (
        <MenuItem icon={Layers} onSelect={() => open('space')}>
          New space
        </MenuItem>
      )}
      <MenuItem icon={Pencil} onSelect={() => setDialog({ is: 'rename', what: 'tab', id: tab.id })}>
        Rename tab
      </MenuItem>
      <MenuItem
        icon={Pencil}
        onSelect={() => setDialog({ is: 'rename', what: 'space', id: space.id })}
      >
        Rename space
      </MenuItem>
      <MenuItem
        icon={ArrowRightLeft}
        onSelect={() => setDialog({ is: 'move', what: 'terminal', id: terminal })}
      >
        Move terminal
      </MenuItem>
      <MenuItem
        icon={ArrowRightLeft}
        onSelect={() => setDialog({ is: 'move', what: 'tab', id: tab.id })}
      >
        Move tab
      </MenuItem>
      {!isPhone && (
        <MenuItem icon={Keyboard} onSelect={() => setDialog({ is: 'keys' })}>
          Keyboard shortcuts
        </MenuItem>
      )}
      <MenuSeparator />
      <MenuItem icon={X} danger onSelect={() => close('terminal')}>
        Close terminal
      </MenuItem>
      <MenuItem icon={X} danger onSelect={() => close('tab')}>
        Close tab
      </MenuItem>
      <MenuItem icon={X} danger onSelect={() => close('space')}>
        Close space
      </MenuItem>
    </Menu>
  );
}
