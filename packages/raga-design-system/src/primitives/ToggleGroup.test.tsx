// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SegmentedControl, ToggleGroup, ToggleGroupItem } from "./ToggleGroup";

describe("ToggleGroup & SegmentedControl", () => {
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

  it("supports single-select toggle with role='radio', aria-checked, and ArrowRight roving focus", async () => {
    const onValueChange = vi.fn();
    act(() => {
      root.render(
        <ToggleGroup
          type="single"
          defaultValue="grid"
          onValueChange={onValueChange}
          aria-label="View mode"
        >
          <ToggleGroupItem value="grid">Grid</ToggleGroupItem>
          <ToggleGroupItem value="waveform">Waveform</ToggleGroupItem>
          <ToggleGroupItem value="compact" disabled>
            Compact
          </ToggleGroupItem>
        </ToggleGroup>,
      );
    });

    const items = Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
    expect(items).toHaveLength(3);
    expect(items[0].getAttribute("role")).toBe("radio");
    expect(items[0].getAttribute("aria-checked")).toBe("true");
    expect(items[0].getAttribute("data-state")).toBe("on");
    expect(items[1].getAttribute("aria-checked")).toBe("false");
    expect(items[2].disabled).toBe(true);

    await act(async () => {
      items[0].focus();
      items[0].dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true }),
      );
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    expect(document.activeElement).toBe(items[1]);

    act(() => {
      items[1].click();
    });
    expect(onValueChange).toHaveBeenCalledWith("waveform");
    expect(items[1].getAttribute("aria-checked")).toBe("true");
    expect(items[0].getAttribute("aria-checked")).toBe("false");
  });

  it("supports multiple-select toggle with aria-pressed states", () => {
    const onValueChange = vi.fn();
    act(() => {
      root.render(
        <ToggleGroup
          type="multiple"
          defaultValue={["bpm"]}
          onValueChange={onValueChange}
          aria-label="Filter columns"
        >
          <ToggleGroupItem value="bpm">BPM</ToggleGroupItem>
          <ToggleGroupItem value="genre">Genre</ToggleGroupItem>
        </ToggleGroup>,
      );
    });

    const [bpmBtn, genreBtn] = Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
    expect(bpmBtn.getAttribute("aria-pressed")).toBe("true");
    expect(genreBtn.getAttribute("aria-pressed")).toBe("false");

    act(() => {
      genreBtn.click();
    });
    expect(onValueChange).toHaveBeenCalledWith(["bpm", "genre"]);
    expect(genreBtn.getAttribute("aria-pressed")).toBe("true");
  });

  it("renders SegmentedControl and ignores clicks that would deselect the active item", () => {
    const onChange = vi.fn();
    act(() => {
      root.render(
        <SegmentedControl
          data={["dark", { value: "light", label: "Light" }]}
          defaultValue="dark"
          onChange={onChange}
          aria-label="Theme"
        />,
      );
    });

    const [darkBtn, lightBtn] = Array.from(container.querySelectorAll<HTMLButtonElement>("button"));
    expect(darkBtn.getAttribute("data-state")).toBe("on");

    // Clicking the active option in a single Radix ToggleGroup emits "", which SegmentedControl ignores
    act(() => {
      darkBtn.click();
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      lightBtn.click();
    });
    expect(onChange).toHaveBeenCalledWith("light");
  });
});
