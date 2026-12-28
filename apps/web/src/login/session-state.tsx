import { loginStatusRoute, type RouteResponse } from '@eng/contracts';
import { useQuery } from '@tanstack/react-query';
import { Navigate } from '@tanstack/react-router';
import type { ReactNode } from 'react';
import { Loaded } from '../hub/loaded';
import { hubQuery } from '../hub/queries';

type Status = RouteResponse<typeof loginStatusRoute>;

interface SessionStateProps {
  expected: Status['state'];
  /** Where a signed-in user goes from a page for others. */
  back?: string | undefined;
  children: (status: Status) => ReactNode;
}

/** Shows its content in the expected state, and otherwise goes to the page for the actual one. */
export function SessionState({ expected, back = '/', children }: SessionStateProps) {
  const query = useQuery(hubQuery(loginStatusRoute, {}));
  return (
    <Loaded query={query} label="Connecting to the hub">
      {(status) => {
        if (status.state === expected) return children(status);
        const pages = { needs_setup: '/setup', signed_out: '/login', signed_in: back };
        return <Navigate to={pages[status.state]} replace />;
      }}
    </Loaded>
  );
}
