import { Link, useParams } from '@tanstack/react-router';
import { Pencil, Send, Trash2 } from 'lucide-react';
import { useState } from 'react';
import {
  Button,
  ButtonLink,
  EmptyState,
  Notice,
  PageHeader,
  Panel,
  Select,
  TextArea,
} from '../../src';
import { type Finding, findings } from '../data';
import styles from '../gallery.module.css';
import { useSample } from '../state';
import { useWorkspace } from '../use-workspace';

const verdicts = [
  { value: 'comment', label: 'Comment only' },
  { value: 'changes', label: 'Ask for changes' },
  { value: 'approve', label: 'Approve' },
] as const;

export function SubmitPage() {
  const { id } = useWorkspace();
  const { change = '' } = useParams({ strict: false });
  const { decisions } = useSample();
  const [verdict, setVerdict] = useState<(typeof verdicts)[number]['value']>('changes');
  const [progress, setProgress] = useState<'ready' | 'posting' | 'posted'>('ready');
  const accepted = findings.filter((finding) => decisions[finding.id] === 'accepted');
  const files = Object.entries(Object.groupBy(accepted, (finding) => finding.file));
  const toReview = <Link to="/$workspace/reviews/$change" params={{ workspace: id, change }} />;
  const comments = `${accepted.length} ${accepted.length === 1 ? 'comment' : 'comments'}`;

  function post() {
    setProgress('posting');
    setTimeout(() => setProgress('posted'), 800);
  }

  return (
    <>
      <PageHeader
        title="Review and submit"
        detail={`storefront #${change} on GitHub`}
        back={{ label: 'Back to the change', link: toReview }}
      />
      {progress === 'posted' && (
        <Notice kind="info" title={`Posted ${comments} to storefront #${change} on GitHub`} />
      )}
      {accepted.length === 0 ? (
        <Panel flush>
          <EmptyState
            title="You have not accepted any findings"
            action={<ButtonLink link={toReview}>Back to the findings</ButtonLink>}
          >
            Only what you accept is posted.
          </EmptyState>
        </Panel>
      ) : (
        <>
          {files.map(([file, group = []]) => (
            <Panel key={file} title={file}>
              {group.map((finding) => (
                <Comment key={finding.id} finding={finding} fixed={progress !== 'ready'} />
              ))}
            </Panel>
          ))}
          {progress !== 'posted' && (
            <Panel title="Verdict">
              <div className={styles.verdict}>
                <Select
                  label="What GitHub shows with the comments"
                  options={verdicts}
                  value={verdict}
                  onChange={setVerdict}
                />
                <Button variant="main" icon={Send} pending={progress === 'posting'} onClick={post}>
                  {`Post ${comments}`}
                </Button>
              </div>
            </Panel>
          )}
        </>
      )}
    </>
  );
}

function Comment({ finding, fixed }: { finding: Finding; fixed: boolean }) {
  const { comments, editComment, decide } = useSample();
  const [editing, setEditing] = useState(false);
  const text = comments[finding.id] ?? `${finding.title}. ${finding.explanation}`;

  return (
    <div className={styles.comment}>
      <p className={styles.line}>Line {finding.line}</p>
      {editing ? (
        <TextArea
          label="Comment"
          value={text}
          onChange={(event) => editComment(finding.id, event.target.value)}
        />
      ) : (
        <p>{text}</p>
      )}
      {!fixed && (
        <div className={styles.row}>
          <Button icon={Pencil} onClick={() => setEditing(!editing)}>
            {editing ? 'Done editing' : 'Edit'}
          </Button>
          <Button variant="danger" icon={Trash2} onClick={() => decide(finding.id, undefined)}>
            Remove
          </Button>
        </div>
      )}
    </div>
  );
}
