import type { OpenChange } from '@eng/contracts';
import { Button, ButtonLink, Notice } from '@eng/ui';
import { Link, useSearch } from '@tanstack/react-router';
import { Eye, RefreshCw } from 'lucide-react';
import { formatAgo } from '../shared/format-time';
import { useWorkspace } from '../shell/workspace';

interface ArrivedNoticeProps {
  arrived: OpenChange | undefined;
  onShow: () => void;
}

/** Commits that came while the user was reading. */
export function ArrivedNotice({ arrived, onShow }: ArrivedNoticeProps) {
  if (!arrived) return null;
  return (
    <Notice
      kind="info"
      title="New commits arrived"
      action={
        <Button icon={RefreshCw} onClick={onShow}>
          Show the new version
        </Button>
      }
    >
      You still see the version from before. Your comments and what you are typing are kept.
    </Notice>
  );
}

interface ReviewNoticesProps {
  open: OpenChange;
  onSeen: (() => void) | undefined;
  marking: boolean;
}

/** What to know about the change before reviewing it. */
export function ReviewNotices({ open, onSeen, marking }: ReviewNoticesProps) {
  const { id: workspaceId } = useWorkspace();
  const { list } = useSearch({ from: '/w/$workspaceId/data/reviews/$changeId' });
  const { change, newCommits, submission } = open;
  const forge = change.service === 'github' ? 'GitHub' : 'GitLab';
  const outdated = open.remarks.filter((remark) => remark.outdated && !remark.posted).length;
  return (
    <>
      {open.problem && (
        <Notice kind="warning" title={open.problem}>
          You see the change as it was {formatAgo(open.readAt)}.
        </Notice>
      )}
      {!open.open && <Notice kind="info" title="This change is no longer open" />}
      {submission?.unfinished && (
        <Notice
          kind="warning"
          title={
            submission.state === 'sending'
              ? 'Your review is being posted'
              : 'Your review was only partly posted'
          }
          action={
            <ButtonLink
              link={
                <Link
                  to="/w/$workspaceId/reviews/$changeId/submit"
                  params={{ workspaceId, changeId: change.id }}
                  search={{ list }}
                />
              }
            >
              See what is left
            </ButtonLink>
          }
        />
      )}
      {!open.complete && (
        <Notice kind="warning" title={`${forge} gives only some of the files of this change`}>
          It is too large. Read the others on {forge}.
        </Notice>
      )}
      {newCommits && (
        <Notice
          kind="info"
          title={`New commits since you looked ${formatAgo(newCommits.lookedAt)}`}
          action={
            onSeen && (
              <Button icon={Eye} pending={marking} onClick={onSeen}>
                Mark as seen
              </Button>
            )
          }
        >
          {describeNews(open, newCommits.gone.length, outdated)}
        </Notice>
      )}
    </>
  );
}

function describeNews({ files }: OpenChange, gone: number, outdated: number): string {
  const changed = files.filter(
    ({ sinceLook }) => sinceLook === 'changed' || sinceLook === 'new',
  ).length;
  const sentences = [
    changed === 0
      ? 'No file is different.'
      : `${count(changed, 'file is', 'files are')} different, and new lines have a dot.`,
    gone > 0 && `${count(gone, 'file is', 'files are')} no longer part of it.`,
    outdated > 0 && `${count(outdated, 'comment is', 'comments are')} about code that changed.`,
  ];
  return sentences.filter(Boolean).join(' ');
}

const count = (number: number, one: string, many: string) =>
  number === 1 ? `1 ${one}` : `${number} ${many}`;
