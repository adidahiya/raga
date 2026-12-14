// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { CommandPalette, type CommandPaletteActions } from "./Command";

describe("Command & CommandPalette", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    // cmdk calls scrollIntoView on the selected item during keyboard navigation
    if (typeof Element.prototype.scrollIntoView !== "function") {
      Element.prototype.scrollIntoView = () => {
        /* noop in happy-dom */
      };
    }
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  it("renders combobox/listbox ARIA roles, filters grouped actions, and triggers on Enter", () => {
    const onExport = vi.fn();
    const onAnalyze = vi.fn();

    const actions: CommandPaletteActions = [
      {
        group: "Library",
        actions: [
          { id: "export", label: "Export Rekordbox XML", onTrigger: onExport },
          { id: "analyze", label: "Analyze Track BPM", onTrigger: onAnalyze },
        ],
      },
    ];

    function PaletteHarness() {
      const [open, setOpen] = useState(true);
      return (
        <CommandPalette
          open={open}
          onOpenChange={setOpen}
          title="Quick actions"
          placeholder="Type a command..."
          actions={actions}
          emptyMessage="No matching commands."
        />
      );
    }

    act(() => {
      root.render(<PaletteHarness />);
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();

    const input = dialog!.querySelector<HTMLInputElement>('input[role="combobox"]');
    const listbox = dialog!.querySelector<HTMLElement>('[role="listbox"]');
    expect(input).not.toBeNull();
    expect(listbox).not.toBeNull();
    expect(input!.getAttribute("placeholder")).toBe("Type a command...");

    const initialOptions = dialog!.querySelectorAll('[role="option"]');
    expect(initialOptions).toHaveLength(2);

    // Filter down to "Analyze Track BPM"
    act(() => {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      desc?.set?.call(input, "BPM");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });

    const filteredOptions = dialog!.querySelectorAll('[role="option"]');
    expect(filteredOptions).toHaveLength(1);
    expect(filteredOptions[0].textContent).toContain("Analyze Track BPM");

    // Pressing Enter triggers the selected action and closes the palette
    act(() => {
      input!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });

    expect(onAnalyze).toHaveBeenCalledTimes(1);
    expect(onExport).not.toHaveBeenCalled();
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("shows emptyMessage when no actions match the query", () => {
    act(() => {
      root.render(
        <CommandPalette
          open={true}
          onOpenChange={() => {
            /* noop */
          }}
          actions={[{ id: "sync", label: "Sync Swinsian" }]}
          emptyMessage="Nothing found."
        />,
      );
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]')!;
    const input = dialog.querySelector<HTMLInputElement>('input[role="combobox"]')!;

    act(() => {
      const desc = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
      desc?.set?.call(input, "zzzz-no-match");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });

    expect(dialog.querySelectorAll('[role="option"]')).toHaveLength(0);
    expect(dialog.textContent).toContain("Nothing found.");
  });
});
