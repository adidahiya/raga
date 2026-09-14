import {
  Checkbox,
  getTreeExpandedState,
  IconButton,
  type RenderTreeNodePayload,
  Tree,
  type TreeNodeData,
  useTree,
} from "@adahiya/raga-design-system";
import classNames from "classnames";
import { memo, useCallback, useEffect, useMemo, useRef } from "react";
import { IoChevronDown, IoChevronForward } from "react-icons/io5";

import styles from "./tree.module.scss";

// INTERFACES
// -------------------------------------------------------------------------------------------------

export type TreeSelectionMode = "single" | "multiple" | "none";

/**
 * Input tree node interface.
 * This keeps the application's node shape independent from the design-system shape.
 */
export interface TreeNode<T> {
  children?: TreeNode<T>[];
  data: T;
  id: string;
  label: string;
  parentId: string | undefined;
}

export interface ControlledTreeProps<T> {
  /** Tree data nodes. */
  nodes: TreeNode<T>[];

  /** Selection mode. */
  selectionMode: TreeSelectionMode;

  /** IDs of the selected node(s). */
  selectedNodeIds: string[];

  /** Callback invoked when one or more nodes are selected. */
  onSelect?: (nodes: TreeNode<T>[]) => void;
}

// COMPONENTS
// -------------------------------------------------------------------------------------------------

/**
 * Wrapper around the design-system Tree component with controlled state management.
 *
 * Notable differences from older tree implementations (like Blueprint's Tree component):
 * - Node value string represent not just the id of the current node, but the full path (delimited by
 *   slashes) of all the node ids from the root node to the current node.
 *
 * Performance notes:
 * - Event handlers are memoized to prevent re-renders on hover
 * - Component uses custom memo comparison to avoid re-renders when array contents haven't changed
 * - If still experiencing performance issues, check parent components for frequently changing props
 */
