import '@xterm/xterm/css/xterm.css';
import { largestTerminal } from '@eng/contracts';
import { Terminal } from '@xterm/xterm';
import { documentForTerminal, openInPage } from './terminal-document';
import type { TerminalLink } from './terminal-link';
import { type Found, findIn, textOf } from './terminal-text';

const fontSize = 13;
const smallestFont = 6;
/** Of one whose size stays. What does not fit is reached by moving it. */
const smallestReadable = 10;
/** Lines from before. As many as the hub sends with a whole screen, and room for what follows. */
const scrollback = 5_000;
const font = '"IBM Plex Mono"';
/** How many characters of keys fit in one message. */
const mostKeys = 4_096;

/** The tools' own colours are made for a dark screen, so it is dark in both themes. */
const theme = {
  background: '#131413',
  foreground: '#eef0ed',
  cursor: '#eef0ed',
  cursorAccent: '#131413',
  selectionBackground: '#3f5f8f',
  black: '#1d1f1e',
  red: '#f2938c',
  green: '#7cc79a',
  yellow: '#e3b45c',
  blue: '#7db0f5',
  magenta: '#e0a8d6',
  cyan: '#7fd0d4',
  white: '#d5d9d5',
  brightBlack: '#8d938f',
  brightRed: '#f7b1ac',
  brightGreen: '#a1d9b7',
  brightYellow: '#efcb88',
  brightBlue: '#a4c8fa',
  brightMagenta: '#eec6e7',
  brightCyan: '#a8e0e3',
  brightWhite: '#ffffff',
};

interface Options {
  link: TerminalLink;
  label: string;
  /** Phones have a box to type in, and tapping the terminal must not open their keyboard. */
  canType: boolean;
  /** It was started elsewhere, so its size is not what fits here. */
  keepsSize: boolean;
  /** The user wants the keyboard back, as the terminal takes Tab for itself. */
  onLeave: () => void;
}

export interface OpenTerminal {
  focus(): void;
  /** What the user marked in it. */
  selection(): string;
  text(): string;
  /**
   * Marks the next or the previous place, the newest one first. Says which one it is, of how many.
   */
  find(wanted: string, step: 1 | -1): { at: number; of: number };
  close(): void;
}

