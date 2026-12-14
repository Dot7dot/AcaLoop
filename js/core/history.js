// Snapshot undo/redo stack. Snapshots are plain JSON strings.
export function createHistory(limit = 100) {
  let past = [];
  let future = [];
  return {
    push(snap) { past.push(snap); if (past.length > limit) past.shift(); future = []; },
    undo(current) { if (!past.length) return null; future.push(current); return past.pop(); },
    redo(current) { if (!future.length) return null; past.push(current); return future.pop(); },
    canUndo: () => past.length > 0,
    canRedo: () => future.length > 0,
    clear() { past = []; future = []; },
  };
}
