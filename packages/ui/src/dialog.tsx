import { X } from 'lucide-react';
import { Dialog as Radix } from 'radix-ui';
import { type ReactNode, useRef } from 'react';
import styles from './dialog.module.css';
import { IconButton } from './icon-button';

interface DialogProps {
  title: string;
  description?: string;
  /** `tall` keeps its height while its list changes. `full` takes the whole screen of a phone. */
  size?: 'normal' | 'tall' | 'full';
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Buttons, with the main one last. Mark one `data-focus-first` to start there. */
  actions?: ReactNode;
  children?: ReactNode;
}

/** A bottom sheet on phones. */
export function Dialog(props: DialogProps) {
  const { title, description, size = 'normal', open, onOpenChange, actions, children } = props;
  // Radix's overlay locks scrolling with an inline style, which the hub refuses (decision 0004).
  // Ours does it in dialog.module.css.
  const opener = useRef<Element>(null);

  function startFocus(event: Event) {
    opener.current = document.activeElement;
    const first = document.querySelector<HTMLElement>('[role=dialog] [data-focus-first]');
    if (!first) return;
    event.preventDefault();
    first.focus();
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
          data-size={size}
          onOpenAutoFocus={startFocus}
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
          {actions && <div className={styles.actions}>{actions}</div>}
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
