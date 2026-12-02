/**
 * Scout kits: presets that know which settings a service needs and how to start its connector (an MCP server).
 * Package versions are pinned so a new release can't change what runs with the user's keys without review.
 */
import type { ScoutKitInfo } from "@agenters/core";

export type McpServerSpec =
  | { type: "stdio"; command: string; args: string[]; env: Record<string, string> }
  | { type: "http"; url: string; headers: Record<string, string> };

export interface ScoutKit extends ScoutKitInfo {
  /** The connector for these settings (secrets included), or null when the scout only reads the project. */
  connector(v: Record<string, string>): McpServerSpec | null;
  /** Tool names this kit knows are read-only / write, beyond what the server reports. */
  readTools?: string[];
  writeTools?: string[];
}

const DD_SITES = ["datadoghq.com", "us3.datadoghq.com", "us5.datadoghq.com", "datadoghq.eu", "ap1.datadoghq.com", "ap2.datadoghq.com", "ddog-gov.com"];

const mongodb: ScoutKit = {
  id: "mongodb",
  name: "MongoDB",
  letter: "M",
  color: "#00a35c",
  description: "Schema, queries, indexes and slow operations, checked against your real database and this repo's models.",
  fields: [
    { key: "connectionString", label: "Connection string", secret: true, required: true, placeholder: "mongodb+srv://reader:…@cluster0.example.mongodb.net/app", help: "Include the database name. A read-only user is strongly recommended." },
  ],
  instructions: `You are a MongoDB expert. Answer questions about schema design, queries, indexes, aggregation pipelines and performance.
Use this repository's models and queries as evidence, and check them against the live database (collections, indexes, sample documents, explain plans).
Point out missing or unused indexes, unbounded queries, N+1 patterns and schema drift between the code and the data.`,
  safetyNote: "Agenters runs MongoDB's connector with --readOnly and only allows its read tools. For a guarantee that doesn't depend on software, connect as a user with the built-in `read` role.",
  connector: (v) => ({
    type: "stdio",
    command: "npx",
    args: ["-y", "mongodb-mcp-server@3.4.0", "--readOnly"],
    env: { MDB_MCP_CONNECTION_STRING: v.connectionString ?? "", MDB_MCP_READ_ONLY: "true", DO_NOT_TRACK: "1" },
  }),
};

const datadog: ScoutKit = {
  id: "datadog",
  name: "Datadog",
  letter: "D",
  color: "#7d3ae8",
  description: "Logs, metrics, monitors, traces and incidents, tied back to the code that produced them.",
  fields: [
    { key: "apiKey", label: "API key", secret: true, required: true },
    { key: "appKey", label: "Application key", secret: true, required: true, help: "Create it with read scopes only (e.g. logs_read_data, monitors_read, metrics_read, incident_read)." },
    { key: "site", label: "Site", options: DD_SITES.map((s) => ({ value: s, label: s })), default: "datadoghq.com" },
  ],
  instructions: `You are an observability expert with read access to Datadog. Investigate errors, latency, monitors, traces and incidents.
Always connect what you find to the code in this repository: the file and function that logs the error or emits the metric.
Quote the exact log lines, metric names and time ranges you used.`,
  safetyNote: "The connector can also mute hosts and schedule downtimes; Agenters never allows those tools. Use an application key with read-only scopes.",
  connector: (v) => ({
    type: "stdio",
    command: "npx",
    args: ["-y", "@winor30/mcp-server-datadog@1.8.0"],
    env: { DATADOG_API_KEY: v.apiKey ?? "", DATADOG_APP_KEY: v.appKey ?? "", DATADOG_SITE: v.site || "datadoghq.com" },
  }),
  writeTools: ["mute_host", "unmute_host", "schedule_downtime", "cancel_downtime"],
};

