// @vitest-environment happy-dom
import type { RenderTreeNodePayload, TreeNodeData, TreeProps } from "@adahiya/raga-design-system";
import * as designSystem from "@adahiya/raga-design-system";
import { act, useCallback, useState } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import ControlledTree, { type TreeNode } from "./tree";

// Track per-row renderNode calls transparently through Tree without altering
// renderNode identity (a new renderNode reference produces a new wrapper via
// WeakMap, so unstable renderNode references will correctly fail memo tests).
const rowRenderCounts = new Map<string, number>();
const wrappedRenderNodeCache = new WeakMap<
  NonNullable<TreeProps["renderNode"]>,
  NonNullable<TreeProps["renderNode"]>
>();

function getTrackedRenderNode(renderNode: TreeProps["renderNode"]): TreeProps["renderNode"] {
  if (!renderNode) {
    return renderNode;
  }
  const cached = wrappedRenderNodeCache.get(renderNode);
  if (cached) {
    return cached;
  }
  const wrapped: NonNullable<TreeProps["renderNode"]> = (payload) => {
    rowRenderCounts.set(payload.node.value, (rowRenderCounts.get(payload.node.value) ?? 0) + 1);
    return renderNode(payload);
  };
  wrappedRenderNodeCache.set(renderNode, wrapped);
  return wrapped;
}

vi.mock("@adahiya/raga-design-system", async (importOriginal) => {
  const actual = await importOriginal<typeof designSystem>();
  const OriginalTree = actual.Tree;

  const TrackedTree = (props: TreeProps) => (
    <OriginalTree {...props} renderNode={getTrackedRenderNode(props.renderNode)} />
  );

  return {
    ...actual,
    Tree: TrackedTree,
  };
});

interface MockPlaylist {
  name: string;
}

const samplePlaylistNodes: TreeNode<MockPlaylist>[] = [
  {
    id: "folder-1",
    label: "House",
    parentId: undefined,
    data: { name: "House" },
    children: [
      {
        id: "pl-1",
        label: "Deep House",
        parentId: "folder-1",
        data: { name: "Deep House" },
      },
      {
        id: "pl-2",
        label: "Tech House",
        parentId: "folder-1",
        data: { name: "Tech House" },
      },
      {
        id: "pl-3",
        label: "Minimal",
        parentId: "folder-1",
        data: { name: "Minimal" },
      },
    ],
  },
  {
    id: "pl-4",
    label: "Ambient",
    parentId: undefined,
    data: { name: "Ambient" },
  },
  {
    id: "pl-5",
    label: "Techno",
    parentId: undefined,
    data: { name: "Techno" },
  },
];

const sampleTreeData: TreeNodeData[] = [
  {
    value: "folder-1",
    label: "House",
    children: [
      { value: "folder-1/pl-1", label: "Deep House" },
      { value: "folder-1/pl-2", label: "Tech House" },
      { value: "folder-1/pl-3", label: "Minimal" },
    ],
  },
  { value: "pl-4", label: "Ambient" },
  { value: "pl-5", label: "Techno" },
];

function snapshotCounts(): Record<string, number> {
  return Object.fromEntries(rowRenderCounts.entries());
}

function diffCounts(
  before: Record<string, number>,
  after: Record<string, number>,
): Record<string, number> {
  const delta: Record<string, number> = {};
  const keys = new Set([...Object.keys(before), ...Object.keys(after)]);
  for (const key of keys) {
    const diff = (after[key] ?? 0) - (before[key] ?? 0);
    if (diff !== 0) {
      delta[key] = diff;
    }
  }
  return delta;
}

