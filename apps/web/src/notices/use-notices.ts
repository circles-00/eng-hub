import { type Notice, noticeEventSchema, noticeSchema, noticesPath } from '@eng/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useLocation } from '@tanstack/react-router';
import { useEffect, useRef, useState } from 'react';
import { keepSocket } from '../hub/keep-socket';
import { withEvent } from './notice-list';
import { playSound, readySound } from './sound';

const isVisible = () => document.visibilityState === 'visible';

/** What the hub tells the user while the app is open, of all workspaces. */
export function useNotices() {
  const queryClient = useQueryClient();
  const path = useLocation({ select: ({ pathname }) => pathname });
  const [notices, setNotices] = useState<readonly Notice[]>([]);
  const socket = useRef<ReturnType<typeof keepSocket>>(undefined);
  const shown = useRef(path);

  useEffect(() => {
    // The same news can come over the socket and as a push.
    const known = new Set<string>();
    async function add(notice: Notice) {
      if (known.has(notice.id)) return;
      known.add(notice.id);
      // The device shows it then, with its own sound.
      if (!isVisible() && (await hasPush())) return;
      setNotices((before) => withEvent(before, { type: 'notice', notice }));
      playSound();
    }
    const tell = () => socket.current?.send({ path: isVisible() ? shown.current : null });
    const kept = keepSocket(() => noticesPath, {
      onOpen: tell,
      onMessage(data) {
        const event = noticeEventSchema.safeParse(data);
        if (!event.success) return;
        if (event.data.type === 'notice') void add(event.data.notice);
        else {
          const { data: settled } = event;
          setNotices((before) => withEvent(before, settled));
        }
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
    setNotices((before) => before.filter(({ url }) => url !== path));
  }, [path]);

  return {
    notices,
    remove: (id: string) => setNotices((before) => before.filter((each) => each.id !== id)),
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
