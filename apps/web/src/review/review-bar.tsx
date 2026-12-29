import type { Remark } from '@eng/contracts';
import { ButtonLink, IconButton } from '@eng/ui';
import { Link, useSearch } from '@tanstack/react-router';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight } from 'lucide-react';
import { useWorkspace } from '../shell/workspace';
import { countRemarks } from './collect-notes';
import styles from './review-bar.module.css';

interface ReviewBarProps {
  changeId: string;
  remarks: readonly Remark[];
  onStepFinding: (step: 1 | -1) => void;
  /** Where files are shown one at a time. */
  files?: { position: string; onStep: (step: 1 | -1) => void } | undefined;
}

/** Always visible: how far the review is, and the way to finish it. */
export function ReviewBar({ changeId, remarks, onStepFinding, files }: ReviewBarProps) {
  const { id: workspaceId } = useWorkspace();
  const { list } = useSearch({ from: '/w/$workspaceId/data/reviews/$changeId' });
  const hasFindings = remarks.some(({ author }) => author === 'ai');
  return (
    <section className={styles.bar} aria-label="Review">
      {files && (
        <div className={styles.steps}>
          <IconButton label="Previous file" icon={ChevronLeft} onClick={() => files.onStep(-1)} />
          <span className={styles.position}>{files.position}</span>
          <IconButton label="Next file" icon={ChevronRight} onClick={() => files.onStep(1)} />
        </div>
      )}
      {hasFindings && (
        <div className={styles.steps}>
          <IconButton label="Previous finding" icon={ArrowUp} onClick={() => onStepFinding(-1)} />
          <IconButton label="Next finding" icon={ArrowDown} onClick={() => onStepFinding(1)} />
        </div>
      )}
      <p className={styles.counts} role="status">
        {describe(remarks, hasFindings)}
      </p>
      <ButtonLink
        variant="main"
        link={
          <Link
            to="/w/$workspaceId/reviews/$changeId/submit"
            params={{ workspaceId, changeId }}
            search={{ list }}
          />
        }
      >
        Review and submit
      </ButtonLink>
    </section>
  );
}

function describe(remarks: readonly Remark[], hasFindings: boolean): string {
  const { accepted, dismissed, undecided, fixed } = countRemarks(remarks);
  if (hasFindings) {
    const closed = `${dismissed} dismissed${fixed > 0 ? `, ${fixed} fixed` : ''}`;
    return `${accepted} accepted, ${closed}, ${undecided} undecided`;
  }
  if (accepted === 0) return 'No comments to post yet';
  return accepted === 1 ? '1 comment to post' : `${accepted} comments to post`;
}
