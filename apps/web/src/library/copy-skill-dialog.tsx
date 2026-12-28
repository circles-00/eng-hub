import {
  findSkillsRoute,
  importSkillRoute,
  listMachinesRoute,
  type Machine,
  machineFolderSchema,
} from '@eng/contracts';
import {
  Button,
  ButtonLink,
  Dialog,
  EmptyState,
  List,
  ListRow,
  Notice,
  Select,
  TextField,
} from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { FolderSearch, Import } from 'lucide-react';
import { useState } from 'react';
import { z } from 'zod';
import { Loaded } from '../hub/loaded';
import { hubQuery, useHubMutation, useHubRequest } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { useForm } from '../shared/use-form';
import type { LibraryDialogProps } from './new-item-dialog';

export function CopySkillDialog({ workspace, to, onClose }: LibraryDialogProps) {
  const params = { workspaceId: workspace.id };
  const query = useQuery(hubQuery(listMachinesRoute, { params }));
  return (
    <Dialog
      title={`Copy a skill to ${to === 'shared' ? 'the shared library' : workspace.name}`}
      open
      onOpenChange={onClose}
      actions={<Button onClick={onClose}>Close</Button>}
    >
      <Loaded query={query} label="Loading machines">
        {({ machines: [first, ...others] }) =>
          first ? (
            <Finder workspaceId={workspace.id} machines={[first, ...others]} to={to} />
          ) : (
            <EmptyState
              title="No machines yet"
              action={
                <ButtonLink link={<Link to="/w/$workspaceId/machines/add" params={params} />}>
                  Add machine
                </ButtonLink>
              }
            >
              Skills are copied from a machine in this workspace.
            </EmptyState>
          )
        }
      </Loaded>
    </Dialog>
  );
}

interface FinderProps extends Pick<LibraryDialogProps, 'to'> {
  workspaceId: string;
  machines: [Machine, ...Machine[]];
}

function Finder({ workspaceId, machines, to }: FinderProps) {
  const params = { workspaceId };
  const [machineId, setMachineId] = useState(machines[0].id);
  const find = useHubRequest(findSkillsRoute);
  const { errors, onSubmit } = useForm(z.object({ folder: machineFolderSchema }), (query) =>
    find.mutate({ params: { ...params, machineId }, query }),
  );
  const skills = find.data?.skills;

  return (
    <>
      <form className={layout.form} onSubmit={onSubmit} noValidate>
        <Select
          label="Machine"
          options={machines.map(({ id, device }) => ({ value: id, label: device }))}
          value={machineId}
          onChange={(id) => {
            setMachineId(id);
            find.reset();
          }}
        />
        <TextField
          label="Folder"
          name="folder"
          defaultValue="~/.claude/skills"
          hint="One skill, or a folder of them. It is only read."
          error={errors.folder}
          autoComplete="off"
          autoCapitalize="none"
          spellCheck={false}
        />
        <Button type="submit" icon={FolderSearch} pending={find.isPending}>
          Find skills
        </Button>
      </form>
      {find.error && <Notice kind="error" title={find.error.message} />}
      {skills?.length === 0 && (
        <Notice kind="info" title="No skills there">
          A skill is a folder with a file called SKILL.md.
        </Notice>
      )}
      {skills && skills.length > 0 && (
        <List label="Skills found">
          {skills.map((folder) => (
            <Found key={folder} {...{ workspaceId, machineId, folder, to }} />
          ))}
        </List>
      )}
    </>
  );
}

interface FoundProps extends Pick<LibraryDialogProps, 'to'> {
  workspaceId: string;
  machineId: string;
  folder: string;
}

function Found({ workspaceId, machineId, folder, to }: FoundProps) {
  const copy = useHubMutation(importSkillRoute);
  const name = folder.split('/').at(-1) ?? folder;
  const leftOut = copy.data?.leftOut;
  return (
    <ListRow
      title={name}
      detail={folder}
      {...(copy.data
        ? { meta: 'Copied' }
        : {
            action: (
              <Button
                icon={Import}
                aria-label={`Copy ${name}`}
                pending={copy.isPending}
                onClick={() =>
                  copy.mutate({ params: { workspaceId }, body: { machineId, folder, to } })
                }
              >
                Copy
              </Button>
            ),
          })}
    >
      {copy.error && <Notice kind="error" title={copy.error.message} />}
      {leftOut ? (
        <Notice
          kind="warning"
          title={leftOut === 1 ? '1 link was left out' : `${leftOut} links were left out`}
        >
          Links can lead outside the skill, so the hub copies only files.
        </Notice>
      ) : null}
    </ListRow>
  );
}
