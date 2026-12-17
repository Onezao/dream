/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import type { FlowEdge, FlowGraph, FlowNode } from '../types/help';

const SELF_ACTOR_PREFIX_REGEX = /^(?:\[我\]|\[Me\])\s*/i;

function stripQuotes(raw: string): string {
  const trimmed = raw.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"')) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'"))
  ) {
    return trimmed.slice(1, -1).trim();
  }
  return trimmed;
}

function splitNodeTitleAndDescription(rawText: string): {
  title: string;
  description: string;
  isSelfActor: boolean;
} {
  let clean = stripQuotes(rawText);
  let isSelfActor = false;
  if (SELF_ACTOR_PREFIX_REGEX.test(clean)) {
    isSelfActor = true;
    clean = clean.replace(SELF_ACTOR_PREFIX_REGEX, '').trim();
  }

  const pipeIdx = clean.indexOf('｜') !== -1 ? clean.indexOf('｜') : clean.indexOf('|');
  if (pipeIdx !== -1) {
    return {
      title: clean.slice(0, pipeIdx).trim(),
      description: clean.slice(pipeIdx + 1).trim(),
      isSelfActor,
    };
  }

  return {
    title: clean,
    description: '',
    isSelfActor,
  };
}

function parseNodeToken(token: string, nodes: Record<string, FlowNode>, nodeOrder: string[]): string | null {
  const trimmed = token.trim();
  if (!trimmed) return null;

  // Match A["..."] or A{"..."} or A[...] or A{...} or bare A
  const decisionMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*\{([\s\S]+)\}$/);
  if (decisionMatch) {
    const id = decisionMatch[1];
    const parsed = splitNodeTitleAndDescription(decisionMatch[2]);
    if (!nodes[id]) {
      nodeOrder.push(id);
    }
    nodes[id] = {
      id,
      shape: 'decision',
      title: parsed.title,
      description: parsed.description,
      isSelfActor: parsed.isSelfActor,
    };
    return id;
  }

  const rectMatch = trimmed.match(/^([A-Za-z0-9_-]+)\s*\[([\s\S]+)\]$/);
  if (rectMatch) {
    const id = rectMatch[1];
    const parsed = splitNodeTitleAndDescription(rectMatch[2]);
    if (!nodes[id]) {
      nodeOrder.push(id);
    }
    nodes[id] = {
      id,
      shape: 'rect',
      title: parsed.title,
      description: parsed.description,
      isSelfActor: parsed.isSelfActor,
    };
    return id;
  }

  const bareMatch = trimmed.match(/^([A-Za-z0-9_-]+)$/);
  if (bareMatch) {
    const id = bareMatch[1];
    if (!nodes[id]) {
      nodeOrder.push(id);
      nodes[id] = {
        id,
        shape: 'rect',
        title: id,
        description: '',
        isSelfActor: false,
      };
    }
    return id;
  }

  return null;
}

/**
 * Parse a controlled Mermaid `flowchart TD` / `flowchart LR` subset into a
 * mobile-friendly graph model with automatic back-edge detection.
 */
export function parseFlowchartBlock(source: string): FlowGraph {
  const lines = source
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0 && !line.startsWith('%%'));

  const nodes: Record<string, FlowNode> = {};
  const nodeOrder: string[] = [];
  const rawEdges: Array<{ from: string; to: string; label: string }> = [];
  let direction: 'TD' | 'LR' = 'TD';

  if (lines.length === 0) {
    return {
      direction,
      nodes,
      nodeOrder,
      edges: [],
      rootIds: [],
      parseError: 'Empty flowchart block',
    };
  }

  let startIdx = 0;
  const headerMatch = lines[0].match(/^(?:flowchart|graph)\s+(TD|TB|LR)$/i);
  if (headerMatch) {
    direction = headerMatch[1].toUpperCase() === 'LR' ? 'LR' : 'TD';
    startIdx = 1;
  }

  for (let i = startIdx; i < lines.length; i += 1) {
    const line = lines[i];
    // Split edge: A -->|label| B  or  A --> B
    const labeledEdgeMatch = line.match(/^(.+?)\s*--+>\s*\|([^|]+)\|\s*(.+)$/);
    if (labeledEdgeMatch) {
      const fromId = parseNodeToken(labeledEdgeMatch[1], nodes, nodeOrder);
      const toId = parseNodeToken(labeledEdgeMatch[3], nodes, nodeOrder);
      if (fromId && toId) {
        rawEdges.push({
          from: fromId,
          to: toId,
          label: stripQuotes(labeledEdgeMatch[2]),
        });
      }
      continue;
    }

    const plainEdgeMatch = line.match(/^(.+?)\s*--+>\s*(.+)$/);
    if (plainEdgeMatch) {
      const fromId = parseNodeToken(plainEdgeMatch[1], nodes, nodeOrder);
      const toId = parseNodeToken(plainEdgeMatch[2], nodes, nodeOrder);
      if (fromId && toId) {
        rawEdges.push({
          from: fromId,
          to: toId,
          label: '',
        });
      }
      continue;
    }

    // Standalone node declaration
    parseNodeToken(line, nodes, nodeOrder);
  }

  if (nodeOrder.length === 0) {
    return {
      direction,
      nodes,
      nodeOrder,
      edges: [],
      rootIds: [],
      parseError: 'No valid flowchart nodes found',
    };
  }

  // Determine root nodes (in-degree 0, fallback to first node)
  const inDegree = new Map<string, number>();
  for (const id of nodeOrder) {
    inDegree.set(id, 0);
  }
  for (const edge of rawEdges) {
    inDegree.set(edge.to, (inDegree.get(edge.to) ?? 0) + 1);
  }
  const rootIds = nodeOrder.filter((id) => (inDegree.get(id) ?? 0) === 0);
  if (rootIds.length === 0) {
    rootIds.push(nodeOrder[0]);
  }

  // Detect back-edges via DFS active recursion stack
  const outgoing = new Map<string, Array<{ idx: number; to: string }>>();
  rawEdges.forEach((edge, idx) => {
    const list = outgoing.get(edge.from) ?? [];
    list.push({ idx, to: edge.to });
    outgoing.set(edge.from, list);
  });

  const visited = new Set<string>();
  const activeStack = new Set<string>();
  const backEdgeIndices = new Set<number>();

  function dfs(nodeId: string) {
    visited.add(nodeId);
    activeStack.add(nodeId);
    for (const next of outgoing.get(nodeId) ?? []) {
      if (activeStack.has(next.to)) {
        backEdgeIndices.add(next.idx);
      } else if (!visited.has(next.to)) {
        dfs(next.to);
      }
    }
    activeStack.delete(nodeId);
  }

  for (const rootId of rootIds) {
    if (!visited.has(rootId)) {
      dfs(rootId);
    }
  }
  for (const id of nodeOrder) {
    if (!visited.has(id)) {
      dfs(id);
    }
  }

  const edges: FlowEdge[] = rawEdges.map((edge, idx) => ({
    ...edge,
    isBackEdge: backEdgeIndices.has(idx),
  }));

  return {
    direction,
    nodes,
    nodeOrder,
    edges,
    rootIds,
  };
}
