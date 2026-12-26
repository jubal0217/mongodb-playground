/** A step on one server. The page loads this before the simulator, so nothing here imports it. */
export interface Place {
  step: string;
  server: number;
}

export const key = ({ step, server }: Place): string => `${step}@${server}`;
