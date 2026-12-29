import type { Severity } from '@eng/contracts';
import { Button, Disclosure, ExternalLink, StatusMark } from '@eng/ui';
import { MessageSquarePlus } from 'lucide-react';
import { forgeNames } from '../reviews/change-list';
import { AiReviewSection } from './ai-review-section';
import { isToCheck, isUndecided } from './collect-notes';
import { CommentFixSection } from './comment-fix-section';
import { ConflictFixSection } from './conflict-fix-section';
import { Markdown } from './markdown';
import { SeverityMark } from './notes';
import styles from './overview.module.css';
import { useReview } from './review-context';
import { UnresolvedComments } from './unresolved-comments';

const severities: Severity[] = ['critical', 'not_blocking', 'nit'];

/** What the change is about, before its code. */
export function Overview() {
  const { open, canEdit, startComment, description: shown } = useReview();
  const { change, description, remarks } = open;
  const findings = remarks.filter(({ author }) => author === 'ai');
  const undecided = findings.filter(isUndecided).length;
  const toCheck = findings.filter(isToCheck).length;

  return (
    <div className={styles.overview}>
      <p className={styles.branches}>
        <code>{change.sourceBranch}</code> into <code>{change.targetBranch}</code>
        <ExternalLink href={change.url}>Open on {forgeNames[change.service]}</ExternalLink>
      </p>
      <CommentFixSection />
      <UnresolvedComments />
      {findings.length > 0 && (
        <div className={styles.findings}>
          {severities.map((severity) => {
            const count = findings.filter((finding) => finding.severity === severity).length;
            return (
              count > 0 && (
                <span key={severity} className={styles.count}>
                  {count} <SeverityMark severity={severity} />
                </span>
              )
            );
          })}
          {toCheck > 0 && (
            <StatusMark kind="attention">{`${toCheck} fixed, please check`}</StatusMark>
          )}
          <span>{undecided === 0 ? 'All decided' : `${undecided} to decide`}</span>
        </div>
      )}
      <ConflictFixSection />
      {description.trim() === '' ? (
        <p className={styles.none}>The author wrote no description.</p>
      ) : (
        <Disclosure title="Description" open={shown.isOpen} onOpenChange={shown.setOpen}>
          <Markdown>{description}</Markdown>
        </Disclosure>
      )}
      {canEdit && (
        <div>
          <Button icon={MessageSquarePlus} onClick={() => startComment({ kind: 'change' })}>
            Comment on the change
          </Button>
        </div>
      )}
      <AiReviewSection />
    </div>
  );
}
