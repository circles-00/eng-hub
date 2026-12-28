import {
  Ellipsis,
  GitPullRequest,
  Pencil,
  Play,
  RefreshCw,
  Square,
  Trash2,
  WrapText,
} from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Checkbox,
  Dialog,
  ExternalLink,
  IconButton,
  Link,
  Menu,
  MenuChoices,
  MenuItem,
  MenuSeparator,
  Select,
  Switch,
  TextArea,
  TextField,
  Tooltip,
} from '../src';
import styles from './gallery.module.css';
import { Section } from './section';

const longBranch =
  'feature/FS-12045-migrate-campaign-deliverable-revisions-to-the-new-approval-flow-without-downtime';

const machines = [
  { value: 'thinkpad', label: 'thinkpad' },
  { value: 'work', label: 'work-laptop-with-a-very-long-tailnet-name.example.ts.net' },
  { value: 'attic', label: 'attic-server (offline)', disabled: true },
] as const;

const workspaces = [
  { value: 'millwork', label: 'Millwork' },
  { value: 'side', label: 'Side projects' },
] as const;

export function Buttons() {
  const [wrap, setWrap] = useState(true);
  const [checking, setChecking] = useState(false);

  return (
    <Section title="Buttons and links">
      <div className={styles.row}>
        <Button variant="main">Post 4 comments</Button>
        <Button>Start review</Button>
        <Button variant="danger">Stop agent</Button>
        <Button icon={Play}>Start timer</Button>
      </div>
      <div className={styles.row}>
        <Button variant="main" pending>
          Post 4 comments
        </Button>
        <Button pending>Start review</Button>
        <Button variant="danger" pending>
          Stop agent
        </Button>
        <Button icon={RefreshCw} pending={checking} onClick={() => setChecking(true)}>
          Check now
        </Button>
      </div>
      <div className={styles.row}>
        <Button variant="main" disabled>
          Post 0 comments
        </Button>
        <Button disabled>Start review</Button>
        <Button>{`Check out ${longBranch}`}</Button>
      </div>
      <div className={styles.row}>
        <IconButton
          label="Wrap long lines"
          icon={WrapText}
          aria-pressed={wrap}
          onClick={() => setWrap(!wrap)}
        />
        <IconButton label="Edit finding" icon={Pencil} />
        <IconButton label="Delete time entry" icon={Trash2} disabled />
        <Tooltip text="Last seen 4 minutes ago">
          <Button>thinkpad</Button>
        </Tooltip>
        <Link standalone>
          <a href="#agents">Open agents</a>
        </Link>
        <ExternalLink standalone href="https://example.com/millwork/web/pull/1284">
          Pull request 1284
        </ExternalLink>
      </div>
    </Section>
  );
}

export function Fields() {
  const [machine, setMachine] = useState<(typeof machines)[number]['value']>('thinkpad');

  return (
    <Section title="Fields">
      <div className={styles.fields}>
        <TextField
          label="Workspace name"
          defaultValue="Side projects"
          hint="Shown in the switcher and in notifications."
        />
        <TextField
          label="Checkout path"
          defaultValue="~/code/web"
          error="This folder is not a git repository. Choose the folder that holds .git."
        />
        <TextField label="Branch" defaultValue={longBranch} disabled />
        <Select label="Machine" options={machines} value={machine} onChange={setMachine} />
        <Select
          label="Base branch"
          options={[{ value: 'main', label: 'main' }]}
          value="main"
          onChange={() => {}}
          disabled
        />
        <TextArea label="Prompt" placeholder="What should the agent do?" />
      </div>
      <div className={styles.fields}>
        <div>
          <Checkbox label="Work in a new git worktree" defaultChecked />
          <Checkbox
            label="Also remove the branch"
            hint="It has 3 commits that are not pushed anywhere."
          />
          <Checkbox label="Post as approval" disabled />
          <Checkbox label="Include the linked ticket" checked disabled />
        </div>
        <div>
          <Switch label="Notify me when an agent needs me" defaultChecked />
          <Switch label="Quiet hours" hint="From 22:00 to 08:00, nothing is sent." />
          <Switch label="Shared rules" disabled />
          <Switch label="Workspace rules" checked disabled />
        </div>
      </div>
    </Section>
  );
}

export function Overlays() {
  const [workspace, setWorkspace] = useState<(typeof workspaces)[number]['value']>('millwork');
  const [chosen, setChosen] = useState('nothing yet');
  const [removing, setRemoving] = useState(false);
  const [starting, setStarting] = useState(false);
  const [machine, setMachine] = useState<(typeof machines)[number]['value']>('thinkpad');

  return (
    <Section title="Menu and dialog">
      <div className={styles.row}>
        <Menu trigger={<IconButton label="Agent actions" icon={Ellipsis} />}>
          <MenuItem icon={GitPullRequest} onSelect={() => setChosen('View changes')}>
            View changes
          </MenuItem>
          <MenuItem icon={Pencil} onSelect={() => setChosen('Rename')}>
            Rename
          </MenuItem>
          <MenuItem icon={RefreshCw} disabled onSelect={() => setChosen('Restart')}>
            Restart
          </MenuItem>
          <MenuSeparator />
          <MenuItem icon={Square} danger onSelect={() => setChosen('Stop agent')}>
            Stop agent
          </MenuItem>
        </Menu>
        <Menu trigger={<Button>Switch workspace</Button>}>
          <MenuChoices
            label="Workspace"
            options={workspaces}
            value={workspace}
            onChange={setWorkspace}
          />
        </Menu>
        <Button onClick={() => setRemoving(true)}>Remove worktree</Button>
        <Button onClick={() => setStarting(true)}>Start agent</Button>
        <output>Chosen: {chosen}</output>
      </div>
      <Dialog
        title="Remove this worktree?"
        description="2 changed files and 3 commits exist only here. Removing it deletes them for good."
        open={removing}
        onOpenChange={setRemoving}
        actions={
          <>
            <Button onClick={() => setRemoving(false)}>Keep it</Button>
            <Button variant="danger" onClick={() => setRemoving(false)}>
              Remove worktree
            </Button>
          </>
        }
      />
      <Dialog
        title="Start an agent on FS-12045"
        open={starting}
        onOpenChange={setStarting}
        actions={
          <>
            <Button onClick={() => setStarting(false)}>Cancel</Button>
            <Button variant="main" onClick={() => setStarting(false)}>
              Start agent
            </Button>
          </>
        }
      >
        <TextArea
          label="Prompt"
          defaultValue="Move deliverable revisions to the new approval flow. Keep the old columns until the backfill has run, and add a test for a revision that is sent twice."
        />
        <Select label="Machine" options={machines} value={machine} onChange={setMachine} />
        <Checkbox label="Work in a new git worktree" defaultChecked />
      </Dialog>
    </Section>
  );
}
