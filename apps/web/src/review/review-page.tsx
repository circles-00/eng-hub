import {
  type ChangedFile,
  isClosed,
  type OpenChange,
  type Place,
  type Remark,
} from '@eng/contracts';
import {
  Button,
  ExternalIconLink,
  IconButton,
  Menu,
  MenuChoices,
  MenuItem,
  MenuSeparator,
  Notice,
  PageHeader,
  Panel,
  SidePanel,
  Switch,
} from '@eng/ui';
import { Link, useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { Keyboard, PanelLeft, PanelRight, RefreshCw, SlidersHorizontal, X } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { FixConflicts } from '../agents/fix-conflicts';
import { Loaded } from '../hub/loaded';
import { ChangeLabels, explainLabels, hasLabels } from '../reviews/change-labels';
import { describeSize, forgeNames, markOf } from '../reviews/change-list';
import { useMedia } from '../shared/use-media';
import { useWorkspacePage } from '../shell/workspace';
import { ChangePosition } from './change-position';
import { collectNotes, inOrder, isClosedNote, nextUndecided, withoutClosed } from './collect-notes';
import { folderOf, nameOf } from './describe-place';
import { DiffView, type Jump } from './diff-view';
import { FileActions, FileBadges } from './file-header';
import { FilesList } from './files-list';
import { FollowUpDialog, FollowUpPanel } from './follow-up-panel';
import { isTestFile } from './is-test-file';
import { NoteCard } from './notes';
import { NotesList } from './notes-list';
import { Overview } from './overview';
import { ReviewBar } from './review-bar';
import { type FollowUpTarget, type Review, ReviewContext } from './review-context';
import { ArrivedNotice, ReviewNotices } from './review-notices';
import styles from './review-page.module.css';
import { changeStarts, type Note, type Row } from './rows';
import { extend, placeOf, type Selection, selectRow } from './selection';
import { ShortcutsDialog, useShortcuts } from './shortcuts';
import { TypingContext, useNewTyping } from './typing-context';
import { useAiReview } from './use-ai-review';
import { useFileLines } from './use-file-lines';
import { useOpenChange } from './use-open-change';
import { useRemarks } from './use-remarks';
import { useRows } from './use-rows';
import { placeKey, typedPlaces } from './use-typed';
import { useView, type View } from './use-view';

const route = '/w/$workspaceId/data/reviews/$changeId';

export function ReviewPage() {
  const { changeId } = useParams({ from: route });
  // Nothing typed or chosen for one change may show up on the next one.
  return <LoadedReview key={changeId} changeId={changeId} />;
}

function LoadedReview({ changeId }: { changeId: string }) {
  const { list } = useSearch({ from: route });
  const { id: workspaceId } = useWorkspacePage('Review');
  const change = useOpenChange(workspaceId, changeId);
  if (change.query.data) {
    return <OpenReview change={change} open={change.query.data} list={list} />;
  }
  return (
    <div className={styles.page}>
      <div className={styles.top}>
        <PageHeader title="Review" back={backToList(workspaceId, list)} />
        <Loaded query={change.query} label="Loading the change">
          {() => null}
        </Loaded>
      </div>
    </div>
  );
}

type ListName = Parameters<typeof ChangePosition>[0]['list'];

const backToList = (workspaceId: string, list: ListName) => ({
  label: 'Back to reviews',
  link: <Link to="/w/$workspaceId/reviews" params={{ workspaceId }} search={{ list }} />,
});

interface OpenReviewProps {
  change: ReturnType<typeof useOpenChange>;
  open: OpenChange;
  list: ListName;
}

function OpenReview({ change, open, list }: OpenReviewProps) {
  const { id: workspaceId, archived } = useWorkspacePage(open.change.title);
  const { file: openPath } = useSearch({ from: route });
  const navigate = useNavigate({ from: '/w/$workspaceId/reviews/$changeId' });
  const isWide = useMedia('(min-width: 1024px)');
  const view = useView();
  const changeId = open.change.id;
  const { headCommit } = open;
  const testFiles = useMemo(() => open.files.filter(({ path }) => isTestFile(path)), [open.files]);
  const canHideTests = testFiles.length > 0 && testFiles.length < open.files.length;
  const [showsTests, setShowsTests] = useState(openPath !== undefined && isTestFile(openPath));
  const hidesTests = canHideTests && !showsTests;
  const files = useMemo(
    () => (hidesTests ? open.files.filter(({ path }) => !isTestFile(path)) : open.files),
    [open.files, hidesTests],
  );
  const canEdit = open.open && !archived;

  const lines = useFileLines(workspaceId, open);
  const remarks = useRemarks(workspaceId, changeId, change.edit);
  const ai = useAiReview(workspaceId, changeId, change.edit);
  const typing = useNewTyping(changeId);
  const [activeId, setActive] = useState<string>();
  const [chosenThreads, setChosenThreads] = useState<ReadonlySet<string>>(new Set());
  const [followUp, setFollowUp] = useState<FollowUpTarget>();
  const [selection, setSelection] = useState<Selection>();
  const [jump, setJump] = useState<Jump | undefined>(
    openPath && isWide ? { key: `file:${openPath}`, align: 'start' } : undefined,
  );
  const [collapsed, setCollapsed] = useState<Record<string, boolean | undefined>>({});
  const [isDescriptionOpen, setDescriptionOpen] = useState(() => isShort(open.description));
  const [showsKeys, setShowsKeys] = useState(false);
  const top = useRef(0);
  const cursor = useRef<string>(undefined);
  const [topPath, setTopPath] = useState<string>();

  const file = isWide ? undefined : files.find(({ path }) => path === openPath);
  const typedKeys = Object.keys(typing.typed.typed).join('\n');
  const allNotes = useMemo(
    () => collectNotes(open, typedPlaces(typedKeys.split('\n'), headCommit)),
    [open, typedKeys, headCommit],
  );
  const notes = useMemo(() => withoutClosed(allNotes), [allNotes]);
  const ordered = useMemo(() => inOrder(allNotes, open.files), [allNotes, open.files]);
  const findings = ordered.flatMap((note) =>
    note.kind === 'remark' && note.remark.author === 'ai' ? [note.remark] : [],
  );
  const fileRows = useRows({
    files: isWide ? files : file ? [file] : noFiles,
    lines,
    notes,
    split: isWide && view.layout === 'split',
    isCollapsed: ({ path, viewed, generated }) =>
      isWide && (collapsed[path] ?? (viewed || generated)),
  });
  const rows = useMemo((): Row[] => {
    if (!isWide) {
      // The page already names the file.
      const own = fileRows.filter(({ type }) => type !== 'file');
      return file ? [...own, { type: 'end', key: 'end', path: file.path, file }] : own;
    }
    const general = (notes.get('') ?? []).map(
      (note): Row => ({ type: 'note', key: `note:${note.id}`, path: '', note }),
    );
    return [{ type: 'overview', key: 'overview', path: undefined }, ...general, ...fileRows];
  }, [isWide, file, notes, fileRows]);

  useFirstLook(open, canEdit, remarks.look.mutate);

  const onTopChange = useCallback(
    (index: number) => {
      top.current = index;
      setTopPath(rows[index]?.path || undefined);
    },
    [rows],
  );
  const onJumped = useCallback(() => setJump(undefined), []);

  function openFile(path: string | undefined, replace = false) {
    if (!isWide) {
      void navigate({ search: { list, file: path }, replace });
      return;
    }
    if (!path) return;
    setJump({ key: `file:${path}`, align: 'start' });
    // The next key press is about this file, even before the page has scrolled there.
    setTopPath(path);
  }

  function reveal(note: Pick<Note, 'id' | 'place'>, align: Jump['align'] = 'note') {
    const path = note.place.kind === 'change' ? undefined : note.place.path;
    const isPart = open.files.some((each) => each.path === path);
    if (path && isPart && isTestFile(path)) setShowsTests(true);
    if (!isWide && (isPart ? path : undefined) !== file?.path) {
      openFile(isPart ? path : undefined, file !== undefined && isPart);
    }
    if (path) setCollapsed((current) => ({ ...current, [path]: false }));
    setJump({ key: `note:${note.id}`, align });
  }

  function startComment(place: Place) {
    const key = placeKey(headCommit, place);
    typing.start(key);
    setSelection(undefined);
    reveal({ id: key, place }, 'auto');
  }

  function openFollowUp(target: FollowUpTarget) {
    setFollowUp(target);
    if (isWide && !view.comments.isShown) view.comments.toggle();
  }

  function openFinding(finding: Remark | undefined) {
    if (!finding) return;
    setActive(finding.id);
    reveal(finding);
  }

  function decide(finding: Remark, wanted: 'accepted' | 'dismissed') {
    const isUndo = finding.decision === wanted;
    remarks.change.mutate({ remark: finding, decision: isUndo ? 'undecided' : wanted });
    if (!isUndo) openFinding(nextUndecided(findings, finding.id));
  }

  function checkFix(finding: Remark, fix: 'accepted' | 'rejected') {
    remarks.change.mutate({ remark: finding, fix });
    if (fix === 'accepted') openFinding(nextUndecided(findings, finding.id));
  }

  function stepFinding(step: 1 | -1) {
    const shown = findings.filter((finding) => !isClosed(finding) || finding.posted);
    const index = shown.findIndex(({ id }) => id === activeId);
    const from = index < 0 && step < 0 ? 0 : index;
    openFinding(shown.at((from + step + shown.length) % shown.length));
  }

  function stepFile(step: 1 | -1) {
    const path = isWide ? topPath : file?.path;
    const next = files[files.findIndex((each) => each.path === path) + step];
    if (next) openFile(next.path, true);
    else if (!isWide) openFile(undefined, true);
  }

  function markViewed(path: string, viewed: boolean) {
    remarks.markViewed.mutate({ commit: headCommit, path, viewed });
    setCollapsed((current) => ({ ...current, [path]: undefined }));
    if (viewed && isWide && path === topPath) setJump({ key: `file:${path}`, align: 'start' });
  }

  function stepChange(step: 1 | -1) {
    const known = rows.findIndex(({ key }) => key === cursor.current);
    // Someone who has scrolled away means what they see now.
    const from = known >= top.current && known < top.current + 60 ? known : top.current;
    const starts = changeStarts(rows);
    const index =
      step > 0 ? starts.find((start) => start > from) : starts.findLast((start) => start < from);
    const row = rows[index ?? -1];
    if (!row) return;
    cursor.current = row.key;
    setSelection(selectRow(row));
    setJump({ key: row.key, align: 'center' });
  }

  const active = findings.find(({ id }) => id === activeId);
  const canDecide = (finding: Remark | undefined): finding is Remark =>
    canEdit && finding !== undefined && !finding.posted;
  useShortcuts({
    j: () => stepChange(1),
    k: () => stepChange(-1),
    n: () => stepFinding(1),
    p: () => stepFinding(-1),
    ']': () => stepFile(1),
    '[': () => stepFile(-1),
    v() {
      const current = files.find(({ path }) => path === (isWide ? topPath : openPath));
      if (canEdit && current) markViewed(current.path, !current.viewed);
    },
    c: () => canEdit && selection && startComment(placeOf(selection)),
    f: () => {
      if (!canEdit || !open.aiReview?.canFollowUp) return;
      if (selection) {
        openFollowUp({ kind: 'place', place: placeOf(selection) });
        setSelection(undefined);
      } else if (active) {
        openFollowUp({ kind: 'finding', remark: active });
      }
    },
    a: () => canDecide(active) && decide(active, 'accepted'),
    x: () => canDecide(active) && decide(active, 'dismissed'),
    e: () => canDecide(active) && typing.start(`remark:${active.id}`, active.text),
    '?': () => setShowsKeys(true),
    ArrowDown: () => selection && setSelection(extend(rows, selection, 1)),
    ArrowUp: () => selection && setSelection(extend(rows, selection, -1)),
    Escape: () => setSelection(undefined),
  });

  const review: Review = {
    open,
    canEdit,
    description: { isOpen: isDescriptionOpen, setOpen: setDescriptionOpen },
    remarks,
    ai,
    activeId,
    setActive,
    decide,
    checkFix,
    startComment,
    openFollowUp,
    openNote(note) {
      setActive(note.id);
      reveal(note);
    },
    chosenThreads,
    setChosenThreads,
  };

  const problem = remarks.problem ?? lines.problem;
  const urgent = (
    <>
      <ArrivedNotice arrived={change.arrived} onShow={change.showArrived} />
      {problem && (
        <Notice
          kind="error"
          title={problem}
          action={
            <Button onClick={remarks.problem ? remarks.forgetProblem : lines.retry}>
              {remarks.problem ? 'Close' : 'Try again'}
            </Button>
          }
        >
          {remarks.problem && 'Your last step was not saved.'}
        </Notice>
      )}
    </>
  );
  const notices = (
    <>
      {urgent}
      {isWide && !view.files.isShown && hidesTests && (
        <Notice
          kind="info"
          title={
            testFiles.length === 1
              ? '1 test file is hidden'
              : `${testFiles.length} test files are hidden`
          }
          action={<Button onClick={() => setShowsTests(true)}>Show test files</Button>}
        />
      )}
      <ReviewNotices
        open={open}
        marking={remarks.look.isPending}
        onSeen={
          canEdit ? () => remarks.look.mutate(headCommit, { onSuccess: change.refresh }) : undefined
        }
      />
    </>
  );
  const { service, number, repository, author, size } = open.change;
  const about = `${repository} ${markOf(service)}${number} by ${author}`;
  const header = (
    <PageHeader
      title={open.change.title}
      detail={
        <>
          {size ? `${about}, ${describeSize(size)}` : about}
          {hasLabels(open.change) && (
            <div className={styles.labels}>
              <ChangeLabels change={open.change} />
              <span>{explainLabels(open.change)}</span>
              {open.change.conflicts && open.open && <FixConflicts change={open.change} />}
            </div>
          )}
        </>
      }
      back={backToList(workspaceId, list)}
    >
      <ChangePosition changeId={changeId} list={list} />
      <ExternalIconLink label={`Open on ${forgeNames[service]}`} href={open.change.url} />
      <IconButton
        label={`Refresh from ${forgeNames[service]}`}
        icon={RefreshCw}
        disabled={change.isRefreshing}
        onClick={() => void change.refresh()}
      />
      {isWide && (
        <>
          <IconButton
            label="Files"
            icon={PanelLeft}
            aria-pressed={view.files.isShown}
            onClick={view.files.toggle}
          />
          <IconButton
            label="Comments"
            icon={PanelRight}
            aria-pressed={view.comments.isShown}
            onClick={view.comments.toggle}
          />
          <ViewMenu view={view} isWide onShowKeys={() => setShowsKeys(true)} />
        </>
      )}
    </PageHeader>
  );
  const isLastFile = file !== undefined && files.at(-1) === file;
  const diff = (
    <DiffView
      key={file?.path}
      label={file ? `Changes in ${file.path}` : 'Changes'}
      rows={rows}
      lines={lines}
      wrap={view.wrap === 'yes'}
      stickyHeader={isWide}
      overview={<Overview />}
      selection={selection}
      onSelect={setSelection}
      onComment={(chosen) => startComment(placeOf(chosen))}
      canComment={canEdit}
      jump={jump}
      onJumped={onJumped}
      onTopChange={onTopChange}
      onToggleFile={(path, value) => setCollapsed((current) => ({ ...current, [path]: value }))}
      fileActions={(each) => (
        <FileActions file={each} onViewed={(viewed) => markViewed(each.path, viewed)} />
      )}
      drawNote={(note) => <NoteCard note={note} />}
      next={
        file && {
          label: `${canEdit && !file.viewed ? 'Mark viewed and go' : 'Go'} to ${isLastFile ? 'the overview' : 'the next file'}`,
          run() {
            if (canEdit && !file.viewed) markViewed(file.path, true);
            stepFile(1);
          },
        }
      }
    />
  );
  const filesList = (
    <>
      {canHideTests && (
        <div className={styles.tests}>
          <Switch
            label="Hide test files"
            checked={hidesTests}
            onChange={() => setShowsTests(hidesTests)}
          />
          <span>
            {testFiles.length} {hidesTests ? 'hidden' : 'shown'}
          </span>
        </div>
      )}
      <FilesList files={files} notes={notes} current={topPath} onOpen={(path) => openFile(path)} />
    </>
  );
  const notesList = (
    <NotesList
      notes={ordered.filter((note) => !isClosedNote(note))}
      closed={ordered.filter(isClosedNote)}
      followUps={open.followUps}
      activeId={activeId}
      onOpen={review.openNote}
      onOpenFollowUp={(thread) => openFollowUp({ kind: 'thread', threadId: thread.id })}
    />
  );

  return (
    <TypingContext value={typing}>
      <ReviewContext value={review}>
        <div className={styles.page}>
          {isWide && (
            <>
              {header}
              {notices}
              <div className={styles.panes}>
                {view.files.isShown && (
                  <SidePanel
                    title={`Files, ${files.filter(({ viewed }) => viewed).length} of ${files.length} viewed`}
                    side="left"
                    width={view.files.width}
                    onWidthChange={view.files.setWidth}
                    action={<IconButton label="Hide files" icon={X} onClick={view.files.toggle} />}
                  >
                    {filesList}
                  </SidePanel>
                )}
                <div className={styles.code}>{diff}</div>
                {view.comments.isShown && (
                  <SidePanel
                    title={followUp ? 'Follow-up' : 'Comments'}
                    side="right"
                    width={view.comments.width}
                    onWidthChange={view.comments.setWidth}
                    action={
                      <IconButton
                        label={followUp ? 'Hide follow-up' : 'Hide comments'}
                        icon={X}
                        onClick={() => {
                          setFollowUp(undefined);
                          view.comments.toggle();
                        }}
                      />
                    }
                  >
                    {followUp ? (
                      <FollowUpPanel target={followUp} onBack={() => setFollowUp(undefined)} />
                    ) : (
                      notesList
                    )}
                  </SidePanel>
                )}
              </div>
            </>
          )}
          {!isWide && file && (
            <>
              <div className={styles.top}>
                <PageHeader
                  title={nameOf(file.path)}
                  detail={<FileDetail file={file} />}
                  back={{
                    label: 'Back to the overview',
                    link: (
                      <Link
                        to="/w/$workspaceId/reviews/$changeId"
                        params={{ workspaceId, changeId }}
                        search={{ list }}
                      />
                    ),
                  }}
                >
                  <FileActions file={file} onViewed={(viewed) => markViewed(file.path, viewed)} />
                  <ViewMenu view={view} isWide={false} onShowKeys={() => setShowsKeys(true)} />
                </PageHeader>
                {urgent}
              </div>
              {diff}
            </>
          )}
          {!isWide && !file && (
            <OverviewScreen jump={jump} onJumped={onJumped}>
              {header}
              {notices}
              <Panel title="Summary" flush>
                <Overview />
                {(notes.get('') ?? []).map((note) => (
                  <div key={note.id} id={`note:${note.id}`}>
                    <NoteCard note={note} />
                  </div>
                ))}
              </Panel>
              <Panel title="Files" flush>
                {filesList}
              </Panel>
              <Panel title="Comments" flush>
                {notesList}
              </Panel>
            </OverviewScreen>
          )}
          <ReviewBar
            changeId={changeId}
            remarks={open.remarks}
            onStepFinding={stepFinding}
            files={
              isWide || files.length === 0
                ? undefined
                : {
                    position: file ? `${files.indexOf(file) + 1} of ${files.length}` : 'Files',
                    onStep: stepFile,
                  }
            }
          />
        </div>
        <ShortcutsDialog open={showsKeys} onOpenChange={setShowsKeys} />
        {!isWide && <FollowUpDialog target={followUp} onClose={() => setFollowUp(undefined)} />}
      </ReviewContext>
    </TypingContext>
  );
}

const noFiles: ChangedFile[] = [];

/** A longer description starts closed, so that the code isn't pushed off the screen. */
function isShort(description: string): boolean {
  return description.length <= 400 && description.trim().split('\n').length <= 6;
}

/** Opening a change for the first time counts as seeing it. New commits are marked as seen by hand. */
function useFirstLook(open: OpenChange, canEdit: boolean, look: (commit: string) => void) {
  const { headCommit, newCommits } = open;
  const isFirst = canEdit && !newCommits;
  useEffect(() => {
    if (isFirst) look(headCommit);
  }, [isFirst, headCommit, look]);
}

function FileDetail({ file }: { file: ChangedFile }) {
  const folder = folderOf(file.path);
  return (
    <span className={styles.about}>
      {folder && <span>{folder}</span>}
      <span>
        +{file.additions} −{file.deletions}
      </span>
      <FileBadges file={file} />
    </span>
  );
}

interface OverviewScreenProps {
  jump: Jump | undefined;
  onJumped: () => void;
  children: React.ReactNode;
}

function OverviewScreen({ jump, onJumped, children }: OverviewScreenProps) {
  useEffect(() => {
    const target = jump && document.getElementById(jump.key);
    if (!target) return;
    target.scrollIntoView({ block: jump.align === 'note' ? 'center' : 'nearest' });
    onJumped();
  });
  return <div className={styles.overview}>{children}</div>;
}

interface ViewMenuProps {
  view: View;
  isWide: boolean;
  onShowKeys: () => void;
}

function ViewMenu({ view, isWide, onShowKeys }: ViewMenuProps) {
  return (
    <Menu trigger={<IconButton label="View" icon={SlidersHorizontal} />}>
      {isWide && (
        <>
          <MenuChoices
            label="Layout"
            options={[
              { value: 'unified', label: 'One column' },
              { value: 'split', label: 'Side by side' },
            ]}
            value={view.layout}
            onChange={view.setLayout}
          />
          <MenuSeparator />
        </>
      )}
      <MenuChoices
        label="Long lines"
        options={[
          { value: 'yes', label: 'Wrap long lines' },
          { value: 'no', label: 'Scroll long lines' },
        ]}
        value={view.wrap}
        onChange={view.setWrap}
      />
      <MenuSeparator />
      <MenuItem icon={Keyboard} onSelect={onShowKeys}>
        Keyboard shortcuts
      </MenuItem>
    </Menu>
  );
}
