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
      // Browsers only offer that on https and localhost. The older way works on any address.
      if (text.current) getSelection()?.selectAllChildren(text.current);
      const copied = copySelection(children);
      if (copied) getSelection()?.removeAllRanges();
      setState(copied ? 'copied' : 'selected');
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

/** Copies through the current selection, but puts exactly `text` on the clipboard. */
function copySelection(text: string): boolean {
  let written = false;
  function write(event: ClipboardEvent) {
    if (!event.clipboardData) return;
    event.clipboardData.setData('text/plain', text);
    event.preventDefault();
    written = true;
  }
  document.addEventListener('copy', write, { capture: true, once: true });
  try {
    return document.execCommand('copy') && written;
  } catch {
    return false;
  } finally {
    document.removeEventListener('copy', write, { capture: true });
  }
}
