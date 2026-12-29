import { changeDefaultRuleRoute, type DefaultRuleName } from '@eng/contracts';
import { Button, Dialog, List, ListRow, Notice, Panel } from '@eng/ui';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Pencil } from 'lucide-react';
import { useHubMutation } from '../hub/queries';
import { Markdown } from '../review/markdown';
import { useWorkspace } from '../shell/workspace';

const words: Record<DefaultRuleName, { title: string; use: string }> = {
  review: {
    title: 'Default review rules',
    use: 'For AI reviews: what they look for, and how they word findings.',
  },
  conflicts: {
    title: 'Default conflict rules',
    use: 'For “Fix conflicts”: how an agent merges, solves each conflict and tells what it did.',
  },
};

/** The hub's own, which become a rule of this workspace once they are changed. */
export function DefaultRules({ rules }: { rules: { name: DefaultRuleName; text: string }[] }) {
  const { id: workspaceId, archived } = useWorkspace();
  const params = { workspaceId };
  const { rule: openName } = useSearch({ from: '/w/$workspaceId/data/library' });
  const navigate = useNavigate();
  const change = useHubMutation(changeDefaultRuleRoute, ({ id }) =>
    navigate({ to: '/w/$workspaceId/library/$itemId', params: { workspaceId, itemId: id } }),
  );
  const open = rules.find(({ name }) => name === openName);
  const changeButton = (name: DefaultRuleName) =>
    !archived && (
      <Button
        icon={Pencil}
        aria-label={`Change: ${words[name].title}`}
        pending={change.isPending && change.variables.body.name === name}
        onClick={() => change.mutate({ params, body: { name } })}
      >
        Change
      </Button>
    );

  return (
    <Panel title="Default rules" flush>
      <List label="Default rules">
        {rules.map(({ name }) => (
          <ListRow
            key={name}
            title={words[name].title}
            opener={<Link to="/w/$workspaceId/library" params={params} search={{ rule: name }} />}
            detail={words[name].use}
            action={changeButton(name)}
          >
            {change.error && !open && change.variables?.body.name === name && (
              <Notice kind="error" title={change.error.message} />
            )}
          </ListRow>
        ))}
      </List>
      {open && (
        <Dialog
          title={words[open.name].title}
          description="Used until this workspace has its own. Changing them makes a copy for it."
          open
          onOpenChange={() =>
            navigate({ to: '/w/$workspaceId/library', params, search: {}, replace: true })
          }
          actions={changeButton(open.name)}
        >
          {/* biome-ignore lint/a11y/noNoninteractiveTabindex: the keyboard scrolls the dialog from here. */}
          <section aria-label={words[open.name].title} tabIndex={0} data-focus-first>
            <Markdown>{open.text}</Markdown>
          </section>
          {change.error && <Notice kind="error" title={change.error.message} />}
        </Dialog>
      )}
    </Panel>
  );
}
