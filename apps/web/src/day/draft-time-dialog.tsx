import {
  type AgentTool,
  addTimeEntriesBatchRoute,
  type DraftTimeResponse,
  draftTimeEntriesRoute,
  improveDraftTimeRoute,
  listMachinesRoute,
  listReviewModelsRoute,
} from '@eng/contracts';
import {
  Button,
  ConfirmDialog,
  Dialog,
  EmptyState,
  ListPlaceholder,
  Notice,
  StatusMark,
  TextField,
} from '@eng/ui';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Bot,
  CalendarOff,
  Check,
  ChevronDown,
  Plus,
  RefreshCw,
  RotateCcw,
  Send,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { callHub } from '../hub/call-hub';
import { hubQuery, slowMs } from '../hub/queries';
import { setting, words } from '../shared/browser-memory';
import { useSetting } from '../shared/use-setting';
import styles from './day.module.css';
import { DaysOffCalendar } from './days-off-calendar';
import { browserTimeZone, formatDay, formatTracked } from './format-duration';
import { parseDuration } from './parse-duration';

interface DraftTimeDialogProps {
  workspaceId: string;
  initialFrom: string;
  initialTo: string;
  onClose: () => void;
}

interface EditableDraftRow {
  id: string;
  included: boolean;
  day: string;
  ticketKey: string;
  ticketSummary: string | null;
  connectionId: string | null;
  durationText: string;
  comment: string;
  evidence: string;
  estimated: boolean;
  aiChanged?: boolean;
}

const aiToolSetting = setting<AgentTool>('draft-ai-tool', ['claude', 'codex', 'agy'], 'claude');
const aiModelSetting = words('draft-ai-model');
const aiEffortSetting = words('draft-ai-effort');
const claudeDefaultEfforts = ['low', 'medium', 'high', 'xhigh', 'max'] as const;

const toolOptions: readonly { value: AgentTool; label: string }[] = [
  { value: 'claude', label: 'Claude Code' },
  { value: 'codex', label: 'Codex' },
  { value: 'agy', label: 'Antigravity' },
];

const modelOptionsByTool: Record<AgentTool, readonly { value: string; label: string }[]> = {
  claude: [
    { value: 'sonnet', label: 'Sonnet (default)' },
    { value: 'haiku', label: 'Haiku (fastest)' },
    { value: 'opus', label: 'Opus (thorough)' },
  ],
  codex: [
    { value: '', label: 'Tool default' },
    { value: 'o4-mini', label: 'o4-mini' },
    { value: 'o3', label: 'o3' },
  ],
  agy: [
    { value: '', label: 'Tool default' },
    { value: 'Gemini Neon (Medium)', label: 'Gemini Neon (Medium)' },
    { value: 'Gemini Carbon (Medium)', label: 'Gemini Carbon (Medium)' },
  ],
};

function defaultModelFor(tool: AgentTool): string {
  return modelOptionsByTool[tool][0]?.value ?? '';
}

function activeModelLabel(tool: AgentTool, model: string, effort: string): string {
  const toolName = toolOptions.find((t) => t.value === tool)?.label ?? tool;
  const modelName = modelOptionsByTool[tool].find((m) => m.value === model)?.label ?? model;
  const parts = [toolName];
  if (modelName) parts.push(modelName.replace(' (default)', ''));
  if (effort) parts.push(effort);
  return parts.join(' · ');
}

const createEntryId = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(12)), (byte) =>
    byte.toString(16).padStart(2, '0'),
  ).join('');

interface PersistedTimeDraft {
  from: string;
  to: string;
  targetHours: string;
  excludeWeekends: boolean;
  excludedDays: string[];
  draft: DraftTimeResponse | undefined;
  rows: EditableDraftRow[];
  preAiRows: EditableDraftRow[] | null;
  aiPrompt: string;
  savedAt: string;
}

function draftStorageKey(workspaceId: string): string {
  return `eng.time-draft.${workspaceId}`;
}

