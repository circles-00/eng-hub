import { useEffect, useRef } from 'react';
import styles from './agent-page.module.css';
import { openTerminal } from './open-terminal';
import type { TerminalLink } from './terminal-link';

interface AgentTerminalProps {
  link: TerminalLink;
  /** False while what it shows may be old. */
  isLive: boolean;
  canType: boolean;
  device: string;
}

export function AgentTerminal({ link, isLive, canType, device }: AgentTerminalProps) {
  const box = useRef<HTMLDivElement>(null);
  const after = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const element = box.current;
    if (!element) return;
    let isGone = false;
    const opening = openTerminal(element, {
      link,
      canType,
      label: 'Terminal. Press F6 to leave it.',
      onLeave: () => after.current?.focus(),
    });
    void opening.then((close) => isGone && close());
    return () => {
      isGone = true;
      void opening.then((close) => close());
    };
  }, [link, canType]);

  return (
    <section className={styles.terminal} aria-label="Terminal" data-old={!isLive || undefined}>
      <div ref={box} className={styles.screen} />
      <span ref={after} tabIndex={-1} />
      {!isLive && (
        <p className={styles.connecting} role="status">
          Connecting to {device}
        </p>
      )}
    </section>
  );
}
