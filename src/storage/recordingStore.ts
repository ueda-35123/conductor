/**
 * 記録を端末内（IndexedDB）に保存する。
 * 一覧はセンサーの値を読まずに出せるよう、要約（summaries）と本体（recordings）を別々に置き、同じ id で結ぶ。
 */
import { summarizeRecording, type Recording, type RecordingSummary } from '../sensor/recording';

const DB_NAME = 'conductor';
const DB_VERSION = 1;
const RECORDINGS = 'recordings';
const SUMMARIES = 'summaries';

export interface StoredSummary extends RecordingSummary {
  id: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore(RECORDINGS, { keyPath: 'id', autoIncrement: true });
      db.createObjectStore(SUMMARIES, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => {
      dbPromise = null;
      reject(req.error);
    };
  });
  return dbPromise;
}

/** 読み書きをひとまとめにして行い、すべて書き終わったら結果を返す */
async function transact<T>(
  mode: IDBTransactionMode,
  work: (stores: { recordings: IDBObjectStore; summaries: IDBObjectStore }) => () => T,
): Promise<T> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction([RECORDINGS, SUMMARIES], mode);
    const result = work({ recordings: tx.objectStore(RECORDINGS), summaries: tx.objectStore(SUMMARIES) });
    tx.oncomplete = () => resolve(result());
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error ?? new Error('保存を取りやめました'));
  });
}

/** 記録を保存し、一覧用の要約を返す */
export function saveRecording(rec: Recording): Promise<StoredSummary> {
  // ブラウザが容量不足のときに勝手に消さないよう頼む（断られても保存はできる）
  void navigator.storage?.persist?.();
  return transact('readwrite', ({ recordings, summaries }) => {
    let summary: StoredSummary | null = null;
    const req = recordings.add({ recording: rec });
    req.onsuccess = () => {
      summary = { id: req.result as number, ...summarizeRecording(rec) };
      summaries.put(summary);
    };
    return () => summary!;
  });
}

/** 保存した記録の要約（新しい順） */
export function listRecordings(): Promise<StoredSummary[]> {
  return transact('readonly', ({ summaries }) => {
    const req = summaries.getAll();
    // 同じ日時（読み込んだ記録など）は、あとから保存したものを上にする
    return () =>
      (req.result as StoredSummary[]).sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id - a.id);
  });
}

export function loadRecording(id: number): Promise<Recording | null> {
  return transact('readonly', ({ recordings }) => {
    const req = recordings.get(id);
    return () => (req.result as { recording: Recording } | undefined)?.recording ?? null;
  });
}

export function deleteRecording(id: number): Promise<void> {
  return transact('readwrite', ({ recordings, summaries }) => {
    recordings.delete(id);
    summaries.delete(id);
    return () => undefined;
  });
}