function loadSavedDraft(workspaceId: string): PersistedTimeDraft | null {
  try {
    const raw = localStorage.getItem(draftStorageKey(workspaceId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<PersistedTimeDraft>;
    if (
      typeof parsed.from !== 'string' ||
      typeof parsed.to !== 'string' ||
      !Array.isArray(parsed.rows)
    ) {
      return null;
    }
    return {
      from: parsed.from,
      to: parsed.to,
      targetHours: typeof parsed.targetHours === 'string' ? parsed.targetHours : '4',
      excludeWeekends: typeof parsed.excludeWeekends === 'boolean' ? parsed.excludeWeekends : true,
      excludedDays: Array.isArray(parsed.excludedDays) ? parsed.excludedDays : [],
      draft: parsed.draft,
      rows: parsed.rows,
      preAiRows: Array.isArray(parsed.preAiRows) ? parsed.preAiRows : null,
      aiPrompt: typeof parsed.aiPrompt === 'string' ? parsed.aiPrompt : '',
      savedAt: typeof parsed.savedAt === 'string' ? parsed.savedAt : new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

function clearSavedDraft(workspaceId: string): void {
  try {
    localStorage.removeItem(draftStorageKey(workspaceId));
  } catch {
    // ignore storage quota / private mode errors
  }
}

export function DraftTimeDialog({
  workspaceId,
  initialFrom,
  initialTo,
  onClose,
}: DraftTimeDialogProps) {
  const queryClient = useQueryClient();
  const [restored] = useState(() => loadSavedDraft(workspaceId));
  const [from, setFrom] = useState(restored?.from ?? initialFrom);
  const [to, setTo] = useState(restored?.to ?? initialTo);
  const [targetHours, setTargetHours] = useState(restored?.targetHours ?? '4');
  const [excludeWeekends, setExcludeWeekends] = useState(restored?.excludeWeekends ?? true);
  const [excludedDays, setExcludedDays] = useState<string[]>(restored?.excludedDays ?? []);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [aiPrefsOpen, setAiPrefsOpen] = useState(false);
  const [modelSearch, setModelSearch] = useState('');
  const [draft, setDraft] = useState<DraftTimeResponse | undefined>(restored?.draft);
  const [rows, setRows] = useState<EditableDraftRow[]>(restored?.rows ?? []);
  const [preAiRows, setPreAiRows] = useState<EditableDraftRow[] | null>(
    restored?.preAiRows ?? null,
  );
  const [undoTarget, setUndoTarget] = useState<{ kind: 'all' } | { kind: 'day'; day: string }>();
  const [confirmRefreshOpen, setConfirmRefreshOpen] = useState(false);
  const [aiTool, setAiTool] = useSetting(aiToolSetting);
  const [aiModel, setAiModel] = useSetting(aiModelSetting);
  const [aiEffort, setAiEffort] = useSetting(aiEffortSetting);
  const [aiPrompt, setAiPrompt] = useState(restored?.aiPrompt ?? '');
  const [aiElapsed, setAiElapsed] = useState(0);
  const [validationError, setValidationError] = useState<string>();
  const aiAbortRef = useRef<AbortController | null>(null);
  const hadRestoredDraft = useRef(restored !== null);

  const machinesQuery = useQuery({
    ...hubQuery(listMachinesRoute, { params: { workspaceId } }),
    enabled: aiPrefsOpen,
  });
  const primaryMachine =
    machinesQuery.data?.machines.find((m) => m.login === null) ?? machinesQuery.data?.machines[0];

  const liveModelsQuery = useQuery({
    ...hubQuery(listReviewModelsRoute, {
      params: { workspaceId, machineId: primaryMachine?.id ?? '', tool: aiTool },
    }),
    enabled: aiPrefsOpen && Boolean(primaryMachine?.id),
    staleTime: 60_000,
  });

  const allModelOptions: readonly { value: string; label: string }[] = liveModelsQuery.data?.models
    .length
    ? [
        { value: '', label: 'Tool default' },
        ...liveModelsQuery.data.models.map((m) => ({ value: m.id, label: m.name || m.id })),
      ]
    : modelOptionsByTool[aiTool];

  const filteredModels = modelSearch.trim()
    ? allModelOptions.filter(
        (m) =>
          m.label.toLowerCase().includes(modelSearch.trim().toLowerCase()) ||
          m.value.toLowerCase().includes(modelSearch.trim().toLowerCase()),
      )
    : allModelOptions;

  const effectiveModel =
    aiModel === '' || allModelOptions.some((m) => m.value === aiModel)
      ? aiModel
      : defaultModelFor(aiTool);

  const selectedLiveModel = liveModelsQuery.data?.models.find((m) => m.id === effectiveModel);
  const availableEfforts: readonly string[] = selectedLiveModel?.efforts.length
    ? selectedLiveModel.efforts
    : aiTool === 'claude'
      ? claudeDefaultEfforts
      : [];
  const effectiveEffort = availableEfforts.includes(aiEffort) ? aiEffort : '';

  function selectTool(nextTool: AgentTool) {
    setAiTool(nextTool);
    setAiModel(defaultModelFor(nextTool));
    setAiEffort('');
    setModelSearch('');
  }

  function stopAi() {
    aiAbortRef.current?.abort();
    aiAbortRef.current = null;
  }

  function handleClose() {
    stopAi();
    onClose();
  }

  useEffect(
    () => () => {
      aiAbortRef.current?.abort();
      aiAbortRef.current = null;
    },
    [],
  );

  const improveAi = useMutation({
    mutationFn: (instructionText?: string) => {
      stopAi();
      setPreAiRows(rows);
      setAiElapsed(0);
      const controller = new AbortController();
      aiAbortRef.current = controller;
      const parsedTarget = Number(targetHours);
      const currentRows = rows
        .filter((r) => r.included)
        .flatMap((r) => {
          const p = parseDuration(r.durationText);
          if ('problem' in p) return [];
          return [
            {
              day: r.day,
              ticketKey: r.ticketKey.trim().toUpperCase(),
              ticketSummary: r.ticketSummary,
              connectionId: r.connectionId,
              seconds: p.seconds,
              comment: r.comment,
              evidence: r.evidence,
              estimated: r.estimated,
              kind: (r.ticketKey.startsWith('RM-') || r.ticketKey.startsWith('MEET-')
                ? 'meeting'
                : 'ticket') as 'meeting' | 'ticket',
            },
          ];
        });
      const trimmedInstruction = (instructionText ?? aiPrompt).trim();
      return callHub(
        improveDraftTimeRoute,
        {
          params: { workspaceId },
          body: {
            from,
            to,
            tz: browserTimeZone(),
            excludeWeekends,
            tool: aiTool,
            ...(effectiveModel ? { model: effectiveModel } : {}),
            ...(effectiveEffort ? { effort: effectiveEffort } : {}),
            ...(trimmedInstruction ? { instruction: trimmedInstruction } : {}),
            ...(excludedDays.length > 0 ? { excludedDays } : {}),
            ...(Number.isFinite(parsedTarget) && parsedTarget >= 0.25 && parsedTarget <= 24
              ? { targetHoursPerDay: parsedTarget }
              : {}),
            currentRows,
          },
        },
        controller.signal,
        300_000,
      );
    },
    onSuccess(data) {
      aiAbortRef.current = null;
      setDraft(data);
      setValidationError(undefined);
      setAiPrompt('');
      const prevSignatures = new Set(
        rows.map((r) => `${r.day}|${r.ticketKey}|${r.durationText}|${r.comment}`),
      );
      setRows(
        data.rows.map((row) => {
          const durationText = formatTracked(row.seconds);
          const sig = `${row.day}|${row.ticketKey}|${durationText}|${row.comment}`;
          return {
            id: createEntryId(),
            included: true,
            day: row.day,
            ticketKey: row.ticketKey,
            ticketSummary: row.ticketSummary,
            connectionId: row.connectionId,
            durationText,
            comment: row.comment,
            evidence: row.evidence,
            estimated: row.estimated,
            aiChanged: !prevSignatures.has(sig),
          };
        }),
      );
    },
    onError(error) {
      aiAbortRef.current = null;
      if (error.name === 'AbortError') return;
      setValidationError(error.message);
    },
  });

  useEffect(() => {
    if (!improveAi.isPending) return;
    const id = setInterval(() => setAiElapsed((s) => s + 1), 1_000);
    return () => clearInterval(id);
  }, [improveAi.isPending]);

  const generate = useMutation({
    mutationFn: (override?: { excludedDays?: string[]; excludeWeekends?: boolean }) => {
      const parsedTarget = Number(targetHours);
      const nextExcluded = override?.excludedDays ?? excludedDays;
      const nextWeekends = override?.excludeWeekends ?? excludeWeekends;
      return callHub(
        draftTimeEntriesRoute,
        {
          params: { workspaceId },
          body: {
            from,
            to,
            tz: browserTimeZone(),
            excludeWeekends: nextWeekends,
            ...(nextExcluded.length > 0 ? { excludedDays: nextExcluded } : {}),
            ...(Number.isFinite(parsedTarget) && parsedTarget >= 0.25 && parsedTarget <= 24
              ? { targetHoursPerDay: parsedTarget }
              : {}),
          },
        },
        undefined,
        slowMs,
      );
    },
    onSuccess(data) {
      setDraft(data);
      setValidationError(undefined);
      setRows(
        data.rows.map((row) => ({
          id: createEntryId(),
          included: true,
          day: row.day,
          ticketKey: row.ticketKey,
          ticketSummary: row.ticketSummary,
          connectionId: row.connectionId,
          durationText: formatTracked(row.seconds),
          comment: row.comment,
          evidence: row.evidence,
          estimated: row.estimated,
        })),
      );
    },
  });

  useEffect(() => {
    if (hadRestoredDraft.current) return;
    generate.mutate(undefined);
  }, [generate.mutate]);

  // Auto-save the entire draft state so closing or reloading never loses edits, skipped days, or AI diffs.
  useEffect(() => {
    if (!draft && rows.length === 0 && excludedDays.length === 0) return;
    try {
      const payload: PersistedTimeDraft = {
        from,
        to,
        targetHours,
        excludeWeekends,
        excludedDays,
        draft,
        rows,
        preAiRows,
        aiPrompt,
        savedAt: new Date().toISOString(),
      };
      localStorage.setItem(draftStorageKey(workspaceId), JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [
    workspaceId,
    from,
    to,
    targetHours,
    excludeWeekends,
    excludedDays,
    draft,
    rows,
    preAiRows,
    aiPrompt,
  ]);

  function addExcludedDay(day: string) {
    if (!day || excludedDays.includes(day)) return;
    const next = [...excludedDays, day].sort();
    setExcludedDays(next);
    setRows((prev) => prev.filter((r) => r.day !== day));
  }

  function removeExcludedDay(day: string) {
    const next = excludedDays.filter((d) => d !== day);
    setExcludedDays(next);
    generate.mutate({ excludedDays: next });
  }

  function toggleExcludedDay(day: string) {
    if (excludedDays.includes(day)) removeExcludedDay(day);
    else addExcludedDay(day);
  }

  const save = useMutation({
    mutationFn: () => {
      const selected = rows.filter((r) => r.included);
      const entries = [];
      for (const row of selected) {
        const parsed = parseDuration(row.durationText);
        if ('problem' in parsed) {
          throw new Error(
            `Invalid duration "${row.durationText}" on ${row.ticketKey}: ${parsed.problem}`,
          );
        }
        entries.push({
          entryId: row.id,
          ticketKey: row.ticketKey.trim().toUpperCase(),
          ...(row.ticketSummary ? { ticketSummary: row.ticketSummary.slice(0, 300) } : {}),
          ...(row.connectionId ? { connectionId: row.connectionId } : {}),
          spent: { kind: 'day' as const, day: row.day, seconds: parsed.seconds },
          comment: row.comment.trim(),
        });
      }
      return callHub(addTimeEntriesBatchRoute, {
        params: { workspaceId },
        body: { entries },
      });
    },
    onSuccess() {
      clearSavedDraft(workspaceId);
      void queryClient.invalidateQueries();
      onClose();
    },
    onError(error) {
      setValidationError(error.message);
    },
  });

  const selectedCount = rows.filter((r) => r.included).length;
  const selectedTotalSeconds = rows
    .filter((r) => r.included)
    .reduce((sum, r) => {
      const p = parseDuration(r.durationText);
      return sum + ('seconds' in p ? p.seconds : 0);
    }, 0);
  const showAiFollowUp = preAiRows !== null || improveAi.isPending;

  function addBlankRow(day: string) {
    setRows((prev) => [
      ...prev,
      {
        id: createEntryId(),
        included: true,
        day,
        ticketKey: '',
        ticketSummary: null,
        connectionId: null,
        durationText: '30m',
        comment: '',
        evidence: 'Added manually',
        estimated: false,
      },
    ]);
  }

  // Group rows by day for readability.
  const days = [...new Set(rows.map((r) => r.day))].sort();

  return (
    <Dialog
      title="Draft time logs"
      description="Proposed from git commits, calendar, PRs, agents and Jira. Saves locally to your hub — nothing is sent to Redmine."
      open
      size="full"
      onOpenChange={handleClose}
      actions={
        <>
          <Button onClick={handleClose}>Cancel</Button>
          <Button
            variant="approve"
            icon={Check}
            disabled={selectedCount === 0 || generate.isPending || improveAi.isPending}
            pending={save.isPending}
            onClick={() => save.mutate()}
          >
            {selectedCount > 0
              ? `Log ${selectedCount} ${selectedCount === 1 ? 'entry' : 'entries'} (${formatTracked(selectedTotalSeconds)})`
              : 'Log entries in hub'}
          </Button>
        </>
      }
    >
      <div className={styles.dialogStack}>
        <div className={styles.draftPanel}>
          <div className={styles.draftControls}>
            <div className={styles.draftInputs}>
              <TextField
                label="From"
                name="from"
                type="date"
                value={from}
                onChange={(event) => setFrom(event.target.value)}
              />
              <TextField
                label="To"
                name="to"
                type="date"
                value={to}
                onChange={(event) => setTo(event.target.value)}
              />
              <TextField
                label="Daily target (hours)"
                name="targetHours"
                type="number"
                step="0.25"
                min="0.25"
                max="24"
                value={targetHours}
                onChange={(event) => setTargetHours(event.target.value)}
              />
            </div>
            <div className={styles.draftRefresh}>
              <Button
                icon={RefreshCw}
                disabled={improveAi.isPending}
                pending={generate.isPending}
                onClick={() => {
                  if (rows.length > 0) setConfirmRefreshOpen(true);
                  else {
                    setPreAiRows(null);
                    generate.mutate(undefined);
                  }
                }}
              >
                Refresh
              </Button>
              <div className={styles.splitWrap}>
                <div className={styles.splitButton}>
                  <Button
                    variant="main"
                    icon={Bot}
                    disabled={generate.isPending}
                    pending={improveAi.isPending}
                    title={`Using ${activeModelLabel(aiTool, effectiveModel, effectiveEffort)}`}
                    onClick={() => {
                      setAiPrefsOpen(false);
                      improveAi.mutate(undefined);
                    }}
                  >
                    Improve with AI
                  </Button>
                  <button
                    type="button"
                    className={styles.splitChevron}
                    aria-label="Choose default AI tool, model and effort"
                    aria-expanded={aiPrefsOpen}
                    title={`Default: ${activeModelLabel(aiTool, effectiveModel, effectiveEffort)}`}
                    disabled={generate.isPending || improveAi.isPending}
                    onClick={() => setAiPrefsOpen((open) => !open)}
                  >
                    <ChevronDown size={16} aria-hidden />
                  </button>
                </div>

                {aiPrefsOpen && (
                  <div className={styles.aiPrefsPopover} role="dialog" aria-label="AI preferences">
                    <div className={styles.aiPrefsGroup}>
                      <span className={styles.aiPrefsHeading}>Tool / harness</span>
                      {toolOptions.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          className={
                            aiTool === option.value
                              ? `${styles.aiPrefItem} ${styles.aiPrefActive}`
                              : styles.aiPrefItem
                          }
                          onClick={() => selectTool(option.value)}
                        >
                          <span className={styles.aiPrefCheck}>
                            {aiTool === option.value && <Check size={14} aria-hidden />}
                          </span>
                          <span>{option.label}</span>
                        </button>
                      ))}
                    </div>

                    <div className={styles.aiPrefsDivider} />

                    <div className={styles.aiPrefsGroup}>
                      <div className={styles.aiPrefsHeadRow}>
                        <span className={styles.aiPrefsHeading}>Model</span>
                        {liveModelsQuery.isLoading && (
                          <span className={styles.aiPrefsHint}>Loading…</span>
                        )}
                      </div>
                      {allModelOptions.length > 5 && (
                        <input
                          type="search"
                          aria-label="Search models"
                          className={styles.aiPrefSearch}
                          placeholder="Search models…"
                          value={modelSearch}
                          onChange={(event) => setModelSearch(event.target.value)}
                        />
                      )}
                      <div className={styles.aiPrefsList}>
                        {liveModelsQuery.isLoading ? (
                          <>
                            <div className={styles.skeletonRow} aria-hidden />
                            <div className={styles.skeletonRow} aria-hidden />
                            <div className={styles.skeletonRow} aria-hidden />
                            <div className={styles.skeletonRow} aria-hidden />
                          </>
                        ) : filteredModels.length === 0 ? (
                          <span className={styles.aiPrefsEmpty}>No matching models</span>
                        ) : (
                          filteredModels.map((option) => (
                            <button
                              key={option.value || '__default__'}
                              type="button"
                              className={
                                effectiveModel === option.value
                                  ? `${styles.aiPrefItem} ${styles.aiPrefActive}`
                                  : styles.aiPrefItem
                              }
                              onClick={() => setAiModel(option.value)}
                            >
                              <span className={styles.aiPrefCheck}>
                                {effectiveModel === option.value && <Check size={14} aria-hidden />}
                              </span>
                              <span className={styles.aiPrefLabel}>{option.label}</span>
                            </button>
                          ))
                        )}
                      </div>
                    </div>

                    {availableEfforts.length > 0 && (
                      <>
                        <div className={styles.aiPrefsDivider} />
                        <div className={styles.aiPrefsGroup}>
                          <span className={styles.aiPrefsHeading}>Effort</span>
                          <div className={styles.aiEffortRow}>
                            <button
                              type="button"
                              className={
                                effectiveEffort === ''
                                  ? `${styles.aiEffortPill} ${styles.aiEffortActive}`
                                  : styles.aiEffortPill
                              }
                              onClick={() => setAiEffort('')}
                            >
                              Default
                            </button>
                            {availableEfforts.map((level) => (
                              <button
                                key={level}
                                type="button"
                                className={
                                  effectiveEffort === level
                                    ? `${styles.aiEffortPill} ${styles.aiEffortActive}`
                                    : styles.aiEffortPill
                                }
                                onClick={() => setAiEffort(level)}
                              >
                                {level}
                              </button>
                            ))}
                          </div>
                        </div>
                      </>
                    )}

                    <div className={styles.aiPrefsFooter}>
                      <Button variant="main" onClick={() => setAiPrefsOpen(false)}>
                        Done
                      </Button>
                    </div>
                  </div>
                )}
              </div>
            </div>
          </div>

          <div className={styles.draftSubRow}>
            <label className={styles.inlineRow}>
              <input
                type="checkbox"
                className={styles.syncCheck}
                checked={excludeWeekends}
                onChange={(event) => {
                  const checked = event.target.checked;
                  setExcludeWeekends(checked);
                  generate.mutate({ excludeWeekends: checked });
                }}
              />
              <span>Exclude weekends</span>
            </label>
            <div className={styles.inlineRow}>
              {excludedDays.length > 0 && (
                <Button
                  variant="quiet"
                  onClick={() => {
                    setExcludedDays([]);
                    generate.mutate({ excludedDays: [] });
                  }}
                >
                  Clear days off
                </Button>
              )}
              <Button
                variant={calendarOpen ? 'normal' : 'quiet'}
                icon={CalendarOff}
                onClick={() => setCalendarOpen((open) => !open)}
              >
                {excludedDays.length > 0 ? `Days off (${excludedDays.length})` : 'Pick days off'}
              </Button>
            </div>
          </div>

          {excludedDays.length > 0 && (
            <div className={styles.excludedChips}>
              {excludedDays.map((day) => (
                <button
                  key={day}
                  type="button"
                  className={styles.excludedChip}
                  onClick={() => removeExcludedDay(day)}
                  title={`Include ${day} again`}
                >
                  <span>{formatDay(day)}</span>
                  <X size={13} aria-hidden />
                </button>
              ))}
            </div>
          )}

          {calendarOpen && (
            <div className={styles.calWrap}>
              <div className={styles.calLegend}>
                <span>Click any workday to toggle it as a day off.</span>
                <span className={styles.inlineRow}>
                  <span className={styles.calLegendDot} aria-hidden />
                  <span>Has logged time</span>
                </span>
              </div>
              <DaysOffCalendar
                from={from}
                to={to}
                excludeWeekends={excludeWeekends}
                excludedDays={excludedDays}
                existingSecondsByDay={draft?.existingSecondsByDay}
                onToggleDay={toggleExcludedDay}
              />
            </div>
          )}
        </div>

        {showAiFollowUp && (
          <form
            className={styles.aiFollowUpBar}
            onSubmit={(event) => {
              event.preventDefault();
              if (!aiPrompt.trim() || improveAi.isPending || generate.isPending) return;
              improveAi.mutate(aiPrompt);
            }}
          >
            <input
              type="text"
              className={styles.aiPromptInput}
              value={aiPrompt}
              disabled={improveAi.isPending}
              placeholder="Follow-up for AI (e.g. Demo was 1h on 28/12/2026; COG-2615 was PR review fixes)"
              onChange={(event) => setAiPrompt(event.target.value)}
            />
            <Button
              type="submit"
              icon={Send}
              disabled={!aiPrompt.trim() || generate.isPending}
              pending={improveAi.isPending}
            >
              Send
            </Button>
            {preAiRows && !improveAi.isPending && (
              <Button
                variant="quiet"
                icon={RotateCcw}
                onClick={() => setUndoTarget({ kind: 'all' })}
              >
                Undo AI
              </Button>
            )}
          </form>
        )}

        {improveAi.isPending && (
          <div className={styles.aiStatusBar}>
            <StatusMark kind="progress">
              {`AI (${activeModelLabel(aiTool, effectiveModel, effectiveEffort)}) is analysing git commits, PRs and tickets… ${aiElapsed}s (closing stops it)`}
            </StatusMark>
            <Button variant="danger" icon={Square} onClick={stopAi}>
              Stop AI
            </Button>
          </div>
        )}

        {generate.error && <Notice kind="error" title={generate.error.message} />}
        {validationError && <Notice kind="error" title={validationError} />}

        {draft && draft.notes.length > 0 && (
          <div className={styles.draftNotesRow}>
            {restored && <span className={styles.draftNotePill}>Draft auto-saved</span>}
            {draft.notes.map((note) => (
              <span key={note} className={styles.draftNotePill}>
                {note}
              </span>
            ))}
          </div>
        )}

        {generate.isPending && rows.length === 0 && (
          <div className={styles.dialogSection}>
            <div className={styles.syncTableWrap}>
              <ListPlaceholder label="Drafting time logs" rows={5} />
            </div>
          </div>
        )}

        {draft && rows.length === 0 && !generate.isPending && (
          <EmptyState title="No entries drafted">
            Either the selected days already meet your daily target, or no Jira, PR, agent or
            calendar activity was found for those dates.
          </EmptyState>
        )}

        {days.map((day) => {
          const dayRows = rows.filter((r) => r.day === day);
          const existingSec = draft?.existingSecondsByDay[day] ?? 0;
          const draftSec = dayRows
            .filter((r) => r.included)
            .reduce((sum, r) => {
              const p = parseDuration(r.durationText);
              return sum + ('seconds' in p ? p.seconds : 0);
            }, 0);
          const totalDaySec = existingSec + draftSec;
          const targetSec = draft?.targetSecondsPerDay ?? 14_400;
          const matchesTarget = totalDaySec === targetSec;
          const hasAiDiffOnDay =
            preAiRows !== null &&
            (dayRows.some((r) => r.aiChanged) ||
              preAiRows.filter((r) => r.day === day).length !== dayRows.length);
          return (
            <div key={day} className={styles.dialogSection}>
              <div className={styles.dialogSectionHead}>
                <span className={styles.dialogSectionTitle}>{formatDay(day)}</span>
                <div className={styles.inlineRow}>
                  <span className={styles.dialogSectionMeta}>
                    {existingSec > 0 ? `Logged ${formatTracked(existingSec)} · ` : ''}
                    Drafted {formatTracked(draftSec)} ·{' '}
                    <strong className={matchesTarget ? styles.dayTotalOk : styles.dayTotalWarn}>
                      Total {formatTracked(totalDaySec)}
                    </strong>
                  </span>
                  {hasAiDiffOnDay && !improveAi.isPending && (
                    <Button
                      variant="quiet"
                      icon={RotateCcw}
                      onClick={() => setUndoTarget({ kind: 'day', day })}
                    >
                      Undo day
                    </Button>
                  )}
                  <Button variant="quiet" icon={Plus} onClick={() => addBlankRow(day)}>
                    Add row
                  </Button>
                  <Button variant="quiet" icon={X} onClick={() => addExcludedDay(day)}>
                    Skip day
                  </Button>
                </div>
              </div>
              <div className={styles.syncTableWrap}>
                <table className={styles.syncTable}>
                  <thead>
                    <tr>
                      <th className={styles.syncCheckCell} aria-label="Include" />
                      <th>Ticket</th>
                      <th>Time</th>
                      <th>Comment</th>
                      <th>Evidence</th>
                    </tr>
                  </thead>
                  <tbody>
                    {dayRows.map((row) => (
                      <tr
                        key={row.id}
                        className={
                          !row.included
                            ? styles.syncRowMuted
                            : row.aiChanged
                              ? styles.aiChangedRow
                              : undefined
                        }
                      >
                        <td className={styles.syncCheckCell}>
                          <input
                            type="checkbox"
                            className={styles.syncCheck}
                            aria-label={`Include ${row.ticketKey} on ${row.day}`}
                            checked={row.included}
                            onChange={(event) =>
                              setRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, included: event.target.checked }
                                    : item,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            className={`${styles.tableInput} ${styles.mono}`}
                            value={row.ticketKey}
                            onChange={(event) =>
                              setRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, ticketKey: event.target.value }
                                    : item,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            className={`${styles.tableInput} ${styles.tableInputShort} ${styles.tabular}`}
                            value={row.durationText}
                            onChange={(event) =>
                              setRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, durationText: event.target.value }
                                    : item,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>
                          <input
                            type="text"
                            className={styles.tableInput}
                            value={row.comment}
                            onChange={(event) =>
                              setRows((prev) =>
                                prev.map((item) =>
                                  item.id === row.id
                                    ? { ...item, comment: event.target.value }
                                    : item,
                                ),
                              )
                            }
                          />
                        </td>
                        <td>
                          <div className={styles.syncTicketCell}>
                            <span className={styles.muted}>{row.evidence}</span>
                            {row.estimated && <StatusMark kind="idle">Est.</StatusMark>}
                          </div>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          );
        })}
      </div>
      <ConfirmDialog
        title={
          undoTarget?.kind === 'day'
            ? `Undo AI changes on ${formatDay(undoTarget.day)}?`
            : 'Undo all AI changes?'
        }
        open={undoTarget !== undefined}
        onOpenChange={(open) => {
          if (!open) setUndoTarget(undefined);
        }}
        confirm={{
          label: undoTarget?.kind === 'day' ? 'Undo day' : 'Undo all AI changes',
          icon: RotateCcw,
          danger: true,
        }}
        onConfirm={() => {
          if (!undoTarget || !preAiRows) {
            setUndoTarget(undefined);
            return;
          }
          if (undoTarget.kind === 'all') {
            setRows(preAiRows);
            setPreAiRows(null);
          } else {
            const targetDay = undoTarget.day;
            const restoredDayRows = preAiRows
              .filter((r) => r.day === targetDay)
              .map((r) => ({ ...r, aiChanged: false }));
            setRows((prev) => {
              const others = prev.filter((r) => r.day !== targetDay);
              const next = [...others, ...restoredDayRows].sort((a, b) =>
                a.day.localeCompare(b.day),
              );
              if (!next.some((r) => r.aiChanged)) setPreAiRows(null);
              return next;
            });
          }
          setUndoTarget(undefined);
        }}
      >
        <p>
          {undoTarget?.kind === 'day'
            ? `This reverts ${formatDay(undoTarget.day)} back to its pre-AI rows. Other days stay as they are.`
            : 'This reverts every day in the draft back to how it was before the last AI run.'}
        </p>
      </ConfirmDialog>
      <ConfirmDialog
        title="Refresh draft from scratch?"
        open={confirmRefreshOpen}
        onOpenChange={setConfirmRefreshOpen}
        confirm={{ label: 'Refresh draft', icon: RefreshCw, danger: true }}
        onConfirm={() => {
          setConfirmRefreshOpen(false);
          setPreAiRows(null);
          generate.mutate(undefined);
        }}
      >
        <p>
          This replaces your current drafted rows and any AI improvements with a fresh draft from
          git commits, PRs, calendar and Jira. Your skipped days and settings stay intact.
        </p>
      </ConfirmDialog>
    </Dialog>
  );
}
