import type { Agent, FollowUpThread } from '@eng/contracts';
import { Badge, Button, Checkbox, EmptyState, StatusMark, Tabs } from '@eng/ui';
import { Bot, X } from 'lucide-react';
import { type PointerEvent, useId, useRef, useState } from 'react';
import { AgentStateMark } from '../agents/agent-words';
import { agentForFinding } from '../agents/fix-finding';
import { StartAgentDialog } from '../agents/start-agent-dialog';
import { useAgents } from '../agents/use-agents';
import { useWorkspace } from '../shell/workspace';
import { describePlace, nameOf } from './describe-place';
import {
  type FindingNote,
  fixableFindingNotes,
  selectedFindingIds,
  toggleFindingSelection,
} from './finding-selection';
import { InlineCode } from './markdown';
import { DecisionMark, NoteCard, SeverityMark } from './notes';
import { useReview } from './review-context';
import type { Note } from './rows';
import styles from './side-lists.module.css';

interface NotesListProps {
  /** In the order they stand in the change. */
  notes: readonly Note[];
  /** Findings that no longer show in the code. */
  dismissed: readonly Note[];
  followUps?: readonly FollowUpThread[];
  activeId: string | undefined;
  onOpen: (note: Note) => void;
  onOpenFollowUp?: (thread: FollowUpThread) => void;
}

/** Everything said about the change, with what the user dismissed on a tab of its own. */
export function NotesList({ dismissed, ...active }: NotesListProps) {
  const [tab, setTab] = useState<'active' | 'dismissed'>('active');
  return (
    <Tabs
      label="Which comments"
      value={tab}
      onChange={setTab}
      tabs={[
        {
          value: 'active',
          label: 'Active',
          count: active.notes.length + (active.followUps?.length ?? 0),
          content: <ActiveNotes {...active} />,
        },
        {
          value: 'dismissed',
          label: 'Dismissed',
          count: dismissed.length,
          content: <DismissedNotes notes={dismissed} />,
        },
      ]}
    />
  );
}

/** They have no place in the code to lead to, so they open here. */
function DismissedNotes({ notes }: Pick<NotesListProps, 'notes'>) {
  if (notes.length === 0) {
    return (
      <EmptyState title="Nothing dismissed">
        Findings that you dismiss, or that are fixed, leave the code and stay here.
      </EmptyState>
    );
  }
  return (
    <ul className={styles.list} aria-label="Dismissed comments">
      {notes.map((note) => (
        <li key={note.id}>
          <p className={styles.where}>{whereOf(note)}</p>
          <NoteCard note={note} />
        </li>
      ))}
    </ul>
  );
}

function whereOf({ place, outdated }: Pick<Note, 'place' | 'outdated'>): string {
  const file = place.kind === 'change' ? '' : `${nameOf(place.path)}, `;
  return `${file}${describePlace(place).toLowerCase()}${outdated ? ', outdated' : ''}`;
}

