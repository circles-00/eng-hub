import {
  Check,
  Ellipsis,
  GitPullRequest,
  Pencil,
  Play,
  RefreshCw,
  Square,
  Trash2,
  WrapText,
  X,
} from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  ExternalLink,
  IconButton,
  Link,
  Menu,
  MenuItem,
  MenuSeparator,
  Panel,
  Select,
  Switch,
  TextArea,
  TextField,
  Tooltip,
} from '../../src';
import styles from '../gallery.module.css';

const longBranch =
  'feature/SHOP-412-retry-failed-refunds-without-ever-paying-the-same-customer-twice';

const machines = [
  { value: 'thinkpad', label: 'thinkpad' },
  { value: 'work', label: 'work-laptop-with-a-very-long-name-on-the-network' },
  { value: 'attic', label: 'attic-server (offline)', disabled: true },
] as const;

export function Buttons() {
  const [wrap, setWrap] = useState(true);

  return (
    <>
      <Panel title="Levels">
        <div className={styles.row}>
          <Button variant="main">Post 4 comments</Button>
          <Button icon={Play}>Start timer</Button>
          <Button variant="quiet">Show older</Button>
        </div>
        <div className={styles.row}>
          <Button variant="approve" icon={Check}>
            Accept
          </Button>
          <Button variant="danger" icon={X}>
            Dismiss
          </Button>
          <Button variant="danger-filled" icon={Trash2}>
            Delete entry
          </Button>
        </div>
      </Panel>
      <Panel title="Working, off and long">
        <div className={styles.row}>
          <Button variant="main" pending>
            Post 4 comments
          </Button>
          <Button pending>Start timer</Button>
          <Button variant="main" disabled>
            Post 0 comments
          </Button>
          <Button disabled>Start timer</Button>
        </div>
        <div className={styles.row}>
          <Button>{`Check out ${longBranch}`}</Button>
        </div>
      </Panel>
      <Panel title="Icons and links">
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
        </div>
        <div className={styles.row}>
          <Link standalone>
            <a href="/northwind/agents">Open agents</a>
          </Link>
          <ExternalLink standalone href="https://example.com/storefront/pull/1284">
            storefront #1284
          </ExternalLink>
        </div>
      </Panel>
    </>
  );
}

export function Fields() {
  const [machine, setMachine] = useState<(typeof machines)[number]['value']>('thinkpad');

  return (
    <>
      <Panel title="Text and choices">
        <div className={styles.fields}>
          <TextField
            label="Workspace name"
            defaultValue="Side projects"
            hint="Shown in the switcher and in notifications."
          />
          <TextField
            label="Checkout path"
            defaultValue="~/code/storefront"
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
      </Panel>
      <Panel title="On and off">
        <div className={styles.fields}>
          <div>
            <Checkbox label="Work in a new git worktree" defaultChecked />
            <Checkbox
              label="Also remove the branch"
              hint="It has 3 commits that are not pushed anywhere."
            />
            <Checkbox label="Include the linked ticket" checked disabled />
          </div>
          <div>
            <Switch label="Notify me when an agent needs me" defaultChecked />
            <Switch label="Quiet hours" hint="From 22:00 to 08:00, nothing is sent." />
            <Switch label="Shared rules" disabled />
          </div>
        </div>
      </Panel>
    </>
  );
}

export function Overlays() {
  const [chosen, setChosen] = useState('nothing yet');
  const [open, setOpen] = useState<'delete' | 'changed' | 'failed'>();
  const close = () => setOpen(undefined);

  return (
    <>
      <Panel title="Menu">
        <div className={styles.row}>
          <Menu trigger={<IconButton label="Agent actions" icon={Ellipsis} />}>
            <MenuItem icon={GitPullRequest} onSelect={() => setChosen('View changes')}>
              View changes
            </MenuItem>
            <MenuItem icon={RefreshCw} disabled onSelect={() => setChosen('Restart')}>
              Restart
            </MenuItem>
            <MenuSeparator />
            <MenuItem icon={Square} danger onSelect={() => setChosen('Stop agent')}>
              Stop agent
            </MenuItem>
          </Menu>
          <output>Chosen: {chosen}</output>
        </div>
      </Panel>
      <Panel title="Confirmation">
        <div className={styles.row}>
          <Button variant="danger" icon={Trash2} onClick={() => setOpen('delete')}>
            Remove worktree
          </Button>
          <Button onClick={() => setOpen('changed')}>One that is out of date</Button>
          <Button onClick={() => setOpen('failed')}>One that failed</Button>
        </div>
      </Panel>
      <ConfirmDialog
        title="Remove this worktree?"
        open={open === 'delete'}
        onOpenChange={close}
        confirm={{ label: 'Remove worktree', icon: Trash2, danger: true }}
        onConfirm={close}
      >
        <p>
          2 changed files and 3 commits exist only in <code>{longBranch}</code> on thinkpad. They
          are deleted for good.
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        title="Move SHOP-412 to Done?"
        open={open === 'changed' || open === 'failed'}
        onOpenChange={close}
        confirm={{ label: 'Move to Done', icon: Check }}
        onConfirm={close}
        changed={open === 'changed' ? 'Priya Raman moved it to In review a moment ago' : undefined}
        problem={open === 'failed' ? 'Jira did not answer, so nothing was changed' : undefined}
      >
        <p>This changes the ticket in Jira, on northwind.atlassian.net.</p>
      </ConfirmDialog>
    </>
  );
}
