import { createRuleBackend } from './rule.js';
import { createHttpBackend } from './http.js';
import { createLocalBackend } from './local.js';

export function createBackend(name = 'rule', opts = {}) {
  switch (name) {
    case 'rule':
      return createRuleBackend();
    case 'http':
      return createHttpBackend(opts);
    case 'local':
      return createLocalBackend();
    default:
      throw new Error(`Unknown backend "${name}" (rule | http | local)`);
  }
}