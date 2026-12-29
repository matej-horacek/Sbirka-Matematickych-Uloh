import type { ContentSourceRow } from '../../../database/mock-database.js';

/** An image without a source of its own (D-58): its own work, under the licence of what publishes it. */
export const OWN_SOURCE: ContentSourceRow = {
  originType: 'OWN',
  sourceCitationText: null,
  licenseId: null,
  licenseNote: null,
  citationAudience: 'PUBLIC',
  showInWeb: true,
  showInPdf: true,
};

/**
 * Source of a public copy (D-31): the working row's source as it is, in a row of its own. Unlike a copy for
 * another teacher (sourceForCopy) nothing is re-attributed: the public copy is the same author's work.
 * `fallbackLicenseId` fills a missing licence (D-58: an image takes the licence of the problem publishing it).
 */
export function sourceForPublicCopy(
  source: ContentSourceRow | null,
  fallbackLicenseId: number | null,
): ContentSourceRow {
  const base = source ?? OWN_SOURCE;
  return { ...base, licenseId: base.licenseId ?? fallbackLicenseId };
}
