import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import App from "./App";
import { applyHostAttributes } from "./lib/hostBridge";
import { applyTheme } from "./lib/theme";
import "./styles/global.css";
import "./components/ui/ui.css";
import "./components/layout/layout.css";
import "./components/tasks/tasks.css";
import "./components/project/project.css";
import "./styles/pages.css";
import "./styles/mini.css";

// Before the first paint: the Mac window strip, and the last theme choice so
// dark mode never flashes light.
applyHostAttributes();
applyTheme();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
