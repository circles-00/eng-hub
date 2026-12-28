import type { Workspace } from '@eng/contracts';
import { ColourField, TextField } from '@eng/ui';

interface WorkspaceFieldsProps {
  initial: Pick<Workspace, 'name' | 'colour'>;
  nameError: string | undefined;
}

export function WorkspaceFields({ initial, nameError }: WorkspaceFieldsProps) {
  return (
    <>
      <TextField
        label="Name"
        name="name"
        defaultValue={initial.name}
        error={nameError}
        autoComplete="off"
      />
      <ColourField label="Colour" name="colour" defaultValue={initial.colour} />
    </>
  );
}
