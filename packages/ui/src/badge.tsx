import styles from './badge.module.css';

/** A word or count that answers a question, such as who wrote this. For a state, use `StatusMark`. */
export function Badge({ children }: { children: string }) {
  return <span className={styles.badge}>{children}</span>;
}
