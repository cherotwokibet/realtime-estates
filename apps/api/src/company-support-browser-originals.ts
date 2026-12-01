import {
  validateSupportApprovalOriginalCommand,
  type SupportApprovalOriginalCommand,
} from '@realtor/domain';
import { createBrowserOriginals, type BrowserOriginals } from './browser-originals.js';
import type { IdentityStateDatabase } from './browser-identity-store.js';
export type CompanySupportOriginals = BrowserOriginals<SupportApprovalOriginalCommand>;
/** Dedicated, scoped encrypted original. A lost response never permits a fresh approval command. */
export function createCompanySupportOriginals(
  database: IdentityStateDatabase,
  encryptionKeyHex: string,
): CompanySupportOriginals {
  return createBrowserOriginals(
    database,
    encryptionKeyHex,
    'company_support_browser_originals',
    validateSupportApprovalOriginalCommand,
  );
}
