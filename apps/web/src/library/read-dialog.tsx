import { Dialog, Notice } from '@eng/ui';
import type { ReactNode } from 'react';
import { Markdown } from '../review/markdown';
import styles from './library.module.css';

interface ReadDialogProps {
  title: string;
  description: string;
  text: string;
  /** What can be done with it. */
  action: ReactNode;
  /** Why that failed. */
  problem: string | undefined;
  onClose: () => void;
}

/** Shows the text of a rule or skill that is not changed here. */
export function ReadDialog({
  title,
  description,
  text,
  action,
  problem,
  onClose,
}: ReadDialogProps) {
  return (
    <Dialog
      title={title}
      description={description}
      open
      onOpenChange={onClose}
      actions={
        <>
          {/* Beside the button, as a long text scrolls out of sight. */}
          {problem && (
            <div className={styles.problem}>
              <Notice kind="error" title={problem} />
            </div>
          )}
          {action}
        </>
      }
    >
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls the dialog from here. */}
      <section aria-label={title} tabIndex={0} data-focus-first>
        <Markdown>{text}</Markdown>
      </section>
    </Dialog>
  );
}
