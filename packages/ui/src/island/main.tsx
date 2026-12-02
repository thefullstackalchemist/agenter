import { createRoot } from "react-dom/client";
import "../styles/agent.css";
import "./island.css";
import { Island } from "./Island";

createRoot(document.getElementById("root")!).render(<Island />);
