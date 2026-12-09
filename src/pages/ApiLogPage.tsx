import { Fragment, useState, useSyncExternalStore } from 'react';
import { Icon } from '../components/Icon';
import { Card, EmptyState, JsonView, Stamp } from '../components/ui';
import { apiLog } from '../lib/api';

export function ApiLogPage() {
  const entries = useSyncExternalStore(apiLog.subscribe, apiLog.snapshot);
  const [query, setQuery] = useState('');
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [open, setOpen] = useState<number | null>(null);
  const needle = query.trim().toLowerCase();
  const rows = entries.filter((entry) => (!errorsOnly || !entry.ok) && (!needle || `${entry.method} ${entry.path}`.toLowerCase().includes(needle)));

  return (
    <Card
      title="Currencycloud calls"
      subtitle="Every call this browser tab made, newest first: payload, HTTP status, time taken and response. The server also journals redacted calls to logs/cc-YYYY-MM-DD.jsonl when run locally."
      actions={
        <div className="filters">
          <label className="search">
            <Icon name="search" size={16} />
            <input type="search" placeholder="Filter by path" value={query} onChange={(event) => setQuery(event.target.value)} />
          </label>
          <label className="check">
            <input type="checkbox" checked={errorsOnly} onChange={(event) => setErrorsOnly(event.target.checked)} /> Errors only
          </label>
          <button type="button" className="btn btn-secondary" onClick={() => apiLog.clear()} disabled={!entries.length}>
            Clear
          </button>
        </div>
      }
    >
      {!rows.length ? (
        <EmptyState icon="log" title={entries.length ? 'No calls match the filter' : 'No calls yet'}>
          Use the console; each Currencycloud request appears here.
        </EmptyState>
      ) : (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr>
                <th aria-label="Details" />
                <th>Time</th>
                <th>Method</th>
                <th>Path</th>
                <th>HTTP</th>
                <th className="num">Duration</th>
                <th>Result</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((entry) => {
                const expanded = open === entry.id;
                return (
                  <Fragment key={entry.id}>
                    <tr className={`clickable ${expanded ? 'row-open' : ''}`} onClick={() => setOpen(expanded ? null : entry.id)}>
                      <td className="toggle-col">
                        <button
                          type="button"
                          className={`icon-btn tiny chevron ${expanded ? 'open' : ''}`}
                          aria-expanded={expanded}
                          aria-label={expanded ? 'Hide payload and response' : 'Show payload and response'}
                          onClick={(event) => {
                            event.stopPropagation();
                            setOpen(expanded ? null : entry.id);
                          }}
                        >
                          <Icon name="right" size={14} />
                        </button>
                      </td>
                      <td>
                        <Stamp value={entry.at} />
                      </td>
                      <td>
                        <span className={`method method-${entry.method.toLowerCase()}`}>{entry.method}</span>
                      </td>
                      <td className="mono">{entry.path}</td>
                      <td className={entry.ok ? 'text-success' : 'text-danger'}>{entry.status || 'none'}</td>
                      <td className="num">{entry.durationMs} ms</td>
                      <td className="small">{entry.ok ? <span className="text-success">OK</span> : <span className="text-danger">{entry.error || 'Error'}</span>}</td>
                    </tr>
                    {expanded && (
                      <tr className="row-detail">
                        <td colSpan={7}>
                          <div className="detail-grid">
                            <div>
                              <h3 className="section-title">Request payload</h3>
                              <JsonView value={entry.params} maxHeight={320} />
                            </div>
                            <div>
                              <h3 className="section-title">Response</h3>
                              <JsonView value={entry.response} maxHeight={320} />
                            </div>
                          </div>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Card>
  );
}
