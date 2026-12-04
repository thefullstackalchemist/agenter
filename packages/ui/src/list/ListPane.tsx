import { useState } from "react";
import type { Api, Project, Session } from "../api";
import type { Route } from "../routes";
import { usePendingVariants } from "../VariantProgress";
import { AgentTabs, HUB_TAB } from "./AgentTabs";
import { HubList } from "./HubList";
import { FILTER_LABEL, ListToolbar, matches, type Filter } from "./ListToolbar";
import { PreparingRows } from "./PreparingRows";
import { ProjectGroups } from "./ProjectGroups";

/**
 * The left-hand pane: the tabs on top; under an agent tab (or All), the toolbar, variants being made and the
 * chats grouped by project; under the Agenters tab, its own chat, scouts and activity.
 */
export function ListPane({
  api,
  route,
  sessions,
  projects,
  agentsWithChats,
  agent,
  onAgent,
}: {
  api: Api;
  route: Route;
  sessions: Session[];
  projects: Project[];
  agentsWithChats: string[];
  agent: string | null;
  onAgent: (agent: string | null) => void;
}) {
  const [filter, setFilter] = useState<Filter>("all");
  const preparing = usePendingVariants(api);
  const shown = sessions.filter((s) => matches(filter, s.activity));
  if (agent === HUB_TAB)
    return (
      <section className="pane list-pane">
        <div className="list-head">
          <AgentTabs withChats={agentsWithChats} selected={agent} onChange={onAgent} />
        </div>
        <HubList api={api} route={route} />
      </section>
    );
  return (
    <section className="pane list-pane">
      <div className="list-head">
        <AgentTabs withChats={agentsWithChats} selected={agent} onChange={onAgent} />
        <ListToolbar sessions={sessions} filter={filter} onFilter={setFilter} />
      </div>
      <PreparingRows variants={preparing} selected={route.name === "variant" ? route.id : undefined} />
      {shown.length > 0 ? (
        <ProjectGroups sessions={shown} selectedId={route.name === "session" ? route.id : undefined} projects={projects} agent={agent} onAgent={onAgent} />
      ) : (
        preparing.length === 0 && (
          <div className="empty">
            {sessions.length === 0 ? (
              <p>
                <strong>No chats here yet.</strong> Start one with <em>New chat</em>, or keep using your agent in a terminal and it shows up here.
              </p>
            ) : (
              <p>No {FILTER_LABEL[filter].toLowerCase()} chats.</p>
            )}
          </div>
        )
      )}
    </section>
  );
}
