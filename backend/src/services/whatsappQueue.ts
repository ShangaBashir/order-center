/**
 * Lightweight, ordered, in-process background queue for WhatsApp notifications.
 *
 * Design goals:
 * - Business operations (save order, update status, record commission, etc.) respond
 *   immediately after committing to storage instead of blocking for up to 10s+ per recipient.
 * - Jobs run sequentially in FIFO order to prevent Baileys socket contention and keep
 *   related messages properly ordered while preserving rate limits and duplicate protection.
 * - Deduplicates identical queued/in-flight job keys so double-clicks or rapid retries
 *   never enqueue duplicate sends.
 */

export interface QueuedWhatsAppJob {
  key: string;
  label: string;
  run: () => Promise<unknown>;
}

const pendingQueue: QueuedWhatsAppJob[] = [];
const queuedKeys = new Set<string>();
let isProcessing = false;
let activeJobKey: string | null = null;
let totalProcessed = 0;
let totalFailed = 0;

async function drainQueue(): Promise<void> {
  if (isProcessing) return;
  isProcessing = true;
  try {
    while (pendingQueue.length > 0) {
      const job = pendingQueue.shift()!;
      queuedKeys.delete(job.key);
      activeJobKey = job.key;
      try {
        await job.run();
        totalProcessed += 1;
      } catch (err) {
        totalFailed += 1;
        console.error(`[WhatsAppQueue] Job failed (${job.label}):`, err);
      } finally {
        activeJobKey = null;
      }
    }
  } finally {
    isProcessing = false;
  }
}

/**
 * Enqueues a WhatsApp notification task to execute asynchronously in the background.
 * Returns `{ queued: true }` if newly added, or `{ queued: false, duplicate: true }` if
 * a job with the exact same key is already queued or currently executing.
 */
export function enqueueWhatsAppJob(job: QueuedWhatsAppJob): {
  queued: boolean;
  duplicate: boolean;
  queueDepth: number;
} {
  const key = String(job.key || '').trim();
  if (key && (queuedKeys.has(key) || activeJobKey === key)) {
    return {
      queued: false,
      duplicate: true,
      queueDepth: pendingQueue.length,
    };
  }
  if (key) queuedKeys.add(key);
  pendingQueue.push(job);
  // Schedule on next microtask/event-loop turn so the HTTP response flushes first
  setImmediate(() => {
    void drainQueue();
  });
  return {
    queued: true,
    duplicate: false,
    queueDepth: pendingQueue.length,
  };
}

export function getWhatsAppQueueStats() {
  return {
    processing: isProcessing,
    activeJobKey,
    queueDepth: pendingQueue.length,
    totalProcessed,
    totalFailed,
  };
}
