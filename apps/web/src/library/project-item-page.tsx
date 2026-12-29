import {
  listProjectLibraryRoute,
  listProjectsRoute,
  type ProjectChange,
  projectItemRoutes,
} from '@eng/contracts';
import { Button, Panel } from '@eng/ui';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from '@tanstack/react-router';
import { Undo2 } from 'lucide-react';
import { useState } from 'react';
import { hubQuery } from '../hub/queries';
import layout from '../shared/layout.module.css';
import { GoBackDialog, versionBefore } from './go-back-dialog';
import { DeletePanel, ItemPage } from './item-page';

/** Something that a project has of its own. */
export function ProjectItemPage() {
  const { itemId, ...params } = useParams({
    from: '/w/$workspaceId/data/projects/$projectId/library/$itemId',
  });
  const library = useQuery(hubQuery(listProjectLibraryRoute, { params }));
  const projects = useQuery(hubQuery(listProjectsRoute, { params }));
  const change = library.data?.changes.find(({ id }) => id === itemId);
  const project = projects.data?.projects.find(({ id }) => id === params.projectId);
  const then = { to: '/w/$workspaceId/projects/$projectId', params } as const;

  return (
    <ItemPage
      key={itemId}
      itemId={itemId}
      routes={projectItemRoutes}
      place={project ? `, only in ${project.repository}` : ''}
      back={{ label: 'Back to the project', link: <Link {...then} /> }}
    >
      {(item) =>
        change?.insteadOf ? (
          <GoBackPanel change={change} then={then} />
        ) : (
          change && (
            <DeletePanel item={item} routes={projectItemRoutes} then={then}>
              The hub deletes it for good. {project?.repository ?? 'The project'} is then without
              it, as the workspace has none of this name.
            </DeletePanel>
          )
        )
      }
    </ItemPage>
  );
}

interface GoBackPanelProps {
  change: ProjectChange;
  then: {
    to: '/w/$workspaceId/projects/$projectId';
    params: Record<'workspaceId' | 'projectId', string>;
  };
}

function GoBackPanel({ change, then }: GoBackPanelProps) {
  const navigate = useNavigate();
  const [asking, setAsking] = useState(false);
  const before = versionBefore(change);
  return (
    <Panel title={`Used instead of ${before}`}>
      <div className={layout.actions}>
        <Button icon={Undo2} onClick={() => setAsking(true)}>
          Go back to {before}
        </Button>
      </div>
      {asking && (
        <GoBackDialog
          item={change}
          onClose={() => setAsking(false)}
          onDone={() => navigate(then)}
        />
      )}
    </Panel>
  );
}
