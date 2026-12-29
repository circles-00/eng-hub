import type { ConnectionService } from '@eng/contracts';
import { Disclosure, ExternalLink } from '@eng/ui';
import { serviceNames } from './services';
import styles from './token-guide.module.css';
import { atlassianTokens, githubClassic, githubFineGrained, gitlabTokens } from './token-pages';

interface TokenGuideProps {
  service: ConnectionService;
  /** Of a self-hosted GitLab, as typed so far. Empty for gitlab.com. */
  address: string;
}

/** Where to create a token, and which permissions it needs. Decision 0010 lists why. */
export function TokenGuide({ service, address }: TokenGuideProps) {
  return (
    <Disclosure title={`How to get a ${serviceNames[service]} token`}>
      <div className={styles.guide}>
        {service === 'github' && <GithubGuide />}
        {service === 'gitlab' && <GitlabGuide address={address} />}
        {service === 'jira' && <JiraGuide />}
        {service === 'redmine' && <RedmineGuide address={address} />}
      </div>
    </Disclosure>
  );
}

function GithubGuide() {
  return (
    <>
      <ol>
        <li>
          <ExternalLink href={githubFineGrained}>Create a token on GitHub</ExternalLink> with the
          permissions filled in.
        </li>
        <li>
          Under Resource owner, choose who owns the repositories: you or your organization. Then
          choose the repositories under Repository access. The first choice there, public
          repositories, leaves yours out.
        </li>
        <li>
          Compare the permissions:
          <ul>
            <li>Pull requests: read and write, to read and post reviews</li>
            <li>Contents: read, to show the code</li>
            <li>Commit statuses: read, to show whether checks passed</li>
            <li>Members, for an organization: read, to find reviews asked from your teams</li>
          </ul>
        </li>
        <li>Generate the token, copy it and paste it below. GitHub shows it only once.</li>
        <li>
          An organization may have to approve the token first. Until then it sees only public
          repositories.
        </li>
      </ol>
      <p>
        Repositories of more than one owner? Create a{' '}
        <ExternalLink href={githubClassic}>classic token</ExternalLink> with <code>repo</code> and{' '}
        <code>read:org</code>. It reaches everything you can, so prefer the first kind.
      </p>
    </>
  );
}

function GitlabGuide({ address }: { address: string }) {
  const href = gitlabTokens(address);
  return (
    <ol>
      <li>
        {href ? (
          <>
            <ExternalLink href={href}>Create a token on {new URL(href).host}</ExternalLink> with the
            permission filled in.
          </>
        ) : (
          'Finish the address above, and the link to your GitLab appears here.'
        )}
      </li>
      <li>
        Check that the scope <code>api</code> is selected. It lets the hub read merge requests and
        post your reviews.
      </li>
      <li>Choose an expiry date. You replace the token here when it runs out.</li>
      <li>Create the token, copy it and paste it below. GitLab shows it only once.</li>
    </ol>
  );
}

function JiraGuide() {
  return (
    <>
      <ol>
        <li>
          <ExternalLink href={atlassianTokens}>Open your Atlassian API tokens</ExternalLink> and
          sign in.
        </li>
        <li>Choose Create API token, not the one with scopes: that kind doesn't work here.</li>
        <li>Give it a name and an expiry date, one year at most.</li>
        <li>Create it, copy it and paste it below. Atlassian shows it only once.</li>
      </ol>
      <p>
        There are no permissions to choose: the token can do what your account can. To use
        everything here, your account needs to see tickets and their board, and change their status.
      </p>
    </>
  );
}

function RedmineGuide({ address }: { address: string }) {
  const clean = address.trim().replace(/\/+$/, '');
  const accountUrl = /^https:\/\//i.test(clean) ? `${clean}/my/account` : null;
  return (
    <ol>
      <li>
        {accountUrl ? (
          <>
            Open <ExternalLink href={accountUrl}>My account on Redmine</ExternalLink>.
          </>
        ) : (
          'Open My account on your Redmine site (/my/account).'
        )}
      </li>
      <li>In the right sidebar, find API access key and click Show.</li>
      <li>Copy the key and paste it below.</li>
    </ol>
  );
}
