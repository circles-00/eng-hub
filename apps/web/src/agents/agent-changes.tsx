import {
  type Agent,
  type ChangedFile,
  type AgentChanges as Changes,
  type Place,
  readAgentChangesRoute,
  readAgentLinesRoute,
  readAgentPatchesRoute,
  sendPromptRoute,
} from '@eng/contracts';
import { Button, Dialog, EmptyState, IconButton, Notice, TextArea } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { MessageSquarePlus, RefreshCw, SendHorizontal, Trash2 } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation } from '../hub/queries';
import { collectNotes } from '../review/collect-notes';
import { describePlace } from '../review/describe-place';
import { DiffView, type Jump } from '../review/diff-view';
import type { Note } from '../review/rows';
import { placeOf, type Selection } from '../review/selection';
import { type Typing, useNewTyping } from '../review/typing-context';
import { useLinesFrom } from '../review/use-file-lines';
import { placeKey, type TypedPlace, typedPlaces } from '../review/use-typed';
import { randomId } from '../shared/random-id';
import styles from './agent-changes.module.css';
import { useChangeRows } from './conflict-groups';
import { count } from './count';
import { writeComments } from './write-comments';

interface AgentChangesProps {
  workspaceId: string;
  agent: Agent;
  canEdit: boolean;
}

/** All that an agent changed, to read and to comment on. */
export function AgentChanges({ workspaceId, agent, canEdit }: AgentChangesProps) {
  const typing = useNewTyping(`agent.${agent.id}`);
  const hasComments = Object.keys(typing.typed.typed).length > 0;
  const [isHeld, setHeld] = useState(false);
  const query = useQuery({
    ...hubQuery(readAgentChangesRoute, { params: { workspaceId, agentId: agent.id } }),
    // Lines must not move under a comment that is being written.
    enabled: !isHeld,
  });
  const hasData = query.data !== undefined;
  useEffect(() => setHeld(hasComments && hasData), [hasComments, hasData]);

  const { refetch } = query;
  const { turn } = agent;
  const [readTurn, setReadTurn] = useState(turn);
  const isBehind = readTurn !== turn;
  const readAgain = useCallback(() => {
    setReadTurn(turn);
    return refetch();
  }, [refetch, turn]);
  useEffect(() => {
    if (isBehind && !isHeld) void readAgain();
  }, [isBehind, isHeld, readAgain]);

  return (
    <div className={styles.changes}>
      <Loaded query={query} label="Reading its changes">
        {(changes) => (
          <OpenChanges
            workspaceId={workspaceId}
            agent={agent}
            canEdit={canEdit}
            changes={changes}
            typing={typing}
            isReading={query.isFetching}
            problem={query.error?.message}
            isBehind={isBehind}
            onReadAgain={readAgain}
          />
        )}
      </Loaded>
    </div>
  );
}

interface OpenChangesProps extends AgentChangesProps {
  changes: Changes;
  typing: Typing;
  isReading: boolean;
  problem: string | undefined;
  isBehind: boolean;
  onReadAgain: () => Promise<unknown>;
}

