import {
  type Agent,
  agentTools,
  attachFileRoute,
  interruptAgentRoute,
  largestAttachment,
  sendPromptRoute,
  sendWaitingRoute,
} from '@eng/contracts';
import { Button, Dialog, IconButton, Notice, TextArea } from '@eng/ui';
import {
  Cpu,
  ListPlus,
  Paperclip,
  Plus,
  SendHorizontal,
  Shield,
  Square,
  SquareSlash,
  X,
} from 'lucide-react';
import { type ClipboardEvent, type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import { useDraft } from '../shared/use-draft';
import { useMedia } from '../shared/use-media';
import { AgentSettingsDialog } from './agent-settings-dialog';
import { permissionText } from './agent-words';
import {
  clipboardFiles,
  expandInlineAttachments,
  isImageFile,
  isImagePath,
  previewOf,
  rememberPreview,
} from './attached-images';
import { CommandRows, CommandsDialog, findCommands, useCommands, useHighlight } from './commands';
import styles from './composer.module.css';
import { enterDoes } from './keys';
import { useAgentSettings } from './use-agent-settings';
import { useMeantPresses } from './use-meant-presses';
import { usePhone } from './use-phone';
import { WaitingPrompts } from './waiting-prompts';

export interface SentPrompt {
  text: string;
  /** It goes there once the agent is done. */
  isWaiting: boolean;
  /** What a command only wrote on the screen. */
  said: string | null;
}

interface ComposerProps {
  workspaceId: string;
  agent: Agent;
  /** A command is on its way. What it opens can be there before the answer is. */
  onCommand: () => void;
  onSent: (sent: SentPrompt) => void;
  /** Files dropped anywhere onto the chat panel, handed to the composer to attach. */
  droppedFiles?: readonly File[] | undefined;
  onDroppedHandled?: (() => void) | undefined;
}

/** One command that is still being typed. */
const typedCommand = /^[/$]\S*$/;
const isCommand = (text: string) => /^[/$]/.test(text);
const isMac = /mac/i.test(navigator.platform);

/** Everything the user can tell an agent, as a box and buttons. What is typed is kept until it was sent. */
export function Composer({
  workspaceId,
  agent,
  onCommand,
  onSent,
  droppedFiles,
  onDroppedHandled,
}: ComposerProps) {
  const { id, tool, state, waiting } = agent;
  const params = { workspaceId, agentId: id };
  const { settingsCommands, sendsNow } = agentTools[tool];
  const draft = useDraft(`agent.${id}`, '');
  /** Where the files are on its machine, one on each line. */
  const attached = useDraft(`agent-files.${id}`, '');
  /** What a try to send it was called, so that trying again after a lost answer sends it once. */
  const tried = useDraft(`agent-sent.${id}`, '');
  const files = attached.text.split('\n').filter(Boolean);
  const [dialog, setDialog] = useState<'settings' | 'commands' | 'more'>();
  const [viewing, setViewing] = useState<{ path: string; src: string }>();
  /** The text for which the user closed the list of commands. */
  const [closedFor, setClosedFor] = useState<string>();
  const [tooLarge, setTooLarge] = useState<string>();
  const picker = useRef<HTMLInputElement>(null);
  const box = useRef<HTMLDivElement>(null);
  const send = useHubMutation(sendPromptRoute);
  const sendWaiting = useHubMutation(sendWaitingRoute);
  const attach = useHubMutation(attachFileRoute);
  const interrupt = useHubMutation(interruptAgentRoute);
  const { settings } = useAgentSettings(workspaceId, agent);
  const isPhone = usePhone();
  const isTouch = useMedia('(pointer: coarse)');
  const isWorking = state === 'working';
  /** It goes there later. */
  const isQueued = isWorking || state === 'needs_you';
  const isAway = state === 'offline';
  const isEmpty = draft.text.trim() === '' && files.length === 0;
  const cannotSend = isEmpty || isAway || attach.isPending;
  // On a phone it takes the place of the button that sends.
  const isStopFirst = isPhone && isWorking && isEmpty;
  const { watch, isMeant } = useMeantPresses(isStopFirst ? 'stop' : undefined);

  const isTypingCommand = typedCommand.test(draft.text) && draft.text !== closedFor;
  const commands = useCommands(workspaceId, id, isTypingCommand);
  const found = isTypingCommand ? findCommands(commands.data?.commands ?? [], draft.text) : [];
  const { index, move } = useHighlight(found.length, draft.text);
  const highlighted = found[index]?.command;

  const problem =
    send.error?.message ??
    tooLarge ??
    attach.error?.message ??
    interrupt.error?.message ??
    sendWaiting.error?.message;
  const modeText = settings ? permissionText(settings.permissions) : 'Mode';
  const modelText = settings?.model ?? (agent.outside ? 'Model not known' : 'Default model');

  function submit(when: 'now' | 'in_turn') {
    if (cannotSend || send.isPending) return;
    const typed = draft.text.trim();
    if (files.length === 0 && settingsCommands.includes(typed)) {
      draft.discard();
      setDialog('settings');
      return;
    }
    const text = expandInlineAttachments(typed, files);
    const [triedId = '', triedText] = tried.text.split(/ ([\s\S]*)/, 2);
    const promptId = triedText === text ? triedId : crypto.randomUUID();
    tried.change(`${promptId} ${text}`);
    if (isCommand(text)) onCommand();
    send.mutate(
      { params, body: { text, when, promptId } },
      {
        onSuccess(answer) {
          draft.discard();
          attached.discard();
          tried.discard();
          onSent({ text: [typed, ...files.map(nameOf)].join('\n'), ...answer });
        },
      },
    );
  }

  function openModels() {
    setDialog(undefined);
    onCommand();
    const text = '/model';
    send.mutate(
      { params, body: { text, when: 'in_turn', promptId: crypto.randomUUID() } },
      { onSuccess: (answer) => onSent({ text, ...answer }) },
    );
  }

  const focusBox = () => setTimeout(() => box.current?.querySelector('textarea')?.focus());

  function chooseCommand(command: string) {
    setDialog(undefined);
    if (settingsCommands.includes(command)) {
      if (isTypingCommand) draft.discard();
      setDialog('settings');
      return;
    }
    draft.change(isTypingCommand ? `${command} ` : `${command} ${draft.text}`);
    // After the list has given the focus back.
    focusBox();
  }

  function pressKey(event: KeyboardEvent) {
    const { key } = event;
    const { isComposing } = event.nativeEvent;
    if (found.length > 0 && highlighted && !isComposing) {
      const step = { ArrowDown: 1, ArrowUp: -1 }[key];
      if (step) {
        event.preventDefault();
        move(step);
        return;
      }
      if (key === 'Escape') {
        event.preventDefault();
        setClosedFor(draft.text);
        return;
      }
      const isChosen = key === 'Tab' || (key === 'Enter' && !event.shiftKey);
      if (isChosen && highlighted !== draft.text) {
        event.preventDefault();
        if (!event.repeat) chooseCommand(highlighted);
        return;
      }
    }
    const does = enterDoes({ ...pressedIn(event), isComposing }, isTouch);
    if (!does) return;
    event.preventDefault();
    if (does === 'later') submit('in_turn');
    else if (does === 'now' && !isEmpty) submit(isWorking ? 'now' : 'in_turn');
    else if (does === 'now' && waiting.length > 0 && !sendWaiting.isPending) {
      sendWaiting.mutate({ params, body: { promptId: null } });
    }
  }

  function insertTokenAtCursor(token: string) {
    const textarea = box.current?.querySelector('textarea');
    const current = draft.text;
    const start = textarea?.selectionStart ?? current.length;
    const end = textarea?.selectionEnd ?? current.length;
    const before = current.slice(0, start);
    const after = current.slice(end);
    const padBefore = before.length > 0 && !/\s$/.test(before) ? ' ' : '';
    const padAfter = after.length > 0 && !/^\s/.test(after) ? ' ' : '';
    const inserted = `${padBefore}${token}${padAfter}`;
    draft.change(`${before}${inserted}${after}`);
    const nextPos = start + inserted.length;
    setTimeout(() => {
      if (textarea) {
        textarea.focus();
        textarea.setSelectionRange(nextPos, nextPos);
      }
    });
  }

  async function putFiles(chosen: FileList | readonly File[] | null) {
    setTooLarge(undefined);
    let paths = attached.text;
    let count = paths.split('\n').filter(Boolean).length;
    for (const file of chosen ?? []) {
      if (file.size > largestAttachment) {
        setTooLarge(`${file.name} is larger than 5 MB.`);
        continue;
      }
      const dataUrl = await dataUrlOf(file);
      const content = dataUrl.split(',')[1] ?? '';
      const put = await attach
        .mutateAsync({ params, body: { name: file.name, content } })
        .catch(() => undefined);
      if (!put) return;
      count += 1;
      if (isImageFile(file)) {
        rememberPreview(put.path, dataUrl);
        insertTokenAtCursor(`[Image #${count}]`);
      }
      paths = `${paths}\n${put.path}`.trim();
      attached.change(paths);
    }
  }

  function handlePaste(event: ClipboardEvent<HTMLTextAreaElement>) {
    if (isAway) return;
    const pasted = clipboardFiles(event.clipboardData);
    if (pasted.length === 0) return;
    if (!event.clipboardData.getData('text/plain')) event.preventDefault();
    void putFiles(pasted);
  }

  // biome-ignore lint/correctness/useExhaustiveDependencies: only run when new files are dropped.
  useEffect(() => {
    if (!droppedFiles || droppedFiles.length === 0 || isAway) return;
    onDroppedHandled?.();
    void putFiles(droppedFiles);
  }, [droppedFiles]);

  const chooseFiles = () => {
    setDialog(undefined);
    picker.current?.click();
  };
  const stop = (
    <Button
      variant="danger"
      icon={Square}
      pending={interrupt.isPending}
      onClick={() => {
        if (!isStopFirst || isMeant()) interrupt.mutate({ params });
      }}
    >
      Stop
    </Button>
  );
  const nowMeans = sendsNow === 'stops' ? 'stops what it does first' : 'reaches it as it works';
  const ctrl = isMac ? 'Cmd+Enter' : 'Ctrl+Enter';
  const hint = isAway
    ? undefined
    : state === 'needs_you'
      ? 'It asks something first. What you send waits until that is answered.'
      : isTouch
        ? isWorking && !isEmpty && `Queue waits until it is done. Send now ${nowMeans}.`
        : !isWorking
          ? 'Enter sends. Shift+Enter makes a new line.'
          : !isEmpty
            ? `Enter queues it until the agent is done. ${ctrl} sends it now, which ${nowMeans}.`
            : waiting.length > 0
              ? `${ctrl} sends what waits now, which ${nowMeans}.`
              : 'Enter queues a message until the agent is done.';

  return (
    <div className={styles.composer}>
      {problem && (
        <Notice kind="error" title={problem}>
          {send.error && 'Your text is still here.'}
        </Notice>
      )}
      <WaitingPrompts
        workspaceId={workspaceId}
        agent={agent}
        inBox={send.isPending ? send.variables.body.promptId : undefined}
        onTakenBack={(text) => {
          draft.change([draft.text.trim(), text].filter(Boolean).join('\n\n'));
          if (!isTouch) focusBox();
        }}
      />
      {files.length > 0 && (
        <ul className={styles.files} aria-label="Attached files">
          {files.map((path, index) => {
            const label = isImagePath(path) ? `Image #${index + 1}` : nameOf(path);
            const src = isImagePath(path) ? previewOf(path) : undefined;
            return (
              <li key={path} className={src ? styles.imageChip : undefined}>
                {src ? (
                  <button
                    type="button"
                    className={styles.thumbButton}
                    onClick={() => setViewing({ path, src })}
                  >
                    <img src={src} alt={label} className={styles.thumb} />
                    <span>{label}</span>
                  </button>
                ) : (
                  <span>{label}</span>
                )}
                <IconButton
                  label={`Leave out ${label}`}
                  icon={X}
                  onClick={() => {
                    attached.change(files.filter((each) => each !== path).join('\n'));
                    if (isImagePath(path)) {
                      draft.change(
                        draft.text
                          .replaceAll(`[Image #${index + 1}]`, '')
                          .replace(/[ \t]{2,}/g, ' ')
                          .trim(),
                      );
                    }
                  }}
                />
              </li>
            );
          })}
        </ul>
      )}
      {isTypingCommand && (found.length > 0 || commands.isPending) && (
        <div className={styles.commands}>
          {found.length > 0 ? (
            <CommandRows
              id="typed-commands"
              commands={found}
              highlighted={index}
              onChoose={chooseCommand}
            />
          ) : (
            <p role="status">Reading the commands</p>
          )}
        </div>
      )}
      <div ref={box} className={styles.row} {...watch}>
        {isPhone && (
          <IconButton label="More to send" icon={Plus} onClick={() => setDialog('more')} />
        )}
        <TextArea
          label="Prompt"
          hideLabel
          placeholder={isWorking ? 'Tell it what to do next' : 'Tell it what to do'}
          rows={1}
          enterKeyHint={isTouch ? 'enter' : 'send'}
          {...(found.length > 0 && {
            role: 'combobox',
            'aria-expanded': true,
            'aria-controls': 'typed-commands',
            'aria-activedescendant': `typed-commands-${index}`,
          })}
          autoComplete="off"
          value={draft.text}
          readOnly={send.isPending}
          onChange={(event) => draft.change(event.target.value)}
          onKeyDown={pressKey}
          onPaste={handlePaste}
        />
        {isStopFirst ? (
          stop
        ) : (
          <Button
            variant="main"
            icon={isQueued ? ListPlus : SendHorizontal}
            disabled={cannotSend}
            pending={send.isPending && send.variables.body.when === 'in_turn'}
            onClick={() => submit('in_turn')}
          >
            {isQueued ? 'Queue' : 'Send'}
          </Button>
        )}
        {isWorking && !isEmpty && (
          <span className={styles.now}>
            <Button
              icon={SendHorizontal}
              disabled={cannotSend}
              pending={send.isPending && send.variables.body.when === 'now'}
              onClick={() => submit('now')}
            >
              Send now
            </Button>
          </span>
        )}
        {isPhone && (
          <button type="button" className={styles.settings} onClick={() => setDialog('settings')}>
            {modeText}, {modelText}
          </button>
        )}
      </div>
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
      {!isPhone && (
        <div className={styles.tools} role="toolbar" aria-label="What you can do with the agent">
          <Button
            variant="quiet"
            icon={Paperclip}
            pending={attach.isPending}
            disabled={isAway}
            onClick={chooseFiles}
          >
            Attach
          </Button>
          <Button variant="quiet" icon={SquareSlash} onClick={() => setDialog('commands')}>
            Commands
          </Button>
          <Button variant="quiet" icon={Shield} onClick={() => setDialog('settings')}>
            {modeText}
          </Button>
          <Button variant="quiet" icon={Cpu} onClick={() => setDialog('settings')}>
            {modelText}
          </Button>
          {isWorking && <span className={styles.stop}>{stop}</span>}
        </div>
      )}
      {hint && <p className={styles.hint}>{hint}</p>}
      {dialog === 'more' && (
        <Dialog title="More to send" open onOpenChange={() => setDialog(undefined)}>
          <div className={styles.more}>
            <Button icon={Paperclip} disabled={isAway} onClick={chooseFiles}>
              Attach a file or photo
            </Button>
            <Button icon={SquareSlash} onClick={() => setDialog('commands')}>
              Commands
            </Button>
            <Button icon={Shield} onClick={() => setDialog('settings')}>
              {`Mode: ${modeText}`}
            </Button>
            <Button icon={Cpu} onClick={() => setDialog('settings')}>
              {`Model: ${modelText}`}
            </Button>
          </div>
        </Dialog>
      )}
      {dialog === 'commands' && (
        <CommandsDialog
          workspaceId={workspaceId}
          agentId={id}
          onChoose={chooseCommand}
          onClose={() => setDialog(undefined)}
        />
      )}
      {dialog === 'settings' && (
        <AgentSettingsDialog
          workspaceId={workspaceId}
          agent={agent}
          onClose={() => setDialog(undefined)}
          onOpenModels={openModels}
        />
      )}
      {viewing && (
        <Dialog
          title={nameOf(viewing.path)}
          size="full"
          open
          onOpenChange={() => setViewing(undefined)}
        >
          <img src={viewing.src} alt={nameOf(viewing.path)} className={styles.lightboxImage} />
        </Dialog>
      )}
    </div>
  );
}

const pressedIn = ({ key, shiftKey, ctrlKey, metaKey, repeat }: KeyboardEvent) => ({
  ...{ key, shiftKey, ctrlKey, metaKey, repeat },
});

const nameOf = (path: string) => path.split('/').at(-1) ?? path;

/** Full data URL so we can upload the base64 payload and preview images locally. */
function dataUrlOf(file: File): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
  return promise;
}

/** As large as the real one, before it is known what the agent is. */
export function ComposerPlaceholder() {
  const isPhone = usePhone();
  return (
    <div className={styles.composer}>
      <div className={styles.row}>
        {isPhone && <IconButton label="More to send" icon={Plus} disabled />}
        <TextArea label="Prompt" hideLabel placeholder="Tell it what to do" rows={1} disabled />
        <Button variant="main" icon={SendHorizontal} disabled>
          Send
        </Button>
        {isPhone && <span className={styles.settings} />}
      </div>
      {!isPhone && (
        <div className={styles.tools}>
          <Button variant="quiet" icon={Paperclip} disabled>
            Attach
          </Button>
          <Button variant="quiet" icon={SquareSlash} disabled>
            Commands
          </Button>
        </div>
      )}
    </div>
  );
}
