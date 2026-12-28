import { createHash, timingSafeEqual } from 'node:crypto';
import type { Clock } from '../ports/clock';
import type { PasswordRepository } from '../ports/hub-repositories';
import type { PasswordHasher } from '../ports/password-hasher';
import { done, type Result, refused } from '../result';
import { createAttemptLimit } from './attempt-limit';

interface Options {
  passwords: PasswordRepository;
  hasher: PasswordHasher;
  clock: Clock;
  /** Shown only in the hub's log, which proves that whoever enters it owns the hub. */
  setupCode: string;
}

export function createPasswordLogin({ passwords, hasher, clock, setupCode }: Options) {
  const limit = createAttemptLimit(clock);
  let guessedHash: string | undefined;

  function whenAllowed(attempt: () => Promise<Result<{ done: true }>>) {
    const start = limit.begin();
    return start.allowed ? attempt() : Promise.resolve(tooManyAttempts(start.waitSeconds));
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

    setUp(code: string, password: string): Promise<Result<{ done: true }>> {
      if (passwords.read() !== undefined) return Promise.resolve(alreadySetUp());
      return whenAllowed(async () => {
        if (!isSame(code, setupCode)) {
          return refused(
            'forbidden',
            'This is not the setup code from the latest start of the hub.',
          );
        }
        if (!passwords.saveFirst(await hasher.hash(password))) return alreadySetUp();
        limit.succeed();
        return done({ done: true });
      });
    },

    logIn(password: string): Promise<Result<{ done: true }>> {
      const hash = readHash();
      if (hash === undefined) {
        return Promise.resolve(notSetUp());
      }
      return whenAllowed(async () => {
        if (!(await hasher.verify(password, hash))) {
          return refused('forbidden', 'Wrong password.');
        }
        limit.succeed();
        return done({ done: true });
      });
    },

    change(current: string, password: string): Promise<Result<{ done: true }>> {
      const hash = readHash();
      if (hash === undefined) return Promise.resolve(notSetUp());
      return whenAllowed(async () => {
        if (!(await hasher.verify(current, hash))) {
          return refused('forbidden', 'The current password is wrong.');
        }
        passwords.replace(await hasher.hash(password));
        limit.succeed();
        return done({ done: true });
      });
    },
  };
}

function alreadySetUp() {
  return refused('conflict', 'The hub is already set up. Sign in instead.');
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
