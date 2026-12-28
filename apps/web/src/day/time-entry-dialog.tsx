import {
  addTimeEntryRoute,
  changeTimeEntryRoute,
  type TimeEntry,
  type TimeSpent,
  timeCommentSchema,
} from '@eng/contracts';
import { Button, Dialog, Notice, TextField } from '@eng/ui';
import { useQueryClient } from '@tanstack/react-query';
import { type FormEvent, useRef, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import styles from './day.module.css';
import {
  entryElapsedSeconds,
  formatTracked,
  fromDateTimeLocal,
  toDateTimeLocal,
} from './format-duration';
import { parseDuration } from './parse-duration';
import { todayLocalIso } from './parse-quick-add';
import type { TicketChoice } from './ticket-choices';
import { TicketPicker } from './ticket-picker';

const formId = 'time-entry-form';
const amounts = ['15m', '30m', '1h', '2h', '4h'];

export type LoggedTicket = Pick<TicketChoice, 'key' | 'summary' | 'connectionId'>;

interface TimeEntryDialogProps {
  workspaceId: string;
  /** The entry to change. Without one, time is added. */
  entry?: TimeEntry;
  /** The ticket to add time to. Without one, the user chooses it. */
  ticket?: LoggedTicket;
  /** The day to start with instead of today. */
  day?: string | undefined;
  onClose: () => void;
  onSaved?: ((entry: TimeEntry) => void) | undefined;
}

export function TimeEntryDialog({
  workspaceId,
  entry,
  ticket: givenTicket,
  day: givenDay,
  onClose,
  onSaved,
}: TimeEntryDialogProps) {
  const saved = entry ? fieldsOf(entry.spent) : { day: givenDay ?? todayLocalIso(), start: '' };
  const isRunning = entry?.spent.kind === 'clock' && entry.spent.endedAt === null;
  const savedSeconds = entry && !isRunning ? entryElapsedSeconds(entry, 0) : undefined;
  const savedDuration = savedSeconds === undefined ? '' : formatTracked(savedSeconds);

  const [ticket, setTicket] = useState<LoggedTicket | undefined>(
    entry
      ? { key: entry.ticketKey, summary: entry.ticketSummary, connectionId: entry.connectionId }
      : givenTicket,
  );
  const [duration, setDuration] = useState(savedDuration);
  const [day, setDay] = useState(saved.day);
  const [start, setStart] = useState(saved.start);
  const [comment, setComment] = useState(entry?.comment ?? '');
  const [errors, setErrors] = useState<Partial<Record<'ticket' | 'duration' | 'day', string>>>({});

  // The same for every try, so that one whose answer got lost doesn't add the time twice.
  const [entryId, setEntryId] = useState(createEntryId);
  const queryClient = useQueryClient();
  const durationField = useRef<HTMLInputElement>(null);

  function finish(answer: TimeEntry) {
    onSaved?.(answer);
    onClose();
  }
  const add = useHubMutation(addTimeEntryRoute);
  const change = useHubMutation(changeTimeEntryRoute, finish);
  const problem = add.error ?? change.error;

  function close() {
    // A try whose answer got lost can have been saved.
    if (add.error) void queryClient.invalidateQueries();
    onClose();
  }

  function readSpent(): TimeSpent | undefined {
    const isSame = duration === savedDuration && day === saved.day && start === saved.start;
    if (entry && isSame) return entry.spent;
    const startedAt = start ? startOf(entry, saved, day, start) : null;
    if (isRunning && !duration.trim() && startedAt) {
      return { kind: 'clock', startedAt, endedAt: null };
    }
    // The field shows whole minutes, so an amount that wasn't touched is kept as it is.
    const typed =
      savedSeconds !== undefined && duration === savedDuration
        ? { seconds: savedSeconds }
        : parseDuration(duration);
    const found = {
      ...(day ? {} : { day: 'Choose a day.' }),
      ...('problem' in typed ? { duration: typed.problem } : {}),
    };
    setErrors((known) => ({ ...known, ...found }));
    if ('problem' in typed || !day) return undefined;
    const { seconds } = typed;
    if (!startedAt) return { kind: 'day', day, seconds };
    const endedAt = new Date(Date.parse(startedAt) + seconds * 1_000).toISOString();
    return { kind: 'clock', startedAt, endedAt };
  }

  function submit(event: FormEvent) {
    event.preventDefault();
    setErrors(ticket ? {} : { ticket: 'Choose a ticket.' });
    const spent = readSpent();
    if (!ticket || !spent) return;
    const chosen = {
      ticketKey: ticket.key,
      ...(ticket.summary ? { ticketSummary: ticket.summary.slice(0, 300) } : {}),
      ...(ticket.connectionId ? { connectionId: ticket.connectionId } : {}),
    };
    if (!entry) {
      add.mutate(
        { params: { workspaceId }, body: { entryId, ...chosen, spent, comment } },
        {
          onSuccess(answer) {
            // An earlier try was saved after all, and the form was changed since.
            if (isAsEntered(answer, ticket, spent, comment)) finish(answer);
            else {
              change.mutate({
                params: { workspaceId, entryId },
                body: { ...chosen, spent, comment },
              });
            }
          },
          onError({ code }) {
            if (code === 'conflict') setEntryId(createEntryId());
          },
        },
      );
      return;
    }
    const isSameTicket =
      ticket.key === entry.ticketKey && ticket.connectionId === entry.connectionId;
    change.mutate({
      params: { workspaceId, entryId: entry.id },
      body: {
        ...(isSameTicket ? {} : chosen),
        ...(spent === entry.spent ? {} : { spent }),
        comment,
      },
    });
  }

  return (
    <Dialog
      title={entry ? 'Edit time' : 'Log time'}
      open
      onOpenChange={close}
      actions={
        <>
          <Button onClick={close}>Cancel</Button>
          <Button
            variant="main"
            type="submit"
            form={formId}
            pending={add.isPending || change.isPending}
          >
            {entry ? 'Save changes' : 'Log time'}
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={submit} noValidate>
        {ticket ? (
          <div className={styles.chosenTicket}>
            <div className={styles.chosenText}>
              <span className={styles.choiceTitle}>{ticket.summary ?? ticket.key}</span>
              {ticket.summary && <code className={styles.mono}>{ticket.key}</code>}
            </div>
            {!givenTicket && <Button onClick={() => setTicket(undefined)}>Change</Button>}
          </div>
        ) : (
          <TicketPicker
            workspaceId={workspaceId}
            error={errors.ticket}
            onPick={(picked) => {
              setTicket(picked);
              durationField.current?.focus();
            }}
          />
        )}
        <div className={styles.durationField}>
          <TextField
            ref={durationField}
            label="Time spent"
            name="duration"
            value={duration}
            placeholder="1h 30m"
            autoComplete="off"
            data-focus-first={ticket ? true : undefined}
            hint={
              isRunning
                ? 'The timer is still running. Enter an amount only to end it.'
                : 'For example 1h 30m, 90m, 1.5h or 1:30.'
            }
            error={errors.duration}
            onChange={(event) => setDuration(event.target.value)}
          />
          <fieldset className={styles.amounts} aria-label="Common amounts">
            {amounts.map((amount) => (
              <Button key={amount} onClick={() => setDuration(amount)}>
                {amount}
              </Button>
            ))}
          </fieldset>
        </div>
        <div className={styles.fieldsTwo}>
          <TextField
            label="Day"
            name="day"
            type="date"
            value={day}
            error={errors.day}
            onChange={(event) => setDay(event.target.value)}
          />
          <TextField
            label="Start (optional)"
            name="start"
            type="time"
            value={start}
            onChange={(event) => setStart(event.target.value)}
          />
        </div>
        <TextField
          label="Note (optional)"
          name="comment"
          value={comment}
          maxLength={timeCommentSchema.maxLength ?? undefined}
          placeholder="What you worked on"
          autoComplete="off"
          onChange={(event) => setComment(event.target.value)}
        />
        {problem && <Notice kind="error" title={problem.message} />}
      </form>
    </Dialog>
  );
}

const createEntryId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

function isAsEntered(saved: TimeEntry, ticket: LoggedTicket, spent: TimeSpent, comment: string) {
  const partsOf = (time: TimeSpent) =>
    time.kind === 'day' ? [time.day, time.seconds] : [time.startedAt, time.endedAt];
  return (
    saved.ticketKey === ticket.key &&
    saved.connectionId === ticket.connectionId &&
    saved.comment === comment.trim() &&
    partsOf(saved.spent).join() === partsOf(spent).join()
  );
}

/** The day and start as the fields show them. */
function fieldsOf(spent: TimeSpent) {
  if (spent.kind === 'day') return { day: spent.day, start: '' };
  const [day = '', start = ''] = toDateTimeLocal(spent.startedAt).split('T');
  return { day, start };
}

/** The fields show no seconds, so a start that wasn't touched is kept as it is. */
function startOf(
  entry: TimeEntry | undefined,
  saved: { day: string; start: string },
  day: string,
  start: string,
): string | null {
  if (entry?.spent.kind === 'clock' && day === saved.day && start === saved.start) {
    return entry.spent.startedAt;
  }
  return fromDateTimeLocal(`${day}T${start}`);
}
