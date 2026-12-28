import {
  addDayNoteRoute,
  type DayNoteKind,
  dayNoteTextSchema,
  isoDateSchema,
  ticketKeySchema,
} from '@eng/contracts';
import { Button, Dialog, Notice, Select, TextField } from '@eng/ui';
import { useEffect, useRef, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import layout from '../shared/layout.module.css';
import styles from './day.module.css';
import { parseQuickAdd } from './parse-quick-add';

const formId = 'quick-add-form';

const kindOptions: { value: DayNoteKind; label: string }[] = [
  { value: 'blocker', label: 'Blocker' },
  { value: 'risk', label: 'Risk' },
  { value: 'waiting_on', label: 'Waiting on' },
];

interface QuickAddDialogProps {
  workspaceId: string;
  initialTicketKey?: string | undefined;
  onClose: () => void;
}

export function QuickAddDialog({ workspaceId, initialTicketKey, onClose }: QuickAddDialogProps) {
  const [raw, setRaw] = useState('');
  const [kind, setKind] = useState<DayNoteKind>('blocker');
  const [text, setText] = useState('');
  const [ticketKey, setTicketKey] = useState(initialTicketKey ?? '');
  const [person, setPerson] = useState('');
  const [followUpDate, setFollowUpDate] = useState('');
  const [manual, setManual] = useState({
    kind: false,
    text: false,
    ticketKey: Boolean(initialTicketKey),
    person: false,
    followUpDate: false,
  });
  const [validationError, setValidationError] = useState<string>();
  const quickInputRef = useRef<HTMLInputElement>(null);

  const add = useHubMutation(addDayNoteRoute, onClose);

  useEffect(() => {
    quickInputRef.current?.focus();
  }, []);

  function onRawChange(nextRaw: string) {
    setRaw(nextRaw);
    setValidationError(undefined);
    const parsed = parseQuickAdd(nextRaw);
    if (!manual.kind) setKind(parsed.kind);
    if (!manual.text) setText(parsed.text);
    if (!manual.ticketKey) setTicketKey(parsed.ticketKey ?? '');
    if (!manual.person) setPerson(parsed.person ?? '');
    if (!manual.followUpDate) setFollowUpDate(parsed.followUpDate ?? '');
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    const parsedText = dayNoteTextSchema.safeParse(text);
    if (!parsedText.success) {
      setValidationError(parsedText.error.issues[0]?.message ?? 'Write what is going on.');
      return;
    }

    let cleanedTicket: string | null = null;
    if (ticketKey.trim()) {
      const check = ticketKeySchema.safeParse(ticketKey);
      if (!check.success) {
        setValidationError(check.error.issues[0]?.message ?? 'Invalid ticket key.');
        return;
      }
      cleanedTicket = check.data;
    }

    let cleanedDate: string | null = null;
    if (followUpDate.trim()) {
      const check = isoDateSchema.safeParse(followUpDate.trim());
      if (!check.success) {
        setValidationError(check.error.issues[0]?.message ?? 'Invalid follow-up date.');
        return;
      }
      cleanedDate = check.data;
    }

    setValidationError(undefined);
    add.mutate({
      params: { workspaceId },
      body: {
        kind,
        text: parsedText.data,
        ticketKey: cleanedTicket,
        person: person.trim() || null,
        followUpDate: cleanedDate,
      },
    });
  }

  return (
    <Dialog
      title="Quick add"
      open
      onOpenChange={onClose}
      actions={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="main" type="submit" form={formId} pending={add.isPending}>
            Save item
          </Button>
        </>
      }
    >
      <form id={formId} className={layout.form} onSubmit={submit} noValidate>
        <TextField
          ref={quickInputRef}
          label="Type a line"
          name="quick"
          value={raw}
          onChange={(event) => onRawChange(event.target.value)}
          placeholder="waiting on Ana for API keys, friday"
          hint="Try “blocker: staging down WEB-123” or “risk: migration lock tomorrow”."
          autoComplete="off"
        />
        <div className={styles.fieldsTwo}>
          <Select
            label="Kind"
            options={kindOptions}
            value={kind}
            onChange={(value) => {
              setKind(value);
              setManual((prev) => ({ ...prev, kind: true }));
            }}
          />
          <TextField
            label="Ticket (optional)"
            name="ticketKey"
            value={ticketKey}
            placeholder="WEB-123"
            autoComplete="off"
            onChange={(event) => {
              setTicketKey(event.target.value);
              setManual((prev) => ({ ...prev, ticketKey: true }));
            }}
          />
        </div>
        <TextField
          label="Details"
          name="text"
          value={text}
          placeholder="What is blocked, at risk, or waited on"
          autoComplete="off"
          onChange={(event) => {
            setText(event.target.value);
            setManual((prev) => ({ ...prev, text: true }));
          }}
        />
        <div className={styles.fieldsTwo}>
          <TextField
            label="Person (optional)"
            name="person"
            value={person}
            placeholder="Ana"
            autoComplete="off"
            onChange={(event) => {
              setPerson(event.target.value);
              setManual((prev) => ({ ...prev, person: true }));
            }}
          />
          <TextField
            label="Follow-up date (optional)"
            name="followUpDate"
            type="date"
            value={followUpDate}
            onChange={(event) => {
              setFollowUpDate(event.target.value);
              setManual((prev) => ({ ...prev, followUpDate: true }));
            }}
          />
        </div>
        {validationError && <Notice kind="error" title={validationError} />}
        {add.error && <Notice kind="error" title={add.error.message} />}
      </form>
    </Dialog>
  );
}
