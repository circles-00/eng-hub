import { X } from 'lucide-react';
import { Dialog as Radix } from 'radix-ui';
import { type ReactNode, useRef } from 'react';
import styles from './dialog.module.css';
import { IconButton } from './icon-button';

interface DialogProps {
  title: string;
  description?: string;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Buttons, with the main one last. */
  actions: ReactNode;
  children?: ReactNode;
}

/** A bottom sheet on phones. */
export function Dialog({ title, description, open, onOpenChange, actions, children }: DialogProps) {
  // Radix's overlay locks scrolling with an inline style, which the hub refuses (decision 0004).
  // Ours takes every scroll and tap instead.
  const opener = useRef<Element>(null);

  function rememberOpener() {
    opener.current = document.activeElement;
  }

  // Radix gives the focus back only to a trigger of its own.
  function returnFocus(event: Event) {
    event.preventDefault();
    if (opener.current instanceof HTMLElement) opener.current.focus();
  }

  return (
    <Radix.Root open={open} onOpenChange={onOpenChange}>
      <Radix.Portal>
        <div className={styles.scrim} />
      </Radix.Portal>
      <Radix.Portal>
        <Radix.Content
          className={styles.dialog}
          onOpenAutoFocus={rememberOpener}
          onCloseAutoFocus={returnFocus}
          {...(!description && { 'aria-describedby': undefined })}
        >
          <div className={styles.header}>
            <Radix.Title className={styles.title}>{title}</Radix.Title>
            {description && (
              <Radix.Description className={styles.description}>{description}</Radix.Description>
            )}
          </div>
          {children && <div className={styles.body}>{children}</div>}
          <div className={styles.actions}>{actions}</div>
          {/* Last, so that the focus starts on the content. */}
          <div className={styles.close}>
            <Radix.Close asChild>
              <IconButton label="Close" icon={X} />
            </Radix.Close>
          </div>
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}
