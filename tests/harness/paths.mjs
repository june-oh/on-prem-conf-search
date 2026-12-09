import { fileURLToPath } from 'node:url';
import path from 'node:path';
import os from 'node:os';
export const TESTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..').replace(/\\/g, '/');
export const REPO = path.resolve(TESTS, '..').replace(/\\/g, '/');
export const tmpProfile = (name) => path.join(os.tmpdir(), `retriever-test-${name}-${process.pid}`).replace(/\\/g, '/');
