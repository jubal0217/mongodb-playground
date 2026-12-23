import type { ExecResult } from '@playground/sim-core';

/** The longest a command's output takes to show, however long the command would really take. */
export const LONGEST_MS = 3000;

/**
 * When to show each line, in milliseconds after Enter, and last the prompt. Commands that take
 * no lab time show at once. The others take their own time, up to LONGEST_MS, in which a stage's
 * lines come one after another: a wait after a group of lines is the time that stage took.
 */
export function pace(result: ExecResult): number[] {
  const { output, began } = result;
  const total = result.playground.clock - began;
  if (total < 1) return Array<number>(output.length + 1).fill(0);
  const scale = Math.min(LONGEST_MS, total * 1000) / total;
  const times: number[] = [];
  for (let i = 0; i < output.length;) {
    const at = output[i]!.at;
    let n = 1;
    while (output[i + n]?.at === at) n++;
    const next = output[i + n]?.at ?? result.playground.clock;
    for (let k = 0; k < n; k++) times.push((at - began + ((next - at) * k) / n) * scale);
    i += n;
  }
  return [...times, total * scale];
}
