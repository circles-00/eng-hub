import { type Ref, useEffect, useEffectEvent, useImperativeHandle, useRef } from 'react';
import { type OpenTerminal, openTerminal } from './open-terminal';
import { type TerminalLink, useTerminalLink } from './terminal-link';
import styles from './terminals.module.css';

/** What the controls around a terminal do with it. */
export interface TerminalHandle extends Omit<OpenTerminal, 'close'> {
  send: TerminalLink['send'];
}

interface TerminalPaneProps {
  /** Of its socket. */
  address: string;
  /** Names it among several. */
  title: string | undefined;
  device: string;
  isActive: boolean;
  canType: boolean;
  keepsSize: boolean;
  /** Focus it as soon as it is there. */
  takesFocus: boolean;
  /** The user went into it. */
  onEnter: () => void;
  handle: Ref<TerminalHandle>;
}

export function TerminalPane(props: TerminalPaneProps) {
  const { address, title, device, isActive, canType, keepsSize, takesFocus, onEnter } = props;
  const box = useRef<HTMLDivElement>(null);
  const after = useRef<HTMLSpanElement>(null);
  const opened = useRef<OpenTerminal>(undefined);
  const { link, isLive } = useTerminalLink(address);
  const settle = useEffectEvent(() => takesFocus && opened.current?.focus());

  useImperativeHandle(props.handle, () => ({
    send: link.send,
    focus: () => opened.current?.focus(),
    selection: () => opened.current?.selection() ?? '',
    text: () => opened.current?.text() ?? '',
    find: (wanted, step) => opened.current?.find(wanted, step) ?? { at: 0, of: 0 },
  }));

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let isGone = false;
    const opening = openTerminal(element, {
      ...{ link, canType, keepsSize },
      label: 'Terminal. Press F6 to leave it.',
      onLeave: () => after.current?.focus(),
    });
    void opening.then((terminal) => {
      if (isGone) return;
      opened.current = terminal;
      settle();
    });
    return () => {
      isGone = true;
      opened.current = undefined;
      void opening.then((terminal) => terminal.close());
    };
  }, [link, canType, keepsSize]);

  useEffect(() => {
    if (takesFocus) opened.current?.focus();
  }, [takesFocus]);

  return (
    <section
      className={styles.pane}
      aria-label={title ? `Terminal: ${title}` : 'Terminal'}
      data-active={isActive || undefined}
      onFocus={onEnter}
      onPointerDown={onEnter}
    >
      {title && (
        <button type="button" className={styles.name} aria-pressed={isActive} onClick={onEnter}>
          {title}
        </button>
      )}
      <div className={styles.terminal} data-old={!isLive || undefined}>
        <div
          ref={box}
          className={styles.screen}
          data-pans={keepsSize || undefined}
          // It scrolls, so the keyboard must reach it, also where there is no typing in it.
          {...(keepsSize && !canType && { role: 'group', tabIndex: 0, 'aria-label': 'Screen' })}
        />
        <span ref={after} tabIndex={-1} />
        {!isLive && (
          <p className={styles.connecting} role="status">
            Connecting to {device}
          </p>
        )}
      </div>
    </section>
  );
}
