import { hostBridge } from "../../lib/hostBridge";
import "./layout.css";

/**
 * The Mac app's draggable window strip (from Planner): reserves room for the
 * traffic lights over a frameless window. Nothing in a browser tab.
 */
export function TitleBar() {
  if (!hostBridge()) return null;
  return <div className="titlebar" role="presentation" aria-hidden="true" />;
}
