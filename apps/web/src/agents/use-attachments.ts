import { attachFileRoute, largestAttachment } from '@eng/contracts';
import { type RefObject, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useHubMutation } from '../hub/queries';
import type { useDraft } from '../shared/use-draft';
import {
  addTokens,
  highestToken,
  isImagePath,
  readAttached,
  removeToken,
  tokensAfter,
  writeAttached,
} from './attached-images';

type Draft = ReturnType<typeof useDraft>;

interface Options {
  params: { workspaceId: string; agentId: string };
  /** What is typed, and where the files are. */
  draft: Draft;
  attached: Draft;
  box: RefObject<HTMLElement | null>;
}

/**
 * Files on their way to the machine and those that are there. A picture gets its number and its
 * place in the text as soon as it is chosen, and keeps them whatever else comes or goes.
 */
export function useAttachments({ params, draft, attached, box }: Options) {
  const attach = useHubMutation(attachFileRoute);
  const [uploading, setUploading] = useState(0);
  const [failed, setFailed] = useState<{ name: string; why: string }[]>([]);
  const queue = useRef(Promise.resolve());
  const lastNumber = useRef(0);
  /** Where to type next. React puts that at the end of a text that it changes. */
  const caret = useRef<number>(undefined);
  const files = readAttached(attached.text);
  const textarea = () => box.current?.querySelector('textarea') ?? undefined;

  useLayoutEffect(() => {
    if (caret.current === undefined) return;
    textarea()?.setSelectionRange(caret.current, caret.current);
    caret.current = undefined;
  });

  // A picture that was still on its way when the page was closed never arrived.
  // biome-ignore lint/correctness/useExhaustiveDependencies: only what was kept from before.
  useEffect(() => {
    const numbers = new Set(files.map(({ number }) => number));
    for (let number = highestToken(draft.text); number > 0; number -= 1) {
      if (!numbers.has(number)) draft.update((text) => removeToken(text, number).text);
    }
  }, []);

  const highestNumber = () =>
    Math.max(
      lastNumber.current,
      highestToken(draft.text),
      ...files.map((file) => file.number ?? 0),
    );

  /** Wherever it is, as the user may have copied it. */
  function takeOut(number: number) {
    const at = textarea();
    let place = at && at === document.activeElement ? at.selectionStart : undefined;
    draft.update((current) => {
      let left = removeToken(current, number);
      for (; left.length > 0; left = removeToken(left.text, number)) {
        if (place && place > left.from) place = Math.max(left.from, place - left.length);
      }
      return left.text;
    });
    caret.current = place;
  }

  function add(chosen: readonly File[]) {
    if (chosen.length === 0) return;
    if (uploading === 0) setFailed([]);
    if (uploading === 0 && files.length === 0) lastNumber.current = 0;
    const fail = (name: string, why: string) => setFailed((before) => [...before, { name, why }]);
    let number = highestNumber();
    const wanted: { file: File; number: number | null }[] = [];
    for (const file of chosen) {
      if (file.size > largestAttachment) fail(file.name, 'It is larger than 5 MB.');
      else if (isImagePath(file.name)) wanted.push({ file, number: ++number });
      else wanted.push({ file, number: null });
    }
    lastNumber.current = number;
    const numbers = wanted.flatMap((each) => each.number ?? []);
    if (numbers.length > 0) {
      const at = textarea();
      draft.update((text) => {
        const from = at?.selectionStart ?? text.length;
        const added = addTokens(text, { from, to: at?.selectionEnd ?? from }, numbers);
        caret.current = added.caret;
        return added.text;
      });
      at?.focus();
    }

    setUploading((count) => count + wanted.length);
    // One after the other, so that they stay in the order in which they were chosen.
    queue.current = queue.current.then(async () => {
      for (const { file, number } of wanted) {
        try {
          const body = { name: file.name, content: await base64Of(file) };
          const { path } = await attach.mutateAsync({ params, body });
          attached.update((text) => writeAttached([...readAttached(text), { number, path }]));
        } catch (error) {
          if (number) takeOut(number);
          fail(file.name, error instanceof Error ? error.message : 'It could not be read.');
        }
        setUploading((count) => count - 1);
      }
    });
  }

  return {
    files,
    isUploading: uploading > 0,
    failed,
    add,
    remove(path: string) {
      const file = files.find((each) => each.path === path);
      attached.update((text) =>
        writeAttached(readAttached(text).filter((each) => each.path !== path)),
      );
      if (file?.number) takeOut(file.number);
    },
    /** To be called when a message leaves. Gives what to do once it arrived. */
    startSending() {
      const sent = new Set(files.map(({ path }) => path));
      const last = highestNumber();
      return () => {
        // What was chosen meanwhile belongs to the next one.
        attached.update((text) =>
          writeAttached(readAttached(text).filter(({ path }) => !sent.has(path))),
        );
        draft.update((text) => tokensAfter(text, last));
      };
    },
  };
}

function base64Of(file: File): Promise<string> {
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result).split(',')[1] ?? '');
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
  return promise;
}
