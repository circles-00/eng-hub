import {
  type FoundTool,
  findReviewToolsRoute,
  type Machine,
  reviewToolNames,
} from '@eng/contracts';
import { Button, EmptyState, List, ListRow, Notice, Panel, StatusMark } from '@eng/ui';
import { RefreshCw } from 'lucide-react';
import { FixWithAgentButton } from '../agents/fix-with-agent-button';
import { useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import { useWorkspace } from '../shell/workspace';
import styles from './machines.module.css';

/** Which coding tools are installed on this machine and whether each can run AI reviews. */
export function ReviewToolsPanel({ machine }: { machine: Machine }) {
  const { id, device, tools } = machine;
  const { id: workspaceId, archived } = useWorkspace();
  const find = useHubMutation(findReviewToolsRoute);

  return (
    <Panel
      title="Coding tools"
      flush
      action={
        !archived && (
          <Button
            icon={RefreshCw}
            pending={find.isPending}
            onClick={() => find.mutate({ params: { workspaceId, machineId: id } })}
          >
            {tools ? 'Check tools again' : 'Check tools'}
          </Button>
        )
      }
    >
      {find.error && <Notice kind="error" title={find.error.message} />}
      {tools ? (
        tools.found.length === 0 ? (
          <EmptyState title="No coding tools found">
            Install Claude Code, Codex or Antigravity on {device}, then check again.
          </EmptyState>
        ) : (
          <List label="Coding tools for AI reviews">
            {tools.found.map((item) => (
              <ListRow
                key={item.tool}
                title={reviewToolNames[item.tool]}
                mark={<ToolMark tool={item} />}
                detail={describeTool(item)}
                meta={item.path}
              >
                {item.problem && (
                  <div className={styles.fix}>
                    <p>{item.problem}</p>
                    {!item.problem.includes("can't yet keep") && (
                      <div>
                        <FixWithAgentButton
                          machine={machine}
                          toolName={reviewToolNames[item.tool]}
                          problem={item.problem}
                        />
                      </div>
                    )}
                  </div>
                )}
                {!item.path && !item.problem && (
                  <div className={styles.fix}>
                    <div>
                      <FixWithAgentButton
                        machine={machine}
                        toolName={reviewToolNames[item.tool]}
                        problem={`${reviewToolNames[item.tool]} was not detected on ${device}. Check whether it is installed in a shell-specific PATH or install it.`}
                        label="Check or install with an agent"
                      />
                    </div>
                  </div>
                )}
              </ListRow>
            ))}
          </List>
        )
      ) : (
        <EmptyState title={find.isPending ? 'Checking coding tools' : 'Not checked yet'}>
          Look which coding tools are installed on {device}, their versions, and whether they can
          run AI reviews.
        </EmptyState>
      )}
      {tools && <p className={styles.checked}>Checked {formatAgo(tools.at)}</p>}
    </Panel>
  );
}

function ToolMark({ tool }: { tool: FoundTool }) {
  if (!tool.path) return <StatusMark kind="off">Not installed</StatusMark>;
  if (tool.signedIn === false) return <StatusMark kind="attention">Not signed in</StatusMark>;
  if (!tool.canReview && tool.signedIn === true && tool.problem?.includes('keyring')) {
    return <StatusMark kind="note">Agents ready · Keyring sign-in</StatusMark>;
  }
  if (!tool.canReview) return <StatusMark kind="attention">Can&apos;t review</StatusMark>;
  return <StatusMark kind="success">Ready</StatusMark>;
}

function describeTool(tool: FoundTool): string | undefined {
  if (!tool.path) return undefined;
  const parts: string[] = [];
  parts.push(tool.version ? `Version ${tool.version}` : 'Version unknown');
  if (tool.signedIn === true) parts.push('Signed in');
  else if (tool.signedIn === false) parts.push('Not signed in');
  else parts.push('Sign-in unknown');
  return parts.join(' · ');
}
