/**
 * Layer 5: Hospice, Home Health, & Acute Hospital Networks
 * ARCH-055 — Critical / Pre-Launch Block
 *
 * Data sources (in priority order):
 * 1. Local database (named providers, seeded)
 * 2. CMS Provider of Services data (hospitals, home health, hospice)
 * 3. Mock regional providers as final fallback
 */

import sql from '@/app/api/utils/sql';
import { CMS_HEADERS, hasDatabase } from '@/lib/server/cms';
import type { MedicalProvider, MedicalProviderType } from '@/data/layerTypes';
import { NAMED_LOCAL_PROVIDERS } from '@/data/namedProviders';

const CMS_API_BASE = 'https://data.cms.gov/provider-data/api/1/datastore/query';

// CMS dataset IDs for medical providers
const CMS_DATASETS: Record<MedicalProviderType, string> = {
  hospital: 'xubh-q36u', // Hospital General Information
  home_health: '6jpm-sxkc', // Home Health Care - Agencies
  hospice: 'yc4t-zgkv', // Hospice - Agencies
};


// Fetch CMS medical providers for a given state
async function fetchCMSMedical(
  type: MedicalProviderType,
  state: string
): Promise<MedicalProvider[]> {
  const datasetId = CMS_DATASETS[type];
  const stateField = type === 'hospital' ? 'state' : 'state';

  const body = {
    conditions: [{ property: stateField, value: state.toUpperCase(), operator: '=' }],
    limit: 20,
    offset: 0,
    properties:
      type === 'hospital'
        ? [
            'facility_id',
            'facility_name',
            'address',
            'city',
            'state',
            'zip_code',
            'hospital_overall_rating',
            'phone_number',
            'hospital_type',
            'lat',
            'lng',
          ]
        : [
            'cms_certification_number',
            'agency_name',
            'address',
            'city',
            'state',
            'zip',
            'quality_of_patient_care_star_rating',
            'phone',
          ],
  };

  try {
    const res = await fetch(`${CMS_API_BASE}/${datasetId}/0`, {
      method: 'POST',
      headers: { ...CMS_HEADERS, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(7000),
    });

    if (!res.ok) return [];
    const json = await res.json();
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const results: Record<string, any>[] = json.results ?? json.data ?? [];

    return results
      .filter((r) => r.lat && r.lng)
      .map((r) => ({
        id: r.facility_id ?? r.cms_certification_number ?? `cms-${type}-${Math.random()}`,
        name: r.facility_name ?? r.agency_name ?? 'Unknown Provider',
        providerType: type,
        address: r.address ?? '',
        city: r.city ?? '',
        state: r.state ?? state,
        zip: r.zip_code ?? r.zip,
        lat: parseFloat(r.lat ?? '0'),
        lng: parseFloat(r.lng ?? '0'),
        bedCount: r.num_of_beds ? parseInt(r.num_of_beds, 10) : undefined,
        serviceRadiusMiles: type === 'hospital' ? 25 : type === 'home_health' ? 30 : 40,
        acceptsMedicare: true,
        acceptsMedicaid: true,
        nonprofit: r.hospital_type?.includes('Non-profit') ?? false,
        overallRating: r.hospital_overall_rating
          ? parseInt(r.hospital_overall_rating, 10)
          : undefined,
        qualityRating: r.quality_of_patient_care_star_rating
          ? parseFloat(r.quality_of_patient_care_star_rating)
          : undefined,
        phone: r.phone_number ?? r.phone,
        dataSource: 'cms',
      }))
      .filter((p) => !isNaN(p.lat) && !isNaN(p.lng) && p.lat !== 0);
  } catch {
    return [];
  }
}

// Fetch from DB
async function fetchFromDB(state?: string): Promise<MedicalProvider[]> {
  const rows = state
    ? await sql`SELECT * FROM medical_providers WHERE state = ${state.toUpperCase()} ORDER BY provider_type, name LIMIT 100`
    : await sql`SELECT * FROM medical_providers ORDER BY provider_type, state, name LIMIT 300`;

  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  return rows.map((r: any) => ({
    id: r.id,
    name: r.name,
    providerType: r.provider_type,
    address: r.address,
    city: r.city,
    state: r.state,
    zip: r.zip,
    lat: parseFloat(r.lat),
    lng: parseFloat(r.lng),
    bedCount: r.bed_count,
    serviceRadiusMiles: r.service_radius_miles ? parseFloat(r.service_radius_miles) : undefined,
    acceptsMedicare: r.accepts_medicare,
    acceptsMedicaid: r.accepts_medicaid,
    nonprofit: r.nonprofit,
    overallRating: r.overall_rating,
    qualityRating: r.quality_rating,
    phone: r.phone,
    website: r.website,
    parentOrganization: r.parent_organization,
    county: r.county,
    notes: r.notes,
    dataSource: r.data_source,
  }));
}

// Upsert named providers into DB on first run
async function seedNamedProviders(): Promise<void> {
  for (const p of NAMED_LOCAL_PROVIDERS) {
    await sql`
      INSERT INTO medical_providers (
        id, name, provider_type, address, city, state, zip,
        lat, lng, bed_count, service_radius_miles,
        accepts_medicare, accepts_medicaid, nonprofit,
        overall_rating, quality_rating, phone, website,
        parent_organization, county, notes, data_source, last_updated
      ) VALUES (
        ${p.id}, ${p.name}, ${p.providerType}, ${p.address}, ${p.city},
        ${p.state}, ${p.zip ?? null}, ${p.lat}, ${p.lng},
        ${p.bedCount ?? null}, ${p.serviceRadiusMiles ?? null},
        ${p.acceptsMedicare}, ${p.acceptsMedicaid}, ${p.nonprofit},
        ${p.overallRating ?? null}, ${p.qualityRating ?? null},
        ${p.phone ?? null}, ${p.website ?? null},
        ${p.parentOrganization ?? null}, ${p.county ?? null},
        ${p.notes ?? null}, ${p.dataSource}, NOW()
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }
}

export async function GET(request: Request) {
  const url = new URL(request.url);
  const state = url.searchParams.get('state') ?? undefined;

  // DB is optional: without DATABASE_URL (or if a query fails) use the named list directly.
  const namedFor = (st?: string) =>
    st
      ? NAMED_LOCAL_PROVIDERS.filter((p) => p.state.toUpperCase() === st.toUpperCase())
      : NAMED_LOCAL_PROVIDERS;
  const safeFromDB = async (st?: string): Promise<MedicalProvider[]> => {
    if (!hasDatabase()) return namedFor(st);
    try {
      return await fetchFromDB(st);
    } catch (e) {
      console.warn('[Layer 5 Medical] DB query skipped', e);
      return namedFor(st);
    }
  };

  try {
    // Seed named providers first when a DB is configured
    if (hasDatabase()) {
      await seedNamedProviders().catch((e) =>
        console.warn('[Layer 5 Medical] seed skipped', e)
      );
    }

    if (state) {
      // Try CMS for all three types in parallel
      const [hospitals, homeHealth, hospice, dbProviders] = await Promise.all([
        fetchCMSMedical('hospital', state),
        fetchCMSMedical('home_health', state),
        fetchCMSMedical('hospice', state),
        safeFromDB(state),
      ]);

      const cmsProviders = [...hospitals, ...homeHealth, ...hospice];

      // Merge CMS + DB, deduplicating by ID, always keeping named providers
      const merged = new Map<string, MedicalProvider>();
      [...dbProviders, ...cmsProviders].forEach((p) => merged.set(p.id, p));

      return Response.json({
        source: cmsProviders.length > 0 ? 'cms+db' : 'db',
        providers: Array.from(merged.values()),
        counts: {
          hospital: Array.from(merged.values()).filter((p) => p.providerType === 'hospital').length,
          home_health: Array.from(merged.values()).filter((p) => p.providerType === 'home_health')
            .length,
          hospice: Array.from(merged.values()).filter((p) => p.providerType === 'hospice').length,
        },
      });
    }

    // National view — serve from DB (named providers always included)
    const dbProviders = await safeFromDB();
    return Response.json({
      source: 'db',
      providers: dbProviders,
      counts: {
        hospital: dbProviders.filter((p) => p.providerType === 'hospital').length,
        home_health: dbProviders.filter((p) => p.providerType === 'home_health').length,
        hospice: dbProviders.filter((p) => p.providerType === 'hospice').length,
      },
    });
  } catch (err) {
    console.error('[Layer 5 Medical API]', err);
    return Response.json({
      source: 'named',
      providers: NAMED_LOCAL_PROVIDERS,
      counts: {
        hospital: NAMED_LOCAL_PROVIDERS.filter((p) => p.providerType === 'hospital').length,
        home_health: NAMED_LOCAL_PROVIDERS.filter((p) => p.providerType === 'home_health').length,
        hospice: NAMED_LOCAL_PROVIDERS.filter((p) => p.providerType === 'hospice').length,
      },
    });
  }
}
