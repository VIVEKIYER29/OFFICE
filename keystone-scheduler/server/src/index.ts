import { existsSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createApp, seedIfEmpty } from './app';
import { Store } from './db';

const PORT = Number(process.env.PORT || 4000);
const DB_FILE = process.env.DB_FILE || resolve(process.cwd(), 'data/keystone.db');
const store = new Store(DB_FILE);
seedIfEmpty(store);

const here = dirname(fileURLToPath(import.meta.url));
const webDist = [resolve(here, '../../web/dist'), resolve(process.cwd(), '../web/dist'), resolve(process.cwd(), 'web/dist')].find(existsSync);
const app = createApp(store, webDist);
app.listen(PORT, () => console.log(`Keystone Scheduler API on http://localhost:${PORT}${webDist ? ' (serving web UI)' : ''}`));
