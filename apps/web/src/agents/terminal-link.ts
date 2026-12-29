import {
  type TerminalInput,
  type TerminalOutput,
  terminalOutputSchema,
  terminalPath,
} from '@eng/contracts';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { keepSocket } from '../hub/keep-socket';
import { latestListener } from './latest-listener';

type Screen = TerminalOutput & { type: 'screen' };
type Size = Omit<TerminalInput & { type: 'size' }, 'type'>;

export interface TerminalLink {
  send: (input: TerminalInput) => void;
  /** Told again by itself after each reconnection. */
  resize: (size: Size) => void;
  /** Returns how to stop. */
  onScreen: (show: (screen: Screen) => void) => () => void;
}

/** The connection to an agent's terminal, for as long as the page can be seen. */
export function useTerminalLink(workspaceId: string, agentId: string, isOn: boolean) {
  const queryClient = useQueryClient();
  const [isLive, setLive] = useState(false);
  const socket = useRef<ReturnType<typeof keepSocket>>(undefined);
  const size = useRef<Size>(undefined);
  const [screens] = useState(() => latestListener<Screen>());

  const link = useMemo((): TerminalLink => {
    const send = (input: TerminalInput) => socket.current?.send(input);
    return {
      send,
      resize(wanted) {
        size.current = wanted;
        send({ type: 'size', ...wanted });
      },
      onScreen: screens.listen,
    };
  }, [screens]);

  useEffect(() => {
    if (!isOn) return;
    const address = terminalPath
      .replace(':workspaceId', encodeURIComponent(workspaceId))
      .replace(':agentId', encodeURIComponent(agentId));
    const opened = keepSocket(() => address, {
      onlyVisible: true,
      onOpen: () => size.current && link.resize(size.current),
      onMessage(data) {
        const output = terminalOutputSchema.safeParse(data);
        if (!output.success) return;
        setLive(output.data.type === 'screen');
        if (output.data.type === 'screen') screens.tell(output.data);
      },
      onLost: () => setLive(false),
      onSignedOut: () => void queryClient.invalidateQueries(),
    });
    socket.current = opened;
    return () => {
      opened.close();
      socket.current = undefined;
      setLive(false);
    };
  }, [workspaceId, agentId, isOn, link, screens, queryClient]);

  return { link, isLive };
}
