import { Choice, type ChoiceProps } from './choice';
import styles from './choice.module.css';

/** Turns something on or off at once. */
export function Switch(props: ChoiceProps) {
  return <Choice {...props} look="switch" glyph={<span className={styles.thumb} />} />;
}
