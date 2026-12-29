import {
  addRemarkRoute,
  changeRemarkRoute,
  listChangesRoute,
  lookedAtChangeRoute,
  markHandledRoute,
  markViewedRoute,
  type OpenChange,
  type Place,
  type Remark,
  readPendingReviewRoute,
  removeRemarkRoute,
} from '@eng/contracts';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { callHub } from '../hub/call-hub';

type Edit = (change: (current: OpenChange) => OpenChange) => void;

/**
 * What the user does with a change, saved on the hub one after the other. Deciding and marking show
 * at once, and are taken back if the hub refuses.
 */
export function useRemarks(workspaceId: string, changeId: string, edit: Edit) {
  const queryClient = useQueryClient();
  const params = { workspaceId, changeId };
  const scope = { id: changeId };
  const onSettled = () => {
    for (const { path } of [readPendingReviewRoute, listChangesRoute]) {
      void queryClient.invalidateQueries({ queryKey: [path] });
    }
  };
  const put = (remark: Remark) =>
    edit((open) => {
      const isKnown = open.remarks.some(({ id }) => id === remark.id);
      const remarks = isKnown
        ? open.remarks.map((each) => (each.id === remark.id ? withLatestFix(remark, each) : each))
        : [...open.remarks, remark];
      return { ...open, remarks };
    });
  const setViewed = (path: string, viewed: boolean) =>
    edit((open) => ({
      ...open,
      files: open.files.map((file) => (file.path === path ? { ...file, viewed } : file)),
    }));

  const add = useMutation({
    scope,
    mutationFn: (body: { commit: string; place: Place; text: string }) =>
      callHub(addRemarkRoute, { params, body }),
    onSuccess: put,
    onSettled,
  });
  const change = useMutation({
    scope,
    mutationFn: ({ remark, ...body }: { remark: Remark } & RemarkChange) =>
      callHub(changeRemarkRoute, { params: { ...params, remarkId: remark.id }, body }),
    onMutate: ({ remark, decision }) => {
      if (decision) put({ ...remark, decision });
    },
    onSuccess: put,
    onError: (_, { remark }) => put(remark),
    onSettled,
  });
  const remove = useMutation({
    scope,
    mutationFn: ({ id }: Remark) =>
      callHub(removeRemarkRoute, { params: { ...params, remarkId: id } }),
    onSuccess: (_, { id }) =>
      edit((open) => ({ ...open, remarks: open.remarks.filter((each) => each.id !== id) })),
    onSettled,
  });
  const markViewed = useMutation({
    scope,
    mutationFn: (body: { commit: string; path: string; viewed: boolean }) =>
      callHub(markViewedRoute, { params, body }),
    onMutate: ({ path, viewed }) => setViewed(path, viewed),
    onError: (_, { path, viewed }) => setViewed(path, !viewed),
  });
  const look = useMutation({
    scope,
    mutationFn: (commit: string) => callHub(lookedAtChangeRoute, { params, body: { commit } }),
  });

  const markHandled = useMutation({
    scope,
    mutationFn: (body: { threadId: string; commentId: string | null }) =>
      callHub(markHandledRoute, { params, body }),
    onSuccess: (waiting) =>
      edit((open) => ({
        ...open,
        ...waiting,
        change: { ...open.change, unresolvedComments: waiting.unresolved.length },
      })),
    onSettled,
  });

  return {
    add,
    markHandled,
    change,
    remove,
    markViewed,
    look,
    problem: (change.error ?? markViewed.error ?? look.error ?? markHandled.error)?.message,
    forgetProblem() {
      change.reset();
      markViewed.reset();
      look.reset();
      markHandled.reset();
    },
  };
}

/** An agent can say that it is fixed while the hub still answers something that the user did. */
export function withLatestFix(answered: Remark, shown: Remark): Remark {
  const isNewer = shown.fix && (!answered.fix || shown.fix.at > answered.fix.at);
  return isNewer ? { ...answered, fix: shown.fix } : answered;
}

interface RemarkChange {
  text?: string;
  place?: Place;
  decision?: Exclude<Remark['decision'], 'fixed'>;
  fix?: 'accepted' | 'rejected';
}

export type Remarks = ReturnType<typeof useRemarks>;
