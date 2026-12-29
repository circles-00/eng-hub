import { cloneElement, type ReactNode } from 'react';
import styles from './list.module.css';
import type { Opener } from './opener';
import { Placeholder, PlaceholderBar } from './placeholder';

export function List({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={styles.frame}>
      <ul className={styles.list} aria-label={label}>
        {children}
      </ul>
    </div>
  );
}

interface ListGroupProps {
  title: string;
  /** How many rows it has. */
  count: number;
  /** Selects all of them. */
  select?: ReactNode;
  action?: ReactNode;
  children: ReactNode;
}

/** Rows under a heading, inside a `List`. The columns line up with those of the other groups. */
export function ListGroup({ title, count, select, action, children }: ListGroupProps) {
  return (
    <li className={styles.group}>
      <div className={styles.heading}>
        {select}
        <h2>
          {title} <span>{count}</span>
        </h2>
        {action}
      </div>
      <ul className={styles.rows} aria-label={title}>
        {children}
      </ul>
    </li>
  );
}

interface ListRowProps {
  title: string;
  /** The whole row can be pressed. */
  opener?: Opener;
  /** A checkbox. Make the opener its label, so that the whole row can be pressed. */
  select?: ReactNode;
  mark?: ReactNode;
  /** Instead of `mark`: something small that stays beside the title on phones too. */
  icon?: ReactNode;
  detail?: ReactNode;
  meta?: ReactNode;
  action?: ReactNode;
  /**
   * On phones its parts flow in lines under the title, for when they are too wide for columns: the
   * mark and what is in `meta`, and then the action with what has `order: 1`.
   */
  flows?: boolean;
  current?: boolean;
  /** Shown under the row while it is open. */
  children?: ReactNode;
}

export function ListRow({
  title,
  opener,
  select,
  mark,
  icon,
  detail,
  meta,
  action,
  flows = false,
  current = false,
  children,
}: ListRowProps) {
  const classes = [
    styles.line,
    opener && styles.openable,
    current && styles.current,
    flows && styles.flows,
  ];
  return (
    <li className={styles.row}>
      <div className={classes.filter(Boolean).join(' ')}>
        {select && <div className={styles.select}>{select}</div>}
        {mark && <div className={styles.mark}>{mark}</div>}
        {icon && <div className={`${styles.mark} ${styles.icon}`}>{icon}</div>}
        <div className={styles.text}>
          <div className={styles.title}>
            {opener ? cloneElement(opener, undefined, title) : title}
          </div>
          {detail && <div className={styles.detail}>{detail}</div>}
        </div>
        {meta && <div className={styles.meta}>{meta}</div>}
        {action && <div className={styles.action}>{action}</div>}
      </div>
      {children && <div className={styles.expanded}>{children}</div>}
    </li>
  );
}

/** Holds the place of a `List` while it loads. */
export function ListPlaceholder({ label, rows }: { label: string; rows: number }) {
  return (
    <Placeholder label={label}>
      <div className={styles.frame}>
        <div className={styles.list}>
          {Array.from({ length: rows }, (_, index) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: these rows are all the same.
            <div key={index} className={styles.row}>
              <div className={styles.line}>
                <div className={styles.mark}>
                  <PlaceholderBar width={88} />
                </div>
                <div className={styles.text}>
                  <div className={styles.title}>
                    <PlaceholderBar width="40%" />
                  </div>
                  <div className={styles.detail}>
                    <PlaceholderBar width="65%" />
                  </div>
                </div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </Placeholder>
  );
}
