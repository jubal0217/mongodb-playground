/** The primary, its two secondaries, and what goes between them. The caption says it in words. */
export const ReplicaSetFigure = () => (
  <svg viewBox="0 0 720 300" role="presentation" className="rs-figure">
    <defs>
      <marker
        id="arrow"
        viewBox="0 0 8 8"
        refX="7"
        refY="4"
        markerWidth="8"
        markerHeight="8"
        orient="auto"
      >
        <path d="M0 0l8 4-8 4z" className="tip" />
      </marker>
    </defs>
    <g className="box">
      <rect x="10" y="95" width="150" height="70" rx="2" />
      <rect x="285" y="95" width="180" height="70" rx="2" className="primary" />
      <rect x="560" y="10" width="150" height="70" rx="2" />
      <rect x="560" y="180" width="150" height="70" rx="2" />
    </g>
    <g className="names">
      <text x="85" y="125">
        Program
      </text>
      <text x="375" y="125">
        mongodb0
      </text>
      <text x="635" y="40">
        mongodb1
      </text>
      <text x="635" y="210">
        mongodb2
      </text>
    </g>
    <g className="roles">
      <text x="85" y="147">
        any client
      </text>
      <text x="375" y="147">
        PRIMARY
      </text>
      <text x="635" y="62">
        SECONDARY
      </text>
      <text x="635" y="232">
        SECONDARY
      </text>
    </g>
    <g className="flow">
      <path d="M160 130H283" />
      <path d="M465 115L558 55" />
      <path d="M465 145L558 205" />
    </g>
    <g className="beat">
      <path d="M635 80V180" />
      <path d="M465 160L558 232" />
      <path d="M465 100L558 28" />
    </g>
    <g className="labels">
      <text x="222" y="120">
        reads and writes
      </text>
      <text x="548" y="125" textAnchor="end">
        oplog
      </text>
    </g>
    <g className="key">
      <path d="M12 285H52" className="flow-key" />
      <text x="62" y="290">
        data
      </text>
      <path d="M130 285H170" className="beat-key" />
      <text x="180" y="290">
        heartbeats, every 2 seconds
      </text>
    </g>
  </svg>
);
