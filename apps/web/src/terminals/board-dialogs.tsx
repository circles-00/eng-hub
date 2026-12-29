import {
  Button,
  Command,
  ConfirmDialog,
  Dialog,
  IconButton,
  List,
  ListGroup,
  ListRow,
  Notice,
  TextField,
} from '@eng/ui';
import { Bot, Columns2, Pencil, Rows2, SquareTerminal, X } from 'lucide-react';
import { type SubmitEvent, useId } from 'react';
import { StopAgentDialog } from '../agents/end-dialogs';
import { useAgents } from '../agents/use-agents';
import { useMeantPresses } from '../agents/use-meant-presses';
import { KeysDialog } from './keys-dialog';
import { findPlace, placeText, spaceName, tabName, titleOf } from './places';
import { terminalKeys } from './terminal-keys';
import styles from './terminals.module.css';
import type { Board, BoardDialog } from './use-board';

type Of<Is extends BoardDialog['is']> = Extract<BoardDialog, { is: Is }>;

export function BoardDialogs({ board }: { board: Board }) {
  const { dialog, closeDialog } = board;
  switch (dialog?.is) {
    case undefined:
      return null;
    case 'keys':
      return <KeysDialog keys={terminalKeys} open onOpenChange={closeDialog} />;
    case 'switch':
      return <SwitchDialog board={board} />;
    case 'rename':
      return <RenameDialog key={dialog.id} board={board} dialog={dialog} />;
    case 'move':
      return dialog.what === 'terminal' ? (
        <MoveTerminalDialog board={board} id={dialog.id} />
      ) : (
        <MoveTabDialog board={board} id={dialog.id} />
      );
    case 'close':
      return <CloseDialog board={board} dialog={dialog} />;
    case 'stop':
      return <StopDialog board={board} agentId={dialog.agentId} />;
    case 'copy':
      return (
        <Dialog
          title="Copy from the terminal"
          description="Mark the part that you need, or copy all of it."
          open
          onOpenChange={closeDialog}
        >
          {dialog.text === '' ? (
            <p>There is no text in this terminal.</p>
          ) : (
            <Command label="the text of the terminal">{dialog.text}</Command>
          )}
        </Dialog>
      );
  }
}

/** All that there is on this machine, for phones. */
function SwitchDialog({ board }: { board: Board }) {
  const { all, shown, goTo, closeDialog } = board;
  if (!all) return null;
  return (
    <Dialog title="Terminals" open onOpenChange={closeDialog}>
      <List label="Terminals">
        {all.spaces.map((space) => (
          <ListGroup key={space.id} title={spaceName(all, space)} count={space.tabs.length}>
            {space.tabs.map((tab) => {
              const inside = tab.columns.flat().map((id) => titleOf(all, id));
              return (
                <ListRow
                  key={tab.id}
                  title={tabName(all, tab)}
                  detail={inside.length > 1 || tab.name !== null ? inside.join(', ') : undefined}
                  current={tab.id === shown?.tab.id}
                  opener={
                    <button
                      type="button"
                      onClick={() => {
                        goTo({ tab: tab.id });
                        closeDialog();
                      }}
                    />
                  }
                />
              );
            })}
          </ListGroup>
        ))}
      </List>
    </Dialog>
  );
}

function RenameDialog({ board, dialog }: { board: Board; dialog: Of<'rename'> }) {
  const { all, act, isBusy, closeDialog } = board;
  const { what, id } = dialog;
  const form = useId();
  if (!all || what === 'terminal') return null;
  const space = all.spaces.find((each) => each.id === id);
  const tab = all.spaces.flatMap(({ tabs }) => tabs).find((each) => each.id === id);
  const named = what === 'space' ? space : tab;
  const usual =
    what === 'space'
      ? space && spaceName(all, { ...space, name: null })
      : tab && tabName(all, { ...tab, name: null });

  function submit(event: SubmitEvent<HTMLFormElement>) {
    event.preventDefault();
    if (what === 'terminal') return;
    const name = String(new FormData(event.currentTarget).get('name') ?? '');
    act({ do: 'rename', what, id, name });
    closeDialog();
  }

  return (
    <Dialog
      title={what === 'space' ? 'Rename this space' : 'Rename this tab'}
      open
      onOpenChange={closeDialog}
      actions={
        <>
          <Button onClick={closeDialog}>Cancel</Button>
          <Button
            variant="main"
            type="submit"
            form={form}
            icon={Pencil}
            pending={isBusy}
            disabled={!named}
          >
            Rename
          </Button>
        </>
      }
    >
      {named ? (
        <form id={form} onSubmit={submit}>
          <TextField
            label="Name"
            name="name"
            defaultValue={named.name ?? ''}
            maxLength={60}
            hint={`Leave it empty for “${usual}”, which follows what is in it.`}
            autoComplete="off"
            data-focus-first
          />
        </form>
      ) : (
        <Gone />
      )}
    </Dialog>
  );
}

