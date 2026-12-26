import type { LabText } from '../lab/text';
import type { ServerName } from './ServerCards';
import { IconKey } from './IconKey';
import type { LessonLink } from './LessonLinks';
import { LessonLinks } from './LessonLinks';
import { ProvIcon } from './ProvIcon';
import { Blocks } from './Words';

/** The About tab of a lab: its goal, its servers, and where it differs from the docs. */
export function AboutLab({
  text,
  servers,
  lessons,
}: {
  text: LabText;
  servers: readonly ServerName[];
  lessons: readonly LessonLink[];
}) {
  return (
    <div className="about-lab">
      <h2>Goal</h2>
      <Blocks blocks={text.goal} />
      <h2>Lessons</h2>
      <p>They explain what the steps set up. The lab stays as you left it while you read.</p>
      <LessonLinks lessons={lessons} />
      <h2>Servers</h2>
      <table>
        <thead>
          <tr>
            <th scope="col">Name</th>
            <th scope="col">Address</th>
          </tr>
        </thead>
        <tbody>
          {servers.map((s) => (
            <tr key={s.name}>
              <td>{s.name}</td>
              <td>{s.ip}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {servers.length > 1 ? 'Each runs' : 'It runs'} Red Hat Enterprise Linux (RHEL) 9.8 on
        x86_64.
      </p>
      <h2>Step order</h2>
      <Blocks blocks={text.order} />
      {text.labOnly.length > 0 && (
        <>
          <h2>Against the docs&apos; advice</h2>
          <ProvIcon kind="lab" showLabel />
          <Blocks blocks={text.labOnly} />
        </>
      )}
      <h2>Simplified in the lab</h2>
      <Blocks blocks={text.simplified} />
      <h2>The three icons</h2>
      <IconKey />
    </div>
  );
}
