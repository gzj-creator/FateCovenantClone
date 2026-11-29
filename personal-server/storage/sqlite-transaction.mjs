export function sqliteTransaction(db, write) {
  db.exec('BEGIN IMMEDIATE');
  try {
    const result = write(db);
    db.exec('COMMIT');
    return result;
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  }
}
