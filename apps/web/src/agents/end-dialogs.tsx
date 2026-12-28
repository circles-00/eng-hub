import {
  type Agent,
  type AgentLoss,
  agentTools,
  readAgentLossRoute,
  removeAgentRoute,
  stopAgentRoute,
} from '@eng/contracts';
import { Button, ConfirmDialog, Dialog, ListPlaceholder, Notice } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Square, Trash2 } from 'lucide-react';
import { hubQuery, useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import styles from './agents.module.css';

interface EndDialogProps {
  workspaceId: string;
  agent: Agent;
  onClose: () => void;
}

interface StopAgentDialogProps extends EndDialogProps {
  onStopped: () => void;
}

export function StopAgentDialog(props: StopAgentDialogProps) {
  const { workspaceId, agent, onClose, onStopped } = props;
  const { outside, tool, title, device } = agent;
  const { name } = agentTools[tool];
  const stop = useHubMutation(stopAgentRoute, onStopped);
  return (
    <ConfirmDialog
      title="Stop this agent?"
      open
      onOpenChange={onClose}
      confirm={{ label: 'Stop agent', icon: Square, danger: true }}
      pending={stop.isPending}
      problem={stop.error?.message}
      onConfirm={() => stop.mutate({ params: { workspaceId, agentId: agent.id } })}
    >
      <p>
        "{title}" stops on {device}. What it is doing right now is lost. Its files and its
        conversation stay, and{' '}
        {outside
          ? `${name} can continue it there. The hub did not start it, so it leaves this list.`
          : 'you can continue it later.'}
      </p>
    </ConfirmDialog>
  );
}

interface RemoveAgentDialogProps extends EndDialogProps {
  onRemoved: () => void;
}

export function RemoveAgentDialog(props: RemoveAgentDialogProps) {
  const { workspaceId, agent, onClose, onRemoved } = props;
  const params = { workspaceId, agentId: agent.id };
  const loss = useQuery({
    ...hubQuery(readAgentLossRoute, { params }),
    gcTime: 0,
    retry: false,
    // What the user reads must not change while they read it. The hub compares before it removes.
    staleTime: 'static',
  });
  const remove = useHubMutation(removeAgentRoute, onRemoved);
  const isChanged = remove.error?.code === 'conflict';

  if (!loss.data) {
    return (
      <Dialog
        title="Remove this agent?"
        open
        onOpenChange={onClose}
        actions={
          <>
            <Button data-focus-first onClick={onClose}>
              Cancel
            </Button>
            {loss.error && (
              <>
                <Button pending={loss.isFetching} onClick={() => loss.refetch()}>
                  Look again
                </Button>
                <Button
                  variant="danger-filled"
                  icon={Trash2}
                  pending={remove.isPending}
                  onClick={() => remove.mutate({ params, body: { lossId: null } })}
                >
                  Take it off the list
                </Button>
              </>
            )}
          </>
        }
      >
        {loss.error ? (
          <>
            <Notice kind="warning" title={loss.error.message}>
              The hub can't see what would be lost.
            </Notice>
            <p>
              You can take the agent off the list if {agent.device} is gone for good. Nothing on it
              changes: if the agent still runs there, it goes on, and
              {agent.branch
                ? ` its folder and the branch ${agent.branch} stay.`
                : ' its files stay.'}
            </p>
            {remove.error && <Notice kind="error" title={remove.error.message} />}
          </>
        ) : (
          <ListPlaceholder label="Looking at what would be lost" rows={2} />
        )}
      </Dialog>
    );
  }

  const { id: lossId, worktree, running } = loss.data;
  return (
    <ConfirmDialog
      title="Remove this agent?"
      open
      onOpenChange={onClose}
      confirm={{
        label: worktree ? 'Remove agent and worktree' : 'Remove agent',
        icon: Trash2,
        danger: true,
      }}
      pending={remove.isPending}
      changed={isChanged ? remove.error?.message : undefined}
      problem={isChanged ? undefined : remove.error?.message}
      onConfirm={() => remove.mutate({ params, body: { lossId } })}
    >
      <p>
        {running && `It stops on ${agent.device}. `}"{agent.title}" leaves the list, and you can't
        continue it from here.
      </p>
      {worktree ? (
        <WorktreeLoss worktree={worktree} device={agent.device} />
      ) : (
        <p>No files are removed.</p>
      )}
      {isChanged && (
        <div className={layout.actions}>
          <Button
            pending={loss.isFetching}
            onClick={async () => {
              await loss.refetch();
              remove.reset();
            }}
          >
            Look again
          </Button>
        </div>
      )}
    </ConfirmDialog>
  );
}

interface WorktreeLossProps {
  worktree: NonNullable<AgentLoss['worktree']>;
  device: string;
}

function WorktreeLoss({ worktree, device }: WorktreeLossProps) {
  const { folder, branch, keepsBranch, uncommitted, ignored, commits, complete } = worktree;
  const isLosing = uncommitted.length + commits.length > 0;
  return (
    <>
      {keepsBranch ? (
        <p>
          This deletes the folder <code className={styles.long}>{folder}</code>, which the hub made
          for this agent. The branch <code className={styles.long}>{branch}</code> stays on {device}{' '}
          with all its commits, also those that are not pushed.
        </p>
      ) : (
        <p>
          This deletes the folder <code className={styles.long}>{folder}</code> and the branch{' '}
          <code className={styles.long}>{branch}</code>. The hub made both for this agent.
        </p>
      )}
      {isLosing ? (
        <Notice kind="warning" title="This work exists nowhere else and is lost for good" />
      ) : (
        !keepsBranch && <p>All its work is committed and also on another branch or pushed.</p>
      )}
      <Lost
        title={keepsBranch ? 'Commits that would be lost' : 'Commits that were not pushed'}
        items={commits.map(({ id, title }) => ({ id, text: `${id.slice(0, 7)} ${title}` }))}
        more={!complete}
      />
      <Lost
        title="Files with changes that were not committed"
        items={uncommitted.map((path) => ({ id: path, text: path }))}
      />
      <Lost
        title="Files that Git ignores"
        items={ignored.map((path) => ({ id: path, text: path }))}
      />
    </>
  );
}

interface LostProps {
  title: string;
  items: { id: string; text: string }[];
  /** There are more than these. */
  more?: boolean;
}

function Lost({ title, items, more = false }: LostProps) {
  if (items.length === 0) return null;
  return (
    <section className={styles.lost}>
      <h3>
        {title} ({items.length}
        {more && ' or more'})
      </h3>
      {/* biome-ignore lint/a11y/noNoninteractiveTabindex: it scrolls, so the keyboard has to reach it. */}
      <ul tabIndex={0} aria-label={title}>
        {items.map(({ id, text }) => (
          <li key={id}>
            <code>{text}</code>
          </li>
        ))}
      </ul>
    </section>
  );
}
