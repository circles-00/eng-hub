import { useState } from 'react';
import styles from './check-now-button.module.css';

export function CheckNowButton({ check }: { check: () => Promise<unknown> }) {
  const [checking, setChecking] = useState(false);

  async function checkNow() {
    if (checking) return;
    setChecking(true);
    try {
      await check();
    } finally {
      setChecking(false);
    }
  }

  // Not `disabled`, which would drop keyboard focus while checking.
  return (
    <button type="button" className={styles.button} aria-disabled={checking} onClick={checkNow}>
      {checking ? 'Checking' : 'Check now'}
    </button>
  );
}
