import {
  type AgentPrPolicy,
  type AgentSource,
  listProjectLibraryRoute,
  readBranchPlaceRoute,
} from '@eng/contracts';
import { Button, Notice, StatusMark, Link as TextLink } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { hubQuery } from '../hub/queries';
import { useWorkspace } from '../shell/workspace';
import styles from './agents.module.css';

type BranchSource = Extract<AgentSource, { kind: 'conflicts' | 'comments' }>;

const pushWords: Record<AgentPrPolicy, string> = {
  commit_only:
    'It commits there. It is told not to push, and the usual push commands are blocked where its tool allows that.',
  pr_on_approve: 'It commits there, and asks you before it pushes.',
  auto_pr: 'It commits there, and pushes to the branch without asking you.',
};

/** Where the branch of a change is on a machine. It is asked again for each dialog. */
export function useBranchPlace(source: BranchSource | undefined, machineId: string | undefined) {
  const { id: workspaceId } = useWorkspace();
  return useQuery({
    ...hubQuery(readBranchPlaceRoute, {
      params: { workspaceId, changeId: source?.changeId ?? '' },
      query: { machineId: machineId ?? '', for: source?.kind ?? 'conflicts' },
    }),
    enabled: source !== undefined && machineId !== undefined,
    gcTime: 0,
  });
}

interface BranchPlaceProps {
  place: ReturnType<typeof useBranchPlace>;
  device: string;
  prPolicy: AgentPrPolicy | null;
}

/** Which folder the agent will use, or why it can't start. */
export function BranchPlace({ place, device, prPolicy }: BranchPlaceProps) {
  if (place.error) {
    return (
      <Notice
        kind="warning"
        title="No agent can start on this branch now"
        action={
          <Button pending={place.isFetching} onClick={() => place.refetch()}>
            Look again
          </Button>
        }
      >
        <span className={styles.long}>{place.error.message}</span>
      </Notice>
    );
  }
  if (!place.data)
    return <StatusMark kind="progress">{`Looking for the branch on ${device}`}</StatusMark>;
  const { folder, branch, behind, ahead, agent } = place.data;
  if (agent) {
    return (
      <Notice kind="info" title={`An agent works on this branch already: ${agent.title}`}>
        It gets the comments, as two agents in one folder would undo each other’s work.
      </Notice>
    );
  }
  const newer = behind === 1 ? 'the newest commit' : `the ${behind} newest commits`;
  return (
    <p className={styles.long}>
      {folder ? (
        <>
          It works in <code>{folder}</code>, which has the branch <code>{branch}</code>.
        </>
      ) : (
        <>
          It works in a new worktree on the branch <code>{branch}</code>. Your checkout stays as it
          is.
        </>
      )}
      {behind > 0 && ` The branch gets ${newer} from the remote first.`}
      {ahead > 0 &&
        ` It has ${ahead === 1 ? '1 commit that is' : `${ahead} commits that are`} not pushed yet, which stay.`}
      {prPolicy && (
        <>
          {' '}
          {pushWords[prPolicy]}
          {ahead > 0 && prPolicy !== 'commit_only' && ' That also pushes what is there already.'}
        </>
      )}
    </p>
  );
}

/** Which rules it gets, and the way to them. */
export function ConflictRules({ projectId }: { projectId: string }) {
  const { id: workspaceId } = useWorkspace();
  const params = { workspaceId, projectId };
  const library = useQuery(hubQuery(listProjectLibraryRoute, { params }));
  if (!library.data) return null;
  const { changes, inherited, defaults } = library.data;
  if (defaults.some(({ name }) => name === 'conflicts')) {
    return (
      <p>
        It follows the{' '}
        <TextLink>
          <Link to="/w/$workspaceId/library" params={params} search={{ rule: 'conflicts' }}>
            default conflict rules
          </Link>
        </TextLink>
        , which you can change.
      </p>
    );
  }
  const isIt = ({ kind, name }: { kind: string; name: string }) =>
    kind === 'rule' && name === 'conflicts';
  const own = changes.find(isIt);
  const above = inherited.find(isIt);
  return (
    <p>
      It follows{' '}
      <TextLink>
        <Link
          to={
            own
              ? '/w/$workspaceId/projects/$projectId/library/$itemId'
              : above?.shared
                ? '/w/$workspaceId/shared-library/$itemId'
                : '/w/$workspaceId/library/$itemId'
          }
          params={{ ...params, itemId: (own ?? above)?.id ?? '' }}
        >
          your own conflict rules
        </Link>
      </TextLink>
      {own && ' for this project'}.
    </p>
  );
}
