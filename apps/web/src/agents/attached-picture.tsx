import { type Agent, readPictureRoute } from '@eng/contracts';
import { Dialog } from '@eng/ui';
import { Image as ImageIcon } from 'lucide-react';
import { createContext, useContext, useEffect, useRef, useState } from 'react';
import { addressOf, callHub } from '../hub/call-hub';
import styles from './attached-picture.module.css';

/** The agent whose pictures show in what it surrounds. Without one there are only their names. */
export const PicturesOf = createContext<{ workspaceId: string; agent: Agent } | undefined>(
  undefined,
);

interface AttachedPictureProps {
  path: string;
  label: string;
  /** In the text of a message, by itself, or inside something that has a border. */
  look: 'inline' | 'row' | 'bare';
}

/** A picture on the machine of the agent, small. A press shows all of it. */
export function AttachedPicture({ path, label, look }: AttachedPictureProps) {
  const source = useContext(PicturesOf);
  const isAway = source?.agent.state === 'offline';
  const [tries, setTries] = useState(0);
  const [problem, setProblem] = useState<string>();
  const [isOpen, setOpen] = useState(false);
  const isExplaining = useRef(false);

  // What was asleep may be there again.
  useEffect(() => {
    if (!isAway) setProblem(undefined);
  }, [isAway]);

  if (!source || problem !== undefined) {
    return (
      <span className={styles.still} data-look={look}>
        <ImageIcon size={16} aria-hidden />
        <span>{label}</span>
        {problem && <span className={styles.problem}>{problem}</span>}
      </span>
    );
  }

  const params = {
    ...{ workspaceId: source.workspaceId, agentId: source.agent.id },
    name: path.split('/').at(-1) ?? path,
  };
  const address = addressOf(readPictureRoute.path, params);

  /** The browser does not tell why it has no picture, but the hub does. */
  async function explain() {
    if (isExplaining.current) return;
    isExplaining.current = true;
    try {
      await callHub(readPictureRoute, { params });
      if (tries === 0) setTries(1);
      else setProblem('This picture is damaged.');
    } catch (error) {
      // The first sentence says why. What to do about a machine is told beside the prompt.
      const [why] = error instanceof Error ? error.message.split(/(?<=\.) /, 1) : [];
      setProblem(why ?? "This picture can't be shown.");
    } finally {
      isExplaining.current = false;
    }
  }

  return (
    <>
      <button
        type="button"
        className={styles.picture}
        data-look={look}
        onClick={() => setOpen(true)}
      >
        <img key={tries} src={address} alt="" loading="lazy" decoding="async" onError={explain} />
        <span>{label}</span>
      </button>
      {isOpen && (
        <Dialog title={label} size="full" open onOpenChange={setOpen}>
          <img src={address} alt={label} className={styles.whole} />
        </Dialog>
      )}
    </>
  );
}
