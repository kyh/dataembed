import selfModification from "eve/self-modification";

/**
 * `next dev` (withEve runs `eve dev`) mounts eve's bundled self-modification subagent, which edits
 * the agent's own source, into every agent. Mounting it here under its namespace, switched off,
 * keeps it out: the copilot's only capabilities are the CRM tools, in development too.
 */
export default selfModification({ local: { enabled: false } });
