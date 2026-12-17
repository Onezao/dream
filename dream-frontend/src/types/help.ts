/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

export type HelpRole = 'parent' | 'teacher' | 'monitor' | 'admin';

export interface HelpFrontmatter {
  title: string;
  subtitle: string;
  role: HelpRole;
  sourcePrd: string;
  sourceSections: string[];
}

export interface HelpInlineSpan {
  type: 'text' | 'bold' | 'code' | 'link';
  text: string;
  href?: string;
}

export interface FlowNode {
  id: string;
  shape: 'rect' | 'decision';
  title: string;
  description: string;
  isSelfActor: boolean;
}

export interface FlowEdge {
  from: string;
  to: string;
  label: string;
  isBackEdge: boolean;
}

export interface FlowGraph {
  direction: 'TD' | 'LR';
  nodes: Record<string, FlowNode>;
  nodeOrder: string[];
  edges: FlowEdge[];
  rootIds: string[];
  parseError?: string;
}

export type CalloutTone = 'important' | 'warning' | 'tip';

export type HelpBlock =
  | { type: 'heading'; level: 3 | 4; text: string }
  | { type: 'paragraph'; spans: HelpInlineSpan[] }
  | { type: 'list'; ordered: boolean; items: HelpInlineSpan[][] }
  | { type: 'callout'; tone: CalloutTone; title: string; blocks: HelpBlock[] }
  | { type: 'table'; headers: HelpInlineSpan[][]; rows: HelpInlineSpan[][][] }
  | { type: 'flowchart'; graph: FlowGraph }
  | { type: 'code'; language: string; content: string }
  | { type: 'image'; alt: string; src: string }
  | { type: 'faq'; question: string; blocks: HelpBlock[] };

export interface HelpSection {
  id: string;
  title: string;
  blocks: HelpBlock[];
}

export interface ParsedHelpDocument {
  frontmatter: HelpFrontmatter;
  sections: HelpSection[];
}

export interface ResolvedHelpResult {
  helpKey: string;
  role: HelpRole;
  requestedLocale: string;
  resolvedLocale: string;
  isFallbackLocale: boolean;
  document: ParsedHelpDocument;
}
