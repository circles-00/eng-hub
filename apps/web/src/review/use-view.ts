import { setting, size } from '../shared/browser-memory';
import { useSetting } from '../shared/use-setting';

const yesNo = ['yes', 'no'] as const;

const layout = setting('diff.layout', ['unified', 'split'], 'unified');
const wrap = setting('diff.wrap', yesNo, 'yes');
const files = setting('review.files', yesNo, 'yes');
const comments = setting('review.comments', yesNo, 'yes');
const filesWidth = size('review.files-width', 280);
const commentsWidth = size('review.comments-width', 320);

/** How the user likes to look at code, in this browser. */
export function useView() {
  const [currentLayout, setLayout] = useSetting(layout);
  const [currentWrap, setWrap] = useSetting(wrap);
  return {
    layout: currentLayout,
    setLayout,
    wrap: currentWrap,
    setWrap,
    files: usePanel(files, filesWidth),
    comments: usePanel(comments, commentsWidth),
  };
}

export type View = ReturnType<typeof useView>;

function usePanel(shown: typeof files, savedWidth: typeof filesWidth) {
  const [isShown, setShown] = useSetting(shown);
  const [width, setWidth] = useSetting(savedWidth);
  return {
    isShown: isShown === 'yes',
    toggle: () => setShown(isShown === 'yes' ? 'no' : 'yes'),
    width,
    setWidth,
  };
}
