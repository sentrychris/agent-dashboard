import { useCallback, useEffect, useMemo, useState } from 'react';
import { Background, BaseEdge, Handle, MarkerType, MiniMap, Position, ReactFlow, ReactFlowProvider, getBezierPath, useReactFlow } from '@xyflow/react';
import { Crosshair, Maximize, Minus, Plus, RotateCcw, Workflow } from 'lucide-react';
import { agentModelLabel, agentStates, initial, threadIdLabel } from './data.js';
import '@xyflow/react/dist/style.css';

function GraphNode({ data, selected }) {
  const thread = data.kind === 'thread';
  const state = agentStates[data.status] ?? agentStates.unknown;
  const coordinator = !thread && data.id === 'coordinator';
  const role = coordinator ? 'Coordinator' : data.source === 'opencode' ? 'OpenCode session' : 'Worker';
  const model = agentModelLabel(data);
  return (
    <div className={`graph-node ${coordinator ? 'graph-root' : ''} ${selected ? 'graph-selected' : ''}`}>
      <Handle id="left-in" type="target" position={Position.Left} isConnectable={false} style={{ top: '36%' }} />
      <Handle id="left-out" type="source" position={Position.Left} isConnectable={false} style={{ top: '66%' }} />
      <div className="avatar graph-avatar">{initial(data.name)}</div>
      <div className="graph-node-text">
        <strong title={thread ? data.id : data.name}>{data.reporter || data.name}</strong>
        {thread
          ? <span>{data.reporter ? threadIdLabel(data.id) : data.events.length ? 'Reported thread' : 'Referenced parent'}</span>
          : <span title={`${role} · ${state.label}`}>{role} <span className="graph-node-divider">·</span> {state.label}</span>}
        {model && <span className="graph-node-model" title={model}>
          {data.model && <span>{data.model.replace(/^[^/]+\//, '')}</span>}
          {data.thinkingLevel && <span>{data.thinkingLevel}</span>}
        </span>}
      </div>
      {!thread && <span className={`status-dot ${state.tone}${data.status === 'working' ? ' graph-pulse' : ''}`} aria-hidden="true" />}
      <Handle id="right-out" type="source" position={Position.Right} isConnectable={false} style={{ top: '36%' }} />
      <Handle id="right-in" type="target" position={Position.Right} isConnectable={false} style={{ top: '66%' }} />
      <Handle id="top-in" type="target" position={Position.Top} isConnectable={false} className="vertical-handle" style={{ left: '57%' }} />
      <Handle id="top-out" type="source" position={Position.Top} isConnectable={false} className="vertical-handle" style={{ left: '43%' }} />
      <Handle id="bottom-in" type="target" position={Position.Bottom} isConnectable={false} className="vertical-handle" style={{ left: '43%' }} />
      <Handle id="bottom-out" type="source" position={Position.Bottom} isConnectable={false} className="vertical-handle" style={{ left: '57%' }} />
    </div>
  );
}

function GraphEdge({ id, data, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, markerEnd, interactionWidth }) {
  const [path, x, y] = getBezierPath({
    sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition,
    curvature: sourceX > targetX ? 0.3 : 0.22,
  });
  const count = data.relationship.count;
  const label = count > 999 ? '999+' : String(count);
  const width = 13 + label.length * 7;
  return <>
    <BaseEdge id={id} path={path} markerEnd={markerEnd} interactionWidth={interactionWidth} />
    <path d={path} className="graph-edge-motion" aria-hidden="true" />
    {count > 0 && <g transform={`translate(${x},${y})`} className="graph-edge-count" aria-hidden="true">
      <rect x={-width / 2} y={-9} width={width} height={18} rx={5} />
      <text textAnchor="middle" dominantBaseline="central">{label}</text>
    </g>}
  </>;
}

const nodeTypes = { agent: GraphNode };
const edgeTypes = { relationship: GraphEdge };
const fitOptions = { padding: 0.18, maxZoom: 1.18 };
const filters = [['all', 'All links'], ['delegation', 'Delegation'], ['communication', 'Communication']];
const delegates = (edge) => edge.assignments > 0 || edge.kind === 'session' || edge.kind === 'thread';
const motionDuration = () => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 220;

function layoutAgents(agents, relationships) {
  const ids = agents.map(({ id }) => id).sort((a, b) => (b === 'coordinator') - (a === 'coordinator') || a.localeCompare(b));
  const hierarchy = relationships.filter(delegates);
  const children = new Map();
  const assigned = new Set();
  for (const { from, to } of hierarchy) {
    if (!children.has(from)) children.set(from, []);
    children.get(from).push(to);
    assigned.add(to);
  }
  const queue = ids.filter((id) => id === 'coordinator' || !assigned.has(id));
  if (!queue.length && ids.length) queue.push(ids[0]);
  const depths = new Map(queue.map((id) => [id, 0]));
  for (let index = 0; index < queue.length; index++) {
    const from = queue[index];
    for (const to of children.get(from) ?? []) {
      if (depths.has(to)) continue;
      depths.set(to, depths.get(from) + 1);
      queue.push(to);
    }
  }
  const ranks = new Map();
  for (const id of ids) {
    const depth = depths.get(id) ?? 0;
    if (!ranks.has(depth)) ranks.set(depth, []);
    ranks.get(depth).push(id);
  }
  const positions = new Map();
  const rows = Math.max(4, Math.ceil(Math.sqrt(ids.length)));
  let x = 0;
  for (const [, rank] of [...ranks].sort(([a], [b]) => a - b)) {
    for (let start = 0; start < rank.length; start += rows) {
      const column = rank.slice(start, start + rows);
      column.forEach((id, index) => positions.set(id, { x, y: (index - (column.length - 1) / 2) * 96 }));
      x += 240;
    }
    x += 35;
  }
  return positions;
}

function neighborhood(id, relationships) {
  if (!id) return null;
  const ids = new Set([id]);
  for (const { from, to } of relationships) {
    if (from === id) ids.add(to);
    if (to === id) ids.add(from);
  }
  return ids;
}

function edgeHandles(from, to) {
  if (Math.abs(from.x - to.x) < 140 && Math.abs(from.y - to.y) >= 48) {
    return from.y < to.y ? ['bottom-out', 'top-in'] : ['top-out', 'bottom-in'];
  }
  return from.x <= to.x ? ['right-out', 'left-in'] : ['left-out', 'right-in'];
}

function GraphCanvas({ agents, relationships, onAgent, onEdge, expanded, includeInactive, onIncludeInactiveChange,
  activityMinutes, activityWindowControl, emptyMessage, threadView = false }) {
  const { fitView, zoomIn, zoomOut } = useReactFlow();
  const [filter, setFilter] = useState('all');
  const [focusedId, setFocusedId] = useState('');
  const [dragged, setDragged] = useState(() => new Map());
  const hasAgents = agents.length > 0;
  const itemLabel = threadView ? 'thread' : 'agent';
  const names = useMemo(() => new Map(agents.map(({ id, name }) => [id, name])), [agents]);
  const links = useMemo(() => relationships.filter(({ from, to }) => names.has(from) && names.has(to)), [names, relationships]);
  const layout = useMemo(() => layoutAgents(agents, links), [agents, links]);
  const options = useMemo(() => [...agents].sort((a, b) => a.name.localeCompare(b.name)), [agents]);
  const visible = useMemo(() => {
    if (filter === 'delegation') return links.filter(delegates);
    if (filter === 'communication') return links.filter((edge) => edge.count > edge.assignments);
    return links;
  }, [filter, links]);
  const focus = names.has(focusedId) ? focusedId : '';
  const nearby = useMemo(() => neighborhood(focus, visible), [focus, visible]);
  const nodes = useMemo(() => agents.map((agent) => ({
    id: agent.id, type: 'agent', data: agent,
    position: dragged.get(agent.id) ?? layout.get(agent.id),
    className: nearby && !nearby.has(agent.id) ? 'graph-node-dimmed' : agent.id === focus ? 'graph-node-focused' : '',
    ariaLabel: threadView ? `Thread ${agent.name}` :
      ['Agent ' + agent.name, agentModelLabel(agent), (agentStates[agent.status] ?? agentStates.unknown).label].filter(Boolean).join(' · '),
  })), [agents, layout, dragged, nearby, focus, threadView]);
  const edges = useMemo(() => {
    const positions = new Map(nodes.map(({ id, position }) => [id, position]));
    const now = Date.now();
    const recent = new Set(visible.filter(({ lastSeen }) => {
      const age = now - Date.parse(lastSeen);
      return age >= 0 && age < 5 * 60 * 1000;
    }).sort((a, b) => b.lastSeen.localeCompare(a.lastSeen)).slice(0, 12).map(({ id }) => id));
    return visible.map((edge) => {
      const kind = filter !== 'communication' && delegates(edge) ? 'delegation' : 'communication';
      const linked = edge.from === focus || edge.to === focus;
      const [sourceHandle, targetHandle] = edgeHandles(positions.get(edge.from), positions.get(edge.to));
      return {
        id: edge.id, source: edge.from, target: edge.to, type: 'relationship', data: { relationship: edge },
        sourceHandle, targetHandle,
        markerEnd: { type: MarkerType.ArrowClosed, color: `var(--graph-${kind})`, width: 14, height: 14 },
        className: ['graph-edge', `graph-edge-${kind}`, linked && 'graph-edge-focused',
          focus && !linked && 'graph-edge-dimmed', (linked || (!focus && recent.has(edge.id))) && 'graph-edge-flow'].filter(Boolean).join(' '),
        interactionWidth: 17,
        ariaLabel: edge.kind === 'thread' ? `${names.get(edge.from)} to ${names.get(edge.to)} · Reported delegation` :
          `${names.get(edge.from)} to ${names.get(edge.to)} · ${kind} · ${edge.count} recorded events`,
      };
    });
  }, [nodes, visible, names, focus, filter]);

  const activeOnlyMinutes = includeInactive ? null : activityMinutes;
  useEffect(() => {
    if (hasAgents) fitView(fitOptions);
  }, [hasAgents, activeOnlyMinutes, fitView]);

  const moveNodes = useCallback((changes) => {
    const positions = changes.filter((change) => change.type === 'position' && change.position);
    if (!positions.length) return;
    setDragged((previous) => {
      const next = new Map(previous);
      for (const { id, position } of positions) next.set(id, position);
      return next;
    });
  }, []);

  function fitGraph() {
    fitView({ ...fitOptions, duration: motionDuration() });
  }

  function focusAgent(id) {
    setFocusedId(id);
    const group = neighborhood(id, visible);
    if (!group) return fitGraph();
    fitView({ ...fitOptions, nodes: [...group].map((id) => ({ id })), maxZoom: 1.35, duration: motionDuration() });
  }

  function resetLayout() {
    setDragged(new Map());
    setFocusedId('');
    requestAnimationFrame(fitGraph);
  }

  function inspectFromKeyboard(event) {
    if (event.key !== 'Enter') return;
    const node = event.target.closest('.react-flow__node');
    const edge = event.target.closest('.react-flow__edge');
    if (node) onAgent(node.dataset.id);
    if (edge) {
      const relationship = links.find(({ id }) => id === edge.dataset.id);
      if (relationship) onEdge(relationship);
    }
  }

  return <>
    {expanded && hasAgents && <div className="graph-toolbar">
      {!threadView && <div className="graph-filters" role="group" aria-label="Show relationships">
        {filters.map(([id, label]) => <button key={id} type="button" aria-pressed={filter === id} onClick={() => setFilter(id)}>{label}</button>)}
      </div>}
      <label className="graph-agent-picker" title={threadView ? 'Focus on a thread and its links' : 'Focus on an agent and its links'}>
        <Crosshair size={15} aria-hidden="true" />
        <select aria-label={`Focus ${itemLabel}`} value={focus} onChange={(event) => focusAgent(event.target.value)}>
          <option value="">Focus {itemLabel}…</option>
          {options.map(({ id, name }) => <option value={id} key={id}>{name}</option>)}
        </select>
      </label>
      <span className="graph-count">{focus ? `${nearby.size - 1} connected ${itemLabel}${nearby.size === 2 ? '' : 's'}` :
        `${agents.length} ${itemLabel}${agents.length === 1 ? '' : 's'} · ${visible.length} ${visible.length === 1 ? 'link' : 'links'}`}</span>
    </div>}
    <div className={`graph-canvas${hasAgents ? '' : ' graph-empty'}`}>
      {expanded && !threadView && <div className="graph-agent-controls">
        <div className="graph-filters" role="group" aria-label="Agents shown on graph">
          <button type="button" aria-pressed={!includeInactive} onClick={() => onIncludeInactiveChange(false)}>Active</button>
          <button type="button" aria-pressed={includeInactive} onClick={() => onIncludeInactiveChange(true)}>All agents</button>
        </div>
        {activityWindowControl}
      </div>}
      {hasAgents ? <div className="graph-interaction" onKeyDown={inspectFromKeyboard}>
        <ReactFlow
          nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes}
          colorMode="dark" fitView fitViewOptions={fitOptions}
          minZoom={0.08} maxZoom={2} nodesConnectable={false} nodesDraggable={expanded}
          zoomOnScroll={false} autoPanOnNodeDrag={false} nodeDragThreshold={4} deleteKeyCode={null}
          onNodesChange={moveNodes}
          onNodeClick={(_, node) => onAgent(node.id)}
          onEdgeClick={(_, edge) => onEdge(edge.data.relationship)}
        >
          <Background gap={22} size={1.2} color="var(--graph-grid)" />
          {expanded && nodes.length > 3 && <MiniMap className="graph-minimap" pannable zoomable
            ariaLabel="Relationship map" nodeBorderRadius={6}
            nodeColor={(node) => node.id === focus || node.id === 'coordinator' ? 'var(--accent)' : 'var(--graph-communication)'}
            maskColor="var(--graph-mask)" />}
        </ReactFlow>
        <div className="graph-controls" aria-label="Graph zoom controls">
          <button title="Zoom in" aria-label="Zoom in" onClick={() => zoomIn({ duration: motionDuration() })}><Plus size={16} /></button>
          <button title="Zoom out" aria-label="Zoom out" onClick={() => zoomOut({ duration: motionDuration() })}><Minus size={16} /></button>
          <button title="Fit graph" aria-label="Fit graph" onClick={fitGraph}><Maximize size={14} /></button>
          {expanded && <button title="Reset layout" aria-label="Reset layout" onClick={resetLayout}><RotateCcw size={15} /></button>}
        </div>
      </div> : <><Workflow size={24} /><p>{emptyMessage ?? 'Agent relationships appear as activity is recorded.'}</p></>}
    </div>
  </>;
}

export function RelationshipGraph(props) {
  return <ReactFlowProvider><GraphCanvas {...props} /></ReactFlowProvider>;
}
