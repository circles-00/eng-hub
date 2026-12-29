import { ChevronDown, ChevronRight, ChevronsUpDown, Ellipsis, type LucideIcon } from 'lucide-react';
import { Slot } from 'radix-ui';
import {
  cloneElement,
  Fragment,
  type MouseEvent,
  type ReactNode,
  useEffect,
  useEffectEvent,
  useId,
  useState,
} from 'react';
import styles from './app-shell.module.css';
import { formatCount } from './format-count';
import { Menu, MenuChoices, MenuLink, MenuSeparator } from './menu';
import type { Opener } from './opener';
import { ShellStatus } from './shell-status';
import hidden from './styles/hidden.module.css';
import { Tooltip } from './tooltip';

export interface NavSubItem {
  label: string;
  link: Opener;
}

export interface NavItem {
  label: string;
  icon: LucideIcon;
  link: Opener;
  /** How many need the user. Leave it out when none do. */
  count?: number | undefined;
  /** Optional nested sub-pages (e.g. under Settings) that collapse in the sidebar. */
  children?: readonly NavSubItem[] | undefined;
  /** True when the current address is inside this item or one of its children. */
  active?: boolean | undefined;
}

export interface NavGroup {
  /** Leave it out for the first group, which needs no name. */
  label?: string;
  /** Named groups can be collapsed in the sidebar by default. */
  collapsible?: boolean | undefined;
  /** True when the current address is inside this group so it starts open. */
  active?: boolean | undefined;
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
  /** Collapsed into a single menu button at the bottom of the sidebar. */
  account?: { label: string; icon: LucideIcon; items: readonly NavItem[] } | undefined;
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
  account,
  status,
  compact = false,
  fill = false,
  children,
}: AppShellProps<Workspace>) {
  const [first, ...others] = sections;
  const tabs = first?.items.slice(0, 3) ?? [];
  const more = [
    first?.items.slice(3) ?? [],
    ...others.map(({ items }) => items),
    rest,
    account?.items ?? [],
  ].filter((items) => items.length > 0);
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
        {(rest.length > 0 || (account && account.items.length > 0)) && (
          <div className={styles.rest}>
            {rest.map((item) => (
              <Item key={item.label} item={item} iconOnly={compact} />
            ))}
            {account && account.items.length > 0 && (
              <AccountMenu account={account} iconOnly={compact} />
            )}
          </div>
        )}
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

function AccountMenu({
  account,
  iconOnly,
}: {
  account: { label: string; icon: LucideIcon; items: readonly NavItem[] };
  iconOnly: boolean;
}) {
  const Icon = account.icon;
  const button = (
    <button type="button" className={styles.item} aria-label={account.label}>
      <Icon size={20} aria-hidden />
      {!iconOnly && (
        <>
          <span>{account.label}</span>
          <ChevronsUpDown size={16} className={styles.chevron} aria-hidden />
        </>
      )}
    </button>
  );
  return (
    <Menu trigger={iconOnly ? <Tooltip text={account.label}>{button}</Tooltip> : button}>
      {account.items.map((item) => (
        <MenuLink key={item.label} icon={item.icon} link={item.link}>
          {item.label}
        </MenuLink>
      ))}
    </Menu>
  );
}

function readExpanded(storageKey: string): boolean {
  try {
    return localStorage.getItem(storageKey) === '1';
  } catch {
    return false;
  }
}

function writeExpanded(storageKey: string, value: boolean): void {
  try {
    if (value) localStorage.setItem(storageKey, '1');
    else localStorage.removeItem(storageKey);
  } catch {}
}

function Group({ group, iconOnly }: { group: NavGroup; iconOnly: boolean }) {
  const { label, items, collapsible = Boolean(label), active = false } = group;
  const id = useId();
  const storageKey = `eng.nav.group.collapsed.${label ?? ''}`;
  const [collapsed, setCollapsed] = useState(() => (label ? readExpanded(storageKey) : false));

  useEffect(() => {
    if (active && collapsed) {
      setCollapsed(false);
    }
  }, [active, collapsed]);

  function toggle() {
    const next = !collapsed;
    setCollapsed(next);
    if (label) writeExpanded(storageKey, next);
  }

  const isHidden = Boolean(label && collapsible && !iconOnly && collapsed);

  return (
    // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms.
    <div className={styles.group} role="group" aria-labelledby={label && id}>
      {label &&
        (collapsible && !iconOnly ? (
          <button
            id={id}
            type="button"
            className={styles.groupToggle}
            aria-expanded={!collapsed}
            onClick={toggle}
          >
            <span>{label}</span>
            {collapsed ? (
              <ChevronRight size={14} aria-hidden />
            ) : (
              <ChevronDown size={14} aria-hidden />
            )}
          </button>
        ) : (
          <span id={id} className={iconOnly ? hidden.hidden : styles.label}>
            {label}
          </span>
        ))}
      {!isHidden && items.map((item) => <Item key={item.label} item={item} iconOnly={iconOnly} />)}
    </div>
  );
}

function Item({ item, iconOnly = false }: { item: NavItem; iconOnly?: boolean }) {
  const { label, icon: Icon, link, count, children, active = false } = item;
  const hasChildren = Boolean(children && children.length > 0 && !iconOnly);
  const storageKey = `eng.nav.item.expanded.${label}`;
  const [expanded, setExpanded] = useState(() => active || readExpanded(storageKey));

  useEffect(() => {
    if (active) setExpanded(true);
  }, [active]);

  function handleParentClick(event: MouseEvent) {
    if (event.metaKey || event.altKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
      return;
    }
    if (expanded) {
      event.preventDefault();
      setExpanded(false);
      writeExpanded(storageKey, false);
    } else {
      link.props.onClick?.(event);
      setExpanded(true);
      writeExpanded(storageKey, true);
    }
  }

  if (hasChildren && children) {
    return (
      <div className={styles.expandable}>
        <Slot.Root className={`${styles.item} ${styles.parentItem}`} aria-expanded={expanded}>
          {cloneElement(
            link,
            { onClick: handleParentClick },
            <>
              <Icon size={20} aria-hidden />
              <span>{label}</span>
              {count && (
                <span className={styles.count}>
                  {formatCount(count)}
                  <span className={hidden.hidden}> need you</span>
                </span>
              )}
              {expanded ? (
                <ChevronDown size={16} className={styles.chevron} aria-hidden />
              ) : (
                <ChevronRight size={16} className={styles.chevron} aria-hidden />
              )}
            </>,
          )}
        </Slot.Root>
        {expanded && (
          // biome-ignore lint/a11y/useSemanticElements: a fieldset is for forms.
          <div className={styles.subList} role="group" aria-label={`${label} pages`}>
            {children.map((sub) => (
              <Slot.Root key={sub.label} className={styles.subItem}>
                {cloneElement(sub.link, undefined, <span>{sub.label}</span>)}
              </Slot.Root>
            ))}
          </div>
        )}
      </div>
    );
  }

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