describe("Tree and ControlledTree render optimization", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    rowRenderCounts.clear();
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

  describe("design-system Tree", () => {
    function DesignSystemTreeHarness() {
      const tree = designSystem.useTree({
        initialExpandedState: { "folder-1": true },
        initialSelectedState: ["folder-1/pl-1"],
      });
      const { toggleExpanded } = tree;

      const renderNode = useCallback(
        ({ node, expanded, hasChildren, elementProps }: RenderTreeNodePayload) => (
          <div {...elementProps}>
            {hasChildren && (
              <button
                type="button"
                data-expand={node.value}
                onClick={(event) => {
                  event.stopPropagation();
                  toggleExpanded(node.value);
                }}
              >
                {expanded ? "collapse" : "expand"}
              </button>
            )}
            <span>{node.label}</span>
          </div>
        ),
        [toggleExpanded],
      );

      return (
        <designSystem.Tree
          data={sampleTreeData}
          tree={tree}
          expandOnClick={false}
          selectOnClick
          renderNode={renderNode}
        />
      );
    }

    it("only re-renders the 2 affected rows when switching selection", () => {
      act(() => {
        root.render(<DesignSystemTreeHarness />);
      });

      // All 6 visible rows rendered once on mount
      expect(snapshotCounts()).toEqual({
        "folder-1": 1,
        "folder-1/pl-1": 1,
        "folder-1/pl-2": 1,
        "folder-1/pl-3": 1,
        "pl-4": 1,
        "pl-5": 1,
      });

      const beforeSwitch = snapshotCounts();
      const targetRow = container.querySelector<HTMLElement>('[data-value="folder-1/pl-2"]');
      expect(targetRow).not.toBeNull();

      act(() => {
        targetRow!.click();
      });

      // Only the previously selected row (pl-1) and newly selected row (pl-2) re-rendered
      expect(diffCounts(beforeSwitch, snapshotCounts())).toEqual({
        "folder-1/pl-1": 1,
        "folder-1/pl-2": 1,
      });

      // Switching to a root-level sibling also only re-renders the 2 affected rows
      const beforeSecondSwitch = snapshotCounts();
      const ambientRow = container.querySelector<HTMLElement>('[data-value="pl-4"]');
      expect(ambientRow).not.toBeNull();

      act(() => {
        ambientRow!.click();
      });

      expect(diffCounts(beforeSecondSwitch, snapshotCounts())).toEqual({
        "folder-1/pl-2": 1,
        "pl-4": 1,
      });
    });

    it("only re-renders the toggled folder row on collapse and leaves siblings untouched", () => {
      act(() => {
        root.render(<DesignSystemTreeHarness />);
      });

      const beforeCollapse = snapshotCounts();
      const toggleBtn = container.querySelector<HTMLButtonElement>('[data-expand="folder-1"]');
      expect(toggleBtn).not.toBeNull();

      act(() => {
        toggleBtn!.click();
      });

      // folder-1 re-rendered to update expanded state; pl-4 and pl-5 did not re-render
      expect(diffCounts(beforeCollapse, snapshotCounts())).toEqual({
        "folder-1": 1,
      });
      expect(container.querySelector('[data-value="folder-1/pl-1"]')).toBeNull();
    });

    it("triggers zero re-renders on hover events", () => {
      act(() => {
        root.render(<DesignSystemTreeHarness />);
      });

      const beforeHover = snapshotCounts();
      const row = container.querySelector<HTMLElement>('[data-value="pl-4"]')!;

      act(() => {
        row.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));
        row.dispatchEvent(new MouseEvent("mouseenter", { bubbles: false }));
        row.dispatchEvent(new MouseEvent("mouseleave", { bubbles: false }));
      });

      expect(diffCounts(beforeHover, snapshotCounts())).toEqual({});
    });
  });

  describe("ControlledTree (single selection)", () => {
    function SingleSelectHarness({
      initialSelectedId = "pl-1",
      onSelectSpy,
    }: {
      initialSelectedId?: string;
      onSelectSpy?: (ids: string[]) => void;
    }) {
      const [selectedId, setSelectedId] = useState<string | undefined>(initialSelectedId);
      const selectedNodeIds = selectedId ? [selectedId] : [];

      const handleSelect = useCallback(
        (selectedNodes: TreeNode<MockPlaylist>[]) => {
          const ids = selectedNodes.map((n) => n.id);
          setSelectedId(ids[0]);
          onSelectSpy?.(ids);
        },
        [onSelectSpy],
      );

      return (
        <ControlledTree
          nodes={samplePlaylistNodes}
          selectionMode="single"
          selectedNodeIds={selectedNodeIds}
          onSelect={handleSelect}
        />
      );
    }

    it("only re-renders the 2 affected rows when switching playlist selection", () => {
      const onSelectSpy = vi.fn();

      act(() => {
        root.render(<SingleSelectHarness initialSelectedId="pl-1" onSelectSpy={onSelectSpy} />);
      });

      expect(snapshotCounts()).toEqual({
        "folder-1": 1,
        "folder-1/pl-1": 1,
        "folder-1/pl-2": 1,
        "folder-1/pl-3": 1,
        "pl-4": 1,
        "pl-5": 1,
      });

      const beforeClick = snapshotCounts();
      const pl2Row = container.querySelector<HTMLElement>('[data-value="folder-1/pl-2"]')!;

      act(() => {
        pl2Row.click();
      });

      expect(onSelectSpy).toHaveBeenCalledWith(["pl-2"]);
      expect(pl2Row.getAttribute("data-selected")).toBe("true");
      expect(
        container.querySelector('[data-value="folder-1/pl-1"]')?.getAttribute("data-selected"),
      ).toBeNull();

      // Strictly 2 rows re-rendered: previously selected (pl-1) and newly selected (pl-2)
      expect(diffCounts(beforeClick, snapshotCounts())).toEqual({
        "folder-1/pl-1": 1,
        "folder-1/pl-2": 1,
      });

      // Deselecting the active playlist only re-renders that 1 row and does not throw
      const beforeDeselect = snapshotCounts();
      act(() => {
        pl2Row.click();
      });

      expect(onSelectSpy).toHaveBeenLastCalledWith([]);
      expect(pl2Row.getAttribute("data-selected")).toBeNull();
      expect(diffCounts(beforeDeselect, snapshotCounts())).toEqual({
        "folder-1/pl-2": 1,
      });
    });

    it("handles controlled empty selection and keyboard navigation cleanly", () => {
      const onSelectSpy = vi.fn();

      act(() => {
        root.render(<SingleSelectHarness initialSelectedId="pl-1" onSelectSpy={onSelectSpy} />);
      });

      const pl1Row = container.querySelector<HTMLElement>('[data-value="folder-1/pl-1"]')!;
      const pl2Row = container.querySelector<HTMLElement>('[data-value="folder-1/pl-2"]')!;

      act(() => {
        pl1Row.focus();
        pl1Row.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true }));
      });

      expect(document.activeElement).toBe(pl2Row);

      act(() => {
        pl2Row.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
      });

      expect(onSelectSpy).toHaveBeenCalledWith(["pl-2"]);
      expect(pl2Row.getAttribute("data-selected")).toBe("true");
    });
  });

  describe("ControlledTree (multiple selection)", () => {
    function MultiSelectHarness({ onSelectSpy }: { onSelectSpy?: (ids: string[]) => void }) {
      const [selectedIds, setSelectedIds] = useState<string[]>([]);

      const handleSelect = useCallback(
        (selectedNodes: TreeNode<MockPlaylist>[]) => {
          const ids = selectedNodes.map((n) => n.id);
          setSelectedIds(ids);
          onSelectSpy?.(ids);
        },
        [onSelectSpy],
      );

      return (
        <ControlledTree
          nodes={samplePlaylistNodes}
          selectionMode="multiple"
          selectedNodeIds={selectedIds}
          onSelect={handleSelect}
        />
      );
    }

    it("supports indeterminate parent folders and avoids re-rendering unrelated rows", () => {
      const onSelectSpy = vi.fn();

      act(() => {
        root.render(<MultiSelectHarness onSelectSpy={onSelectSpy} />);
      });

      // Expand folder-1 so its children are visible
      const expandBtn = container.querySelector<HTMLButtonElement>(
        '[data-value="folder-1"] button[aria-label="Expand"]',
      )!;
      act(() => {
        expandBtn.click();
      });

      const beforeCheck = snapshotCounts();
      const pl1Checkbox = container.querySelector<HTMLButtonElement>(
        '[data-value="folder-1/pl-1"] button[role="checkbox"]',
      )!;

      act(() => {
        pl1Checkbox.click();
      });

      expect(onSelectSpy).toHaveBeenCalledWith(["pl-1"]);

      const folderCheckbox = container.querySelector<HTMLButtonElement>(
        '[data-value="folder-1"] button[role="checkbox"]',
      )!;
      expect(folderCheckbox.getAttribute("data-state")).toBe("indeterminate");
      expect(pl1Checkbox.getAttribute("data-state")).toBe("checked");

      // Only the checked leaf (pl-1) and its parent folder (folder-1, now indeterminate)
      // re-rendered; sibling leaves (pl-2, pl-3) and root siblings (pl-4, pl-5) did not.
      expect(diffCounts(beforeCheck, snapshotCounts())).toEqual({
        "folder-1": 1,
        "folder-1/pl-1": 1,
      });
    });
  });

  describe("ControlledTree indentation and alignment", () => {
    const nestedPlaylistNodes: TreeNode<MockPlaylist>[] = [
      {
        id: "crate",
        label: "// dance crate",
        parentId: undefined,
        data: { name: "// dance crate" },
        children: [
          {
            id: "dance-3",
            label: "// dance 3",
            parentId: "crate",
            data: { name: "// dance 3" },
            children: [
              {
                id: "afro-house",
                label: "3 afro house",
                parentId: "dance-3",
                data: { name: "3 afro house" },
              },
            ],
          },
        ],
      },
      {
        id: "recently-added",
        label: "Recently Added",
        parentId: undefined,
        data: { name: "Recently Added" },
      },
    ];

    it("applies depth-based paddingLeft and renders a spacer on leaf rows to align labels", () => {
      act(() => {
        root.render(
          <ControlledTree
            nodes={nestedPlaylistNodes}
            selectionMode="single"
            selectedNodeIds={["afro-house"]}
          />,
        );
      });

      const treeEl = container.querySelector<HTMLUListElement>('ul[role="tree"]')!;
      expect(treeEl.style.getPropertyValue("--tree-level-offset")).toBe("16px");

      const crateRow = container.querySelector<HTMLDivElement>('[data-value="crate"]')!;
      const dance3Row = container.querySelector<HTMLDivElement>('[data-value="crate/dance-3"]')!;
      const afroHouseRow = container.querySelector<HTMLDivElement>(
        '[data-value="crate/dance-3/afro-house"]',
      )!;
      const rootLeafRow = container.querySelector<HTMLDivElement>('[data-value="recently-added"]')!;

      expect(crateRow.getAttribute("aria-level")).toBe("1");
      expect(crateRow.style.paddingLeft).toBe("calc(var(--tree-level-offset, 16px) * 0 + 6px)");
      expect(crateRow.querySelector('button[aria-label="Collapse"]')).not.toBeNull();
      expect(crateRow.querySelector('span[aria-hidden="true"]')).toBeNull();

      expect(dance3Row.getAttribute("aria-level")).toBe("2");
      expect(dance3Row.style.paddingLeft).toBe("calc(var(--tree-level-offset, 16px) * 1 + 6px)");
      expect(dance3Row.querySelector('button[aria-label="Collapse"]')).not.toBeNull();
      expect(dance3Row.querySelector('span[aria-hidden="true"]')).toBeNull();

      expect(afroHouseRow.getAttribute("aria-level")).toBe("3");
      expect(afroHouseRow.style.paddingLeft).toBe("calc(var(--tree-level-offset, 16px) * 2 + 6px)");
      expect(afroHouseRow.querySelector("button")).toBeNull();
      expect(afroHouseRow.querySelector('span[aria-hidden="true"]')).not.toBeNull();

      expect(rootLeafRow.getAttribute("aria-level")).toBe("1");
      expect(rootLeafRow.style.paddingLeft).toBe("calc(var(--tree-level-offset, 16px) * 0 + 6px)");
      expect(rootLeafRow.querySelector("button")).toBeNull();
      expect(rootLeafRow.querySelector('span[aria-hidden="true"]')).not.toBeNull();
    });

    it("preserves --tree-level-offset when Tree receives a custom style prop", () => {
      function StyledTreeHarness() {
        const tree = designSystem.useTree();
        return (
          <designSystem.Tree
            data={sampleTreeData}
            tree={tree}
            levelOffset={20}
            style={{ width: "240px" }}
          />
        );
      }

      act(() => {
        root.render(<StyledTreeHarness />);
      });

      const treeEl = container.querySelector<HTMLUListElement>('ul[role="tree"]')!;
      expect(treeEl.style.getPropertyValue("--tree-level-offset")).toBe("20px");
      expect(treeEl.style.width).toBe("240px");
    });
  });
});
