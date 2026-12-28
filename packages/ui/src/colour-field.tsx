import { useId } from 'react';
import styles from './colour-field.module.css';
import { type WorkspaceColour, workspaceColours } from './workspace-colours';

interface ColourFieldProps {
  label: string;
  /** The form field it is sent as. */
  name: string;
  defaultValue: WorkspaceColour;
}

/** Chooses a workspace colour. Each is named, for whoever can't tell two apart. */
export function ColourField({ label, name, defaultValue }: ColourFieldProps) {
  const id = useId();
  return (
    <div role="radiogroup" aria-labelledby={id} className={styles.field}>
      <span id={id} className={styles.label}>
        {label}
      </span>
      <div className={styles.colours}>
        {workspaceColours.map((colour) => (
          <label key={colour} className={styles.colour}>
            <input
              type="radio"
              name={name}
              value={colour}
              defaultChecked={colour === defaultValue}
            />
            <ColourSwatch colour={colour} />
            {colour}
          </label>
        ))}
      </div>
    </div>
  );
}

export function ColourSwatch({ colour }: { colour: WorkspaceColour }) {
  return <span className={styles.swatch} data-workspace-colour={colour} aria-hidden />;
}
