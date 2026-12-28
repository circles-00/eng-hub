import { ButtonLink } from '@eng/ui';
import { Link } from '@tanstack/react-router';
import { FrontPage } from './shared/front-page';
import layout from './shared/layout.module.css';

export function NotFoundPage() {
  return (
    <FrontPage title="Page not found">
      <p>Nothing exists at this address.</p>
      <div className={layout.actions}>
        <ButtonLink variant="main" link={<Link to="/" />}>
          Go to the start page
        </ButtonLink>
      </div>
    </FrontPage>
  );
}
