import type { AgentQuestion } from '@eng/contracts';
import type { ShownQuestion } from './question';

/** Someone who types in the terminal may be answering there. */
const quietMs = 400;

/**
 * Keeps apart what several pages, workspaces and requests do with one terminal, so that no key
 * meets a screen that it was not meant for.
 */
export function createGuard() {
  let asked: { shows: string; id: string; isAnswered: boolean } | undefined;
  let typedAt = Number.NEGATIVE_INFINITY;
  const inTurn = createTurns();

  return {
    /** Runs what reads the screen or presses keys, one after the other. */
    inTurn,
    /** The same for prompts, which may wait long for a person who types. */
    promptInTurn: createTurns(),

    /**
     * Names what is on the screen. The same question gets another name once something shows that
     * it is a new one. Null for one that was answered, and stays until the screen moves on.
     */
    see(shown: ShownQuestion | null, turn: string): AgentQuestion | null {
      if (!shown) {
        asked = undefined;
        return null;
      }
      const shows = JSON.stringify([turn, shown]);
      if (asked?.shows !== shows) asked = { shows, id: crypto.randomUUID(), isAnswered: false };
      const { answered, ...question } = shown;
      return asked.isAnswered ? null : { id: asked.id, ...question };
    },
    /** Nothing more is accepted for the question that was seen last. */
    close() {
      if (asked) asked.isAnswered = true;
    },
    /** Nothing came of the press, so what is still shown can be answered again, as a new one. */
    reopen() {
      asked = undefined;
    },
    /** It was answered, and the screen still shows it. */
    isMovingOn: () => asked?.isAnswered === true,

    type(write: () => void): void {
      void inTurn(async () => {
        typedAt = performance.now();
        write();
      });
    },
    untilQuiet: () => Bun.sleep(Math.max(0, typedAt + quietMs - performance.now())),
  };
}

export type Guard = ReturnType<typeof createGuard>;

function createTurns() {
  let last: Promise<unknown> = Promise.resolve();
  return <Value>(work: () => Promise<Value>): Promise<Value> => {
    const mine = last.then(work);
    last = mine.catch(() => {});
    return mine;
  };
}
