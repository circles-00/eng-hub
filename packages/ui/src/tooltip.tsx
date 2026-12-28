import { Tooltip as Radix } from 'radix-ui';
import type { ComponentProps, FocusEvent, ReactElement } from 'react';
import styles from './tooltip.module.css';

/** Passes on what else it gets, so it can wrap the button of a menu. */
interface TooltipProps extends ComponentProps<'button'> {
  text: string;
  /** Something that can take focus. */
  children: ReactElement;
}

export function Tooltip({ text, children, ...rest }: TooltipProps) {
  return (
    <Radix.Provider>
      <Radix.Root>
        <Radix.Trigger {...rest} asChild onFocus={ignoreReturningFocus}>
          {children}
        </Radix.Trigger>
        <Radix.Portal>
          <Radix.Content className={styles.tooltip} sideOffset={6} collisionPadding={8}>
            {text}
          </Radix.Content>
        </Radix.Portal>
      </Radix.Root>
    </Radix.Provider>
  );
}

/** Closing a menu with the mouse focuses its button again, which should not open the tooltip. */
function ignoreReturningFocus(event: FocusEvent<HTMLElement>) {
  if (!event.currentTarget.matches(':focus-visible')) event.preventDefault();
}
