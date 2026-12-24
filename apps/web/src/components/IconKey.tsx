import { ProvIcon } from './ProvIcon';

/** What the three provenance icons mean. */
export const IconKey = () => (
  <ul className="icon-key" role="list">
    <li>
      <ProvIcon kind="official" showLabel />
      <span>It is in the MongoDB docs. The icon links to the section.</span>
    </li>
    <li>
      <ProvIcon kind="extra" showLabel />
      <span>
        It comes from another source, such as Red Hat&apos;s documentation or a man page, or it is
        written for this lab. The step says which.
      </span>
    </li>
    <li>
      <ProvIcon kind="lab" showLabel />
      <span>
        The lab does this differently from the docs, on purpose. The step says what the docs
        recommend, so you know what to do on a real server.
      </span>
    </li>
  </ul>
);
