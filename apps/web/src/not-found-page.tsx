import { Link } from '@eng/ui';
import { Link as RouterLink } from '@tanstack/react-router';
import styles from './page.module.css';

export function NotFoundPage() {
  return (
    <main className={styles.page}>
      <h1>Page not found</h1>
      <p>Nothing exists at this address.</p>
      <Link standalone>
        <RouterLink to="/">Go to the start page</RouterLink>
      </Link>
    </main>
  );
}
