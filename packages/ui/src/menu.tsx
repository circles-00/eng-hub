import { Check, type LucideIcon } from 'lucide-react';
import { DropdownMenu as Radix } from 'radix-ui';
import { cloneElement, type ReactElement, type ReactNode } from 'react';
import styles from './menu.module.css';
import type { Opener } from './opener';

interface MenuProps {
  /** The button that opens it. */
  trigger: ReactElement;
  align?: 'start' | 'end';
  children: ReactNode;
}

export function Menu({ trigger, align = 'start', children }: MenuProps) {
  // Radix's modal menu locks scrolling with an inline style, which the hub refuses (decision 0004).
  // The shield takes the tap that closes the menu, so it does not also press what is underneath.
  return (
    <Radix.Root modal={false}>
      <Radix.Trigger asChild>{trigger}</Radix.Trigger>
      <Radix.Portal>
        <div className={styles.shield} />
      </Radix.Portal>
      <Radix.Portal>
        <Radix.Content
          className={styles.menu}
          align={align}
          sideOffset={4}
          collisionPadding={8}
          loop
        >
          {children}
        </Radix.Content>
      </Radix.Portal>
    </Radix.Root>
  );
}

interface MenuItemProps {
  icon?: LucideIcon;
  /** Destroys something. */
  danger?: boolean;
  disabled?: boolean;
  onSelect: () => void;
  children: string;
}

export function MenuItem({
  icon: Icon,
  danger = false,
  disabled = false,
  onSelect,
  children,
}: MenuItemProps) {
  return (
    <Radix.Item
      className={danger ? `${styles.item} ${styles.danger}` : styles.item}
      disabled={disabled}
      onSelect={onSelect}
    >
      {Icon && <Icon size={16} aria-hidden />}
      {children}
    </Radix.Item>
  );
}

interface MenuLinkProps {
  icon: LucideIcon;
  link: Opener;
  children: string;
}

/** An item that is another page. */
export function MenuLink({ icon: Icon, link, children }: MenuLinkProps) {
  return (
    <Radix.Item asChild className={styles.item}>
      {cloneElement(
        link,
        undefined,
        <>
          <Icon size={16} aria-hidden />
          {children}
        </>,
      )}
    </Radix.Item>
  );
}

interface MenuChoicesProps<Value extends string> {
  label: string;
  /** `keys` is a shortcut that does the same, to show beside it. */
  options: readonly { value: Value; label: string; keys?: string | undefined }[];
  value: Value;
  onChange: (value: Value) => void;
}

/** Options of which one is current, such as the workspace. */
export function MenuChoices<Value extends string>({
  label,
  options,
  value,
  onChange,
}: MenuChoicesProps<Value>) {
  return (
    <Radix.RadioGroup value={value} aria-label={label}>
      {options.map((option) => (
        <Radix.RadioItem
          key={option.value}
          value={option.value}
          className={`${styles.item} ${styles.choice}`}
          onSelect={() => onChange(option.value)}
        >
          <Radix.ItemIndicator className={styles.mark}>
            <Check size={16} aria-hidden />
          </Radix.ItemIndicator>
          {option.label}
          {option.keys && <kbd className={styles.keys}>{option.keys}</kbd>}
        </Radix.RadioItem>
      ))}
    </Radix.RadioGroup>
  );
}

export function MenuSeparator() {
  return <Radix.Separator className={styles.separator} />;
}
