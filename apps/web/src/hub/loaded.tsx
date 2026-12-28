import { Button, ListPlaceholder, Notice } from '@eng/ui';
import type { ReactNode } from 'react';

interface LoadedProps<Data> {
  query: {
    data: Data | undefined;
    error: Error | null;
    isFetching: boolean;
    refetch: () => unknown;
  };
  /** What is loading, for screen readers. */
  label: string;
  children: (data: Data) => ReactNode;
}

/** Shows data once there is some, and keeps showing it when reading it again fails. */
export function Loaded<Data>({ query, label, children }: LoadedProps<Data>) {
  if (query.data !== undefined) return children(query.data);
  if (!query.error) return <ListPlaceholder label={label} rows={3} />;
  return (
    <Notice
      kind="error"
      title={query.error.message}
      action={
        <Button pending={query.isFetching} onClick={() => query.refetch()}>
          Try again
        </Button>
      }
    />
  );
}
