import { Button, Panel, Select, Switch, TextField } from '@eng/ui';
import styles from './day.module.css';
import { statusId } from './status-order';
import type { TicketFilters } from './ticket-filters';

interface Option {
  value: string;
  label: string;
}

interface TicketFilterBarProps {
  filters: TicketFilters;
  onChange: (next: Partial<TicketFilters>) => void;
  onClear: () => void;
  /** In the order of the workflow. */
  statuses: readonly Option[];
  projects: readonly Option[];
  shown: number;
  total: number;
  /** Projects whose tickets the sprint hides because they never are in one. */
  withoutSprints: readonly string[];
}

export function TicketFilterBar({
  filters,
  onChange,
  onClear,
  statuses,
  projects,
  shown,
  total,
  withoutSprints,
}: TicketFilterBarProps) {
  const hidden = total - shown;
  return (
    <Panel flush>
      <search className={styles.filters} aria-label="Filter tickets">
        <TextField
          label="Search tickets"
          hideLabel
          type="search"
          value={filters.text}
          placeholder="Search key or title"
          autoComplete="off"
          onChange={(event) => onChange({ text: event.target.value })}
        />
        <Switch
          label="Current sprint"
          checked={filters.sprint}
          onChange={(event) => onChange({ sprint: event.target.checked })}
        />
        <Select
          label="Status"
          hideLabel
          options={withAll('All statuses', statuses, filters.status, statusId)}
          value={filters.status === null ? '' : statusId(filters.status)}
          onChange={(chosen) =>
            onChange({ status: statuses.find(({ value }) => value === chosen)?.label ?? null })
          }
        />
        {(projects.length > 1 || filters.project) && (
          <Select
            label="Project"
            hideLabel
            options={withAll('All projects', projects, filters.project)}
            value={filters.project ?? ''}
            onChange={(project) => onChange({ project: project || null })}
          />
        )}
      </search>
      {hidden > 0 && (
        <div className={styles.hiddenCount}>
          <span role="status">
            {`${hidden} of ${total} hidden`}
            {withoutSprints.length > 0 && `. ${describeWithoutSprints(withoutSprints)}`}
          </span>
          <Button variant="quiet" onClick={onClear}>
            Show all
          </Button>
        </div>
      )}
    </Panel>
  );
}

/** What was chosen earlier stays visible, also when no ticket has it now. */
function withAll(
  all: string,
  options: readonly Option[],
  chosen: string | null,
  idOf = (name: string) => name,
): Option[] {
  const isGone = chosen !== null && !options.some(({ value }) => value === idOf(chosen));
  return [
    { value: '', label: all },
    ...options,
    ...(isGone ? [{ value: idOf(chosen), label: `${chosen} (no tickets)` }] : []),
  ];
}

export function describeWithoutSprints(projectKeys: readonly string[]): string {
  const names = new Intl.ListFormat('en').format(projectKeys);
  return projectKeys.length === 1 ? `${names} has no sprints` : `${names} have no sprints`;
}
