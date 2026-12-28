import { Link } from '@tanstack/react-router';
import styles from './page.module.css';

export function NotFoundPage() {
  return (
    <main className={styles.page}>
      <h1>Page not found</h1>
      <p>Nothing exists at this address.</p>
      <Link to="/" className={styles.link}>
        Go to the start page
      </Link>
    </main>
  );
}
