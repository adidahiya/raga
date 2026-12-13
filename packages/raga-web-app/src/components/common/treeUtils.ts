import type { TreeNodeData, UseTreeReturnType } from "@adahiya/raga-design-system";

export type TreeSelectionMode = "single" | "multiple" | "none";

/**
 * Input tree node interface.
 * We can probably refactor this to not be necessary, just use Mantine's interfaces instead.
 */
export interface TreeNode<T> {
  children?: TreeNode<T>[];
  data: T;
  id: string;
  label: string;
  parentId: string | undefined;
}

export interface MappedMantineTree<T> {
  mantineNodes: TreeNodeData[];
  numLeafNodes: number;
  nodesById: Map<string, TreeNode<T>>;
  mantineNodesById: Map<string, TreeNodeData>;
}

const noop = () => {
  // Intentionally empty: CSS :hover handles hover styles without triggering Mantine state re-renders.
};

/**
 * Converts our tree node structure to Mantine's TreeNodeData format in a single O(N) pass
 * and builds O(1) lookup maps for both input nodes and Mantine nodes.
 */
export function mapNodesToMantineFormat<T>(nodes: TreeNode<T>[]): MappedMantineTree<T> {
  const nodesById = new Map<string, TreeNode<T>>();
  const mantineNodesById = new Map<string, TreeNodeData>();
  const nodeValuePaths = new Map<string, string>();
  let numLeafNodes = 0;

  function mapLevel(levelNodes: TreeNode<T>[]): TreeNodeData[] {
    return levelNodes.map((node) => {
      nodesById.set(node.id, node);

      const parentNodeValue = node.parentId ? nodeValuePaths.get(node.parentId) : undefined;
      const value = parentNodeValue ? `${parentNodeValue}/${node.id}` : node.id;
      nodeValuePaths.set(node.id, value);

      let children: TreeNodeData[] | undefined;
      if (node.children) {
        children = mapLevel(node.children);
      } else {
        numLeafNodes++;
      }

      const mantineNode: TreeNodeData = {
        label: node.label,
        value,
        children,
      };
      mantineNodesById.set(node.id, mantineNode);
      return mantineNode;
    });
  }

  const mantineNodes = mapLevel(nodes);
  return { mantineNodes, numLeafNodes, nodesById, mantineNodesById };
}

export function mantineNodeValueToId(value: string): string {
  return value.split("/").at(-1) ?? "";
}

export function resolveSelectedMantineNodes(
  selectedNodeIds: string[],
  mantineNodesById: ReadonlyMap<string, TreeNodeData>,
): TreeNodeData[] {
  const resolved: TreeNodeData[] = [];
  for (const id of selectedNodeIds) {
    const node = mantineNodesById.get(id);
    if (node !== undefined) {
      resolved.push(node);
    }
  }
  return resolved;
}

export function resolveCheckedNodes<T>(
  checkedValues: string[],
  nodesById: ReadonlyMap<string, TreeNode<T>>,
): TreeNode<T>[] {
  const resolved: TreeNode<T>[] = [];
  for (const value of checkedValues) {
    const node = nodesById.get(mantineNodeValueToId(value));
    if (node !== undefined) {
      resolved.push(node);
    }
  }
  return resolved;
}

export function getPathToFirstSelectedNode<T>(
  selectedNodeIds: string[],
  nodesById: ReadonlyMap<string, TreeNode<T>>,
  mantineNodesById: ReadonlyMap<string, TreeNodeData>,
): string[] {
  let firstNode: TreeNode<T> | undefined;
  let firstMantineNode: TreeNodeData | undefined;

  for (const id of selectedNodeIds) {
    const candidateNode = nodesById.get(id);
    const candidateMantineNode = mantineNodesById.get(id);
    if (candidateNode !== undefined && candidateMantineNode !== undefined) {
      firstNode = candidateNode;
      firstMantineNode = candidateMantineNode;
      break;
    }
  }

  if (firstNode === undefined || firstMantineNode === undefined) {
    return [];
  }

  const path: string[] = [];
  let currentNode: TreeNode<T> | undefined = firstNode;
  let currentMantineNode: TreeNodeData | undefined = firstMantineNode;

  while (currentNode !== undefined && currentMantineNode !== undefined) {
    path.unshift(currentMantineNode.value);
    const parentId: string | undefined = currentNode.parentId;
    currentNode = parentId !== undefined ? nodesById.get(parentId) : undefined;
    currentMantineNode =
      currentNode !== undefined ? mantineNodesById.get(currentNode.id) : undefined;
  }

  return path;
}

export interface HandleSingleSelectionParams<T> {
  selectionMode: TreeSelectionMode;
  nodeValue: string;
  selected: boolean;
  tree: Pick<UseTreeReturnType, "select" | "deselect">;
  nodesById: ReadonlyMap<string, TreeNode<T>>;
  onSelect?: (nodes: TreeNode<T>[]) => void;
}

export function handleSingleNodeSelection<T>({
  selectionMode,
  nodeValue,
  selected,
  tree,
  nodesById,
  onSelect,
}: HandleSingleSelectionParams<T>): void {
  if (selectionMode !== "single") {
    return;
  }

  if (selected) {
    tree.deselect(nodeValue);
    onSelect?.([]);
    return;
  }

  tree.select(nodeValue);
  const selectedNode = nodesById.get(mantineNodeValueToId(nodeValue));
  if (selectedNode !== undefined) {
    onSelect?.([selectedNode]);
  }
}

export interface SyncControlledSingleSelectionParams {
  selectionMode: TreeSelectionMode;
  selectedMantineNodes: TreeNodeData[];
  selectedState: string[];
  select: (value: string) => void;
  clearSelected: () => void;
}

export function syncControlledSingleSelection({
  selectionMode,
  selectedMantineNodes,
  selectedState,
  select,
  clearSelected,
}: SyncControlledSingleSelectionParams): void {
  if (selectionMode !== "single") {
    return;
  }

  const selectedNode = selectedMantineNodes.at(0);
  if (selectedNode === undefined) {
    if (selectedState.length > 0) {
      clearSelected();
    }
    return;
  }

  if (selectedState.length === 1 && selectedState[0] === selectedNode.value) {
    return;
  }

  clearSelected();
  select(selectedNode.value);
}

/**
 * Returns a tree controller wrapper whose setHoveredNode is a no-op, preventing Mantine's
 * TreeNode onMouseOver/onMouseLeave handlers from re-rendering the entire tree on hover.
 */
export function withoutHoverState(tree: UseTreeReturnType): UseTreeReturnType {
  return {
    ...tree,
    setHoveredNode: noop,
  };
}
