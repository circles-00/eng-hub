import { ChevronsUpDown, Ellipsis, type LucideIcon } from 'lucide-react';
import { Slot } from 'radix-ui';
import { cloneElement, Fragment, type ReactNode, useEffect, useEffectEvent, useId } from 'react';
import styles from './app-shell.module.css';
import { formatCount } from './format-count';
import { Menu, MenuChoices, MenuLink, MenuSeparator } from './menu';
import type { Opener } from './opener';
import { ShellStatus } from './shell-status';
import hidden from './styles/hidden.module.css';
import { Tooltip } from './tooltip';

export interface NavItem {
  label: string;
  icon: LucideIcon;
  link: Opener;
  /** How many need the user. Leave it out when none do. */
  count?: number | undefined;
}

export interface NavGroup {
  /** Leave it out for the first group, which needs no name. */
  label?: string;
  items: readonly NavItem[];
}

interface AppShellProps<Workspace extends string> {
  workspaces: readonly { value: Workspace; label: string }[];
  workspace: Workspace;
  onWorkspaceChange: (workspace: Workspace) => void;
  /** `MenuLink`s under the workspaces, such as to manage them. */
  workspaceLinks?: ReactNode;
  /** In order of use. Phones show the first three items as tabs and the others under More. */
  sections: readonly NavGroup[];
  /** What is needed less often, at the end of the sidebar. */
  rest: readonly NavItem[];
  status?: ReactNode;
  /** One thing is open and gets the space: the sidebar shows only icons, and phones no tabs. */
  compact?: boolean;
  /** The page is as tall as the screen, and scrolls inside. */
  fill?: boolean;
  children: ReactNode;
}

export function AppShell<Workspace extends string>({
  workspaces,
  workspace,
  onWorkspaceChange,
  workspaceLinks,
  sections,
  rest,
  status,
  compact = false,
  fill = false,
  children,
}: AppShellProps<Workspace>) {
  const [first, ...others] = sections;
  const tabs = first?.items.slice(0, 3) ?? [];
  const more = [first?.items.slice(3) ?? [], ...others.map(({ items }) => items), rest];
  const name = workspaces.find(({ value }) => value === workspace)?.label ?? '';

  const switchByKey = useEffectEvent((event: KeyboardEvent) => {
    if (!event.altKey || !event.shiftKey || event.ctrlKey || event.metaKey) return;
    // The code, because with Shift held the character is another one on each keyboard.
    const position = /^Digit([1-9])$/.exec(event.code)?.[1];
    const chosen = position && workspaces[Number(position) - 1];
    if (!chosen) return;
    event.preventDefault();
    if (chosen.value !== workspace) onWorkspaceChange(chosen.value);
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => switchByKey(event);
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  function switcher(place: 'topbar' | 'sidebar') {
    const short = place === 'sidebar' && compact;
    const button = (
      <button type="button" className={styles.switcher} aria-label={`Workspace: ${name}`}>
        <span>{short ? name.slice(0, 1) : name}</span>
        {!short && <ChevronsUpDown size={16} aria-hidden />}
      </button>
    );
    return (
      <Menu trigger={place === 'sidebar' ? <Tooltip text={name}>{button}</Tooltip> : button}>
        <MenuChoices
          label="Workspace"
          options={workspaces.map((option, index) => ({
            ...option,
            keys: index < 9 ? `Alt Shift ${index + 1}` : undefined,
          }))}
          value={workspace}
          onChange={onWorkspaceChange}
        />
        {workspaceLinks && (
          <>
            <MenuSeparator />
            {workspaceLinks}
          </>
        )}
      </Menu>
    );
  }

  return (
    <div className={compact ? `${styles.shell} ${styles.compact}` : styles.shell}>
      <div className={styles.topbar}>
        {switcher('topbar')}
        {status}
      </div>
      <nav className={styles.sidebar} aria-label="Sections">
        {switcher('sidebar')}
        {sections.map((group) => (
          <Group key={group.label ?? ''} group={group} iconOnly={compact} />
        ))}
        <div className={styles.rest}>
          {rest.map((item) => (
            <Item key={item.label} item={item} iconOnly={compact} />
          ))}
        </div>
      </nav>
      <main className={fill ? `${styles.main} ${styles.fill}` : styles.main}>
        <ShellStatus value={status}>{children}</ShellStatus>
      </main>
      <nav className={styles.tabs} aria-label="Sections">
        {tabs.map((item) => (
          <Item key={item.label} item={item} />
        ))}
        <Menu
          trigger={
            <button type="button" className={styles.item}>
              <Ellipsis size={20} aria-hidden />
              More
            </button>
          }
        >
          {more.map((items, index) => (
            <Fragment key={items[0]?.label}>
              {index > 0 && <MenuSeparator />}
              {items.map((item) => (
                <MenuLink key={item.label} icon={item.icon} link={item.link}>
                  {item.label}
                </MenuLink>
              ))}
            </Fragment>
          ))}
        </Menu>
      </nav>
    </div>
  );
}

function Group({ group: { label, items }, iconOnly }: { group: NavGroup; iconOnly: boolean }) {
  const id = useId();
  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms.
    <div className={styles.group} role="group" aria-labelledby={label && id}>
      {label && (
        <span id={id} className={iconOnly ? hidden.hidden : styles.label}>
          {label}
        </span>
      )}
      {items.map((item) => (
        <Item key={item.label} item={item} iconOnly={iconOnly} />
      ))}
    </div>
  );
}

function Item({ item, iconOnly = false }: { item: NavItem; iconOnly?: boolean }) {
  const { label, icon: Icon, link, count } = item;
  const styled = (
    <Slot.Root className={styles.item}>
      {cloneElement(
        link,
        undefined,
        <>
          <Icon size={20} aria-hidden />
          <span className={iconOnly ? hidden.hidden : undefined}>{label}</span>
          {count && (
            <span className={styles.count}>
              {formatCount(count)}
              <span className={hidden.hidden}> need you</span>
            </span>
          )}
        </>,
      )}
    </Slot.Root>
  );
  return iconOnly ? <Tooltip text={label}>{styled}</Tooltip> : styled;
}