/** Each leads to its place, or lets the user select one or more findings to fix together. */
function ActiveNotes({
  notes,
  followUps = [],
  activeId,
  onOpen,
  onOpenFollowUp,
}: Omit<NotesListProps, 'dismissed'>) {
  const { id: workspaceId } = useWorkspace();
  const { open, canEdit } = useReview();
  const agents = useAgents(workspaceId).data?.agents;
  const [selected, setSelected] = useState<ReadonlySet<string>>();
  const [isStarting, setStarting] = useState(false);
  const lastPressed = useRef<string>(undefined);

  const fixable = fixableFindingNotes(notes);
  const fixableIds = fixable.map(({ id }) => id);
  const acceptedIds = fixable
    .filter(({ remark }) => remark.decision === 'accepted')
    .map(({ id }) => id);
  const chosen = selected ? selectedFindingIds(selected, fixableIds) : undefined;

  function cancelSelection() {
    setSelected(undefined);
    setStarting(false);
    lastPressed.current = undefined;
  }

  function toggleOne(id: string, range: boolean) {
    if (!selected) return;
    const from = range ? lastPressed.current : undefined;
    setSelected(toggleFindingSelection(selected, fixableIds, id, from));
    lastPressed.current = id;
  }

  if (notes.length === 0 && followUps.length === 0) {
    return (
      <EmptyState title="No comments yet">Press a line number to write the first one.</EmptyState>
    );
  }

  if (canEdit && selected && chosen && fixable.length > 0) {
    const allChosen = chosen.length === fixableIds.length;
    const fixLabel =
      chosen.length === 0
        ? 'Fix selected'
        : chosen.length === 1
          ? 'Fix 1 finding'
          : `Fix ${chosen.length} findings`;
    return (
      <>
        <div className={styles.tools}>
          <span className={styles.count} role="status">
            {chosen.length === 0 ? 'Select findings' : `${chosen.length} selected`}
          </span>
          <div className={styles.toolActions}>
            {acceptedIds.length > 0 && acceptedIds.length < fixableIds.length && (
              <Button variant="quiet" onClick={() => setSelected(new Set(acceptedIds))}>
                Select accepted
              </Button>
            )}
            <Button
              variant="quiet"
              onClick={() => setSelected(allChosen ? new Set() : new Set(fixableIds))}
            >
              {allChosen ? 'Clear' : 'Select all'}
            </Button>
          </div>
        </div>
        <ul className={styles.list} aria-label="Findings to fix">
          {fixable.map((note) => (
            <SelectableFinding
              key={note.id}
              note={note}
              agent={agentForFinding(agents, note.remark.id)}
              checked={selected.has(note.id)}
              onToggle={(range) => toggleOne(note.id, range)}
            />
          ))}
        </ul>
        <div className={styles.fixBar}>
          <Button icon={X} onClick={cancelSelection}>
            Cancel
          </Button>
          <Button icon={Bot} disabled={chosen.length === 0} onClick={() => setStarting(true)}>
            {fixLabel}
          </Button>
        </div>
        {isStarting && chosen.length > 0 && (
          <StartAgentDialog
            source={{ kind: 'findings', changeId: open.change.id, remarkIds: chosen }}
            onClose={() => setStarting(false)}
          />
        )}
      </>
    );
  }

  return (
    <>
      {canEdit && fixable.length > 0 && (
        <div className={styles.tools}>
          <Button icon={Bot} onClick={() => setSelected(new Set())}>
            Fix findings
          </Button>
        </div>
      )}
      <ul className={styles.list} aria-label="Comments">
        {notes.map((note) => (
          <li key={note.id}>
            <button
              type="button"
              className={styles.item}
              aria-current={note.id === activeId || undefined}
              onClick={() => onOpen(note)}
            >
              <Entry
                note={note}
                agent={note.kind === 'remark' ? agentForFinding(agents, note.remark.id) : undefined}
              />
            </button>
          </li>
        ))}
        {followUps.map((thread) => {
          const at = whereOf({ place: thread.place, outdated: false });
          const firstQuestion = thread.messages.find((m) => m.role === 'user')?.text ?? 'Follow-up';
          return (
            <li key={`followup:${thread.id}`}>
              <button
                type="button"
                className={styles.item}
                onClick={() => onOpenFollowUp?.(thread)}
              >
                <Text text={firstQuestion} at={at} />
                <span className={styles.facts}>
                  <Badge>Follow-up</Badge>
                  {thread.state === 'answering' && (
                    <StatusMark kind="progress">Answering</StatusMark>
                  )}
                  {thread.messages.length > 0 && (
                    <span>
                      {thread.messages.length === 1
                        ? '1 message'
                        : `${thread.messages.length} messages`}
                    </span>
                  )}
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </>
  );
}

interface SelectableFindingProps {
  note: FindingNote;
  agent: Agent | undefined;
  checked: boolean;
  onToggle: (range: boolean) => void;
}

function SelectableFinding({ note, agent, checked, onToggle }: SelectableFindingProps) {
  const checkboxId = useId();
  const withShift = useRef(false);
  const notePointer = (event: PointerEvent) => {
    withShift.current = event.shiftKey;
  };
  return (
    <li>
      <div className={styles.selectRow} data-selected={checked || undefined}>
        <Checkbox
          id={checkboxId}
          label={note.remark.text}
          hideLabel
          checked={checked}
          onPointerDown={notePointer}
          onChange={() => {
            onToggle(withShift.current);
            withShift.current = false;
          }}
        />
        <label htmlFor={checkboxId} className={styles.selectLabel} onPointerDown={notePointer}>
          <Entry note={note} agent={agent} />
        </label>
      </div>
    </li>
  );
}

function Entry({ note, agent }: { note: Note; agent?: Agent | undefined }) {
  const at = whereOf(note);
  if (note.kind === 'typed') return <Text text="Being written" at={at} />;
  if (note.kind === 'thread') {
    const [first] = note.thread.comments;
    return (
      <>
        <Text text={first?.body ?? ''} at={at} />
        <span className={styles.facts}>
          {first?.mine ? 'You' : first?.author}
          {note.thread.comments.length > 1 && <span>{note.thread.comments.length} messages</span>}
          {note.thread.resolved && <Badge>Resolved</Badge>}
        </span>
      </>
    );
  }
  const { remark } = note;
  return (
    <>
      <Text text={remark.text} at={at} />
      <span className={styles.facts}>
        {remark.severity && <SeverityMark severity={remark.severity} />}
        {remark.author === 'ai' ? <Badge>AI</Badge> : 'You'}
        {remark.author === 'ai' ? (
          <DecisionMark finding={remark} />
        ) : (
          <Badge>{remark.posted ? 'Posted' : 'Not posted yet'}</Badge>
        )}
        {agent && <AgentStateMark state={agent.state} />}
      </span>
    </>
  );
}

function Text({ text, at }: { text: string; at: string }) {
  return (
    <>
      <span className={styles.text}>
        <InlineCode>{text}</InlineCode>
      </span>
      <span className={styles.place}>{at}</span>
    </>
  );
}
