const firstWaitMs = 1_000;
const longestWaitMs = 15_000;
/** The hub ends a socket with this when its session is over. */
const signedOut = 4401;

interface SocketUse {
  onOpen: () => void;
  onMessage: (data: unknown) => void;
  onLost?: () => void;
  onSignedOut: () => void;
  /** Lets go of it while the page can't be seen. */
  onlyVisible?: boolean;
}

/** A WebSocket to the hub that is opened again whenever it is lost, until it is closed. */
export function keepSocket(addressNow: () => string, use: SocketUse) {
  let socket: WebSocket | undefined;
  let waitMs = firstWaitMs;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const isVisible = () => document.visibilityState === 'visible';

  function connect() {
    if (use.onlyVisible && !isVisible()) return;
    const opened = new WebSocket(addressNow());
    socket = opened;
    opened.onopen = use.onOpen;
    opened.onmessage = ({ data }) => {
      waitMs = firstWaitMs;
      use.onMessage(JSON.parse(data));
    };
    opened.onclose = ({ code }) => {
      if (code === signedOut) use.onSignedOut();
      use.onLost?.();
      timer = setTimeout(connect, waitMs);
      waitMs = Math.min(waitMs * 2, longestWaitMs);
    };
  }

  function letGo() {
    clearTimeout(timer);
    if (!socket) return;
    socket.onopen = null;
    socket.onmessage = null;
    socket.onclose = null;
    socket.close();
    socket = undefined;
  }

  function onVisibility() {
    if (!isVisible()) {
      if (use.onlyVisible) {
        letGo();
        use.onLost?.();
      }
      return;
    }
    // A phone that was asleep must not wait for the timer.
    if (socket && socket.readyState !== WebSocket.CLOSED) return;
    letGo();
    connect();
  }

  connect();
  document.addEventListener('visibilitychange', onVisibility);
  return {
    /** Does nothing without a connection. Nothing is kept to be sent later. */
    send(message: unknown) {
      if (socket?.readyState === WebSocket.OPEN) socket.send(JSON.stringify(message));
    },
    /** Lets go of it and opens it anew at once. */
    reopen() {
      letGo();
      connect();
    },
    close() {
      document.removeEventListener('visibilitychange', onVisibility);
      letGo();
    },
  };
}
