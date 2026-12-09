import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { CircleCheck, Clock3, FolderOpen, Radio, Terminal, Workflow } from 'lucide-react';
import { mirrorFreshness } from '../src/attention.js';
import { checkStates, taskStates, timeLabel } from '../src/data.js';
import { ThemePicker } from '../src/theme.jsx';
import { staleAfterMs } from './snapshot.js';
import '../src/styles.css';
import './styles.css';

function Badge({ label, tone }) {
  return <span className={`badge ${tone}`}><span className="status-dot" />{label}</span>;
}

function Time({ value }) {
  return value
    ? <time dateTime={value} title={new Date(value).toLocaleString()}>{timeLabel(value)}</time>
    : <span>Not reported</span>;
}

const logBadges = {
  readable: { label: 'Readable', tone: 'green' },
  partial: { label: 'Some records skipped', tone: 'orange' },
  unavailable: { label: 'Unavailable', tone: 'red' },
};

const openCodeBadges = {
  off: { label: 'Not configured', tone: 'muted' },
  connected: { label: 'Connected', tone: 'green' },
  partial: { label: 'Partial', tone: 'orange' },
  unavailable: { label: 'Unavailable', tone: 'red' },
};

function Sources({ sources, now }) {
  return <dl className="freshness-list hosted-sources">
    <div><dt><FolderOpen size={15} /> Activity folder</dt>
      <dd><Time value={sources.logs.checkedAt} /><Badge {...logBadges[sources.logs.status]} /></dd></div>
    <div><dt><Terminal size={15} /> OpenCode</dt>
      <dd>{sources.openCode.checkedAt && <Time value={sources.openCode.checkedAt} />}<Badge {...openCodeBadges[sources.openCode.status]} /></dd></div>
    {sources.mirror.status !== 'unreported' && <div><dt><Radio size={15} /> Last cloud mirror sync</dt>
      <dd><Time value={sources.mirror.lastSuccessAt} /><Badge {...mirrorFreshness(sources.mirror, now)} /></dd></div>}
  </dl>;
}

function Tasks({ tasks }) {
  if (!tasks.length) return <p>No task statuses in the available data.</p>;
  return <div className="table-scroll hosted-table">
    <table className="task-table">
      <thead><tr><th scope="col">Task</th><th scope="col">Status</th><th scope="col">Updated</th></tr></thead>
      <tbody>{tasks.map((task) => <tr key={task.id}>
        <th scope="row" className="mono">{task.id}</th><td><Badge {...taskStates[task.status]} /></td><td><Time value={task.updatedAt} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Checks({ checks }) {
  if (!checks.length) return <p>No named check results in the available data.</p>;
  return <div className="table-scroll hosted-table">
    <table className="task-table">
      <thead><tr><th scope="col">Check</th><th scope="col">Task</th><th scope="col">Result</th><th scope="col">Reported</th></tr></thead>
      <tbody>{checks.map((check) => <tr key={JSON.stringify([check.taskId, check.id])}>
        <th scope="row">{check.id}</th><td className="mono">{check.taskId ?? '—'}</td>
        <td><Badge {...checkStates[check.status]} /></td>
        <td><Time value={check.checkedAt} /></td>
      </tr>)}</tbody>
    </table>
  </div>;
}

function Project({ project, now, liveDashboard }) {
  const { id, name, tasks, checks, approvals, sources } = project;
  const attention = tasks.filter(({ status }) => status === 'blocked' || status === 'failed');
  const orderedTasks = [...attention, ...tasks.filter(({ status }) => status !== 'blocked' && status !== 'failed')];
  const failing = checks.filter(({ status }) => status === 'failed');
  return <section className="panel hosted-project" id={`project-${id}`} aria-labelledby={`heading-${id}`}>
    <div className="panel-title">
      <div><h2 id={`heading-${id}`}>{name}</h2><p>Reported activity and source health</p></div>
      {liveDashboard && <a className="button" href={`/live/?project=${encodeURIComponent(id)}`}>Open live project</a>}
    </div>
    <div className="hosted-summary">
      <span><strong>{attention.length}</strong> Blocked or failed tasks</span>
      <span><strong>{failing.length}</strong> Failing checks</span>
      <span><strong>{approvals ?? '—'}</strong> Pending approvals{sources.openCode.status === 'partial' && ' (partial)'}</span>
    </div>
    <Sources sources={sources} now={now} />
    <details className="hosted-details" open={attention.length > 0}>
      <summary>Task statuses <span>{tasks.length}</span></summary>
      <Tasks tasks={orderedTasks} />
    </details>
    <details className="hosted-details" open={failing.length > 0}>
      <summary>Latest check results <span>{checks.length}</span></summary>
      <Checks checks={[...failing, ...checks.filter(({ status }) => status !== 'failed')]} />
    </details>
  </section>;
}

function App() {
  const [data, setData] = useState(null);
  const [error, setError] = useState('');
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    const controller = new AbortController();
    let timer;
    async function refresh() {
      try {
        const response = await fetch('/api/overview', {
          cache: 'no-store', signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]),
        });
        if (!response.ok) throw new Error(`Dashboard refresh failed (HTTP ${response.status}).`);
        setData(await response.json());
        setError('');
      } catch (failure) {
        if (!controller.signal.aborted) setError(failure.message);
      } finally {
        if (!controller.signal.aborted) {
          setNow(Date.now());
          timer = setTimeout(refresh, 15000);
        }
      }
    }
    refresh();
    return () => { controller.abort(); clearTimeout(timer); };
  }, []);

  const { snapshot, receivedAt, liveDashboard } = data ?? {};
  const stale = snapshot && now - Math.min(Date.parse(snapshot.capturedAt), Date.parse(receivedAt)) >= staleAfterMs;
  return <>
    <header className="topbar hosted-bar">
      <div className="brand"><span className="brand-mark"><Workflow size={21} /></span><span>Agent Dashboard<small>Hosted viewer</small></span></div>
      <div className="topbar-actions"><ThemePicker /><Badge label="Read-only" tone="muted" /></div>
    </header>
    <main className="main-content hosted-main">
      <div className="page-heading"><div><p className="eyebrow"><span /> Synced from Windows</p><h1>All projects</h1>
        <p>Task statuses, checks, approvals, and source freshness.</p></div>
        {liveDashboard && <a className="button primary" href="/live/">Live dashboard</a>}
      </div>
      {error && <div className="notice" role="status"><p>{error}{snapshot && ' Showing the last loaded snapshot.'}</p></div>}
      {snapshot ? <>
        <div className="panel hosted-receipt" role="status">
          <span><Clock3 size={16} /> Last upload <Time value={receivedAt} /></span>
          <Badge label={stale ? 'Stale snapshot' : 'Recently synced'} tone={stale ? 'orange' : 'green'} />
          {stale && <p>The collector hasn’t delivered recent data. Statuses below are from the last snapshot.</p>}
        </div>
        <nav className="hosted-links" aria-label="Jump to project">
          {snapshot.projects.map(({ id, name }) => <a className="button" key={id} href={`#project-${encodeURIComponent(id)}`}>{name}</a>)}
        </nav>
        <div className="hosted-projects">{snapshot.projects.map((project) => <Project key={project.id} project={project} now={now} liveDashboard={liveDashboard} />)}</div>
      </> : !error && <div className="panel attention-empty" role="status"><CircleCheck size={17} />
        {data ? 'Waiting for the first PC sync.' : 'Loading synced project activity…'}</div>}
    </main>
  </>;
}

createRoot(document.getElementById('root')).render(<App />);
