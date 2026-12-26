/** Create a y-indexeddb-shaped database with `records` rows in `updates`. */
export function seedDatabase(name: string, records: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore('updates', { autoIncrement: true });
    };
    request.onsuccess = () => {
      const db = request.result;
      const tx = db.transaction('updates', 'readwrite');
      const store = tx.objectStore('updates');
      for (let i = 0; i < records; i++) store.add(new Uint8Array([i]));
      tx.oncomplete = () => {
        db.close();
        resolve();
      };
      tx.onerror = () => reject(tx.error ?? new Error('transaction failed'));
    };
    request.onerror = () => reject(request.error ?? new Error('open failed'));
  });
}

export function deleteDatabase(name: string): Promise<void> {
  return new Promise(resolve => {
    const request = indexedDB.deleteDatabase(name);
    request.onsuccess = () => resolve();
    request.onerror = () => resolve();
    request.onblocked = () => resolve();
  });
}
