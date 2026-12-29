import {
  type Agent,
  continueAgentRoute,
  muteAgentNotificationsRoute,
  readNotificationSettingsRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  Notice,
  PageHeader,
  Panel,
  SidePanel,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  Bell,
  BellOff,
  Ellipsis,
  FileDiff,
  MessagesSquare,
  PanelRight,
  Play,
  Square,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { ticketLink } from '../day/ticket-link';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { setting, size } from '../shared/browser-memory';
import { useMedia } from '../shared/use-media';
import { useSetting } from '../shared/use-setting';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { AgentChanges } from './agent-changes';
import styles from './agent-page.module.css';
import { AgentQuestion } from './agent-question';
import { AgentTerminal } from './agent-terminal';
import { AgentStateMark, placeOf } from './agent-words';
import { Composer } from './composer';
import { ConversationView } from './conversation-view';
import { RemoveAgentDialog, StopAgentDialog } from './end-dialogs';
import { KeyBar } from './key-bar';
import { useTerminalLink } from './terminal-link';
import { useAgents } from './use-agents';
import { useConversation } from './use-conversation';
import { useRoomAboveKeyboard } from './use-room-above-keyboard';
import { useSending } from './use-sending';

const from = '/w/$workspaceId/data/agents/$agentId';
const changesShown = setting('agent.changes', ['yes', 'no'], 'yes');
const changesWidth = size('agent.changes-width', 560);

const backToAgents = (workspaceId: string) => ({
  label: 'Back to agents',
  link: <Link to="/w/$workspaceId/agents" params={{ workspaceId }} />,
});

export function AgentPage() {
  const { agentId } = useParams({ from });
  const { id: workspaceId } = useWorkspace();
  const query = useAgents(workspaceId);
  const agent = query.data?.agents.find(({ id }) => id === agentId);
  if (agent) return <OpenAgent key={agent.id} agent={agent} />;
  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <PageHeader title="Agent" back={backToAgents(workspaceId)} />
      </div>
      <Panel flush>
        <Loaded query={query} label="Loading the agent">
          {() => (
            <EmptyState title="No such agent">
              It ended or was removed, or it belongs to another workspace.
            </EmptyState>
          )}
        </Loaded>
      </Panel>
    </div>
  );
}

