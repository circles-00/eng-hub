import { changeDefaultRuleRoute, type DefaultRuleName } from '@eng/contracts';
import { Button, List, ListRow, Notice, Panel } from '@eng/ui';
import { Link, useNavigate, useSearch } from '@tanstack/react-router';
import { Pencil } from 'lucide-react';
import { useHubMutation } from '../hub/queries';
import { useWorkspace } from '../shell/workspace';
import { defaultRuleWords } from './kinds';
import { ReadDialog } from './read-dialog';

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
        aria-label={`Change: ${defaultRuleWords[name].title}`}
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
            title={defaultRuleWords[name].title}
            opener={<Link to="/w/$workspaceId/library" params={params} search={{ rule: name }} />}
            detail={defaultRuleWords[name].use}
            action={changeButton(name)}
          >
            {change.error && !open && change.variables?.body.name === name && (
              <Notice kind="error" title={change.error.message} />
            )}
          </ListRow>
        ))}
      </List>
      {open && (
        <ReadDialog
          title={defaultRuleWords[open.name].title}
          description="Used until this workspace has its own. Changing them makes a copy for it."
          text={open.text}
          problem={change.error?.message}
          onClose={() =>
            navigate({ to: '/w/$workspaceId/library', params, search: {}, replace: true })
          }
          action={changeButton(open.name)}
        />
      )}
    </Panel>
  );
}
