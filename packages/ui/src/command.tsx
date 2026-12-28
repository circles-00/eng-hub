import { Check, Copy } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { Button } from './button';
import styles from './command.module.css';

interface CommandProps {
  /** Names it, for screen readers. */
  label: string;
  /** One line or a whole script. */
  children: string;
}

/** Something to copy and run elsewhere. */
export function Command({ label, children }: CommandProps) {
  const [state, setState] = useState<'ready' | 'copied' | 'selected'>('ready');
  const text = useRef<HTMLElement>(null);

  useEffect(() => {
    if (state !== 'copied') return;
    const timer = setTimeout(() => setState('ready'), 2_000);
    return () => clearTimeout(timer);
  }, [state]);

  async function copy() {
    try {
      await navigator.clipboard.writeText(children);
      setState('copied');
    } catch {
      // Browsers keep the clipboard to themselves on some addresses, so the user has to copy it.
      if (text.current) getSelection()?.selectAllChildren(text.current);
      setState('selected');
    }
  }

  return (
    <div className={styles.command}>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard must reach it. */}
      <section ref={text} className={styles.text} aria-label={label} tabIndex={0}>
        <pre>{children}</pre>
      </section>
      <Button icon={state === 'copied' ? Check : Copy} aria-label={`Copy ${label}`} onClick={copy}>
        {state === 'copied' ? 'Copied' : 'Copy'}
      </Button>
      <span className={styles.told} role="status">
        {state === 'selected' && 'It is selected now. Copy it with your keyboard or its menu.'}
      </span>
    </div>
  );
}
