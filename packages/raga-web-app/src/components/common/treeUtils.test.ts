import type { UseTreeReturnType } from "@adahiya/raga-design-system";
import { describe, expect, it, vi } from "vitest";

import {
  getPathToFirstSelectedNode,
  handleSingleNodeSelection,
  mantineNodeValueToId,
  mapNodesToMantineFormat,
  resolveCheckedNodes,
  resolveSelectedMantineNodes,
  syncControlledSingleSelection,
  type TreeNode,
  withoutHoverState,
} from "./treeUtils";

interface MockPlaylist {
  name: string;
}

const sampleNodes: TreeNode<MockPlaylist>[] = [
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
        id: "folder-2",
        label: "Tech",
        parentId: "folder-1",
        data: { name: "Tech" },
        children: [
          {
            id: "pl-2",
            label: "Peak Time",
            parentId: "folder-2",
            data: { name: "Peak Time" },
          },
        ],
      },
    ],
  },
  {
    id: "pl-3",
    label: "Ambient",
    parentId: undefined,
    data: { name: "Ambient" },
  },
];

describe("treeUtils", () => {
  describe("mapNodesToMantineFormat", () => {
    it("maps nested nodes with slash-delimited values, leaf count, and O(1) lookup maps", () => {
      const { mantineNodes, numLeafNodes, nodesById, mantineNodesById } =
        mapNodesToMantineFormat(sampleNodes);

      expect(numLeafNodes).toBe(3);
      expect(mantineNodes).toEqual([
        {
          label: "House",
          value: "folder-1",
          children: [
            {
              label: "Deep House",
              value: "folder-1/pl-1",
              children: undefined,
            },
            {
              label: "Tech",
              value: "folder-1/folder-2",
              children: [
                {
                  label: "Peak Time",
                  value: "folder-1/folder-2/pl-2",
                  children: undefined,
                },
              ],
            },
          ],
        },
        {
          label: "Ambient",
          value: "pl-3",
          children: undefined,
        },
      ]);

      expect(nodesById.size).toBe(5);
      expect(mantineNodesById.size).toBe(5);
      expect(mantineNodesById.get("pl-2")?.value).toBe("folder-1/folder-2/pl-2");
      expect("selected" in mantineNodes[0]).toBe(false);
    });
  });

  describe("mantineNodeValueToId", () => {
    it("extracts leaf id from slash-delimited path", () => {
      expect(mantineNodeValueToId("folder-1/folder-2/pl-2")).toBe("pl-2");
      expect(mantineNodeValueToId("pl-3")).toBe("pl-3");
    });
  });

  describe("getPathToFirstSelectedNode", () => {
    const { nodesById, mantineNodesById } = mapNodesToMantineFormat(sampleNodes);

    it("returns empty path when no nodes are selected", () => {
      expect(getPathToFirstSelectedNode([], nodesById, mantineNodesById)).toEqual([]);
    });

    it("returns empty path when selected id does not exist", () => {
      expect(getPathToFirstSelectedNode(["missing"], nodesById, mantineNodesById)).toEqual([]);
    });

    it("returns ancestor path from root to nested selected node", () => {
      expect(getPathToFirstSelectedNode(["pl-2"], nodesById, mantineNodesById)).toEqual([
        "folder-1",
        "folder-1/folder-2",
        "folder-1/folder-2/pl-2",
      ]);
    });

    it("returns single-element path for root node", () => {
      expect(getPathToFirstSelectedNode(["pl-3"], nodesById, mantineNodesById)).toEqual(["pl-3"]);
    });
  });

  describe("handleSingleNodeSelection", () => {
    const { nodesById } = mapNodesToMantineFormat(sampleNodes);

    it("selects an unselected node and invokes onSelect with the resolved node", () => {
      const select = vi.fn();
      const deselect = vi.fn();
      const onSelect = vi.fn();

      handleSingleNodeSelection({
        selectionMode: "single",
        nodeValue: "folder-1/folder-2/pl-2",
        selected: false,
        tree: { select, deselect },
        nodesById,
        onSelect,
      });

      expect(select).toHaveBeenCalledWith("folder-1/folder-2/pl-2");
      expect(deselect).not.toHaveBeenCalled();
      expect(onSelect).toHaveBeenCalledWith([nodesById.get("pl-2")]);
    });

    it("deselects an already-selected node and invokes onSelect with an empty array", () => {
      const select = vi.fn();
      const deselect = vi.fn();
      const onSelect = vi.fn();

      handleSingleNodeSelection({
        selectionMode: "single",
        nodeValue: "pl-3",
        selected: true,
        tree: { select, deselect },
        nodesById,
        onSelect,
      });

      expect(deselect).toHaveBeenCalledWith("pl-3");
      expect(select).not.toHaveBeenCalled();
      expect(onSelect).toHaveBeenCalledWith([]);
    });

    it("is a no-op in multiple and none selection modes", () => {
      const select = vi.fn();
      const deselect = vi.fn();
      const onSelect = vi.fn();

      handleSingleNodeSelection({
        selectionMode: "multiple",
        nodeValue: "pl-3",
        selected: false,
        tree: { select, deselect },
        nodesById,
        onSelect,
      });
      handleSingleNodeSelection({
        selectionMode: "none",
        nodeValue: "pl-3",
        selected: false,
        tree: { select, deselect },
        nodesById,
        onSelect,
      });

      expect(select).not.toHaveBeenCalled();
      expect(deselect).not.toHaveBeenCalled();
      expect(onSelect).not.toHaveBeenCalled();
    });
  });

  describe("syncControlledSingleSelection", () => {
    const { mantineNodesById } = mapNodesToMantineFormat(sampleNodes);

    it("is a no-op without throwing when both target and current selection are empty", () => {
      const select = vi.fn();
      const clearSelected = vi.fn();

      expect(() => {
        syncControlledSingleSelection({
          selectionMode: "single",
          selectedMantineNodes: resolveSelectedMantineNodes([], mantineNodesById),
          selectedState: [],
          select,
          clearSelected,
        });
      }).not.toThrow();

      expect(clearSelected).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
    });

    it("clears selection without throwing when target is empty and a node is currently selected", () => {
      const select = vi.fn();
      const clearSelected = vi.fn();

      syncControlledSingleSelection({
        selectionMode: "single",
        selectedMantineNodes: resolveSelectedMantineNodes([], mantineNodesById),
        selectedState: ["folder-1/folder-2/pl-2"],
        select,
        clearSelected,
      });

      expect(clearSelected).toHaveBeenCalledTimes(1);
      expect(select).not.toHaveBeenCalled();
    });

    it("is a no-op when selectedState already matches the target node", () => {
      const select = vi.fn();
      const clearSelected = vi.fn();

      syncControlledSingleSelection({
        selectionMode: "single",
        selectedMantineNodes: resolveSelectedMantineNodes(["pl-2"], mantineNodesById),
        selectedState: ["folder-1/folder-2/pl-2"],
        select,
        clearSelected,
      });

      expect(clearSelected).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
    });

    it("clears and selects the first resolved Mantine node when selection differs", () => {
      const select = vi.fn();
      const clearSelected = vi.fn();

      syncControlledSingleSelection({
        selectionMode: "single",
        selectedMantineNodes: resolveSelectedMantineNodes(["pl-2"], mantineNodesById),
        selectedState: ["pl-3"],
        select,
        clearSelected,
      });

      expect(clearSelected).toHaveBeenCalledTimes(1);
      expect(select).toHaveBeenCalledWith("folder-1/folder-2/pl-2");
    });

    it("does nothing in multiple selection mode", () => {
      const select = vi.fn();
      const clearSelected = vi.fn();

      syncControlledSingleSelection({
        selectionMode: "multiple",
        selectedMantineNodes: resolveSelectedMantineNodes(["pl-2"], mantineNodesById),
        selectedState: [],
        select,
        clearSelected,
      });

      expect(clearSelected).not.toHaveBeenCalled();
      expect(select).not.toHaveBeenCalled();
    });
  });

  describe("resolveCheckedNodes (multiple selection)", () => {
    const { nodesById } = mapNodesToMantineFormat(sampleNodes);

    it("resolves checked Mantine values to TreeNodes and ignores unknown ids", () => {
      const resolved = resolveCheckedNodes(
        ["folder-1/pl-1", "folder-1/folder-2/pl-2", "missing/id"],
        nodesById,
      );

      expect(resolved).toEqual([nodesById.get("pl-1"), nodesById.get("pl-2")]);
    });

    it("returns empty array when all nodes are unchecked", () => {
      expect(resolveCheckedNodes([], nodesById)).toEqual([]);
    });
  });

  describe("withoutHoverState", () => {
    it("replaces setHoveredNode with a no-op while preserving other controller methods", () => {
      const originalSetHoveredNode = vi.fn();
      const select = vi.fn();
      const fakeController = {
        setHoveredNode: originalSetHoveredNode,
        select,
      } as unknown as UseTreeReturnType;

      const wrapped = withoutHoverState(fakeController);
      wrapped.setHoveredNode("pl-1");
      wrapped.select("pl-1");

      expect(originalSetHoveredNode).not.toHaveBeenCalled();
      expect(select).toHaveBeenCalledWith("pl-1");
    });
  });
});
