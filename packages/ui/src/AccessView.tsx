import type { Access } from "./api";

const ACCESS_GROUPS: { kind: Access["kind"]; title: string; note: string }[] = [
  { kind: "dir", title: "Folder access", note: "Working directory and extra directories from settings or permission suggestions." },
  { kind: "permission_rule", title: "Permission rules", note: "allow / ask / deny rules and default mode from the agent's settings." },
  { kind: "mcp", title: "MCP servers", note: "Configured servers and servers this session actually called." },
  { kind: "env", title: "Environment variables", note: "Names only. Values are never stored." },
];

export function AccessView({ access }: { access: Access[] }) {
  return (
    <div className="access">
      {ACCESS_GROUPS.map((g) => {
        const rows = access.filter((a) => a.kind === g.kind);
        return (
          <section key={g.kind} className="access-group">
            <h3>
              {g.title} <span className="count">{rows.length}</span>
            </h3>
            <p className="note">{g.note}</p>
            {rows.length === 0 ? (
              <p className="none">None recorded{g.kind === "dir" ? " yet. Folder access is captured from live hook events" : ""}.</p>
            ) : (
              <table>
                <tbody>
                  {rows.map((a) => (
                    <tr key={`${a.value}|${a.source}`}>
                      <td className="mono">{a.value}</td>
                      <td className="muted">{a.detail}</td>
                      <td className="src">{a.source}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        );
      })}
    </div>
  );
}
