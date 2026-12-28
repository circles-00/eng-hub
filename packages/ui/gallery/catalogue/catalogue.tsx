import { Link, useParams } from '@tanstack/react-router';
import { ButtonLink, PageHeader, Panel } from '../../src';
import styles from '../gallery.module.css';
import { useWorkspace } from '../use-workspace';
import { Colours, Lists, Messages } from './content';
import { Buttons, Fields, Overlays } from './controls';

const pages = [
  { path: 'buttons', label: 'Buttons', Page: Buttons },
  { path: 'fields', label: 'Fields', Page: Fields },
  { path: 'overlays', label: 'Menus and dialogs', Page: Overlays },
  { path: 'lists', label: 'Lists', Page: Lists },
  { path: 'messages', label: 'Messages', Page: Messages },
  { path: 'colours', label: 'Type and colours', Page: Colours },
];

export function Catalogue() {
  const { id } = useWorkspace();
  const { page = 'buttons' } = useParams({ strict: false });
  const Page = pages.find(({ path }) => path === page)?.Page ?? Buttons;

  return (
    <>
      <PageHeader title="Components" />
      <Panel flush>
        <nav className={styles.subnav} aria-label="Components">
          {pages.map(({ path, label }) => (
            <ButtonLink
              key={path}
              variant="quiet"
              link={
                <Link to="/$workspace/components/$page" params={{ workspace: id, page: path }} />
              }
            >
              {label}
            </ButtonLink>
          ))}
        </nav>
      </Panel>
      <Page />
    </>
  );
}