function MoveTerminalDialog({ board, id }: { board: Board; id: string }) {
  const { all, act, goInto, closeDialog } = board;
  const space = all?.spaces.find(({ tabs }) =>
    tabs.some(({ columns }) => columns.flat().includes(id)),
  );
  const isAlone = space?.tabs.length === 1 && space.tabs[0]?.columns.flat().length === 1;
  const others = all?.terminals.filter((each) => each.id !== id) ?? [];
  const move = (to: { space: string | null } | { side: 'right' | 'below'; of: string }) => () => {
    act({ do: 'move', id, to }, () => goInto(id));
    closeDialog();
  };

  return (
    <Dialog
      title="Move this terminal"
      description={all ? titleOf(all, id) : ''}
      open
      onOpenChange={closeDialog}
    >
      {!all || !space ? (
        <Gone />
      ) : others.length === 0 ? (
        <p>It is the only one here. Open another one first.</p>
      ) : (
        <List label="Where to">
          <ListGroup title="To a tab of its own" count={all.spaces.length + (isAlone ? 0 : 1)}>
            {all.spaces.map((each) => (
              <ListRow
                key={each.id}
                title={each.id === space.id ? 'In this space' : `In ${spaceName(all, each)}`}
                detail={placeText(all, { space: each })}
                opener={<button type="button" onClick={move({ space: each.id })} />}
              />
            ))}
            {!isAlone && (
              <ListRow
                title="In a new space"
                opener={<button type="button" onClick={move({ space: null })} />}
              />
            )}
          </ListGroup>
          <ListGroup title="Beside another one" count={others.length}>
            {others.map((other) => {
              const title = titleOf(all, other.id);
              const at = findPlace(all.spaces, { terminal: other.id });
              const place = at ? placeText(all, { ...at, terminal: other.id }) : '';
              return (
                <ListRow
                  key={other.id}
                  title={title}
                  detail={place}
                  icon={other.kind === 'agent' ? <Bot size={16} /> : <SquareTerminal size={16} />}
                  action={
                    <span className={styles.beside}>
                      <IconButton
                        label={`Right of ${title}, ${place}`}
                        icon={Columns2}
                        onClick={move({ side: 'right', of: other.id })}
                      />
                      <IconButton
                        label={`Below ${title}, ${place}`}
                        icon={Rows2}
                        onClick={move({ side: 'below', of: other.id })}
                      />
                    </span>
                  }
                />
              );
            })}
          </ListGroup>
        </List>
      )}
    </Dialog>
  );
}

function MoveTabDialog({ board, id }: { board: Board; id: string }) {
  const { all, act, goTo, closeDialog } = board;
  const space = all?.spaces.find(({ tabs }) => tabs.some((tab) => tab.id === id));
  const tab = space?.tabs.find((each) => each.id === id);
  const others = space?.tabs.filter((each) => each.id !== id) ?? [];
  const elsewhere = all?.spaces.filter((each) => each !== space) ?? [];
  const move = (to: { before: string } | { space: string | null }) => () => {
    act({ do: 'move_tab', id, to }, () => goTo({ tab: id }));
    closeDialog();
  };

  return (
    <Dialog
      title="Move this tab"
      description={all && tab ? tabName(all, tab) : ''}
      open
      onOpenChange={closeDialog}
    >
      {!all || !space ? (
        <Gone />
      ) : others.length + elsewhere.length === 0 ? (
        <p>It is the only one here. Open another one first.</p>
      ) : (
        <List label="Where to">
          {others.length > 0 && (
            <ListGroup title="In this space" count={others.length + 1}>
              {others.map((other) => (
                <ListRow
                  key={other.id}
                  title={`Before ${tabName(all, other)}`}
                  detail={placeText(all, { space, tab: other })}
                  opener={<button type="button" onClick={move({ before: other.id })} />}
                />
              ))}
              <ListRow
                title="To the end"
                opener={<button type="button" onClick={move({ space: space.id })} />}
              />
            </ListGroup>
          )}
          <ListGroup
            title="To another space"
            count={elsewhere.length + (others.length > 0 ? 1 : 0)}
          >
            {elsewhere.map((each) => (
              <ListRow
                key={each.id}
                title={spaceName(all, each)}
                detail={placeText(all, { space: each })}
                opener={<button type="button" onClick={move({ space: each.id })} />}
              />
            ))}
            {others.length > 0 && (
              <ListRow
                title="A new space"
                opener={<button type="button" onClick={move({ space: null })} />}
              />
            )}
          </ListGroup>
        </List>
      )}
    </Dialog>
  );
}

function CloseDialog({ board, dialog }: { board: Board; dialog: Of<'close'> }) {
  const { all, closeById, closeDialog, device, isBusy } = board;
  const { what, id, running, isNew } = dialog;
  // It changes under the pointer when something else runs there by now.
  const { watch, isMeant } = useMeantPresses(JSON.stringify(running));
  return (
    <div {...watch}>
      <ConfirmDialog
        title={`Close this ${what}?`}
        open
        onOpenChange={closeDialog}
        confirm={{ label: `Close ${what}`, icon: X, danger: true }}
        pending={isBusy}
        onConfirm={() => isMeant() && closeById({ what, id, accepted: running })}
      >
        {isNew && <Notice kind="warning" title="Something else runs there by now. Look again." />}
        <p>This ends what runs there on {device}. It can’t be undone.</p>
        <ul className={styles.programs}>
          {running.map((each) => (
            <li key={each.id}>
              <code>{each.programs.join(', ')}</code>
              {all && running.length > 1 && ` in ${titleOf(all, each.id)}`}
            </li>
          ))}
        </ul>
      </ConfirmDialog>
    </div>
  );
}

/** Ending its terminal is ending the agent. */
function StopDialog({ board, agentId }: { board: Board; agentId: string }) {
  const { workspaceId, closeDialog } = board;
  const agent = useAgents(workspaceId).data?.agents.find(({ id }) => id === agentId);
  if (!agent) return null;
  return (
    <StopAgentDialog
      workspaceId={workspaceId}
      agent={agent}
      onClose={closeDialog}
      onStopped={closeDialog}
    />
  );
}

const Gone = () => <p>It is no longer there. Somebody may have closed it.</p>;
