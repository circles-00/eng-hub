import { Button, Notice } from '@eng/ui';
import { RefreshCw } from 'lucide-react';

interface JiraFailureProps {
  failure: { host: string; error: Error; isFetching: boolean; refetch: () => unknown };
}

export function JiraFailure({ failure: { host, error, isFetching, refetch } }: JiraFailureProps) {
  return (
    <Notice
      kind="error"
      title={`Can’t read tickets from ${host}`}
      action={
        <Button icon={RefreshCw} pending={isFetching} onClick={() => refetch()}>
          Retry
        </Button>
      }
    >
      {error.message}
    </Notice>
  );
}
