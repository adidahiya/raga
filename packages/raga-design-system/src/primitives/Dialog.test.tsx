// @vitest-environment happy-dom
import { act, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "./Dialog";

describe("Dialog", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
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

  function DialogHarness({ showCloseButton = true }: { showCloseButton?: boolean }) {
    const [open, setOpen] = useState(false);
    return (
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogTrigger asChild>
          <button type="button">Open Export Dialog</button>
        </DialogTrigger>
        <DialogContent showCloseButton={showCloseButton}>
          <DialogHeader>
            <DialogTitle>Export Rekordbox XML</DialogTitle>
            <DialogDescription>
              Choose a destination path for your converted library.
            </DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <button
              type="button"
              onClick={() => {
                setOpen(false);
              }}
            >
              Cancel
            </button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    );
  }

  it("opens from trigger with proper ARIA dialog semantics and closes via close button", () => {
    act(() => {
      root.render(<DialogHarness />);
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();

    const trigger = container.querySelector("button")!;
    act(() => {
      trigger.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();

    const labelledBy = dialog!.getAttribute("aria-labelledby");
    const describedBy = dialog!.getAttribute("aria-describedby");
    expect(labelledBy).toBeTruthy();
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(labelledBy!)?.textContent).toBe("Export Rekordbox XML");
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      "Choose a destination path for your converted library.",
    );

    const closeBtn = dialog!.querySelector<HTMLButtonElement>('button[aria-label="Close"]');
    expect(closeBtn).not.toBeNull();

    act(() => {
      closeBtn!.click();
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("dismisses when pressing Escape", () => {
    act(() => {
      root.render(<DialogHarness />);
    });

    const trigger = container.querySelector("button")!;
    act(() => {
      trigger.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();

    act(() => {
      dialog!.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true }));
    });

    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("omits the corner close button when showCloseButton is false", () => {
    act(() => {
      root.render(<DialogHarness showCloseButton={false} />);
    });

    const trigger = container.querySelector("button")!;
    act(() => {
      trigger.click();
    });

    const dialog = document.body.querySelector<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.querySelector('button[aria-label="Close"]')).toBeNull();
  });
});
