/**
 * Columns of the CMS Nursing Home Provider Information dataset (4pq5-n9py)
 * that the map uses. Shared by the API (Node), the CMS edge proxy (Deno) and
 * the snapshot script — keep this file free of imports.
 */
export const CMS_DATASET_ID = '4pq5-n9py';

export const CMS_FIELDS = [
  'cms_certification_number_ccn',
  'provider_name',
  'provider_address',
  'citytown',
  'state',
  'zip_code',
  'latitude',
  'longitude',
  'overall_rating',
  'total_number_of_penalties',
  'number_of_fines',
  'total_amount_of_fines_in_dollars',
  'staffing_rating',
  'qm_rating',
  'reported_total_nurse_staffing_hours_per_resident_per_day',
  'reported_rn_staffing_hours_per_resident_per_day',
  'number_of_facilities_in_chain',
  'rating_cycle_1_total_number_of_health_deficiencies',
  'abuse_icon',
  'special_focus_status',
  'chain_name',
  'ownership_type',
  'rating_cycle_1_standard_survey_health_date',
  'processing_date',
];

/** CMS caps a single datastore query at 500 rows. */
export const CMS_PAGE_SIZE = 500;

/**
 * One page of the dataset. Literal square brackets are required — the CMS API
 * rejects some encoded forms. Omit `state` to page through the whole dataset.
 */
export function cmsPageUrl(state: string | null, offset: number): string {
  const props = CMS_FIELDS.map((f, i) => `properties[${i}]=${f}`).join('&');
  let url =
    `https://data.cms.gov/provider-data/api/1/datastore/query/${CMS_DATASET_ID}/0` +
    `?offset=${offset}&limit=${CMS_PAGE_SIZE}&count=true&results=true&schema=false&keys=true` +
    `&${props}`;
  if (state)
    url +=
      `&conditions[0][property]=state` +
      `&conditions[0][value]=${encodeURIComponent(state)}` +
      `&conditions[0][operator]==`;
  return url;
}
