import { type Notice, noticeEventSchema, noticeSchema, noticesPath } from '@eng/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { keepSocket } from '../hub/keep-socket';
import { type HeldNotice, putAway, withEvent } from './notice-list';
import { playSound, readySound } from './sound';

const isVisible = () => document.visibilityState === 'visible';

/** What the hub tells the user while the app is open, of all workspaces. */
export function useNotices() {
  const queryClient = useQueryClient();
  const path = useLocation({ select: ({ pathname }) => pathname });
  const [held, setHeld] = useState<readonly HeldNotice[]>([]);
  const socket = useRef<ReturnType<typeof keepSocket>>(undefined);
  const shown = useRef(path);

  useEffect(() => {
    // The same news can come over the socket and as a push.
    const known = new Set<string>();
    async function add(notice: Notice) {
      const isKnown = known.has(notice.id);
      known.add(notice.id);
      // The device shows it then, with its own sound.
      if (!isKnown && !isVisible() && (await hasPush())) return;
      setHeld((before) =>
        isKnown && !before.some(({ id }) => id === notice.id)
          ? before
          : withEvent(before, { type: 'notice', notice, isNews: true }),
      );
      if (!isKnown) playSound();
    }
    const tell = () => socket.current?.send({ path: isVisible() ? shown.current : null });
    const kept = keepSocket(() => noticesPath, {
      onOpen: tell,
      onMessage(data) {
        const event = noticeEventSchema.safeParse(data);
        if (!event.success) return;
        const { data: told } = event;
        if (told.type === 'notice' && told.isNews) void add(told.notice);
        else setHeld((before) => withEvent(before, told));
      },
      // Any request shows that the session is over, and leads to signing in.
      onSignedOut: () => void queryClient.invalidateQueries(),
    });
    socket.current = kept;

    function onPush({ data }: MessageEvent) {
      const pushed = noticeSchema.safeParse(data?.notice);
      if (pushed.success) void add(pushed.data);
    }
    const onPress = () => readySound();
    const { serviceWorker } = navigator;
    serviceWorker?.addEventListener('message', onPush);
    document.addEventListener('visibilitychange', tell);
    window.addEventListener('pointerdown', onPress);
    window.addEventListener('keydown', onPress);
    return () => {
      kept.close();
      serviceWorker?.removeEventListener('message', onPush);
      document.removeEventListener('visibilitychange', tell);
      window.removeEventListener('pointerdown', onPress);
      window.removeEventListener('keydown', onPress);
    };
  }, [queryClient]);

  useEffect(() => {
    shown.current = path;
    socket.current?.send({ path: isVisible() ? path : null });
    // The user came to see it by themselves.
    setHeld((before) => putAway(before, ({ url }) => url === path));
  }, [path]);

  return {
    notices: held.filter(({ isAway }) => !isAway),
    remove: (id: string) => setHeld((before) => putAway(before, (each) => each.id === id)),
  };
}

async function hasPush(): Promise<boolean> {
  try {
    const registration = await navigator.serviceWorker?.getRegistration();
    return Boolean(await registration?.pushManager.getSubscription());
  } catch {
    return false;
  }
}