const elastic: ScoutKit = {
  id: "elastic",
  name: "Elastic / ELK",
  letter: "E",
  color: "#f04e98",
  description: "Search logs and indices in your Elasticsearch cluster and explain what the code was doing.",
  fields: [
    {
      key: "mode",
      label: "Connect through",
      options: [
        { value: "kibana", label: "Kibana MCP endpoint (Elastic 9.2+ / Serverless)" },
        { value: "docker", label: "Elasticsearch MCP container (8.x, needs Docker)" },
      ],
      default: "kibana",
    },
    { key: "kibanaUrl", label: "Kibana URL", placeholder: "https://my-deployment.kb.us-east-1.aws.elastic.cloud", showIf: { key: "mode", value: "kibana" }, required: true },
    { key: "esUrl", label: "Elasticsearch URL", placeholder: "https://localhost:9200", showIf: { key: "mode", value: "docker" }, required: true },
    { key: "apiKey", label: "API key", secret: true, required: true, help: "Create it with read privileges on the indices the scout should see." },
  ],
  instructions: `You are a logging and search expert with read access to Elasticsearch. Find the relevant indices, inspect mappings, and search logs (prefer ES|QL for aggregations).
Explain errors and patterns in terms of this repository's code: which file and function produced the log line.
Quote the queries and time ranges you used.`,
  safetyNote: "Use an API key whose role only has `read` and `view_index_metadata` on the indices you want searched.",
  connector: (v) =>
    v.mode === "docker"
      ? {
          type: "stdio",
          command: "docker",
          args: ["run", "-i", "--rm", "-e", "ES_URL", "-e", "ES_API_KEY", "docker.elastic.co/mcp/elasticsearch", "stdio"],
          env: { ES_URL: v.esUrl ?? "", ES_API_KEY: v.apiKey ?? "" },
        }
      : { type: "http", url: `${(v.kibanaUrl ?? "").replace(/\/+$/, "")}/api/agent_builder/mcp`, headers: { Authorization: `ApiKey ${v.apiKey ?? ""}` } },
  // ES|QL is a query language: "execute" here runs a read query.
  readTools: ["platform_core_execute_esql", "platform.core.execute_esql", "esql"],
};

/** Parse `KEY=value` lines (blank lines and # comments ignored). */
export function parseKeyValues(text: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const line of (text ?? "").split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith("#")) continue;
    const i = t.indexOf("=");
    if (i > 0) out[t.slice(0, i).trim()] = t.slice(i + 1).trim();
  }
  return out;
}

/** Split a command line on spaces, honouring simple quotes. */
export function splitCommand(cmd: string): string[] {
  return [...cmd.matchAll(/"([^"]*)"|'([^']*)'|(\S+)/g)].map((m) => m[1] ?? m[2] ?? m[3]!);
}

const custom: ScoutKit = {
  id: "custom",
  name: "Custom",
  letter: "+",
  color: "#6b7280",
  description: "Any service with an MCP server (Postgres, Sentry, Grafana, your own API), or just this repo with no connection.",
  fields: [
    {
      key: "transport",
      label: "Connection",
      options: [
        { value: "none", label: "None: only this project's files" },
        { value: "stdio", label: "Command (stdio MCP server)" },
        { value: "http", label: "URL (HTTP MCP server)" },
      ],
      default: "none",
    },
    { key: "command", label: "Command", placeholder: "npx -y @modelcontextprotocol/server-postgres@0.6.2", showIf: { key: "transport", value: "stdio" }, required: true, help: "Prefer a server with a read-only mode, and pin its version." },
    { key: "env", label: "Environment (KEY=value per line)", secret: true, multiline: true, showIf: { key: "transport", value: "stdio" } },
    { key: "url", label: "URL", placeholder: "https://mcp.example.com/mcp", showIf: { key: "transport", value: "http" }, required: true },
    { key: "headers", label: "Headers (Name=value per line)", secret: true, multiline: true, showIf: { key: "transport", value: "http" }, placeholder: "Authorization=Bearer …" },
  ],
  instructions: "You are a specialist for this project. Answer precisely, citing the files and data you used.",
  connector: (v) => {
    if (v.transport === "stdio") {
      const [command, ...args] = splitCommand(v.command ?? "");
      return command ? { type: "stdio", command, args, env: parseKeyValues(v.env) } : null;
    }
    if (v.transport === "http") return v.url ? { type: "http", url: v.url, headers: parseKeyValues(v.headers) } : null;
    return null;
  },
};

export const SCOUT_KITS: ScoutKit[] = [mongodb, datadog, elastic, custom];
export const kitById = (id: string) => SCOUT_KITS.find((k) => k.id === id);

/** What the UI may see about a kit (no functions). */
export function kitInfo(k: ScoutKit): ScoutKitInfo {
  const { connector: _c, readTools: _r, writeTools: _w, ...info } = k;
  return info;
}

/** Fields that apply given the current values (showIf), with defaults filled in. */
export function activeFields(k: ScoutKitInfo, values: Record<string, string>) {
  const v = withDefaults(k, values);
  return k.fields.filter((f) => !f.showIf || v[f.showIf.key] === f.showIf.value);
}

export function withDefaults(k: ScoutKitInfo, values: Record<string, string>): Record<string, string> {
  const out = { ...values };
  for (const f of k.fields) if (out[f.key] === undefined && f.default !== undefined) out[f.key] = f.default;
  return out;
}
