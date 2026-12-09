import { useEffect, useState } from 'react';
import { errorText } from '../lib/api';
import { humanize, PAYMENT_SENT } from '../lib/format';
import { useAsync } from '../lib/hooks';
import { loadSwiftInfo, type SwiftInfo } from '../lib/swift';
import type { Payment } from '../lib/types';
import { Icon } from './Icon';
import { Modal } from './Modal';
import { Badge, CopyText, Kv, Money, Notice, Spinner, Stamp, StatusBadge } from './ui';

const SOURCE_LABEL: Record<SwiftInfo['source'], string> = {
  tracking: 'SWIFT gpi tracking',
  submission: 'SWIFT submission record',
  none: 'Not submitted to SWIFT yet',
};

/** Compact SWIFT status for a payout row; fetched lazily once the payment has been sent. */
export function SwiftCell({ payment, onOpen }: { payment: Payment; onOpen: () => void }) {
  const sent = PAYMENT_SENT.includes(payment.status);
  const [info, setInfo] = useState<SwiftInfo | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!sent) return;
    let live = true;
    setError(null);
    loadSwiftInfo(payment.id, payment.status)
      .then((value) => live && setInfo(value))
      .catch((caught) => live && setError(errorText(caught)));
    return () => {
      live = false;
    };
  }, [payment.id, payment.status, sent]);

  if (!sent) {
    return <span className="muted small">{payment.status === 'deleted' ? 'Not sent' : 'Awaiting release'}</span>;
  }
  if (error) {
    return (
      <button type="button" className="link-btn small" onClick={onOpen} title={error}>
        Unavailable
      </button>
    );
  }
  if (!info) return <Spinner />;
  return (
    <button type="button" className="swift-cell" onClick={onOpen} title="Open SWIFT details">
      {info.source === 'tracking' ? (
        <StatusBadge kind="tracking" status={info.status} />
      ) : info.source === 'submission' ? (
        <Badge tone="info">{info.format ? `${info.format} sent` : 'Submitted'}</Badge>
      ) : (
        <Badge tone="neutral">Awaiting SWIFT</Badge>
      )}
      {info.uetr && <span className="mono small">UETR {info.uetr.slice(0, 8)}…</span>}
    </button>
  );
}

export function SwiftModal({ payment, payee, onClose }: { payment: Payment; payee?: string; onClose: () => void }) {
  const [force, setForce] = useState(0);
  const sent = PAYMENT_SENT.includes(payment.status);
  const state = useAsync(() => (sent ? loadSwiftInfo(payment.id, payment.status, force > 0) : Promise.resolve(null)), [payment.id, payment.status, force]);
  const info = state.data;

  return (
    <Modal
      title="SWIFT details"
      subtitle={`${payment.short_reference} · ${payee || 'Home payee'}`}
      onClose={onClose}
      width={720}
      footer={
        <>
          <button type="button" className="btn btn-secondary" onClick={() => setForce((n) => n + 1)} disabled={!sent || state.loading}>
            <Icon name="refresh" size={16} /> Refresh
          </button>
          <button type="button" className="btn btn-primary" onClick={onClose}>
            Done
          </button>
        </>
      }
    >
      <Kv
        items={[
          ['Payment', <CopyText value={payment.short_reference} />],
          ['Amount', <Money amount={payment.amount} currency={payment.currency} />],
          ['Payment status', <StatusBadge kind="payment" status={payment.status} />],
          ['Payment type', humanize(payment.payment_type)],
          ['Request key', <CopyText value={payment.unique_request_id} />],
        ]}
      />
      {!sent && (
        <Notice tone="info" title="Not sent yet">
          SWIFT details (UETR, gpi status) appear once Currencycloud releases the payment. The demo environment releases payouts in batches, usually 6–9
          minutes after creation.
        </Notice>
      )}
      {sent && state.error && (
        <Notice tone="danger" title="Could not load SWIFT details" onRetry={() => setForce((n) => n + 1)}>
          {state.error}
        </Notice>
      )}
      {sent && !info && !state.error && <Spinner label="Loading SWIFT details…" />}
      {info && (
        <>
          <h3 className="section-title">SWIFT</h3>
          <Kv
            items={[
              ['UETR', <CopyText value={info.uetr} />],
              ['Source', SOURCE_LABEL[info.source]],
              ['Tracking status', info.status ? <StatusBadge kind="tracking" status={info.status} /> : null],
              ['Status reason', info.reason ? humanize(info.reason) : null],
              ['Last update', info.lastUpdate ? <Stamp value={info.lastUpdate} /> : null],
              ['Message format', info.format],
              ['Submission ref', info.submissionRef ? <CopyText value={info.submissionRef} /> : null],
              ['Submission status', info.submissionStatus ? humanize(info.submissionStatus) : null],
            ]}
          />
          {info.note && <Notice tone="info">{info.note}</Notice>}
          {info.events.length > 0 && (
            <div className="table-wrap">
              <table className="table">
                <thead>
                  <tr>
                    <th>Updated</th>
                    <th>Event</th>
                    <th>From</th>
                    <th>To</th>
                    <th>Status</th>
                  </tr>
                </thead>
                <tbody>
                  {info.events.map((event, index) => (
                    <tr key={index}>
                      <td>
                        <Stamp value={event.last_update_time} />
                      </td>
                      <td>{humanize(event.tracker_event_type)}</td>
                      <td className="mono">{event.from || '—'}</td>
                      <td className="mono">{event.to || '—'}</td>
                      <td>
                        <StatusBadge kind="tracking" status={event.transaction_status?.status} />
                        {event.transaction_status?.reason && <div className="muted small cell-sub">{humanize(event.transaction_status.reason)}</div>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </Modal>
  );
}
