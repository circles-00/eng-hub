export { type Anchor, createAnchor, moveAnchor } from './anchor';
export { addedSince } from './changed-since';
export { findLine, numberOnOtherSide, type Row, sideBySide } from './lines';
export type { DiffLine, FileDiff, Hunk, Side } from './model';
export { parseDiff, parseHunks } from './parse';
export { type Span, type WordChanges, wordChanges } from './word-changes';
