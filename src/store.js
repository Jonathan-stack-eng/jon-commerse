import { DatabaseSync } from 'node:sqlite'
import { initialize } from './rules.js'
export * from './rules.js'

export function openStore(path){
  const db=new DatabaseSync(path)
  db.exec('PRAGMA journal_mode=WAL; PRAGMA busy_timeout=3000; PRAGMA foreign_keys=ON;')
  return initialize(db)
}
