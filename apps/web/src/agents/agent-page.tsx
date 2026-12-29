import {
  type Agent,
  continueAgentRoute,
  muteAgentNotificationsRoute,
  readNotificationSettingsRoute,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  Command,
  Dialog,
  EmptyState,
  IconButton,
  Menu,
  MenuItem,
  MenuLink,
  Notice,
  PageHeader,
  Panel,
  PlaceholderBar,
  SidePanel,
  StatusMark,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import {
  Bell,
  BellOff,
  Ellipsis,
  FileDiff,
  Info,
  Maximize2,
  MessagesSquare,
  Minimize2,
  PanelRight,
  Play,
  Square,
  SquareTerminal,
  Trash2,
  X,
} from 'lucide-react';
import { type DragEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { ticketLink } from '../day/ticket-link';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { setting, size } from '../shared/browser-memory';
import { useMedia } from '../shared/use-media';
import { useSetting } from '../shared/use-setting';
import { useWorkspace, useWorkspacePage } from '../shell/workspace';
import { TerminalBoard, TerminalControls } from '../terminals/terminal-board';
import { useBoard } from '../terminals/use-board';
import { AgentChanges } from './agent-changes';
import styles from './agent-page.module.css';
import { AgentQuestion } from './agent-question';
import { AgentStateMark, placeOf } from './agent-words';
import { PicturesOf } from './attached-picture';
import { Composer, ComposerPlaceholder } from './composer';
import { ConversationPlaceholder, ConversationView } from './conversation-view';
import { RemoveAgentDialog, StopAgentDialog } from './end-dialogs';
import { SessionDetails } from './session-details';
import { UnsentPrompts } from './unsent-prompts';
import { useAgents } from './use-agents';
import { useConversation } from './use-conversation';
import { usePhone } from './use-phone';
import { useQuestion } from './use-question';
import { useRoomAboveKeyboard } from './use-room-above-keyboard';
import { useSending } from './use-sending';
import { UserQuestionBox, useUserQuestions } from './user-questions';

const from = '/w/$workspaceId/data/agents/$agentId';
const changesShown = setting('agent.changes', ['yes', 'no'], 'yes');
const changesWidth = size('agent.changes-width', 560);

const backTo = (workspaceId: string, returnTo?: string) =>
  returnTo && returnTo !== `/w/${workspaceId}/agents`
    ? { label: 'Back', link: <Link to={returnTo} /> }
    : {
        label: 'Back to agents',
        link: <Link to="/w/$workspaceId/agents" params={{ workspaceId }} />,
      };

export function AgentPage() {
  const { agentId } = useParams({ from });
  const { from: returnTo } = useSearch({ from });
  const { id: workspaceId } = useWorkspace();
  const query = useAgents(workspaceId);
  const agent = query.data?.agents.find(({ id }) => id === agentId);
  if (agent) return <OpenAgent key={agent.id} agent={agent} />;
  if (query.isPending) return <LoadingAgent returnTo={returnTo} />;
  const unsent = query.data?.unsent.filter((prompt) => prompt.agentId === agentId) ?? [];
  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <PageHeader title="Agent" back={backTo(workspaceId, returnTo)} />
        <UnsentPrompts workspaceId={workspaceId} prompts={unsent} />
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

/** The page of an agent before anything is known of it, with every part in its place. */
function LoadingAgent({ returnTo }: { returnTo?: string }) {
  const { id: workspaceId } = useWorkspace();
  const isWide = useMedia('(min-width: 1024px)');
  const isPhone = usePhone();
  const [shown] = useSetting(changesShown);
  const [width, setWidth] = useSetting(changesWidth);
  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <PageHeader
          title="Agent"
          detail={!isPhone && <PlaceholderBar width={240} />}
          back={backTo(workspaceId, returnTo)}
        />
      </div>
      <div className={styles.panes}>
        <div className={styles.main}>
          <div className={styles.loading}>
            <ConversationPlaceholder />
          </div>
          <div className={styles.controls}>
            <ComposerPlaceholder />
          </div>
        </div>
        {isWide && shown === 'yes' && (
          <SidePanel title="Changes" side="right" width={width} onWidthChange={setWidth}>
            {null}
          </SidePanel>
        )}
      </div>
    </div>
  );
}

function OpenAgent({ agent }: { agent: Agent }) {
  const { id: workspaceId, archived } = useWorkspacePage(agent.title);
  const { show, from: returnTo } = useSearch({ from });
  const navigate = useNavigate();
  const isWide = useMedia('(min-width: 1024px)');
  const isTouch = useMedia('(pointer: coarse)');
  const isPhone = usePhone();
  const room = useRoomAboveKeyboard();
  const [shown, setShown] = useSetting(changesShown);
  const [width, setWidth] = useSetting(changesWidth);
  const [view, setView] = useState<'conversation' | 'terminal'>('conversation');
  const [changesFull, setChangesFull] = useState(false);
  const [isDragging, setDragging] = useState(false);
  const [droppedFiles, setDroppedFiles] = useState<readonly File[]>();
  const dragDepth = useRef(0);
  const [dialog, setDialog] = useState<'stop' | 'remove' | 'about'>();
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
  const board = useBoard({
    ...{ workspaceId, agent, device, isTouch },
    machineId: agent.machineId,
    canType: !archived,
    isOn: isTerminal,
  });
  const conversation = useConversation(workspaceId, agent.id);
  const [sending, setSending] = useSending(conversation.items);
  const asked = useQuestion(workspaceId, agent);
  /** Asked through the hub's tools. The next one shows after it. */
  const toUser = useUserQuestions(workspaceId).data?.questions.find(
    ({ agentId }) => agentId === agent.id,
  );
  const showsQuestion =
    state === 'needs_you' || state === 'unclear' || (Boolean(asked.question) && !isTerminal);
  const showTerminal = () => setView('terminal');
  // What is typed below must not go to an agent that the user does not see. With touch, that box
  // is the one way to type, so there it is for the terminal in front.
  const isAgentInFront = isTouch
    ? board.current?.id === agent.id
    : (board.shown?.tab.columns.flat().includes(agent.id) ?? false);
  const otherView = isTerminal
    ? { name: 'Conversation', icon: MessagesSquare, show: () => setView('conversation') }
    : { name: 'Terminal', icon: SquareTerminal, show: showTerminal };
  const changesLink = (
    <Link
      to="/w/$workspaceId/agents/$agentId"
      params={params}
      search={{ show: 'changes', from: returnTo }}
    />
  );
  const describe = (link: ReactNode) => (
    <span className={styles.facts}>
      <AgentStateMark state={state} />
      <span>{placeOf(agent)}</span>
      {outside && <span>Started elsewhere</span>}
      {branch && <code>{branch}</code>}
      {link}
    </span>
  );
  const source = <SourceLink workspaceId={workspaceId} agent={agent} />;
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

  const leave = () =>
    void (returnTo
      ? navigate({ to: returnTo })
      : navigate({ to: '/w/$workspaceId/agents', params: { workspaceId } }));

  function setChangesPanel(wanted: 'yes' | 'no') {
    setShown(wanted);
    if (wanted === 'no' && show === 'changes') {
      void navigate({
        to: '/w/$workspaceId/agents/$agentId',
        params,
        search: { from: returnTo },
        replace: true,
      });
    }
  }

  useEffect(() => {
    if (show === 'changes' && isWide) {
      changesBox.current?.focus({ preventScroll: true });
    }
  }, [show, isWide]);

  useEffect(() => {
    if (!changesFull) return;
    function onKey(event: KeyboardEvent) {
      if (event.key !== 'Escape') return;
      const target = event.target as HTMLElement | null;
      if (target?.closest('input, textarea, select, [contenteditable], [role="dialog"]')) return;
      setChangesFull(false);
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [changesFull]);

  if (isWide && changesFull) {
    return (
      <div className={styles.page}>
        <div className={styles.top}>
          <PageHeader
            title="Changes"
            detail={agent.title}
            back={{
              label: 'Exit full screen',
              link: <button type="button" onClick={() => setChangesFull(false)} />,
            }}
          >
            <Button icon={Minimize2} onClick={() => setChangesFull(false)}>
              Exit full screen
            </Button>
          </PageHeader>
        </div>
        <div ref={changesBox} tabIndex={-1} className={styles.changesFull}>
          {changes}
        </div>
      </div>
    );
  }

  if (isChangesPage) {
    return (
      <div className={styles.page} data-keyboard={room && true} style={room}>
        <div className={styles.top}>
          <PageHeader
            title="Changes"
            detail={agent.title}
            back={{
              label: 'Back to the agent',
              link: (
                <Link
                  to="/w/$workspaceId/agents/$agentId"
                  params={params}
                  search={{ from: returnTo }}
                />
              ),
            }}
          />
        </div>
        {changes}
      </div>
    );
  }

  const hasDraggedFiles = (event: DragEvent) =>
    Array.from(event.dataTransfer.types).includes('Files');

  function onDragEnter(event: DragEvent) {
    if (!isRunning || !canEdit || !hasDraggedFiles(event)) return;
    event.preventDefault();
    dragDepth.current += 1;
    setDragging(true);
  }

  function onDragOver(event: DragEvent) {
    if (!isRunning || !canEdit || !hasDraggedFiles(event)) return;
    event.preventDefault();
    event.dataTransfer.dropEffect = 'copy';
  }

  function onDragLeave(event: DragEvent) {
    if (!hasDraggedFiles(event)) return;
    dragDepth.current = Math.max(0, dragDepth.current - 1);
    if (dragDepth.current === 0) setDragging(false);
  }

  function onDrop(event: DragEvent) {
    dragDepth.current = 0;
    setDragging(false);
    if (!isRunning || !canEdit || event.dataTransfer.files.length === 0) return;
    event.preventDefault();
    setDroppedFiles(Array.from(event.dataTransfer.files));
  }

  return (
    <div className={styles.page} data-keyboard={room && true} style={room}>
      <div className={styles.top}>
        <PageHeader
          title={agent.title}
          detail={!isPhone && describe(agent.source?.kind !== 'conflicts' && source)}
          back={backTo(workspaceId, returnTo)}
        >
          {isPhone && <AgentStateMark state={state} />}
          {!isPhone && isRunning && (
            <Button icon={otherView.icon} onClick={otherView.show}>
              {otherView.name}
            </Button>
          )}
          {!isPhone &&
            folder !== null &&
            (isWide ? (
              <IconButton
                label="Changes"
                icon={PanelRight}
                aria-pressed={showsChanges}
                onClick={() => setChangesPanel(showsChanges ? 'no' : 'yes')}
              />
            ) : (
              <ButtonLink icon={FileDiff} link={changesLink}>
                Changes
              </ButtonLink>
            ))}
          <Menu trigger={<IconButton label="More" icon={Ellipsis} />}>
            {isPhone && isRunning && (
              <MenuItem icon={otherView.icon} onSelect={otherView.show}>
                {otherView.name}
              </MenuItem>
            )}
            {isPhone && folder !== null && (
              <MenuLink icon={FileDiff} link={changesLink}>
                Changes
              </MenuLink>
            )}
            <MenuItem icon={Info} onSelect={() => setDialog('about')}>
              About this agent
            </MenuItem>
            {canEdit && !outside && (
              <MenuItem
                icon={isMuted ? Bell : BellOff}
                onSelect={() => toggleMute.mutate({ params, body: { muted: !isMuted } })}
              >
                {isMuted ? 'Unmute notifications' : 'Mute notifications'}
              </MenuItem>
            )}
            {canEdit && !isStopped && (
              <MenuItem icon={Square} danger onSelect={() => setDialog('stop')}>
                Stop agent
              </MenuItem>
            )}
            {canEdit && !outside && (
              <MenuItem icon={Trash2} danger onSelect={() => setDialog('remove')}>
                Remove agent
              </MenuItem>
            )}
          </Menu>
        </PageHeader>
        {problem && !isStopped && <Notice kind="warning" title={problem} />}
      </div>
      <PicturesOf value={{ workspaceId, agent }}>
        <div className={styles.panes}>
          {/* biome-ignore lint/a11y/noStaticElementInteractions: chat drop target for dragging files onto the conversation */}
          <div
            className={styles.main}
            data-dropping={isDragging || undefined}
            onDragEnter={onDragEnter}
            onDragOver={onDragOver}
            onDragLeave={onDragLeave}
            onDrop={onDrop}
          >
            {isDragging && (
              <div className={styles.dropHint} aria-hidden="true">
                Drop files to attach
              </div>
            )}
            {isTerminal ? (
              <TerminalBoard board={board} isPhone={isPhone} />
            ) : state === 'starting' && !conversation.items?.length ? (
              <div className={styles.instead}>
                <EmptyState title="Starting">{doing}</EmptyState>
              </div>
            ) : (
              <>
                <SessionDetails
                  workspaceId={workspaceId}
                  agent={agent}
                  details={conversation.details}
                  canEdit={canEdit}
                />
                <ConversationView
                  agent={agent}
                  conversation={conversation}
                  sending={sending}
                  onShowTerminal={showTerminal}
                />
              </>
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
                {showsQuestion && (
                  <div className={styles.asks}>
                    <AgentQuestion
                      workspaceId={workspaceId}
                      agent={agent}
                      asked={asked}
                      otherwise={
                        <Notice
                          kind="warning"
                          title={
                            state === 'unclear'
                              ? (doing ?? 'It shows something the hub does not know')
                              : 'It asks something that only its terminal can show'
                          }
                          action={!isTerminal && terminalButton}
                        />
                      }
                    />
                  </div>
                )}
                {toUser && (
                  <div className={`${styles.asks} ${styles.toUser}`}>
                    <p>
                      <StatusMark kind="attention">The agent asks you</StatusMark>
                    </p>
                    <UserQuestionBox
                      key={toUser.id}
                      workspaceId={workspaceId}
                      question={toUser}
                      canAnswer
                    />
                  </div>
                )}
                {isTerminal && <TerminalControls board={board} isPhone={isPhone} />}
                {/* It stays although it is hidden, as it may still be sending. */}
                <div
                  hidden={
                    (isPhone && (Boolean(toUser) || (showsQuestion && Boolean(asked.question)))) ||
                    (isTerminal && !isAgentInFront)
                  }
                >
                  <Composer
                    workspaceId={workspaceId}
                    agent={agent}
                    onCommand={asked.look}
                    onSent={setSending}
                    droppedFiles={droppedFiles}
                    onDroppedHandled={() => setDroppedFiles(undefined)}
                  />
                </div>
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
                <span className={styles.panelActions}>
                  <IconButton
                    label="Full screen changes"
                    icon={Maximize2}
                    onClick={() => setChangesFull(true)}
                  />
                  <IconButton label="Hide changes" icon={X} onClick={() => setChangesPanel('no')} />
                </span>
              }
            >
              <div ref={changesBox} tabIndex={-1} className={styles.changesFocus}>
                {changes}
              </div>
            </SidePanel>
          )}
        </div>
      </PicturesOf>
      {dialog === 'about' && (
        <Dialog title="About this agent" description={agent.title} open onOpenChange={closeDialog}>
          <div className={styles.aboutDialog}>
            {describe(source)}
            {folder && (
              <div className={styles.aboutCommand}>
                <p>Open its folder on {device}:</p>
                <Command label="the folder command">
                  {openCommand(folder, agent.tool, agent.conversation)}
                </Command>
              </div>
            )}
          </div>
        </Dialog>
      )}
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

const quotePath = (path: string) =>
  /^[\w./-]+$/.test(path) ? path : `'${path.replaceAll("'", `'\\''`)}'`;

const openCommand = (folder: string, tool: Agent['tool'], conversation: string | null) => {
  const id = conversation ? quotePath(conversation) : null;
  const resume =
    tool === 'claude'
      ? id
        ? `claude --resume ${id}`
        : 'claude --resume'
      : tool === 'codex'
        ? id
          ? `codex resume ${id}`
          : 'codex resume'
        : id
          ? `agy --conversation ${id}`
          : 'agy';
  return `cd ${quotePath(folder)} && ${resume}`;
};

/** What it was started for, unless that is only a project. */
function SourceLink({ workspaceId, agent }: { workspaceId: string; agent: Agent }) {
  const { source } = agent;
  if (source?.kind === 'ticket') {
    const { ticketKey, connectionId } = source;
    return <Link {...ticketLink(workspaceId, ticketKey, connectionId)}>{ticketKey}</Link>;
  }
  if (source?.kind === 'findings' || source?.kind === 'conflicts' || source?.kind === 'comments') {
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
