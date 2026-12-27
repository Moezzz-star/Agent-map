import { Background, Controls, Handle, MarkerType, Position, ReactFlow, type Node, type NodeProps, type ReactFlowInstance } from '@xyflow/react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Agent, AgentSpec, AgentStatus } from '../shared/types.ts';
import { tokens } from './api.ts';

export type View = AgentSpec & Partial<Pick<Agent, 'status' | 'used' | 'live' | 'ask' | 'kind'>>;
type AgentNode = Node<{ agent: View; editable: boolean }, 'agent'>;

export const LABEL: Record<AgentStatus, string> = { waiting: 'Waiting', working: 'Working', 'needs-you': 'Needs you', done: 'Done', failed: 'Failed', skipped: 'Skipped', stopped: 'Stopped' };

function Card({ data: { agent, editable }, selected }: NodeProps<AgentNode>) {
  return (
    <div className={`node ${agent.status ?? 'draft'} ${selected ? 'selected' : ''}`}>
      <Handle type="target" position={Position.Left} isConnectable={editable} />
      <div className="node-head"><strong>{agent.role}</strong>{agent.status && <span className="pill">{LABEL[agent.status]}</span>}</div>
      <p>{agent.live ? '…' + agent.live.slice(-90) : agent.task}</p>
      <small>{agent.id}{agent.provider && ' · ' + agent.provider}{agent.used ? ` · ${tokens(agent.used)} tokens` : ''}</small>
      <Handle type="source" position={Position.Right} isConnectable={editable} />
    </div>
  );
}
const nodeTypes = { agent: Card };

/** Columns by how many agents come before, unless you moved a card. */
export function layout(agents: View[]) {
  const depth = new Map<string, number>(), rows: number[] = [];
  const of = (a: View): number => {
    let d = depth.get(a.id);
    if (d === undefined) {
      depth.set(a.id, 0);
      d = Math.max(0, ...a.deps.map(id => { const dep = agents.find(x => x.id === id); return dep ? of(dep) + 1 : 0; }));
      depth.set(a.id, d);
    }
    return d;
  };
  return new Map(agents.map(a => {
    const d = of(a), row = (rows[d] = (rows[d] ?? 0) + 1) - 1;
    return [a.id, a.position ?? { x: d * 310, y: row * 170 }];
  }));
}

interface Props {
  agents: View[];
  selected?: string;
  select: (id?: string) => void;
  /** Present only while the plan can be edited. */
  edit?: (agents: View[]) => void;
}

export function Graph({ agents, selected, select, edit }: Props) {
  const [nodes, setNodes] = useState<AgentNode[]>([]);
  useEffect(() => {
    const places = layout(agents);
    setNodes(old => agents.map(a => {
      const before = old.find(n => n.id === a.id);
      return { ...before, id: a.id, type: 'agent', position: before?.dragging ? before.position : places.get(a.id)!, data: { agent: a, editable: !!edit }, selected: a.id === selected, deletable: false };
    }));
  }, [agents, selected, !!edit]);

  // Keep the whole team in view when its size or the space for it changes.
  const flow = useRef<ReactFlowInstance<AgentNode> | null>(null);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const fit = () => requestAnimationFrame(() => void flow.current?.fitView({ maxZoom: 1, padding: '8%' }));
    const observer = new ResizeObserver(fit);
    observer.observe(box.current!);
    return () => observer.disconnect();
  }, [agents.length]);

  const edges = useMemo(() => agents.flatMap(a => a.deps.map(from => ({
    id: `${from}>${a.id}`, source: from, target: a.id,
    animated: a.status === 'working' || a.status === 'needs-you',
    markerEnd: { type: MarkerType.ArrowClosed },
    deletable: !!edit, interactionWidth: 24,
  }))), [agents, !!edit]);

  return (
    <div className="graph" ref={box}>
    <ReactFlow
      onInit={i => { flow.current = i as unknown as ReactFlowInstance<AgentNode>; }}
      nodes={nodes} edges={edges} nodeTypes={nodeTypes} fitView fitViewOptions={{ maxZoom: 1, padding: '8%' }} minZoom={0.2}
      onNodesChange={changes => setNodes(n => changes.applyTo(n))}
      onNodeClick={(_, n) => select(n.id)}
      onPaneClick={() => select(undefined)}
      onNodeDragStop={(_, n) => edit?.(agents.map(a => (a.id === n.id ? { ...a, position: n.position } : a)))}
      onConnect={c => {
        if (!edit || c.source === c.target) return;
        // Refuse a link that would make agents wait for each other.
        const before = (id: string): string[] => agents.find(a => a.id === id)?.deps.flatMap(d => [d, ...before(d)]) ?? [];
        if (before(c.source).includes(c.target)) return;
        edit(agents.map(a => (a.id === c.target ? { ...a, deps: [...new Set([...a.deps, c.source])] } : a)));
      }}
      onEdgesDelete={gone => edit?.(agents.map(a => ({ ...a, deps: a.deps.filter(d => !gone.some(e => e.source === d && e.target === a.id)) })))}
      deleteKeyCode={edit ? ['Delete', 'Backspace'] : null}
    >
      <Background />
      <Controls showInteractive={false} />
    </ReactFlow>
    </div>
  );
}
