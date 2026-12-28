import { Square, X } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  Checkbox,
  ConfirmDialog,
  Dialog,
  List,
  ListRow,
  PageHeader,
  Panel,
  Select,
  StatusMark,
  TextArea,
} from '../../src';
import type { Agent } from '../data';
import styles from '../gallery.module.css';
import { useSample } from '../state';
import { useWorkspace } from '../use-workspace';

const marks = {
  'needs you': <StatusMark kind="attention">Needs you</StatusMark>,
  working: <StatusMark kind="progress">Working</StatusMark>,
  done: <StatusMark kind="success">Done</StatusMark>,
  offline: <StatusMark kind="off">Offline</StatusMark>,
  stopped: <StatusMark kind="idle">Stopped</StatusMark>,
};

const machines = [
  { value: 'thinkpad', label: 'thinkpad' },
  { value: 'work-laptop', label: 'work-laptop' },
  { value: 'attic-server', label: 'attic-server (offline)', disabled: true },
] as const;

export function AgentsPage() {
  const { agents } = useWorkspace();
  const { agents: changed, setAgent } = useSample();
  const [stopping, setStopping] = useState<Agent>();
  const [starting, setStarting] = useState(false);

  return (
    <>
      <PageHeader title="Agents">
        <Button onClick={() => setStarting(true)}>Start agent</Button>
      </PageHeader>
      <Panel flush>
        <List label="Agents">
          {agents.map((agent) => {
            const state = changed[agent.id] ?? agent.state;
            const asks = state === 'needs you' ? agent.asks : undefined;
            return (
              <ListRow
                key={agent.id}
                mark={marks[state]}
                title={agent.title}
                detail={asks?.why ?? agent.where}
                meta={agent.since}
                action={
                  state === 'working' && (
                    <Button variant="danger" icon={Square} onClick={() => setStopping(agent)}>
                      Stop
                    </Button>
                  )
                }
              >
                {asks && (
                  <div className={styles.finding}>
                    <pre className={styles.output}>{asks.output}</pre>
                    <div className={styles.row}>
                      <Button variant="main" onClick={() => setAgent(agent.id, 'working')}>
                        Allow once
                      </Button>
                      <Button onClick={() => setAgent(agent.id, 'working')}>
                        Allow for this agent
                      </Button>
                      <Button
                        variant="danger"
                        icon={X}
                        onClick={() => setAgent(agent.id, 'working')}
                      >
                        Refuse
                      </Button>
                    </div>
                  </div>
                )}
              </ListRow>
            );
          })}
        </List>
      </Panel>
      <ConfirmDialog
        title="Stop this agent?"
        open={stopping !== undefined}
        onOpenChange={() => setStopping(undefined)}
        confirm={{ label: 'Stop agent', icon: Square, danger: true }}
        onConfirm={() => {
          if (stopping) setAgent(stopping.id, 'stopped');
          setStopping(undefined);
        }}
      >
        <p>
          "{stopping?.title}" stops in {stopping?.where}. Its files stay as they are. What it is
          doing right now is lost.
        </p>
      </ConfirmDialog>
      <StartAgent open={starting} onOpenChange={setStarting} />
    </>
  );
}

function StartAgent({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const [machine, setMachine] = useState<(typeof machines)[number]['value']>('thinkpad');
  return (
    <Dialog
      title="Start an agent"
      open={open}
      onOpenChange={onOpenChange}
      actions={
        <>
          <Button onClick={() => onOpenChange(false)}>Cancel</Button>
          <Button variant="main" onClick={() => onOpenChange(false)}>
            Start agent
          </Button>
        </>
      }
    >
      <TextArea label="Prompt" placeholder="What should the agent do?" />
      <Select label="Machine" options={machines} value={machine} onChange={setMachine} />
      <Checkbox
        label="Work in a new git worktree"
        hint="Keeps its changes apart from yours."
        defaultChecked
      />
    </Dialog>
  );
}
