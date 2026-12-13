import {
  ActionIcon,
  Checkbox,
  getTreeExpandedState,
  Group,
  type RenderTreeNodePayload,
  Text,
  Tree,
  useTree,
} from "@mantine/core";
import classNames from "classnames";
import { memo, useCallback, useEffect, useMemo, useState } from "react";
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
}

// COMPONENTS
// -------------------------------------------------------------------------------------------------

/**
 * Wrapper around Mantine's Tree component with controlled state management.
 *
 * Notable differences from older tree implementations (like Blueprint's Tree component):
 * - Node value string represent not just the id of the current node, but the full path (delimited by
 *   slashes) of all the node ids from the root node to the current node.
 *
 * Performance notes:
 * - Tree node mapping is memoized solely on `nodes` and builds O(1) lookup maps
 * - Initial expanded/selected state is computed lazily on mount
 * - Hover state updates are suppressed on the Mantine controller so mouseover does not re-render
 *   the tree (CSS :hover in tree.module.scss handles hover styling)
 */
function ControlledTree<T extends object>({
  nodes,
  selectionMode,
  selectedNodeIds,
  onSelect,
}: ControlledTreeProps<T>) {
  // Convert our node structure to Mantine's expected format once per `nodes` reference
  const { mantineNodes, numLeafNodes, nodesById, mantineNodesById } = useMemo(
    () => mapNodesToMantineFormat(nodes),
    [nodes],
  );

  const selectedMantineNodes = useMemo(
    () => resolveSelectedMantineNodes(selectedNodeIds, mantineNodesById),
    [selectedNodeIds, mantineNodesById],
  );

  // Compute initial Mantine tree state lazily on mount only
  const [initialTreeState] = useState(() => ({
    initialExpandedState: getTreeExpandedState(
      mantineNodes,
      getPathToFirstSelectedNode(selectedNodeIds, nodesById, mantineNodesById),
    ),
    initialSelectedState: selectedMantineNodes.map((node) => node.value),
  }));

  const tree = useTree(initialTreeState);
  const treeWithoutHover = useMemo(() => withoutHoverState(tree), [tree]);
  const { select, clearSelected, checkedState, selectedState } = tree;

  const allNodesChecked = checkedState.length === numLeafNodes;
  const someNodesChecked = checkedState.length > 0;
  useEffect(() => {
    if (selectionMode === "multiple") {
      onSelect?.(resolveCheckedNodes(checkedState, nodesById));
    }
  }, [checkedState, nodesById, onSelect, selectionMode]);

  // Memoized event handlers to prevent unnecessary closures
  const handleCheckboxClick = useCallback(
    (nodeValue: string, checked: boolean) => {
      if (checked) {
        tree.uncheckNode(nodeValue);
      } else {
        tree.checkNode(nodeValue);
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
      handleSingleNodeSelection({
        selectionMode,
        nodeValue,
        selected,
        tree,
        nodesById,
        onSelect,
      });
    },
    [selectionMode, tree, nodesById, onSelect],
  );

  const handleSelectAllClick = useCallback(
    (allChecked: boolean) => {
      if (allChecked) {
        tree.uncheckAllNodes();
      } else {
        tree.checkAllNodes();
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
            handleSingleSelection(node.value, selected);
            elementProps.onClick(event);
          }}
        >
          {selectionMode === "multiple" && (
            <Checkbox.Indicator
              className={classNames(styles.checkbox, { [styles.filled]: checked || indeterminate })}
              checked={checked}
              indeterminate={indeterminate}
              onClick={() => {
                handleCheckboxClick(node.value, checked);
              }}
            />
          )}

          {hasChildren && (
            <ActionIcon
              className={styles.expandIcon}
              size="compact-sm"
              color="gray"
              variant="subtle"
              onClick={() => {
                handleExpandClick(node.value, expanded);
              }}
            >
              {expanded ? <IoChevronDown /> : <IoChevronForward />}
            </ActionIcon>
          )}

          <div className={styles.labelContainer}>
            <span>{node.label}</span>
          </div>
        </div>
      );
    },
    [selectionMode, tree, handleCheckboxClick, handleExpandClick, handleSingleSelection],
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
        <Group gap={5} className={classNames(styles.node)}>
          <Checkbox.Indicator
            className={classNames(styles.checkbox, { [styles.filled]: someNodesChecked })}
            checked={allNodesChecked}
            indeterminate={!allNodesChecked && someNodesChecked}
            onClick={() => {
              handleSelectAllClick(allNodesChecked);
            }}
          />
          <Text pl={5} fw={600}>
            Select all
          </Text>
        </Group>
      )}
      <Tree
        data={mantineNodes}
        expandOnClick={false}
        selectOnClick={false}
        allowRangeSelection={selectionMode === "multiple"}
        tree={treeWithoutHover}
        renderNode={renderTreeNode}
      />
    </>
  );
}

export default memo(ControlledTree) as typeof ControlledTree;
