// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { Rating } from "./Rating";

describe("Rating", () => {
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

  it("exposes radiogroup/radio ARIA roles and updates value on click", () => {
    const onChange = vi.fn();
    act(() => {
      root.render(<Rating defaultValue={2} onChange={onChange} aria-label="Track rating" />);
    });

    const group = container.querySelector<HTMLElement>('[role="radiogroup"]');
    expect(group).not.toBeNull();
    expect(group!.getAttribute("aria-label")).toBe("Track rating");
    expect(group!.tabIndex).toBe(0);

    const radios = Array.from(container.querySelectorAll<HTMLButtonElement>('[role="radio"]'));
    expect(radios).toHaveLength(5);
    expect(radios[1].getAttribute("aria-checked")).toBe("true");
    expect(radios[3].getAttribute("aria-label")).toBe("4 of 5");

    act(() => {
      radios[3].click();
    });

    expect(onChange).toHaveBeenCalledWith(4);
    expect(radios[3].getAttribute("aria-checked")).toBe("true");
    expect(radios[1].getAttribute("aria-checked")).toBe("false");
  });

  it("supports full keyboard navigation (Arrow keys, Home, End) including half-star fractions", () => {
    const onChange = vi.fn();
    act(() => {
      root.render(<Rating defaultValue={2} fractions={2} onChange={onChange} />);
    });

    const group = container.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(container.querySelectorAll('[role="radio"]')).toHaveLength(10);

    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(2.5);

    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowUp", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(3);

    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(2.5);

    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(5);

    act(() => {
      group.dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(onChange).toHaveBeenLastCalledWith(0);
  });

  it("blocks interaction and sets ARIA flags when readOnly or disabled", () => {
    const onChange = vi.fn();
    act(() => {
      root.render(<Rating value={3} readOnly onChange={onChange} />);
    });

    const readOnlyGroup = container.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(readOnlyGroup.getAttribute("aria-readonly")).toBe("true");
    expect(readOnlyGroup.tabIndex).toBe(-1);
    expect(container.querySelectorAll('[role="radio"]')).toHaveLength(0);

    act(() => {
      readOnlyGroup.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(onChange).not.toHaveBeenCalled();

    act(() => {
      root.render(<Rating value={3} disabled onChange={onChange} />);
    });

    const disabledGroup = container.querySelector<HTMLElement>('[role="radiogroup"]')!;
    expect(disabledGroup.getAttribute("aria-disabled")).toBe("true");
    expect(disabledGroup.tabIndex).toBe(-1);
  });
});
