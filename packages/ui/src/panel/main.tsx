import { createRoot } from "react-dom/client";
import "../styles/tokens.css";
import "../styles/agent.css";
import "../styles/usage.css";
import "./panel.css";
import { Panel } from "./Panel";

createRoot(document.getElementById("root")!).render(<Panel />);
