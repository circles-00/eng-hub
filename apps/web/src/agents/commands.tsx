import { type AgentCommand, listCommandsRoute } from '@eng/contracts';
import { Dialog, ListPlaceholder, Notice, TextField } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { hubQuery } from '../hub/queries';
import styles from './commands.module.css';

/** They only change when somebody adds one on the machine. */
const freshMs = 60_000;

export const useCommands = (workspaceId: string, agentId: string, isOn: boolean) =>
  useQuery({
    ...hubQuery(listCommandsRoute, { params: { workspaceId, agentId } }),
    enabled: isOn,
    staleTime: freshMs,
  });

/** Those whose name begins with it come first, then those that only mention it. */
export function findCommands(commands: readonly AgentCommand[], typed: string): AgentCommand[] {
  const wanted = typed.trim().toLowerCase();
  const bare = wanted.replace(/^[/$]/, '');
  const isName = bare !== wanted;
  const rank = ({ command, does }: AgentCommand) => {
    const name = command.toLowerCase();
    if (name.startsWith(wanted) || name.slice(1).startsWith(bare)) return 0;
    if (name.includes(bare)) return 1;
    return !isName && does.toLowerCase().includes(bare) ? 2 : 3;
  };
  return commands.filter((each) => rank(each) < 3).toSorted((a, b) => rank(a) - rank(b));
}

const whose = { tool: undefined, user: 'Yours', project: 'This project' };

interface CommandRowsProps {
  id: string;
  commands: readonly AgentCommand[];
  highlighted: number;
  onChoose: (command: string) => void;
}

/** The list alone. The focus stays in the field above or below it. */
export function CommandRows({ id, commands, highlighted, onChoose }: CommandRowsProps) {
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    list.current?.children[highlighted]?.scrollIntoView({ block: 'nearest' });
  }, [highlighted]);
  return (
    <div ref={list} id={id} className={styles.rows} role="listbox" aria-label="Commands">
      {commands.map(({ command, does, from }, index) => (
        // biome-ignore lint/a11y/useKeyWithClickEvents: the field has the keys.
        <div
          key={command}
          id={`${id}-${index}`}
          role="option"
          tabIndex={-1}
          aria-selected={index === highlighted}
          className={styles.command}
          // The keyboard of a phone stays open.
          onPointerDown={(event) => event.preventDefault()}
          onClick={() => onChoose(command)}
        >
          <span className={styles.name}>{command}</span>
          {whose[from] && <span className={styles.whose}>{whose[from]}</span>}
          <span className={styles.does}>{does}</span>
        </div>
      ))}
    </div>
  );
}

/** Up and down go through the list, and the first is highlighted again when it changes. */
export function useHighlight(count: number, typed: string) {
  const [at, setAt] = useState({ index: 0, typed });
  const index = at.typed === typed ? Math.min(at.index, Math.max(0, count - 1)) : 0;
  return {
    index,
    move(step: number) {
      if (count > 0) setAt({ index: (index + step + count) % count, typed });
    },
  };
}

interface CommandsDialogProps {
  workspaceId: string;
  agentId: string;
  onChoose: (command: string) => void;
  onClose: () => void;
}

export function CommandsDialog({ workspaceId, agentId, onChoose, onClose }: CommandsDialogProps) {
  const query = useCommands(workspaceId, agentId, true);
  const [typed, setTyped] = useState('');
  const found = findCommands(query.data?.commands ?? [], typed);
  const { index, move } = useHighlight(found.length, typed);
  const chosen = found[index];
  const problem = query.error?.message ?? query.data?.problem;
  return (
    <Dialog title="Commands" size="tall" open onOpenChange={onClose}>
      <TextField
        label="Search commands"
        hideLabel
        placeholder="Search commands"
        role="combobox"
        aria-expanded
        aria-controls="all-commands"
        aria-activedescendant={chosen && `all-commands-${index}`}
        autoComplete="off"
        value={typed}
        onChange={(event) => setTyped(event.target.value)}
        onKeyDown={(event) => {
          const step = { ArrowDown: 1, ArrowUp: -1 }[event.key];
          if (step) {
            event.preventDefault();
            move(step);
          } else if (event.key === 'Enter' && chosen && !event.nativeEvent.isComposing) {
            event.preventDefault();
            if (!event.repeat) onChoose(chosen.command);
          }
        }}
      />
      {problem && (
        <Notice kind="warning" title={problem}>
          Your own commands may be missing here, and can’t be sent until they can be read.
        </Notice>
      )}
      {query.isPending ? (
        <ListPlaceholder label="Reading the commands" rows={5} />
      ) : (
        <CommandRows id="all-commands" commands={found} highlighted={index} onChoose={onChoose} />
      )}
      {!query.isPending && found.length === 0 && (
        <p>No command matches. Others that the tool has can be typed in the prompt box.</p>
      )}
    </Dialog>
  );
}
