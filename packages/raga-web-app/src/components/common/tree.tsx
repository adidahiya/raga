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
import { memo, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { IoChevronDown, IoChevronForward } from "react-icons/io5";

import styles from "./tree.module.scss";
import {
  getPathToFirstSelectedNode,
  handleSingleNodeSelection,
  mapNodesToMantineFormat,
  resolveCheckedNodes,
  resolveSelectedMantineNodes,
  syncControlledSingleSelection,
  type TreeNode,
  type TreeSelectionMode,
  withoutHoverState,
} from "./treeUtils";

export type { TreeNode, TreeSelectionMode };

// INTERFACES
// -------------------------------------------------------------------------------------------------

export interface ControlledTreeProps<T> {
  /** Tree data nodes. */
  nodes: TreeNode<T>[];

  /** Selection mode. */
  selectionMode: TreeSelectionMode;

  /** IDs of the selected node(s). */
  selectedNodeIds: string[];

  /** Callback invoked when one or more nodes are selected. */
  onSelect?: (nodes: TreeNode<T>[]) => void;

  /** Optional custom renderer for a node's label content area. */
  renderNodeContent?: (node: TreeNode<T>) => React.ReactNode;
}

const EMPTY_STRING_ARRAY: string[] = [];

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
 * - Tree node mapping is memoized solely on `nodes` and builds O(1) lookup maps
 * - Initial expanded/selected/checked state is computed lazily on mount
 * - Hover state updates are suppressed on the tree controller so mouseover does not re-render
 *   the tree (CSS :hover in tree.module.scss handles hover styling)
 * - Row handlers and `renderTreeNode` depend only on stable controller actions (not the `tree`
 *   state object) so `Tree`'s memoized rows only re-render when their own props change
 */
function ControlledTree<T extends object>({
  nodes,
  selectionMode,
  selectedNodeIds,
  onSelect,
  renderNodeContent,
}: ControlledTreeProps<T>) {
  // Convert our node structure to TreeNodeData once per `nodes` reference
  const { mantineNodes, numLeafNodes, nodesById, mantineNodesById } = useMemo(
    () => mapNodesToMantineFormat(nodes),
    [nodes],
  );

  const selectedMantineNodes = useMemo(
    () => resolveSelectedMantineNodes(selectedNodeIds, mantineNodesById),
    [selectedNodeIds, mantineNodesById],
  );

  const controlledCheckedState = useMemo(() => {
    if (selectionMode !== "multiple") {
      return EMPTY_STRING_ARRAY;
    }
    const checkedValues = new Set<string>();
    for (const selectedNode of selectedMantineNodes) {
      collectLeafValues(selectedNode, checkedValues);
    }
    return Array.from(checkedValues);
  }, [selectionMode, selectedMantineNodes]);

  // Compute initial tree state lazily on mount only
  const [initialTreeState] = useState(() => ({
    initialExpandedState: getTreeExpandedState(
      mantineNodes,
      getPathToFirstSelectedNode(selectedNodeIds, nodesById, mantineNodesById),
    ),
    initialSelectedState: selectedMantineNodes.map((node) => node.value),
    initialCheckedState: controlledCheckedState,
    multiple: selectionMode === "multiple",
  }));

  const tree = useTree(initialTreeState);
  const treeWithoutHover = useMemo(() => withoutHoverState(tree), [tree]);
  const {
    select,
    deselect,
    clearSelected,
    expand,
    collapse,
    checkNode,
    uncheckNode,
    checkAllNodes,
    uncheckAllNodes,
    checkedState,
    selectedState,
    setCheckedState,
  } = tree;

  const allNodesChecked = checkedState.length === numLeafNodes;
  const someNodesChecked = checkedState.length > 0;

  const previousControlledCheckedState = useRef(controlledCheckedState);
  const pendingExternalSync = useRef(false);
  const hasMounted = useRef(false);

  useEffect(() => {
    if (selectionMode !== "multiple") {
      return;
    }

    if (areStringArraysEqual(previousControlledCheckedState.current, controlledCheckedState)) {
      return;
    }

    previousControlledCheckedState.current = controlledCheckedState;
    pendingExternalSync.current = true;
    if (!areStringArraysEqual(checkedState, controlledCheckedState)) {
      setCheckedState(controlledCheckedState);
    }
  }, [selectionMode, checkedState, controlledCheckedState, setCheckedState]);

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
    if (pendingExternalSync.current || areStringArraysEqual(checkedState, controlledCheckedState)) {
      pendingExternalSync.current = false;
      return;
    }

    onSelect?.(resolveCheckedNodes(checkedState, nodesById));
  }, [checkedState, controlledCheckedState, nodesById, onSelect, selectionMode]);

  // Memoized event handlers depending only on stable controller actions
  const handleCheckboxChange = useCallback(
    (nodeValue: string, nextChecked: boolean) => {
      if (nextChecked) {
        checkNode(nodeValue);
      } else {
        uncheckNode(nodeValue);
      }
    },
    [checkNode, uncheckNode],
  );

  const handleExpandClick = useCallback(
    (nodeValue: string, expanded: boolean) => {
      if (expanded) {
        collapse(nodeValue);
      } else {
        expand(nodeValue);
      }
    },
    [collapse, expand],
  );

  const handleSingleSelection = useCallback(
    (nodeValue: string, selected: boolean) => {
      handleSingleNodeSelection({
        selectionMode,
        nodeValue,
        selected,
        tree: { select, deselect },
        nodesById,
        onSelect,
      });
    },
    [selectionMode, select, deselect, nodesById, onSelect],
  );

  const handleSelectAllChange = useCallback(
    (nextChecked: boolean) => {
      if (nextChecked) {
        checkAllNodes();
      } else {
        uncheckAllNodes();
      }
    },
    [checkAllNodes, uncheckAllNodes],
  );

  const renderTreeNode = useCallback(
    ({
      node,
      expanded,
      selected,
      checked,
      indeterminate,
      hasChildren,
      elementProps,
    }: RenderTreeNodePayload) => {
      const nodeId = node.value.split("/").at(-1);
      const treeNode = nodeId !== undefined ? nodesById.get(nodeId) : undefined;
      return (
        <div
          key={node.value}
          {...elementProps}
          className={classNames("group", styles.node, elementProps.className, {
            [styles.selectOnClick]: selectionMode === "single",
            [styles.selectedPath]: selected,
          })}
          onClick={(event: React.MouseEvent<HTMLDivElement>) => {
            if (event.target instanceof HTMLInputElement) {
              return;
            }
            elementProps.onClick(event);
            handleSingleSelection(node.value, selected);
          }}
          onKeyDown={(event) => {
            if (event.target instanceof HTMLInputElement) {
              return;
            }
            elementProps.onKeyDown(event);
            if (selectionMode === "single" && (event.key === "Enter" || event.key === " ")) {
              handleSingleSelection(node.value, selected);
            } else if (
              selectionMode === "multiple" &&
              (event.key === "Enter" || event.key === " ")
            ) {
              handleCheckboxChange(node.value, !checked);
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

          {hasChildren ? (
            <IconButton
              variant="ghost"
              size="sm"
              aria-label={expanded ? "Collapse" : "Expand"}
              className={styles.expandIcon}
              tabIndex={-1}
              onClick={(event) => {
                event.stopPropagation();
                handleExpandClick(node.value, expanded);
              }}
            >
              {expanded ? <IoChevronDown /> : <IoChevronForward />}
            </IconButton>
          ) : (
            <span aria-hidden="true" className={styles.expandIconSpacer} />
          )}

          <div className={classNames("flex-1", styles.labelContainer)}>
            {renderNodeContent !== undefined && treeNode !== undefined ? (
              renderNodeContent(treeNode)
            ) : (
              <span>{node.label}</span>
            )}
          </div>
        </div>
      );
    },
    [
      selectionMode,
      nodesById,
      renderNodeContent,
      handleCheckboxChange,
      handleExpandClick,
      handleSingleSelection,
    ],
  );

  // Update tree state controlled selection changes
  useEffect(() => {
    syncControlledSingleSelection({
      selectionMode,
      selectedMantineNodes,
      selectedState,
      select,
      clearSelected,
    });
  }, [selectedMantineNodes, selectedState, select, clearSelected, selectionMode]);

  return (
    <>
      {selectionMode === "multiple" && (
        <div className={classNames("flex items-center gap-1.5", styles.node)}>
          <Checkbox
            className={classNames(styles.checkbox, { [styles.filled]: someNodesChecked })}
            checked={!allNodesChecked && someNodesChecked ? "indeterminate" : allNodesChecked}
            onCheckedChange={(next) => {
              handleSelectAllChange(next === true);
            }}
          />
          <span className="pl-1.5 text-body font-medium text-text-primary">Select all</span>
        </div>
      )}
      <Tree
        data={mantineNodes}
        expandOnClick={false}
        selectOnClick={false}
        tree={treeWithoutHover}
        renderNode={renderTreeNode}
      />
    </>
  );
}

export default memo(ControlledTree) as typeof ControlledTree;

// UTILITIES
// -------------------------------------------------------------------------------------------------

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
