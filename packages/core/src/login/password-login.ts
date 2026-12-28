import { createHash, timingSafeEqual } from 'node:crypto';
import type { Clock } from '../ports/clock';
import type { LoginStore } from '../ports/hub-repositories';
import type { PasswordHasher } from '../ports/password-hasher';
import { done, type Result, refused } from '../result';
import { createAttemptLimit } from './attempt-limit';
import { endSessions, startSession } from './sessions';

interface Options {
  store: LoginStore;
  hasher: PasswordHasher;
  clock: Clock;
  /** Shown only in the hub's log, which proves that whoever enters it owns the hub. */
  setupCode: string;
}

type SignedIn = Result<{ token: string }>;

/** Signing in returns the token for the browser. */
export function createPasswordLogin({ store, hasher, clock, setupCode }: Options) {
  const { passwords, sessions } = store;
  const limit = createAttemptLimit(clock);
  let guessedHash: string | undefined;

  async function whenAllowed<Value>(attempt: () => Promise<Result<Value>>): Promise<Result<Value>> {
    const start = limit.begin();
    return start.allowed ? attempt() : tooManyAttempts(start.waitSeconds);
  }

  /** Checking a password takes a while, in which it can be changed here or by another process. */
  function ifStillCurrent<Value>(hash: string, act: () => Value): Result<Value> {
    const result = store.atomically(() =>
      passwords.read() === hash ? done(act()) : changedMeanwhile(),
    );
    if (result.ok) limit.succeed();
    return result;
  }

  function readHash(): string | undefined {
    const hash = passwords.read();
    // Failures against a password that was reset meanwhile say nothing about the new one.
    if (hash !== guessedHash) limit.succeed();
    guessedHash = hash;
    return hash;
  }

  return {
    isSetUp: () => passwords.read() !== undefined,

    setUp(code: string, password: string, device: string): Promise<SignedIn> {
      if (passwords.read() !== undefined) return Promise.resolve(alreadySetUp());
      return whenAllowed(async () => {
        if (!isSame(code, setupCode)) {
          return refused(
            'forbidden',
            'This is not the setup code from the latest start of the hub.',
          );
        }
        const hash = await hasher.hash(password);
        const result = store.atomically(() =>
          passwords.saveFirst(hash)
            ? done({ token: startSession({ sessions, clock }, device) })
            : alreadySetUp(),
        );
        if (result.ok) limit.succeed();
        return result;
      });
    },

    logIn(password: string, device: string): Promise<SignedIn> {
      const hash = readHash();
      if (hash === undefined) {
        return Promise.resolve(notSetUp());
      }
      return whenAllowed(async () => {
        if (!(await hasher.verify(password, hash))) {
          return refused('forbidden', 'Wrong password.');
        }
        return ifStillCurrent(hash, () => ({
          token: startSession({ sessions, clock }, device),
        }));
      });
    },

    /** Ends every session except `keptSessionId`. */
    change(
      current: string,
      password: string,
      keptSessionId: string,
    ): Promise<Result<{ done: true }>> {
      const hash = readHash();
      if (hash === undefined) return Promise.resolve(notSetUp());
      return whenAllowed(async () => {
        if (!(await hasher.verify(current, hash))) {
          return refused('forbidden', 'The current password is wrong.');
        }
        const newHash = await hasher.hash(password);
        return ifStillCurrent(hash, () => {
          passwords.replace(newHash);
          endSessions(sessions, keptSessionId);
          return { done: true };
        });
      });
    },
  };
}

function alreadySetUp() {
  return refused('conflict', 'The hub is already set up. Sign in instead.');
}

function changedMeanwhile() {
  return refused('conflict', 'The password was just changed. Use the new one.');
}

function notSetUp() {
  return refused('conflict', 'The hub has not been set up yet.');
}

function tooManyAttempts(waitSeconds: number) {
  const [count, unit] =
    waitSeconds > 60 ? [Math.ceil(waitSeconds / 60), 'minute'] : [waitSeconds, 'second'];
  const wait = `${count} ${unit}${count === 1 ? '' : 's'}`;
  return refused('too_many_attempts', `Too many attempts. Try again in ${wait}.`);
}

// Hashing first gives both the same length, which timingSafeEqual needs.
function isSame(a: string, b: string): boolean {
  const digest = (text: string) => createHash('sha256').update(text).digest();
  return timingSafeEqual(digest(a), digest(b));
}