function OpenChanges(props: OpenChangesProps) {
  const { workspaceId, agent, canEdit, changes, typing, isReading, isBehind } = props;
  const { version, files } = changes;
  const params = { workspaceId, agentId: agent.id };
  const lines = useLinesFrom({
    key: [readAgentPatchesRoute.path, params, version],
    commit: version,
    readPatches: (from, signal) =>
      callHub(readAgentPatchesRoute, { params, query: { commit: version, from } }, signal),
    readLines: (path, start, end) =>
      callHub(readAgentLinesRoute, { params, query: { commit: version, path, start, end } }),
  });

  const [selection, setSelection] = useState<Selection>();
  const [jump, setJump] = useState<Jump>();
  const onJumped = useCallback(() => setJump(undefined), []);
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [isSending, setSending] = useState(false);

  const typedKeys = Object.keys(typing.typed.typed).join('\n');
  const typed = useMemo(() => typedPlaces(typedKeys.split('\n'), version), [typedKeys, version]);
  const notes = useMemo(
    () => collectNotes({ files, threads: [], remarks: [] }, typed),
    [files, typed],
  );
  const {
    rows: fileRows,
    drawGroup,
    drawState,
  } = useChangeRows({ changes, lines, notes, collapsed });
  // A comment on a file that is no longer changed still has to be somewhere.
  const rows = useMemo(
    () => [
      ...(notes.get('') ?? []).map(
        (note) => ({ type: 'note', key: `note:${note.id}`, path: '', note }) as const,
      ),
      ...fileRows,
    ],
    [notes, fileRows],
  );

  function startComment(place: Place) {
    const key = placeKey(version, place);
    typing.start(key);
    setSelection(undefined);
    if (place.kind !== 'change') setCollapsed((all) => ({ ...all, [place.path]: false }));
    setJump({ key: `note:${key}`, align: 'auto' });
  }

  async function readAgain() {
    await props.onReadAgain();
    lines.retry();
  }

  const problem = props.problem ?? lines.problem;
  const written = typed
    .map((each) => ({ ...each, text: typing.typed.typed[each.key] ?? '' }))
    .filter(({ text }) => text.trim() !== '');

  return (
    <>
      <div className={styles.about}>
        <p>{describe(changes)}</p>
        <IconButton
          label="Read the changes again"
          icon={RefreshCw}
          disabled={isReading}
          onClick={readAgain}
        />
      </div>
      {problem && (
        <Notice
          kind="error"
          title={problem}
          action={
            <Button pending={isReading} onClick={readAgain}>
              Try again
            </Button>
          }
        />
      )}
      {isBehind && !isReading && (
        <Notice
          kind="info"
          title="It has worked on since you began to comment"
          action={<Button onClick={readAgain}>Show the latest</Button>}
        >
          Your comments stay. Those on lines move to their file.
        </Notice>
      )}
      {changes.conflicts?.problem && files.length > 0 && (
        <Notice kind="info" title={changes.conflicts.problem}>
          All files are in one list.
        </Notice>
      )}
      {rows.length === 0 ? (
        <EmptyState title="No changes yet">What it changes in files appears here.</EmptyState>
      ) : (
        <DiffView
          label="Changes of the agent"
          rows={rows}
          lines={lines}
          wrap
          stickyHeader
          selection={selection}
          onSelect={setSelection}
          onComment={(chosen) => startComment(placeOf(chosen))}
          canComment={canEdit}
          jump={jump}
          onJumped={onJumped}
          onTopChange={ignoreTop}
          onToggleFile={(path, value) => setCollapsed((all) => ({ ...all, [path]: value }))}
          fileActions={(file: ChangedFile) => (
            <>
              {drawState(file)}
              {canEdit && (
                <IconButton
                  label="Comment on the file"
                  icon={MessageSquarePlus}
                  onClick={() => startComment({ kind: 'file', path: file.path })}
                />
              )}
            </>
          )}
          drawGroup={drawGroup}
          drawNote={(note) => note.kind === 'typed' && <Comment note={note} typing={typing} />}
        />
      )}
      {written.length > 0 && canEdit && (
        <div className={styles.send}>
          <Button variant="main" icon={SendHorizontal} onClick={() => setSending(true)}>
            {`Send ${count(written.length, 'comment')} to the agent`}
          </Button>
        </div>
      )}
      {isSending && (
        <SendDialog
          prompt={writeComments(written)}
          params={params}
          onClose={() => setSending(false)}
          onSent={() => {
            for (const { key } of written) typing.typed.clear(key);
            setSending(false);
          }}
        />
      )}
    </>
  );
}

const ignoreTop = () => {};

function Comment({ note, typing }: { note: Note & TypedNote; typing: Typing }) {
  const { typed, focusKey, clearFocus } = typing;
  const { id, place, begunOn } = note;
  const field = useRef<HTMLDivElement>(null);
  const wantsFocus = focusKey === id;
  useEffect(() => {
    if (!wantsFocus) return;
    field.current?.querySelector('textarea')?.focus({ preventScroll: true });
    clearFocus();
  }, [wantsFocus, clearFocus]);
  const about = describePlace(place);
  return (
    <div ref={field} className={styles.comment}>
      <TextArea
        label={`Comment on ${about.slice(0, 1).toLowerCase()}${about.slice(1)}`}
        hint={
          begunOn && `You began it on ${describePlace(begunOn).toLowerCase()}, before new edits.`
        }
        value={typed.typed[id] ?? ''}
        onChange={(event) => typed.set(id, event.target.value)}
      />
      <IconButton label="Discard this comment" icon={Trash2} onClick={() => typed.clear(id)} />
    </div>
  );
}

type TypedNote = { kind: 'typed'; begunOn: TypedPlace['begunOn'] };

interface SendDialogProps {
  prompt: string;
  params: { workspaceId: string; agentId: string };
  onClose: () => void;
  onSent: () => void;
}

function SendDialog({ prompt, params, onClose, onSent }: SendDialogProps) {
  const [text, setText] = useState(prompt);
  const [promptId] = useState(() => randomId());
  const send = useHubMutation(sendPromptRoute, onSent);
  return (
    <Dialog
      title="Send your comments"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button
            variant="main"
            icon={SendHorizontal}
            pending={send.isPending}
            disabled={text.trim() === ''}
            onClick={() => send.mutate({ params, body: { text, when: 'in_turn', promptId } })}
          >
            Send to the agent
          </Button>
        </>
      }
    >
      <TextArea
        label="Prompt"
        hint="It gets this as one prompt, once it is done with what it does now. You can still change it."
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      {send.error && (
        <Notice kind="error" title={send.error.message}>
          Your comments are still here.
        </Notice>
      )}
    </Dialog>
  );
}

function describe({ files, commits, uncommitted }: Changes): string {
  if (files.length === 0) return 'No files changed';
  const sum = (kind: 'additions' | 'deletions') =>
    files.reduce((total, file) => total + file[kind], 0);
  const parts = [
    `${count(files.length, 'file')}, +${sum('additions')} −${sum('deletions')}`,
    commits.length > 0 && count(commits.length, 'commit'),
    uncommitted && (commits.length > 0 ? 'and some not committed' : 'not committed'),
  ];
  return parts.filter(Boolean).join(', ');
}
