import type { Agent } from '@eng/contracts';
import { ButtonLink, StatusMark } from '@eng/ui';
import { Link, useLocation } from '@tanstack/react-router';
import { Bot, FileDiff } from 'lucide-react';
import type { ReactNode } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { useWorkspace } from '../shell/workspace';
import styles from './fix-section.module.css';

interface FixSectionProps {
  title: string;
  agent: Agent;
  children: ReactNode;
}

/** An agent that works in the branch of the change: its state, and the ways to it. */
export function FixSection({ title, agent, children }: FixSectionProps) {
  const { id: workspaceId } = useWorkspace();
  const returnTo = useLocation({ select: ({ href }) => href });
  const params = { workspaceId, agentId: agent.id };
  return (
    <section className={styles.section} aria-label={title}>
      <div className={styles.header}>
        <span className={styles.heading}>{title}</span>
        <AgentStateMark state={agent.state} />
        <div className={styles.controls}>
          {agent.folder !== null && (
            <ButtonLink
              icon={FileDiff}
              link={
                <Link
                  to="/w/$workspaceId/agents/$agentId"
                  params={params}
                  search={{ show: 'changes', from: returnTo }}
                />
              }
            >
              Local changes
            </ButtonLink>
          )}
          <ButtonLink
            icon={Bot}
            link={
              <Link
                to="/w/$workspaceId/agents/$agentId"
                params={params}
                search={{ from: returnTo }}
              />
            }
          >
            Open its agent
          </ButtonLink>
        </div>
      </div>
      {children}
    </section>
  );
}

/** What Git says about the folder that the user should know, whatever the agent was for. */
export function FolderFacts({
  uncommitted,
  isElsewhere,
}: {
  uncommitted: number;
  isElsewhere: boolean;
}) {
  return (
    <>
      {uncommitted > 0 && (
        <li>
          <StatusMark kind="attention">
            {uncommitted === 1
              ? '1 file with changes in no commit'
              : `${uncommitted} files with changes in no commit`}
          </StatusMark>
        </li>
      )}
      {isElsewhere && (
        <li>
          <StatusMark kind="attention">The folder is not on the branch any more</StatusMark>
        </li>
      )}
    </>
  );
}