function ControlledTree<T extends object>({
  nodes,
  selectionMode,
  selectedNodeIds,
  onSelect,
}: ControlledTreeProps<T>) {
  // Convert our node structure to the design-system tree format.
  const { treeNodes, numLeafNodes } = useMemo(
    () => mapNodesToTreeFormat(nodes),
    [nodes],
  );

  const { selectedNodes, selectedTreeNodes } = useMemo(
    () => ({
      selectedNodes: filterUndefined(selectedNodeIds.map((id) => findNodeById(nodes, id))),
      selectedTreeNodes: filterUndefined(
        selectedNodeIds.map((id) => findTreeNodeById(treeNodes, id)),
      ),
    }),
    [nodes, treeNodes, selectedNodeIds],
  );

  const pathToFirstSelectedNode = useMemo(() => {
    if (selectedNodes.length === 0 || selectedTreeNodes.length === 0) {
      return [];
    }

    const firstSelectedNode = selectedNodes[0];
    const firstSelectedTreeNode = selectedTreeNodes[0];

    const path = [];
    let currentNode: TreeNode<T> | undefined = firstSelectedNode;
    let currentTreeNode: TreeNodeData | undefined = firstSelectedTreeNode;
    while (currentNode && currentTreeNode) {
      path.unshift(currentTreeNode.value);
      currentNode = findNodeById(nodes, currentNode.parentId);
      currentTreeNode = findTreeNodeById(treeNodes, currentNode?.id);
    }
    return path;
  }, [treeNodes, nodes, selectedNodes, selectedTreeNodes]);

  const controlledCheckedState = useMemo(() => {
    const checkedValues = new Set<string>();
    for (const selectedNode of selectedTreeNodes) {
      collectLeafValues(selectedNode, checkedValues);
    }
    return Array.from(checkedValues);
  }, [selectedTreeNodes]);

  const tree = useTree({
    initialExpandedState: getTreeExpandedState(treeNodes, pathToFirstSelectedNode),
    initialSelectedState: selectedTreeNodes.map((node) => node.value),
    initialCheckedState: controlledCheckedState,
    multiple: selectionMode === "multiple",
  });
  const { select, clearSelected, checkedState, setCheckedState } = tree;

  const allNodesChecked = checkedState.length === numLeafNodes;
  const someNodesChecked = checkedState.length > 0;

  const previousControlledCheckedState = useRef(controlledCheckedState);
  const pendingExternalSync = useRef(false);
  const hasMounted = useRef(false);
  useEffect(() => {
    if (
      areStringArraysEqual(previousControlledCheckedState.current, controlledCheckedState)
    ) {
      return;
    }

    previousControlledCheckedState.current = controlledCheckedState;
    pendingExternalSync.current = true;
    if (!areStringArraysEqual(checkedState, controlledCheckedState)) {
      setCheckedState(controlledCheckedState);
    }
  }, [checkedState, controlledCheckedState, setCheckedState]);

  useEffect(() => {
    if (selectionMode !== "multiple") {
      return;
    }

    if (!hasMounted.current) {
      hasMounted.current = true;
      return;
    }

    // Controlled updates are synchronized above and must not echo back to the
    // consumer. Local checkbox/keyboard changes are the only source of events.
    if (
      pendingExternalSync.current ||
      areStringArraysEqual(checkedState, controlledCheckedState)
    ) {
      pendingExternalSync.current = false;
      return;
    }

    onSelect?.(
      filterUndefined(
        checkedState.map((nodeValue) => findNodeById(nodes, treeNodeValueToId(nodeValue))),
      ),
    );
  }, [
    checkedState,
    controlledCheckedState,
    nodes,
    onSelect,
    selectionMode,
  ]);

  // Memoized event handlers to prevent re-renders
  const handleCheckboxChange = useCallback(
    (nodeValue: string, nextChecked: boolean) => {
      if (nextChecked) {
        tree.checkNode(nodeValue);
      } else {
        tree.uncheckNode(nodeValue);
      }
    },
    [tree],
  );

  const handleExpandClick = useCallback(
    (nodeValue: string, expanded: boolean) => {
      if (expanded) {
        tree.collapse(nodeValue);
      } else {
        tree.expand(nodeValue);
      }
    },
    [tree],
  );

  const handleSingleSelection = useCallback(
    (nodeValue: string, selected: boolean) => {
      if (selectionMode !== "single") {
        return;
      }

      if (selected) {
        tree.deselect(nodeValue);
        onSelect?.([]);
      } else {
        tree.select(nodeValue);
        const selectedNode = findNodeById(nodes, treeNodeValueToId(nodeValue));
        if (selectedNode) {
          onSelect?.([selectedNode]);
        }
      }
    },
    [selectionMode, tree, nodes, onSelect],
  );

  const handleSelectAllChange = useCallback(
    (nextChecked: boolean) => {
      if (nextChecked) {
        tree.checkAllNodes();
      } else {
        tree.uncheckAllNodes();
      }
    },
    [tree],
  );

  const renderTreeNode = useCallback(
    ({ node, expanded, selected, hasChildren, elementProps }: RenderTreeNodePayload) => {
      const checked = tree.isNodeChecked(node.value);
      const indeterminate = tree.isNodeIndeterminate(node.value);

      return (
        <div
          key={node.value}
          {...elementProps}
          className={classNames(styles.node, elementProps.className, {
            [styles.selectOnClick]: selectionMode === "single",
            [styles.selectedPath]: selected,
          })}
          onClick={(event: React.MouseEvent<HTMLDivElement>) => {
            elementProps.onClick(event);
            handleSingleSelection(node.value, selected);
          }}
          onKeyDown={(event) => {
            elementProps.onKeyDown(event);
            if (
              selectionMode === "single" &&
              (event.key === "Enter" || event.key === " ")
            ) {
              handleSingleSelection(node.value, selected);
            } else if (
              selectionMode === "multiple" &&
              (event.key === "Enter" || event.key === " ")
            ) {
              handleCheckboxChange(node.value, !tree.isNodeChecked(node.value));
            }
          }}
        >
          {selectionMode === "multiple" && (
            <Checkbox
              className={classNames(styles.checkbox, {
                [styles.filled]: checked || indeterminate,
              })}
              checked={indeterminate ? "indeterminate" : checked}
              tabIndex={-1}
              onCheckedChange={(next) => {
                // Radix CheckedState is boolean | "indeterminate"; the tree
                // treats "indeterminate" as still-checked so coerce to bool.
                handleCheckboxChange(node.value, next === true);
              }}
              onClick={(event) => {
                event.stopPropagation();
              }}
            />
          )}

          {hasChildren && (
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={expanded ? "Collapse" : "Expand"}
              className="ml-0.5"
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation();
                handleExpandClick(node.value, expanded);
              }}
            >
              {expanded ? <IoChevronDown /> : <IoChevronForward />}
            </IconButton>
          )}

          <div className={styles.labelContainer}>
            <span>{node.label}</span>
          </div>
        </div>
      );
    },
    [selectionMode, tree, handleCheckboxChange, handleExpandClick, handleSingleSelection],
  );

  // Update tree state controlled selection changes
  useEffect(() => {
    if (selectionMode === "single") {
      clearSelected();
      const selectedNode = selectedTreeNodes[0];
      // eslint-disable-next-line @typescript-eslint/no-unnecessary-condition
      if (selectedNode) {
        select(selectedNode.value);
      }
    }
  }, [selectedTreeNodes, select, clearSelected, selectionMode]);

  return (
    <>
      {selectionMode === "multiple" && (
        <div className={classNames("flex items-center gap-1.5", styles.node)}>
          <Checkbox
            className={classNames(styles.checkbox, { [styles.filled]: someNodesChecked })}
            checked={
              !allNodesChecked && someNodesChecked
                ? "indeterminate"
                : allNodesChecked
            }
            onCheckedChange={(next) => {
              handleSelectAllChange(next === true);
            }}
          />
          <span className="pl-1.5 font-semibold">Select all</span>
        </div>
      )}
      <Tree
        data={treeNodes}
        expandOnClick={false}
        selectOnClick={selectionMode === "single"}
        tree={tree}
        renderNode={renderTreeNode}
      />
    </>
  );
}

