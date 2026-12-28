import {
  type Agent,
  agentTools,
  attachFileRoute,
  interruptAgentRoute,
  largestAttachment,
  sendPromptRoute,
} from '@eng/contracts';
import { Button, IconButton, Menu, MenuItem, Notice, TextArea } from '@eng/ui';
import { Cpu, Paperclip, SendHorizontal, Shield, Square, SquareSlash, X } from 'lucide-react';
import { type KeyboardEvent, useRef, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import { useDraft } from '../shared/use-draft';
import { useMedia } from '../shared/use-media';
import { AgentSettingsDialog } from './agent-settings-dialog';
import { permissionWords } from './agent-words';
import styles from './composer.module.css';

interface ComposerProps {
  workspaceId: string;
  agent: Agent;
  onSent: (text: string) => void;
  onShowTerminal: () => void;
}

/** Everything the user can tell an agent, as a box and buttons. What is typed is kept until it was sent. */
export function Composer({ workspaceId, agent, onSent, onShowTerminal }: ComposerProps) {
  const { id, tool, state, model, permissions } = agent;
  const params = { workspaceId, agentId: id };
  const { commands } = agentTools[tool];
  const draft = useDraft(`agent.${id}`, '');
  /** Where the files are on its machine, one on each line. */
  const attached = useDraft(`agent-files.${id}`, '');
  const files = attached.text.split('\n').filter(Boolean);
  const [isChoosing, setChoosing] = useState(false);
  const [tooLarge, setTooLarge] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const send = useHubMutation(sendPromptRoute);
  const attach = useHubMutation(attachFileRoute);
  const interrupt = useHubMutation(interruptAgentRoute);
  const isNarrow = useMedia('(max-width: 639px)');
  const choose = () => picker.current?.click();
  const openSettings = () => setChoosing(true);
  const isAsking = state === 'needs_you';
  const isBusy = isAsking || state === 'working';
  const isAway = state === 'offline';
  const isEmpty = draft.text.trim() === '' && files.length === 0;
  const problem =
    send.error?.message ?? tooLarge ?? attach.error?.message ?? interrupt.error?.message;

  function submit() {
    if (isEmpty || send.isPending || attach.isPending) return;
    const text = [draft.text.trim(), files.length > 0 && `Attached:\n${files.join('\n')}`]
      .filter(Boolean)
      .join('\n\n');
    send.mutate(
      { params, body: { text } },
      {
        onSuccess() {
          draft.discard();
          attached.discard();
          onSent([draft.text.trim(), ...files.map(nameOf)].join('\n'));
          const command = commands.find((each) => each.command === text.split(/\s/)[0]);
          if (command?.needsTerminal) onShowTerminal();
        },
      },
    );
  }

  function pressKey(event: KeyboardEvent) {
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) submit();
  }

  function chooseCommand(command: string) {
    draft.change(`${command} ${draft.text}`);
    // After the menu has given the focus back to its button.
    setTimeout(() => box.current?.querySelector('textarea')?.focus());
  }

  async function putFiles(chosen: FileList | null) {
    setTooLarge(undefined);
    let paths = attached.text;
    for (const file of chosen ?? []) {
      if (file.size > largestAttachment) {
        setTooLarge(`${file.name} is larger than 5 MB.`);
        continue;
      }
      const content = await contentOf(file);
      const put = await attach
        .mutateAsync({ params, body: { name: file.name, content } })
        .catch(() => undefined);
      if (!put) return;
      paths = `${paths}\n${put.path}`.trim();
      attached.change(paths);
    }
  }

  return (
    <div className={styles.composer}>
      {problem && (
        <Notice kind="error" title={problem}>
          {send.error && 'Your text is still here.'}
        </Notice>
      )}
      {!isAsking && (
        <>
          {files.length > 0 && (
            <ul className={styles.files} aria-label="Attached files">
              {files.map((path) => (
                <li key={path}>
                  <span>{nameOf(path)}</span>
                  <IconButton
                    label={`Leave out ${nameOf(path)}`}
                    icon={X}
                    onClick={() =>
                      attached.change(files.filter((each) => each !== path).join('\n'))
                    }
                  />
                </li>
              ))}
            </ul>
          )}
          <div ref={box} className={styles.row}>
            <TextArea
              label="Prompt"
              hideLabel
              placeholder="Tell it what to do"
              rows={1}
              value={draft.text}
              readOnly={send.isPending}
              onChange={(event) => draft.change(event.target.value)}
              onKeyDown={pressKey}
            />
            <Button
              variant="main"
              icon={SendHorizontal}
              disabled={isEmpty || isAway || attach.isPending}
              pending={send.isPending}
              onClick={submit}
            >
              Send
            </Button>
          </div>
        </>
      )}
      <div className={styles.tools} role="toolbar" aria-label="What you can do with the agent">
        <input
          ref={picker}
          type="file"
          multiple
          hidden
          aria-label="Files to attach"
          onChange={async (event) => {
            const { currentTarget } = event;
            await putFiles(currentTarget.files);
            currentTarget.value = '';
          }}
        />
        {!isAsking && (
          <>
            {isNarrow ? (
              <IconButton
                label="Attach"
                icon={Paperclip}
                disabled={isAway || attach.isPending}
                onClick={choose}
              />
            ) : (
              <Button
                variant="quiet"
                icon={Paperclip}
                pending={attach.isPending}
                disabled={isAway}
                onClick={choose}
              >
                Attach
              </Button>
            )}
            <Menu
              trigger={
                isNarrow ? (
                  <IconButton label="Commands" icon={SquareSlash} />
                ) : (
                  <Button variant="quiet" icon={SquareSlash}>
                    Commands
                  </Button>
                )
              }
            >
              {commands.map(({ command, does }) => (
                <MenuItem key={command} onSelect={() => chooseCommand(command)}>
                  {`${command}: ${does.toLowerCase()}`}
                </MenuItem>
              ))}
            </Menu>
          </>
        )}
        <Button variant="quiet" icon={isNarrow ? undefined : Shield} onClick={openSettings}>
          {permissions ? permissionWords[permissions].label : 'Mode'}
        </Button>
        <Button variant="quiet" icon={isNarrow ? undefined : Cpu} onClick={openSettings}>
          {model ?? (agent.outside ? 'Model' : 'Default model')}
        </Button>
        {isBusy && (
          <span className={styles.stop}>
            <Button
              variant="danger"
              icon={Square}
              pending={interrupt.isPending}
              onClick={() => interrupt.mutate({ params })}
            >
              Stop
            </Button>
          </span>
        )}
      </div>
      {isChoosing && (
        <AgentSettingsDialog
          workspaceId={workspaceId}
          agent={agent}
          onClose={() => setChoosing(false)}
          onShowTerminal={onShowTerminal}
        />
      )}
    </div>
  );
}

const nameOf = (path: string) => path.split('/').at(-1) ?? path;

/** As text, without the words in front that say what kind of file it is. */
function contentOf(file: File): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
  return promise;
}
