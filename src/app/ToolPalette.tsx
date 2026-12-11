import type { Tool } from "../doc/types";
import type { CanvasController } from "../engine/controller";
import { Icon, icons } from "./icons";

export const TOOLS: { tool: Tool; label: string; key: string }[] = [
  { tool: "select", label: "Select", key: "V" },
  { tool: "rect", label: "Rectangle", key: "R" },
  { tool: "ellipse", label: "Ellipse", key: "O" },
  { tool: "line", label: "Line", key: "L" },
  { tool: "arrow", label: "Arrow", key: "A" },
  { tool: "sticky", label: "Sticky note", key: "S" },
  { tool: "text", label: "Text", key: "T" },
];

type Props = { controller: CanvasController | null; active: Tool };

export function ToolPalette({ controller, active }: Props) {
  return (
    <div className="tool-palette" role="toolbar" aria-label="Tools" aria-orientation="vertical">
      {TOOLS.map(({ tool, label, key }) => (
        <button
          key={tool}
          type="button"
          className="tool-button"
          aria-label={label}
          aria-pressed={active === tool}
          title={`${label} (${key})`}
          disabled={!controller}
          onClick={() => controller?.setTool(tool)}
        >
          <Icon>{icons[tool]}</Icon>
          <span className="tool-key" aria-hidden="true">
            {key}
          </span>
        </button>
      ))}
    </div>
  );
}