export default memo(ControlledTree) as typeof ControlledTree;

// UTILITIES
// -------------------------------------------------------------------------------------------------

function mapNodesToTreeFormat<T>(
  nodes: TreeNode<T>[],
  nodeValuePaths: Map<string, string> = new Map<string, string>(),
): { treeNodes: TreeNodeData[]; numLeafNodes: number } {
  let numLeafNodes = 0;

  function getNodeValue(node: TreeNode<T>) {
    const parentNodeValue = node.parentId ? nodeValuePaths.get(node.parentId) : undefined;
    const value = parentNodeValue ? `${parentNodeValue}/${node.id}` : node.id;
    nodeValuePaths.set(node.id, value);
    return value;
  }

  const treeNodes = nodes.map((node) => {
    let children: TreeNodeData[] | undefined;

    if (node.children && node.children.length > 0) {
      const { treeNodes: childTreeNodes, numLeafNodes: childNumLeafNodes } =
        mapNodesToTreeFormat(node.children, nodeValuePaths);
      children = childTreeNodes;
      numLeafNodes += childNumLeafNodes;
    } else {
      numLeafNodes++;
    }

    return {
      label: node.label,
      value: getNodeValue(node),
      children,
    };
  });

  return { treeNodes, numLeafNodes };
}

function collectLeafValues(node: TreeNodeData, values: Set<string>): void {
  if (node.children && node.children.length > 0) {
    for (const child of node.children) {
      collectLeafValues(child, values);
    }
    return;
  }
  values.add(node.value);
}

function areStringArraysEqual(left: string[], right: string[]): boolean {
  if (left.length !== right.length) {
    return false;
  }
  const rightValues = new Set(right);
  return left.every((value) => rightValues.has(value));
}

function findNodeById<T>(nodes: TreeNode<T>[], id: string | undefined): TreeNode<T> | undefined {
  if (!id) {
    return undefined;
  }

  for (const node of nodes) {
    if (node.id === id) {
      return node;
    }

    if (node.children) {
      const found = findNodeById(node.children, id);
      if (found) {
        return found;
      }
    }
  }
  return undefined;
}

function findTreeNodeById(
  nodes: TreeNodeData[],
  id: string | undefined,
): TreeNodeData | undefined {
  if (!id) {
    return undefined;
  }

  for (const node of nodes) {
    const nodeId = treeNodeValueToId(node.value);
    if (nodeId === id) {
      return node;
    }

    if (node.children) {
      const found = findTreeNodeById(node.children, id);
      if (found) {
        return found;
      }
    }
  }

  return undefined;
}

function treeNodeValueToId(value: string): string {
  return value.split("/").at(-1) ?? "";
}

function filterUndefined<T>(arr: (T | undefined)[]): T[] {
  return arr.filter((item) => item !== undefined) as T[];
}
