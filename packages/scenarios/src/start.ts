import { createPlayground, exec, focusServer } from '@playground/sim-core';
import type { Playground, ServerSpec } from '@playground/sim-core';
import type { Docmap } from './define';
import { commandsOf } from './define';

/**
 * Where a lab starts that comes after the install lab: servers from the KVM image, each with
 * MongoDB installed from the install page's steps and mongod running as a standalone. Setting up
 * takes lab time, so the lab is built twice: the second time it starts early by that much, and the
 * learner's clock begins at the time asked for.
 */
export const withMongodb =
  (servers: ServerSpec[]) =>
  (docmap: Docmap, at: { start: number; seed?: number } = { start: 0 }): Playground => {
    const build = (t: number) => {
      let pg = createPlayground({ servers, at: 0, start: t, seed: at.seed });
      const setup = [
        `${commandsOf(docmap, 'configure-repository').join('\n')} > /dev/null`,
        `${commandsOf(docmap, 'install-mongodb-org').join('\n')} -q`,
        ...commandsOf(docmap, 'start-mongod'),
      ];
      for (const k of servers.keys()) {
        pg = focusServer(pg, k);
        for (const line of setup) pg = exec(pg, line).playground;
        // The lab starts with a clean shell: what set it up isn't the learner's history.
        const sv = pg.servers[k]!;
        sv.shell.history = [];
        sv.shell.status = 0;
        sv.worked.bash = [];
      }
      return focusServer(pg, 0);
    };
    const first = build(at.start);
    const pg = build(at.start - first.clock);
    // The learner's own logins, one for each terminal, are from the moment the lab opens.
    for (const sv of pg.servers) sv.lastLogin = at.start;
    return pg;
  };
