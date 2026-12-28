import { type KeyboardEvent, type PointerEvent, type ReactNode, useRef } from 'react';
import styles from './side-panel.module.css';

const least = 200;
const most = 640;
const step = 24;

interface SidePanelProps {
  title: string;
  action?: ReactNode;
  /** The side of the page it is on. Its other edge can be dragged. */
  side: 'left' | 'right';
  width: number;
  onWidthChange: (width: number) => void;
  /** Scrolls inside the panel, up to its edges. */
  children: ReactNode;
}

/** A panel as tall as the page, beside the main one. */
export function SidePanel({ title, action, side, width, onWidthChange, children }: SidePanelProps) {
  const start = useRef<{ x: number; width: number }>(undefined);
  const direction = side === 'left' ? 1 : -1;
  const resize = (wanted: number) =>
    onWidthChange(Math.round(Math.min(most, Math.max(least, wanted))));

  function drag(event: PointerEvent) {
    if (!start.current) return;
    resize(start.current.width + (event.clientX - start.current.x) * direction);
  }

  function pressKey(event: KeyboardEvent) {
    const towards = { ArrowLeft: -1, ArrowRight: 1 }[event.key];
    if (!towards) return;
    event.preventDefault();
    event.stopPropagation();
    resize(width + towards * direction * step);
  }

  const edge = (
    // biome-ignore lint/a11y/useSemanticElements: an <hr> can't take focus or be dragged.
    <div
      className={styles.edge}
      role="separator"
      aria-orientation="vertical"
      aria-label={`Width of ${title}`}
      aria-valuemin={least}
      aria-valuemax={most}
      aria-valuenow={width}
      tabIndex={0}
      onPointerDown={(event) => {
        event.currentTarget.setPointerCapture(event.pointerId);
        start.current = { x: event.clientX, width };
      }}
      onPointerMove={drag}
      onPointerUp={() => {
        start.current = undefined;
      }}
      onKeyDown={pressKey}
    />
  );

  return (
    <>
      {side === 'right' && edge}
      <section className={styles.panel} style={{ width }} aria-label={title}>
        <div className={styles.header}>
          <h2 className={styles.title}>{title}</h2>
          {action}
        </div>
        <div className={styles.body}>{children}</div>
      </section>
      {side === 'left' && edge}
    </>
  );
}
