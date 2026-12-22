import type { GymFlowStore } from './store.ts';
import type { FirestorePersistenceCoordinator } from './firestorePersistence.ts';

export interface SchedulerHandle {
  stop: () => void;
  runWhatsAppTick: () => Promise<void>;
  runBackupTick: () => Promise<void>;
}

/**
 * Server-side background job runner for:
 * 1. Automated WhatsApp expiry reminders (Asia/Kolkata gym schedules, never browser timers)
 * 2. Scheduled isolated gym backups + retention pruning
 *
 * When a shared `FirestorePersistenceCoordinator` is provided (production & unified server),
 * every scheduled mutation runs through the SAME mutex and atomic Firestore commit path as
 * HTTP API routes so scheduler state persists cleanly and never interleaves with HTTP writes (F8).
 */
export function startServerScheduler(
  store: GymFlowStore,
  options?: {
    whatsappIntervalMs?: number;
    backupIntervalMs?: number;
    persistenceCoordinator?: FirestorePersistenceCoordinator;
  }
): SchedulerHandle {
  const whatsappIntervalMs = options?.whatsappIntervalMs ?? 15 * 60 * 1000; // every 15 min
  const backupIntervalMs = options?.backupIntervalMs ?? 60 * 60 * 1000; // every 1 hour
  const coordinator = options?.persistenceCoordinator;

  let whatsappRunning = false;
  let backupRunning = false;

  const runWhatsAppTick = async () => {
    if (whatsappRunning) return;
    whatsappRunning = true;
    try {
      if (coordinator) {
        const res = await coordinator.runSerializedMutation(
          'whatsapp-reminders',
          () => store.runScheduledWhatsAppRemindersForAllGyms()
        );
        if (!res.ok) {
          console.error(
            `[Scheduler] WhatsApp reminder sweep failed to persist (${res.code}):`,
            res.error
          );
        }
      } else {
        await store.runScheduledWhatsAppRemindersForAllGyms();
      }
    } catch (err) {
      console.error('[Scheduler] WhatsApp reminder sweep failed:', err);
    } finally {
      whatsappRunning = false;
    }
  };

  const runBackupTick = async () => {
    if (backupRunning) return;
    backupRunning = true;
    try {
      if (coordinator) {
        const res = await coordinator.runSerializedMutation(
          'scheduled-backups',
          () => store.runDueScheduledBackups()
        );
        if (!res.ok) {
          console.error(
            `[Scheduler] Automatic backup sweep failed to persist (${res.code}):`,
            res.error
          );
        }
      } else {
        store.runDueScheduledBackups();
      }
    } catch (err) {
      console.error('[Scheduler] Automatic backup sweep failed:', err);
    } finally {
      backupRunning = false;
    }
  };

  const waTimer = setInterval(() => {
    void runWhatsAppTick();
  }, whatsappIntervalMs);
  waTimer.unref?.();

  const backupTimer = setInterval(() => {
    void runBackupTick();
  }, backupIntervalMs);
  backupTimer.unref?.();

  return {
    stop: () => {
      clearInterval(waTimer);
      clearInterval(backupTimer);
    },
    runWhatsAppTick,
    runBackupTick,
  };
}