/** Shows a terminal in `box`. */
export async function openTerminal(box: HTMLElement, options: Options): Promise<OpenTerminal> {
  // The size of a character is measured once, so its font has to be there.
  await document.fonts.load(`${fontSize}px ${font}`);
  const { link } = options;
  const terminal = new Terminal({
    documentOverride: documentForTerminal(),
    fontFamily: `${font}, ui-monospace, monospace`,
    fontSize,
    theme,
    minimumContrastRatio: 4.5,
    scrollback,
  });
  openInPage(terminal, box);
  const { textarea } = terminal;
  if (textarea) {
    textarea.setAttribute('aria-label', options.label);
    textarea.disabled = !options.canType;
  }

  const drawn = box.querySelector('.xterm-screen')?.getBoundingClientRect();
  const cell = {
    width: (drawn?.width ?? 0) / terminal.cols || fontSize * 0.6,
    height: (drawn?.height ?? 0) / terminal.rows || fontSize * 1.3,
  };

  /** Another device may have a larger screen. Then all of it is shown, only smaller. */
  function fitScreen() {
    const scale = Math.min(
      1,
      box.clientWidth / (terminal.cols * cell.width),
      box.clientHeight / (terminal.rows * cell.height),
    );
    const wanted = scale === 1 ? fontSize : Math.floor(fontSize * scale * 2) / 2;
    const smallest = options.keepsSize ? smallestReadable : smallestFont;
    terminal.options.fontSize = Math.max(smallest, wanted);
  }

  let asked = '';
  let timer: ReturnType<typeof setTimeout> | undefined;
  function measure() {
    const within = (count: number, least: number, most: number) =>
      Math.min(most, Math.max(least, Math.floor(count)));
    const columns = within(box.clientWidth / cell.width, 20, largestTerminal.columns);
    const rows = within(box.clientHeight / cell.height, 5, largestTerminal.rows);
    fitScreen();
    if (asked === `${columns}/${rows}`) return;
    asked = `${columns}/${rows}`;
    link.resize({ columns, rows });
  }
  const observer = new ResizeObserver(() => {
    clearTimeout(timer);
    timer = setTimeout(measure, 100);
  });
  observer.observe(box);
  measure();

  const stopShowing = link.onScreen(({ full, columns, rows, text }) => {
    // It comes with all that was there before.
    if (full) terminal.reset();
    if (columns !== terminal.cols || rows !== terminal.rows) {
      terminal.resize(columns, rows);
      fitScreen();
    }
    terminal.write(text, () => full && options.keepsSize && showCursor());
  });

  function showCursor() {
    const { cursorX, cursorY } = terminal.buffer.active;
    const drawn = box.querySelector('.xterm-screen');
    if (!drawn) return;
    const { width, height } = drawn.getBoundingClientRect();
    const right = ((cursorX + 1) * width) / terminal.cols;
    const bottom = ((cursorY + 1) * height) / terminal.rows;
    box.scrollTo(Math.max(0, right - box.clientWidth), Math.max(0, bottom - box.clientHeight));
  }

  terminal.onData((text) => {
    for (let at = 0; at < text.length; at += mostKeys) {
      link.send({ type: 'keys', text: text.slice(at, at + mostKeys) });
    }
  });
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type !== 'keydown') return true;
    if (event.key === 'F6') {
      event.preventDefault();
      options.onLeave();
      return false;
    }
    if (!event.ctrlKey && !event.metaKey) return true;
    if (event.key === 'v') return false;
    if (event.key !== 'c' || !terminal.hasSelection()) return true;
    // The browser copies. Pressed again, it reaches the agent.
    setTimeout(() => terminal.clearSelection());
    return false;
  });

  const ended = new AbortController();
  const { signal } = ended;
  box.addEventListener(
    'paste',
    (event) => {
      event.preventDefault();
      event.stopPropagation();
      const text = event.clipboardData?.getData('text/plain');
      if (text) link.send({ type: 'paste', text });
    },
    { capture: true, signal },
  );

  let moved = 0;
  let touched: Touch | undefined;
  box.addEventListener(
    'touchstart',
    ({ touches }) => {
      touched = touches.length === 1 ? touches[0] : undefined;
    },
    { passive: true, signal },
  );
  box.addEventListener(
    'touchmove',
    ({ touches }) => {
      const [now] = touches;
      if (!touched || !now) return;
      const before = box.scrollTop;
      box.scrollBy(touched.clientX - now.clientX, touched.clientY - now.clientY);
      moved += touched.clientY - now.clientY - (box.scrollTop - before);
      touched = now;
      const lines = Math.trunc(moved / cell.height);
      moved -= lines * cell.height;
      terminal.scrollLines(lines);
    },
    { passive: true, signal },
  );

  let searched = '';
  let last: Found | undefined;
  return {
    focus: () => terminal.focus(),
    selection: () => terminal.getSelection(),
    text: () => textOf(terminal.buffer.active, terminal.cols),
    find(wanted, step) {
      const all = findIn(terminal.buffer.active, terminal.cols, wanted);
      if (wanted !== searched) last = undefined;
      searched = wanted;
      const index =
        step === 1
          ? Math.max(
              0,
              all.findIndex((each) => !last || isAfter(each, last)),
            )
          : all.findLastIndex((each) => !last || isAfter(last, each));
      last = all.at(index);
      terminal.clearSelection();
      if (last) {
        terminal.select(last.column, last.row, last.length);
        const middle = Math.floor(terminal.rows / 2);
        terminal.scrollToLine(Math.max(0, last.row - middle));
      }
      return { at: last ? all.indexOf(last) + 1 : 0, of: all.length };
    },
    close() {
      ended.abort();
      observer.disconnect();
      clearTimeout(timer);
      stopShowing();
      terminal.dispose();
    },
  };
}

const isAfter = (one: Found, other: Found) =>
  one.row > other.row || (one.row === other.row && one.column > other.column);
