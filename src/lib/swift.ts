import { CcError } from './api';
import { getSubmissionInfo, getTrackingInfo } from './cc';
import type { TrackingEvent } from './types';

export type SwiftInfo = {
  source: 'tracking' | 'submission' | 'none';
  uetr: string | null;
  status: string | null;
  reason: string | null;
  lastUpdate: string | null;
  events: TrackingEvent[];
  format: string | null;
  submissionRef: string | null;
  submissionStatus: string | null;
  note: string | null;
};

const MT_UETR = /\{121:\s*([0-9a-fA-F-]{36})\s*\}/;
const MX_UETR = /<(?:[\w.-]+:)?UETR>\s*([0-9a-fA-F-]{36})\s*<\/(?:[\w.-]+:)?UETR>/;

/** The UETR sits in block 3 field 121 of an MT103, or in the UETR element of a pacs.008. */
export function uetrFromMessage(message?: string | null, format?: string | null): string | null {
  if (!message) return null;
  const order = format?.toUpperCase().startsWith('PACS') ? [MX_UETR, MT_UETR] : [MT_UETR, MX_UETR];
  for (const pattern of order) {
    const match = pattern.exec(message);
    if (match) return match[1].toLowerCase();
  }
  return null;
}

async function fetchSwiftInfo(paymentId: string): Promise<SwiftInfo> {
  let trackingNote: string;
  try {
    const tracking = await getTrackingInfo(paymentId);
    return {
      source: 'tracking',
      uetr: tracking.uetr || null,
      status: tracking.transaction_status?.status || null,
      reason: tracking.transaction_status?.reason || null,
      lastUpdate: tracking.last_update_time || tracking.initiation_time || null,
      events: tracking.payment_events || [],
      format: null,
      submissionRef: null,
      submissionStatus: null,
      note: null,
    };
  } catch (error) {
    if (!(error instanceof CcError) || error.uncertain) throw error;
    trackingNote = error.has('permission_denied')
      ? 'SWIFT tracking (gpi) is not enabled for this Currencycloud account, so the status comes from the submission record.'
      : `Tracking unavailable: ${error.message}`;
  }
  const submission = await getSubmissionInfo(paymentId);
  const uetr = uetrFromMessage(submission.message, submission.format);
  const submitted = Boolean(submission.status || submission.submission_ref || uetr);
  return {
    source: submitted ? 'submission' : 'none',
    uetr,
    status: null,
    reason: null,
    lastUpdate: null,
    events: [],
    format: submission.format,
    submissionRef: submission.submission_ref,
    submissionStatus: submission.status,
    note: submitted ? trackingNote : `${trackingNote} No SWIFT submission is recorded yet.`,
  };
}

const cache = new Map<string, Promise<SwiftInfo>>();
const queue: (() => void)[] = [];
let running = 0;
const MAX_PARALLEL = 3;

function schedule<T>(task: () => Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const run = () => {
      running++;
      task()
        .then(resolve, reject)
        .finally(() => {
          running--;
          queue.shift()?.();
        });
    };
    if (running < MAX_PARALLEL) run();
    else queue.push(run);
  });
}

/** Cached per payment and status, so a status change fetches fresh SWIFT details. */
export function loadSwiftInfo(paymentId: string, status: string, force = false): Promise<SwiftInfo> {
  const key = `${paymentId}:${status}`;
  if (force) cache.delete(key);
  let pending = cache.get(key);
  if (!pending) {
    pending = schedule(() => fetchSwiftInfo(paymentId));
    pending.catch(() => cache.delete(key));
    cache.set(key, pending);
  }
  return pending;
}
