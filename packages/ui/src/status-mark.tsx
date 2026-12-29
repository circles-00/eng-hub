import {
  BadgeCheck,
  Circle,
  CircleCheck,
  CircleDotDashed,
  CircleSlash,
  Info,
  Lightbulb,
  type LucideIcon,
  OctagonAlert,
  TriangleAlert,
} from 'lucide-react';
import styles from './status-mark.module.css';

const shapes = {
  failure: OctagonAlert,
  attention: TriangleAlert,
  progress: CircleDotDashed,
  success: CircleCheck,
  approved: BadgeCheck,
  suggestion: Lightbulb,
  note: Info,
  idle: Circle,
  off: CircleSlash,
} satisfies Record<string, LucideIcon>;

interface StatusMarkProps {
  kind: keyof typeof shapes;
  children: string;
}

/** Each kind has its own shape and always its text, so colour never carries the meaning alone. */
export function StatusMark({ kind, children }: StatusMarkProps) {
  const Shape = shapes[kind];
  return (
    <span className={`${styles.status} ${styles[kind]}`}>
      <Shape size={16} aria-hidden />
      {children}
    </span>
  );
}
