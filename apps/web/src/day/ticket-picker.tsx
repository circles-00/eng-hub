import { listRecentTicketsRoute } from '@eng/contracts';
import { TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { type KeyboardEvent, useId, useState } from 'react';
import { hubQuery } from '../hub/queries';
import styles from './day.module.css';
import { useJiraTickets } from './jira-queries';
import { choiceId, type TicketChoice, ticketChoices } from './ticket-choices';

interface TicketPickerProps {
  workspaceId: string;
  error: string | undefined;
  onPick: (ticket: TicketChoice) => void;
}

/** Finds one of the user's tickets. Any key can be typed, so it works without Jira too. */
export function TicketPicker({ workspaceId, error, onPick }: TicketPickerProps) {
  const [text, setText] = useState('');
  const [active, setActive] = useState(0);
  const listId = useId();
  const { sites, loaded, loading, failed } = useJiraTickets(workspaceId);
  const recent = useQuery(hubQuery(listRecentTicketsRoute, { params: { workspaceId } }));
  const [firstSite, ...otherSites] = sites;
  const choices = ticketChoices(
    recent.data?.tickets ?? [],
    loaded.flatMap(({ data }) => data.tickets),
    text,
    otherSites.length === 0 ? (firstSite?.id ?? null) : null,
  );
  const hostOf = (ticket: TicketChoice) =>
    otherSites.length > 0 && loaded.find(({ connection }) => connection.id === ticket.connectionId);

  function onKeyDown(event: KeyboardEvent) {
    const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
    if (step && choices.length > 0) {
      event.preventDefault();
      const next = (active + step + choices.length) % choices.length;
      setActive(next);
      document.getElementById(`${listId}-${next}`)?.scrollIntoView({ block: 'nearest' });
    }
    if (event.key === 'Enter') {
      // The form isn't ready to be sent while there is no ticket.
      event.preventDefault();
      const choice = choices[active];
      if (choice) onPick(choice);
    }
  }

  const notes = [
    ...failed.map(({ host }) => `Can’t read tickets from ${host}. You can still type any key.`),
    ...loading.map(({ host }) => `Loading tickets from ${host}.`),
  ];

  return (
    <div className={styles.picker}>
      <TextField
        label="Ticket"
        name="ticket"
        value={text}
        placeholder="Search, or type a key like WEB-123"
        autoComplete="off"
        role="combobox"
        aria-expanded
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={choices[active] && `${listId}-${active}`}
        data-focus-first
        error={error}
        onChange={(event) => {
          setText(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
      />
      <div id={listId} role="listbox" aria-label="Tickets" className={styles.choices}>
        {choices.map((choice, index) => {
          const site = hostOf(choice);
          return (
            <button
              key={choiceId(choice)}
              id={`${listId}-${index}`}
              type="button"
              role="option"
              tabIndex={-1}
              aria-selected={index === active}
              className={styles.choice}
              onClick={() => onPick(choice)}
            >
              <span className={styles.choiceTitle}>{choice.summary ?? choice.key}</span>
              <span className={styles.choiceDetail}>
                <code className={styles.mono}>{choice.key}</code>
                {site && ` · ${site.host}`}
                {choice.why && ` · ${choice.why}`}
              </span>
            </button>
          );
        })}
      </div>
      {choices.length === 0 && loading.length === 0 && (
        <p className={styles.muted}>
          {text ? 'No ticket matches. Type a whole key to use it anyway.' : 'No tickets yet.'}
        </p>
      )}
      {notes.map((note) => (
        <p key={note} className={styles.muted}>
          {note}
        </p>
      ))}
    </div>
  );
}
