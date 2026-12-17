/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

import { parseFlowchartBlock } from '../src/utils/helpFlowchartParser';

describe('helpFlowchartParser', () => {
  it('parses sequential nodes, decision branches, self-actor badges, and back-edges', () => {
    const graph = parseFlowchartBlock(`
      flowchart TD
        A["收到请假｜老师或家长发起"] --> B{"距开课是否满 3 小时？"}
        B -->|满 3 小时| C["[我] 常规处理｜一步代课"]
        B -->|不足 3 小时| D["[我] 紧急驰援｜跨组确认"]
        C --> E["[Me] 指派代课"]
        E -->|撤销重派| B
    `);

    expect(graph.parseError).toBeUndefined();
    expect(graph.direction).toBe('TD');
    expect(graph.nodeOrder).toEqual(['A', 'B', 'C', 'D', 'E']);
    expect(graph.nodes.A).toEqual({
      id: 'A',
      shape: 'rect',
      title: '收到请假',
      description: '老师或家长发起',
      isSelfActor: false,
    });
    expect(graph.nodes.B.shape).toBe('decision');
    expect(graph.nodes.C.isSelfActor).toBe(true);
    expect(graph.nodes.C.title).toBe('常规处理');
    expect(graph.nodes.E.isSelfActor).toBe(true);

    const backEdges = graph.edges.filter((edge) => edge.isBackEdge);
    expect(backEdges).toHaveLength(1);
    expect(backEdges[0]).toEqual({
      from: 'E',
      to: 'B',
      label: '撤销重派',
      isBackEdge: true,
    });
  });

  it('returns parseError when flowchart block is empty', () => {
    const graph = parseFlowchartBlock('   \n %% comment only ');
    expect(graph.parseError).toBeDefined();
    expect(graph.nodeOrder).toHaveLength(0);
  });
});
