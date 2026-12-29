import { Panel } from '@eng/ui';
import { useWorkspace } from '../shell/workspace';
import { AiReviewSettingsPanel } from './ai-review-settings-panel';
import { SettingsLayout } from './settings-layout';

export function ReviewSettingsPage() {
  const workspace = useWorkspace();
  return (
    <SettingsLayout title="AI review settings" section="reviews">
      {workspace.archived ? (
        <Panel>
          <p>Restore this workspace to change its AI review settings.</p>
        </Panel>
      ) : (
        <AiReviewSettingsPanel workspace={workspace} />
      )}
    </SettingsLayout>
  );
}
