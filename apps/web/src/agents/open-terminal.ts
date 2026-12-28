import '@xterm/xterm/css/xterm.css';
import { largestTerminal } from '@eng/contracts';
import { Terminal } from '@xterm/xterm';
import { documentForTerminal, openInPage } from './terminal-document';
import type { TerminalLink } from './terminal-link';

const fontSize = 13;
const smallestFont = 6;
const font = '"IBM Plex Mono"';
/** How many characters of keys fit in one message. */
const mostKeys = 4_096;

/** Claude's own colours are made for a dark screen, so it is dark in both themes. */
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
  /** The user wants the keyboard back, as the terminal takes Tab for itself. */
  onLeave: () => void;
}

/** Shows an agent's terminal in `box`. Returns how to end that. */
export async function openTerminal(box: HTMLElement, options: Options): Promise<() => void> {
  // The size of a character is measured once, so its font has to be there.
  await document.fonts.load(`${fontSize}px ${font}`);
  const { link } = options;
  const terminal = new Terminal({
    documentOverride: documentForTerminal(),
    fontFamily: `${font}, ui-monospace, monospace`,
    fontSize,
    theme,
    minimumContrastRatio: 4.5,
    // The machine keeps what was said before, and sends it when the user scrolls.
    scrollback: 0,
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
    terminal.options.fontSize = Math.max(smallestFont, wanted);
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

  const stopShowing = link.onScreen(({ columns, rows, text }) => {
    if (columns !== terminal.cols || rows !== terminal.rows) {
      terminal.resize(columns, rows);
      fitScreen();
    }
    terminal.write(text);
  });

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
    // The browser copies. Pressed again, it reaches Claude.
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

  const scroll = scroller(cell.height, (lines) => link.send({ type: 'scroll', lines }));
  terminal.attachCustomWheelEventHandler((event) => {
    event.preventDefault();
    const pixels = { 0: 1, 1: cell.height, 2: box.clientHeight }[event.deltaMode] ?? 1;
    scroll(-event.deltaY * pixels);
    return false;
  });
  let touched: number | undefined;
  box.addEventListener(
    'touchstart',
    ({ touches }) => {
      touched = touches.length === 1 ? touches[0]?.clientY : undefined;
    },
    { passive: true, signal },
  );
  box.addEventListener(
    'touchmove',
    ({ touches }) => {
      const at = touches[0]?.clientY;
      if (touched === undefined || at === undefined) return;
      scroll(at - touched);
      touched = at;
    },
    { passive: true, signal },
  );

  return () => {
    ended.abort();
    observer.disconnect();
    clearTimeout(timer);
    stopShowing();
    terminal.dispose();
  };
}

/** Turns movement in pixels into whole lines, at most once for each frame. */
function scroller(lineHeight: number, move: (lines: number) => void) {
  let pixels = 0;
  let isWaiting = false;
  return (moved: number) => {
    pixels += moved;
    if (isWaiting) return;
    isWaiting = true;
    requestAnimationFrame(() => {
      isWaiting = false;
      const lines = Math.max(-200, Math.min(200, Math.trunc(pixels / lineHeight)));
      if (lines === 0) return;
      pixels -= lines * lineHeight;
      move(lines);
    });
  };
}