function OpenAgent({ agent }: { agent: Agent }) {
  const { id: workspaceId, archived } = useWorkspacePage(agent.title);
  const { show } = useSearch({ from });
  const navigate = useNavigate();
  const isWide = useMedia('(min-width: 1024px)');
  const isTouch = useMedia('(pointer: coarse)');
  const room = useRoomAboveKeyboard();
  const [shown, setShown] = useSetting(changesShown);
  const [width, setWidth] = useSetting(changesWidth);
  const [view, setView] = useState<'conversation' | 'terminal'>('conversation');
  const [dialog, setDialog] = useState<'stop' | 'remove'>();
  const changesBox = useRef<HTMLDivElement>(null);
  const closeDialog = () => setDialog(undefined);
  const params = { workspaceId, agentId: agent.id };
  const resume = useHubMutation(continueAgentRoute);
  const notificationSettings = useQuery(
    hubQuery(readNotificationSettingsRoute, { params: { workspaceId } }),
  );
  const isMuted = notificationSettings.data?.settings.mutedAgentIds.includes(agent.id) ?? false;
  const toggleMute = useHubMutation(muteAgentNotificationsRoute);

  const { state, folder, problem, device, branch, outside, doing } = agent;
  const isStopped = state === 'stopped';
  const isRunning = !isStopped && state !== 'starting';
  const isTerminal = view === 'terminal' && isRunning;
  const { link, isLive } = useTerminalLink(workspaceId, agent.id, isTerminal);
  const conversation = useConversation(workspaceId, agent.id);
  const [sending, setSending] = useSending(conversation.items);
  const showTerminal = () => setView('terminal');
  const terminalButton = (
    <Button icon={SquareTerminal} onClick={showTerminal}>
      Show terminal
    </Button>
  );
  const canEdit = !archived;
  const showsChanges = shown === 'yes' || show === 'changes';
  const isChangesPage = !isWide && show === 'changes';
  const changes =
    folder !== null ? (
      <AgentChanges workspaceId={workspaceId} agent={agent} canEdit={canEdit} />
    ) : (
      <div className={styles.instead}>
        <EmptyState title="Starting">{agent.doing ?? 'Preparing its folder.'}</EmptyState>
      </div>
    );

  const leave = () => void navigate({ to: '/w/$workspaceId/agents', params: { workspaceId } });

  function setChangesPanel(wanted: 'yes' | 'no') {
    setShown(wanted);
    if (wanted === 'no' && show === 'changes') {
      void navigate({ to: '/w/$workspaceId/agents/$agentId', params, search: {}, replace: true });
    }
  }

  useEffect(() => {
    if (show === 'changes' && isWide) {
      changesBox.current?.focus({ preventScroll: true });
    }
  }, [show, isWide]);

  if (isChangesPage) {
    return (
      <div className={styles.page} data-keyboard={room && true} style={room}>
        <div className={styles.top}>
          <PageHeader
            title="Changes"
            detail={agent.title}
            back={{
              label: 'Back to the agent',
              link: <Link to="/w/$workspaceId/agents/$agentId" params={params} />,
            }}
          />
        </div>
        {changes}
      </div>
    );
  }

  return (
    <div className={styles.page} data-keyboard={room && true} style={room}>
      <div className={styles.top}>
        <PageHeader
          title={agent.title}
          detail={
            <span className={styles.facts}>
              <AgentStateMark state={state} />
              <span>{placeOf(agent)}</span>
              {outside && <span>Started elsewhere</span>}
              {branch && <code>{branch}</code>}
              <SourceLink workspaceId={workspaceId} agent={agent} />
            </span>
          }
          back={backToAgents(workspaceId)}
        >
          {isRunning && (
            <Button
              icon={isTerminal ? MessagesSquare : SquareTerminal}
              onClick={() => setView(isTerminal ? 'conversation' : 'terminal')}
            >
              {isTerminal ? 'Conversation' : 'Terminal'}
            </Button>
          )}
          {folder !== null &&
            (isWide ? (
              <IconButton
                label="Changes"
                icon={PanelRight}
                aria-pressed={showsChanges}
                onClick={() => setChangesPanel(showsChanges ? 'no' : 'yes')}
              />
            ) : (
              <ButtonLink
                icon={FileDiff}
                link={
                  <Link
                    to="/w/$workspaceId/agents/$agentId"
                    params={params}
                    search={{ show: 'changes' }}
                  />
                }
              >
                Changes
              </ButtonLink>
            ))}
          {canEdit && (
            <Menu
              trigger={<IconButton label={outside ? 'Stop' : 'Agent actions'} icon={Ellipsis} />}
            >
              {!outside && (
                <MenuItem
                  icon={isMuted ? Bell : BellOff}
                  onSelect={() => toggleMute.mutate({ params, body: { muted: !isMuted } })}
                >
                  {isMuted ? 'Unmute notifications' : 'Mute notifications'}
                </MenuItem>
              )}
              {!isStopped && (
                <MenuItem icon={Square} danger onSelect={() => setDialog('stop')}>
                  Stop agent
                </MenuItem>
              )}
              {!outside && (
                <MenuItem icon={Trash2} danger onSelect={() => setDialog('remove')}>
                  Remove agent
                </MenuItem>
              )}
            </Menu>
          )}
        </PageHeader>
        {problem && !isStopped && <Notice kind="warning" title={problem} />}
      </div>
      <div className={styles.panes}>
        <div className={styles.main}>
          {isTerminal ? (
            <AgentTerminal
              link={link}
              isLive={isLive}
              canType={canEdit && !isTouch}
              device={device}
            />
          ) : state === 'starting' && !conversation.items?.length ? (
            <div className={styles.instead}>
              <EmptyState title="Starting">{doing}</EmptyState>
            </div>
          ) : (
            <ConversationView
              agent={agent}
              conversation={conversation}
              sending={sending}
              onShowTerminal={showTerminal}
            />
          )}
          {isStopped && (
            <div className={styles.controls}>
              {(problem || resume.error) && (
                <Notice kind="error" title={resume.error?.message ?? problem ?? ''} />
              )}
              <div className={styles.stopped}>
                <p>
                  It stopped. Its files and conversation are still on {device}, and it can go on
                  where it was.
                </p>
                {canEdit && (
                  <Button
                    variant="main"
                    icon={Play}
                    pending={resume.isPending}
                    onClick={() => resume.mutate({ params })}
                  >
                    Continue agent
                  </Button>
                )}
              </div>
            </div>
          )}
          {isRunning && canEdit && (
            <div className={styles.controls}>
              {state === 'offline' && (
                <Notice kind="info" title={`${device} does not answer`}>
                  The agent goes on by itself once the machine is awake, and shows here again.
                </Notice>
              )}
              {state === 'unclear' && (
                <Notice
                  kind="warning"
                  title={doing ?? 'It shows something the hub does not know'}
                  action={!isTerminal && terminalButton}
                >
                  Its terminal shows what it waits for.
                </Notice>
              )}
              {state === 'needs_you' && (
                <AgentQuestion
                  workspaceId={workspaceId}
                  agent={agent}
                  otherwise={
                    <Notice
                      kind="warning"
                      title="It asks something that only its terminal can show"
                      action={!isTerminal && terminalButton}
                    />
                  }
                />
              )}
              {isTerminal && <KeyBar link={link} disabled={!isLive} />}
              <Composer
                workspaceId={workspaceId}
                agent={agent}
                onSent={setSending}
                onShowTerminal={showTerminal}
              />
            </div>
          )}
        </div>
        {isWide && showsChanges && (folder !== null || show === 'changes') && (
          <SidePanel
            title="Changes"
            side="right"
            width={width}
            onWidthChange={setWidth}
            action={
              <IconButton label="Hide changes" icon={X} onClick={() => setChangesPanel('no')} />
            }
          >
            <div ref={changesBox} tabIndex={-1} className={styles.changesFocus}>
              {changes}
            </div>
          </SidePanel>
        )}
      </div>
      {dialog === 'stop' && (
        <StopAgentDialog
          workspaceId={workspaceId}
          agent={agent}
          onClose={closeDialog}
          onStopped={outside ? leave : closeDialog}
        />
      )}
      {dialog === 'remove' && (
        <RemoveAgentDialog
          workspaceId={workspaceId}
          agent={agent}
          onClose={closeDialog}
          onRemoved={leave}
        />
      )}
    </div>
  );
}

/** What it was started for, unless that is only a project. */
function SourceLink({ workspaceId, agent }: { workspaceId: string; agent: Agent }) {
  const { source } = agent;
  if (source?.kind === 'ticket') {
    const { ticketKey, connectionId } = source;
    return <Link {...ticketLink(workspaceId, ticketKey, connectionId)}>{ticketKey}</Link>;
  }
  if (source?.kind === 'findings' || source?.kind === 'conflicts') {
    return (
      <Link
        to="/w/$workspaceId/reviews/$changeId"
        params={{ workspaceId, changeId: source.changeId }}
      >
        {source.kind === 'findings' ? 'Its review' : 'Its change'}
      </Link>
    );
  }
  return null;
}
