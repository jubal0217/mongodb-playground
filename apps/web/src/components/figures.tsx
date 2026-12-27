import { ReplicaSetFigure } from './ReplicaSetFigure';

/** The drawings a lesson can show, by the name its ```figure block has. */
export const FIGURES: Record<string, () => React.JSX.Element> = { 'replica-set': ReplicaSetFigure };
