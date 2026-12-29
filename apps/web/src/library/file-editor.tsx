import type { LibraryItemDetail } from '@eng/contracts';
import { Button, Notice, Panel, StatusMark, TextArea } from '@eng/ui';
import type { SubmitEvent } from 'react';
import { useHubMutation } from '../hub/queries';
import { formatAgo } from '../shared/format-time';
import layout from '../shared/layout.module.css';
import { useDraft } from '../shared/use-draft';
import { useWorkspace } from '../shell/workspace';
import { type ItemRoutes, useItemParams } from './item-routes';
import styles from './library.module.css';

interface FileEditorProps {
  item: LibraryItemDetail;
  file: LibraryItemDetail['files'][number];
  routes: ItemRoutes;
}

export function FileEditor({ item, file, routes }: FileEditorProps) {
  return (
    <Panel title={file.path}>
      {file.text === null ? (
        <p>This file isn't text, so it can't be edited here. Machines get it as it is.</p>
      ) : (
        <TextEditor item={item} path={file.path} saved={file.text} routes={routes} />
      )}
    </Panel>
  );
}

interface TextEditorProps extends Pick<FileEditorProps, 'item' | 'routes'> {
  path: string;
  saved: string;
}

function TextEditor({ item, path, saved, routes }: TextEditorProps) {
  const { archived } = useWorkspace();
  const params = useItemParams(item.id);
  const draft = useDraft(`${item.id}/${path}`, saved);
  const save = useHubMutation(routes.saveFile);
  const checked = routes.saveFile.body.shape.text.safeParse(draft.text);
  const tooLong = checked.success ? undefined : checked.error.issues[0]?.message;

  function onSubmit(event: SubmitEvent) {
    event.preventDefault();
    if (tooLong) return;
    save.mutate({
      params,
      body: { path, text: draft.text, basedOn: item.changedAt },
    });
  }

  return (
    <form className={styles.wide} onSubmit={onSubmit}>
      {draft.isBehind && (
        <Notice
          kind="warning"
          title="This file was changed elsewhere since you started typing"
          action={
            <div className={layout.actions}>
              <Button onClick={draft.discard}>Show the saved one</Button>
              <Button onClick={draft.keepMine}>Keep mine</Button>
            </div>
          }
        >
          Your text is still here. Saving it replaces the other change.
        </Notice>
      )}
      <TextArea
        label={path}
        hideLabel
        file
        value={draft.text}
        readOnly={archived}
        error={tooLong}
        spellCheck={false}
        onChange={(event) => draft.change(event.target.value)}
      />
      {save.error && <Notice kind="error" title={save.error.message} />}
      {!archived && (
        <div className={layout.actions}>
          <Button
            variant="main"
            type="submit"
            pending={save.isPending}
            disabled={!draft.isChanged || draft.isBehind}
          >
            Save file
          </Button>
          {draft.isChanged && <Button onClick={draft.discard}>Undo changes</Button>}
          <StatusMark kind={draft.isChanged ? 'attention' : 'idle'}>
            {draft.isChanged
              ? 'Not saved to the hub yet, kept in this browser'
              : `Saved ${formatAgo(item.changedAt)}`}
          </StatusMark>
        </div>
      )}
    </form>
  );
}
