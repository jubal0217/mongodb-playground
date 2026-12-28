import type { SavedLab } from './saved';

/**
 * The labs in the browser's IndexedDB. A lab belongs to the tab that opened or reset it last, and
 * only that tab can save it.
 */

const NAME = 'mongodb-playground';
const LABS = 'labs';
const OWNERS = 'owners';
/** After this time without an answer, a lab starts without its saved copy, and says so. */
export const TIMEOUT_MS = 3000;

/** This tab, until it loads the site again. */
const tab = Array.from(crypto.getRandomValues(new Uint32Array(3)), (n) => n.toString(36)).join('');

let opened: Promise<IDBDatabase> | null = null;

/** The transactions that aren't done yet. */
const going = new Set<IDBTransaction>();
/** While the browser keeps the page for its Back button: resolves when the page is shown again. */
let away: Promise<void> | null = null;

/**
 * Safari stops a page it keeps in the middle of a transaction, and no other page of the site can
 * use the database until that one is done. So it is called off, and tried again if the learner
 * comes back.
 */
if (typeof window !== 'undefined') {
  addEventListener('pagehide', (e) => {
    if (!e.persisted) return;
    away = new Promise((resolve) =>
      addEventListener('pageshow', () => ((away = null), resolve()), { once: true }),
    );
    for (const tx of going) {
      try {
        tx.abort();
      } catch {
        // It is being written already, and ends by itself.
      }
    }
    disconnect();
  });
}

function connect(): Promise<IDBDatabase> {
  opened ??= new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(NAME, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore(LABS);
      request.result.createObjectStore(OWNERS);
    };
    request.onerror = () => reject(request.error);
    request.onsuccess = () => {
      const db = request.result;
      // Another tab needs the database for a newer version of the site, or it was deleted.
      db.onversionchange = db.onclose = disconnect;
      resolve(db);
    };
  }).catch((e: unknown) => {
    opened = null;
    throw e;
  });
  return opened;
}

/** Closes the database once its transactions are done. The next one opens it again. */
function disconnect(): void {
  opened?.then(
    (db) => db.close(),
    () => {},
  );
  opened = null;
}

/** Runs `work` in one transaction, and gives what it returned once everything is written. */
async function within<T>(
  mode: IDBTransactionMode,
  work: (labs: IDBObjectStore, owners: IDBObjectStore) => { result: T },
): Promise<T> {
  await away;
  const db = await connect();
  // The page can have been left since.
  if (away) return within(mode, work);
  const tx = db.transaction([LABS, OWNERS], mode);
  const done = work(tx.objectStore(LABS), tx.objectStore(OWNERS));
  going.add(tx);
  const complete = await new Promise<boolean>((resolve, reject) => {
    tx.oncomplete = () => resolve(true);
    // Without an error, it was called off above.
    tx.onabort = () => (tx.error ? reject(tx.error) : resolve(false));
  }).finally(() => going.delete(tx));
  return complete ? done.result : within(mode, work);
}

/** Makes this tab the lab's own, and gives the lab as it was saved. Null when it has no copy. */
export function claim(id: string): Promise<SavedLab | null | 'late'> {
  const lab = within<SavedLab | undefined>('readwrite', (labs, owners) => {
    owners.put(tab, id);
    return labs.get(id);
  });
  const late = new Promise<'late'>((resolve) => setTimeout(resolve, TIMEOUT_MS, 'late'));
  return Promise.race([lab, late]).then((saved) => saved ?? null);
}

/** Saves a lab. False when another tab has opened or reset it since. */
export function store(id: string, lab: SavedLab): Promise<boolean> {
  return within('readwrite', (labs, owners) => {
    const mine = { result: false };
    const owner = owners.get(id) as IDBRequest<string | undefined>;
    owner.onsuccess = () => {
      mine.result = isMine(owner.result);
      if (!mine.result) return;
      labs.put(lab, id);
      owners.put(tab, id);
    };
    return mine;
  });
}

/** Whether no other tab has opened or reset the lab since this one opened it. */
export const owns = async (id: string): Promise<boolean> =>
  isMine(await within('readonly', (_, owners) => owners.get(id) as IDBRequest<string>));

// A lab has no owner after the learner deleted the site's data.
const isMine = (owner: string | undefined) => owner === undefined || owner === tab;

/** Deletes a lab's saved copy. A tab that has the lab open can't save it again. */
export const remove = (id: string): Promise<undefined> =>
  within('readwrite', (labs, owners) => {
    owners.put(tab, id);
    return labs.delete(id);
  });
