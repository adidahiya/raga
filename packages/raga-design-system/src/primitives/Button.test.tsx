// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Button } from "./Button";
import { IconButton } from "./IconButton";

describe("Button & IconButton", () => {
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

  it("defaults to type='button' and applies primary/md variant classes", () => {
    act(() => {
      root.render(<Button>Export Library</Button>);
    });

    const button = container.querySelector("button");
    expect(button).not.toBeNull();
    expect(button!.getAttribute("type")).toBe("button");
    expect(button!.textContent).toBe("Export Library");
    expect(button!.className).toContain("bg-accent-600");
    expect(button!.className).toContain("h-control-md");
    expect(button!.className).toContain("focus-visible:focus-ring");
  });

  it("supports variant, size, and custom type overrides", () => {
    act(() => {
      root.render(
        <Button variant="warm" size="sm" type="submit" aria-pressed={true}>
          Analyze BPM
        </Button>,
      );
    });

    const button = container.querySelector("button")!;
    expect(button.getAttribute("type")).toBe("submit");
    expect(button.getAttribute("aria-pressed")).toBe("true");
    expect(button.className).toContain("bg-accent2-500");
    expect(button.className).toContain("h-control-sm");
  });

  it("fires onClick when enabled and suppresses clicks when disabled", () => {
    const onClick = vi.fn();

    act(() => {
      root.render(<Button onClick={onClick}>Sync</Button>);
    });

    const button = container.querySelector("button")!;
    act(() => {
      button.click();
    });
    expect(onClick).toHaveBeenCalledTimes(1);

    act(() => {
      root.render(
        <Button disabled onClick={onClick}>
          Sync
        </Button>,
      );
    });

    expect(button.disabled).toBe(true);
    act(() => {
      button.click();
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("renders child element without forcing type when asChild is true", () => {
    act(() => {
      root.render(
        <Button asChild variant="ghost" size="lg">
          <a href="#settings">Open Settings</a>
        </Button>,
      );
    });

    const anchor = container.querySelector("a");
    expect(anchor).not.toBeNull();
    expect(container.querySelector("button")).toBeNull();
    expect(anchor!.getAttribute("type")).toBeNull();
    expect(anchor!.getAttribute("href")).toBe("#settings");
    expect(anchor!.className).toContain("h-control-lg");
  });

  it("renders IconButton with required aria-label and default secondary styling", () => {
    const onClick = vi.fn();
    act(() => {
      root.render(
        <IconButton aria-label="Play track" onClick={onClick}>
          <span aria-hidden="true">▶</span>
        </IconButton>,
      );
    });

    const button = container.querySelector('button[aria-label="Play track"]');
    expect(button).not.toBeNull();
    expect(button!.getAttribute("type")).toBe("button");
    expect(button!.className).toContain("h-control-md");
    expect(button!.className).toContain("w-control-md");

    act(() => {
      (button as HTMLButtonElement).click();
    });
    expect(onClick).toHaveBeenCalledTimes(1);
  });
});
