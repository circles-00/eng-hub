import {
  answerUserQuestionRoute,
  dismissUserQuestionRoute,
  listUserQuestionsRoute,
} from '@eng/contracts';
import { done, type UserQuestions } from '@eng/core';
import { workspaceRoute } from './workspace-route';

export const questionRoutes = (questions: UserQuestions) => [
  workspaceRoute(listUserQuestionsRoute, (workspace) =>
    done({ questions: questions.list(workspace) }),
  ),
  workspaceRoute(answerUserQuestionRoute, (workspace, { params, body }) =>
    questions.answer(workspace, params.userQuestionId, body.answer),
  ),
  workspaceRoute(dismissUserQuestionRoute, (workspace, { params }) =>
    questions.dismiss(workspace, params.userQuestionId),
  ),
];
