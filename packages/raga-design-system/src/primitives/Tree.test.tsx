// @vitest-environment happy-dom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { getTreeExpandedState, Tree, type TreeNodeData, useTree } from "./Tree";

const SAMPLE_DATA: TreeNodeData[] = [
  {
    value: "house",
    label: "House",
    children: [
      { value: "house/deep", label: "Deep House" },
      { value: "house/tech", label: "Tech House" },
    ],
  },
  { value: "ambient", label: "Ambient" },
  { value: "techno", label: "Techno" },
];

describe("Tree", () => {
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

  function TreeHarness({
    initialExpanded = {},
    selectOnClick = true,
  }: {
    initialExpanded?: Record<string, boolean>;
    selectOnClick?: boolean;
  }) {
    const tree = useTree({
      initialExpandedState: initialExpanded,
    });
    return (
      <Tree data={SAMPLE_DATA} tree={tree} selectOnClick={selectOnClick} aria-label="Playlists" />
    );
  }

  it("sets WAI-ARIA tree/treeitem/group roles, aria-level, aria-expanded, and roving tabIndex", () => {
    act(() => {
      root.render(<TreeHarness />);
    });

    const treeEl = container.querySelector<HTMLElement>('ul[role="tree"]');
    expect(treeEl).not.toBeNull();
    expect(treeEl!.getAttribute("aria-label")).toBe("Playlists");

    const rows = Array.from(container.querySelectorAll<HTMLElement>('[role="treeitem"]'));
    expect(rows).toHaveLength(3);
    expect(rows[0].getAttribute("aria-level")).toBe("1");
    expect(rows[0].getAttribute("aria-expanded")).toBe("false");
    expect(rows[0].tabIndex).toBe(0);
    expect(rows[1].getAttribute("aria-expanded")).toBeNull();
    expect(rows[1].tabIndex).toBe(-1);
    expect(rows[2].tabIndex).toBe(-1);
  });

  it("supports full WAI-ARIA keyboard navigation (Arrow keys, Home, End, Enter, *)", () => {
    act(() => {
      root.render(<TreeHarness />);
    });

    const houseRow = () => container.querySelector<HTMLElement>('[data-value="house"]')!;
    const deepRow = () => container.querySelector<HTMLElement>('[data-value="house/deep"]');
    const ambientRow = () => container.querySelector<HTMLElement>('[data-value="ambient"]')!;
    const technoRow = () => container.querySelector<HTMLElement>('[data-value="techno"]')!;

    // ArrowRight on collapsed parent expands it
    act(() => {
      houseRow().focus();
      houseRow().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(houseRow().getAttribute("aria-expanded")).toBe("true");
    expect(deepRow()).not.toBeNull();
    expect(deepRow()!.getAttribute("aria-level")).toBe("2");
    expect(container.querySelector('ul[role="group"]')).not.toBeNull();

    // ArrowRight again on expanded parent moves focus to first child
    act(() => {
      houseRow().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }));
    });
    expect(document.activeElement).toBe(deepRow());

    // Enter selects the focused child
    act(() => {
      deepRow()!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    });
    expect(deepRow()!.getAttribute("aria-selected")).toBe("true");

    // ArrowLeft on leaf moves focus back to parent
    act(() => {
      deepRow()!.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(document.activeElement).toBe(houseRow());

    // ArrowLeft on expanded parent collapses it
    act(() => {
      houseRow().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowLeft", bubbles: true }));
    });
    expect(houseRow().getAttribute("aria-expanded")).toBe("false");
    expect(deepRow()).toBeNull();

    // End jumps to last visible node; Home jumps back to first; ArrowDown steps to second
    act(() => {
      houseRow().dispatchEvent(new KeyboardEvent("keydown", { key: "End", bubbles: true }));
    });
    expect(document.activeElement).toBe(technoRow());

    act(() => {
      technoRow().dispatchEvent(new KeyboardEvent("keydown", { key: "Home", bubbles: true }));
    });
    expect(document.activeElement).toBe(houseRow());

    act(() => {
      houseRow().dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
    });
    expect(document.activeElement).toBe(ambientRow());

    // '*' expands all nodes
    act(() => {
      ambientRow().dispatchEvent(new KeyboardEvent("keydown", { key: "*", bubbles: true }));
    });
    expect(houseRow().getAttribute("aria-expanded")).toBe("true");
    expect(deepRow()).not.toBeNull();
  });

  it("computes checked and indeterminate states across parent/leaf nodes", () => {
    function CheckableTreeHarness() {
      const tree = useTree({
        initialExpandedState: getTreeExpandedState(SAMPLE_DATA, "*"),
      });
      return (
        <Tree
          data={SAMPLE_DATA}
          tree={tree}
          renderNode={({ node, checked, indeterminate, elementProps }) => (
            <div
              {...elementProps}
              data-checked={String(checked)}
              data-indeterminate={String(indeterminate)}
            >
              <button
                type="button"
                data-toggle-check={node.value}
                onClick={(e) => {
                  e.stopPropagation();
                  if (checked) tree.uncheckNode(node.value);
                  else tree.checkNode(node.value);
                }}
              >
                {node.label}
              </button>
            </div>
          )}
        />
      );
    }

    act(() => {
      root.render(<CheckableTreeHarness />);
    });

    const houseEl = () => container.querySelector<HTMLElement>('[data-value="house"]')!;
    const deepBtn = container.querySelector<HTMLButtonElement>('[data-toggle-check="house/deep"]')!;
    const techBtn = container.querySelector<HTMLButtonElement>('[data-toggle-check="house/tech"]')!;

    act(() => {
      deepBtn.click();
    });
    expect(houseEl().getAttribute("data-checked")).toBe("false");
    expect(houseEl().getAttribute("data-indeterminate")).toBe("true");

    act(() => {
      techBtn.click();
    });
    expect(houseEl().getAttribute("data-checked")).toBe("true");
    expect(houseEl().getAttribute("data-indeterminate")).toBe("false");
  });
});
