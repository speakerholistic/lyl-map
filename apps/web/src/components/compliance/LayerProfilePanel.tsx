'use client';

import { X, ExternalLink, Star } from 'lucide-react';
import type { Property, MeasureScore } from '@/data/mockProperties';

interface Props {
  property: Property;
  onClose: () => void;
}

const PILL = {
  clean: 'bg-green-50 border-green-200 text-green-700',
  warning: 'bg-yellow-50 border-yellow-200 text-yellow-700',
  critical: 'bg-red-50 border-red-200 text-red-700',
};
const DOT = { clean: 'bg-green-500', warning: 'bg-yellow-500', critical: 'bg-red-500' };

function Row({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex items-start justify-between gap-4 py-2 border-b border-gray-100 last:border-0">
      <dt className="text-sm text-gray-600">{label}</dt>
      <dd className="text-sm font-semibold text-gray-900 text-right">{value}</dd>
    </div>
  );
}

function Measures({ title, items, empty }: { title: string; items: MeasureScore[]; empty: string }) {
  const period = items.find((m) => m.period)?.period;
  return (
    <section className="px-5 py-4 border-b border-gray-100">
      <h3 className="text-sm font-semibold text-gray-900 mb-1">{title}</h3>
      {period && <p className="text-xs text-gray-500 mb-2">Measured {period}</p>}
      {items.length === 0 ? (
        <p className="text-xs text-gray-500">{empty}</p>
      ) : (
        <dl>
          {items.map((m) => (
            <Row key={m.name} label={m.name} value={`${m.score}${m.unit ?? ''}`} />
          ))}
        </dl>
      )}
    </section>
  );
}

/** Profile panel for the Care Homes and Hospice layers. */
export default function LayerProfilePanel({ property, onClose }: Props) {
  const d = property.detail ?? {};
  const isHospice = property.layer === 'hospice';
  // Location only: Canada, and care homes that come from the 2021 national list
  const isCanada = property.layer === 'canada' || !!d.unrated;
  const isListedCareHome = property.layer === 'carehomes' && !!d.unrated;
  const from2021 = d.listYear === '2021';
  const statusLabel = isCanada
    ? 'Location only, not rated'
    : isHospice
    ? d.stars
      ? `Family rating: ${d.stars} of 5 stars`
      : 'Family rating not yet available'
    : `License status: ${d.licenseStatus ?? 'Unknown'}`;

  return (
    <div
      className="absolute top-0 right-0 h-full w-full md:w-[380px] bg-white border-l border-gray-200 flex flex-col z-30 overflow-hidden"
      role="dialog"
      tabIndex={-1}
      data-profile-panel
      aria-label={`Profile for ${property.name}`}
    >
      <div className="flex items-start justify-between p-5 border-b border-gray-200">
        <div className="flex-1 min-w-0 pr-3">
          <p className="text-xs font-semibold uppercase tracking-wide text-blue-700 mb-1">
            {d.facilityType ?? (isHospice ? 'Hospice' : 'Care Home')}
          </p>
          <h2 className="text-lg font-semibold text-gray-900 leading-tight">{property.name}</h2>
          <p className="text-sm text-gray-600 mt-0.5">
            {[property.address, property.city, property.state, d.postal].filter(Boolean).join(', ')}
          </p>
          {d.phone && <p className="text-sm text-gray-600 mt-0.5">{d.phone}</p>}
          <span
            className={`mt-2 inline-flex items-center gap-1.5 border rounded-full px-3 py-1 text-xs ${
              isCanada ? 'bg-blue-50 border-blue-200 text-blue-700' : PILL[property.status]
            }`}
          >
            {isHospice ? (
              <Star size={11} aria-hidden="true" />
            ) : (
              <span
                className={`w-1.5 h-1.5 rounded-full ${isCanada ? 'bg-blue-500' : DOT[property.status]}`}
              />
            )}
            {statusLabel}
          </span>
        </div>
        <button
          onClick={onClose}
          className="flex-shrink-0 p-1.5 rounded-lg hover:bg-gray-100 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          aria-label="Close profile"
        >
          <X size={16} className="text-gray-500" />
        </button>
      </div>

      <div className="flex-1 overflow-y-auto" tabIndex={0} role="region" aria-label="Details for this home">
        {isCanada && (
          <section className="px-5 py-4 border-b border-gray-100">
            <h3 className="text-sm font-semibold text-gray-900 mb-2">About this listing</h3>
            <dl>
              {d.facilityType && <Row label="Type" value={d.facilityType} />}
              {d.provider && <Row label={isListedCareHome ? 'Licensee' : 'Listed by'} value={d.provider} />}
              {d.capacity ? <Row label={isListedCareHome ? 'Licensed capacity' : 'Beds'} value={d.capacity} /> : null}
              {d.licenseNumber && <Row label={from2021 ? 'License number (2021)' : 'License number'} value={d.licenseNumber} />}
              {isListedCareHome && d.county && <Row label="County" value={d.county} />}
              {d.licenseStatus && <Row label="Licence status" value={d.licenseStatus} />}
            </dl>
            {isListedCareHome && (
              <p className="text-sm text-gray-700 mt-3 leading-relaxed">
                {from2021
                  ? 'This pin shows where the home was listed in 2021. It is not a rating, and it does not show inspections or citations. The home may have closed or changed names or owners since then. Before you rely on it, ask the state licensing agency to confirm the current license and for the most recent inspection report.'
                  : 'This pin shows a home on the state\'s own list of licensed homes. It is not a rating, and it does not show inspections or citations. Ask the home or the state licensing agency for the most recent inspection report.'}
              </p>
            )}
            {!isListedCareHome && (
            <p className="text-sm text-gray-700 mt-3 leading-relaxed">
              This pin shows where the home is. It is not a rating. Canada does not publish one
              national inspection record, so each province reports on its own homes.{' '}
              {(d.links ?? []).length > 0
                ? 'Use the button below to look this home up in the official provincial reports.'
                : 'This province or territory does not post inspection reports in one public place. Ask the home for its most recent inspection report.'}
            </p>
            )}
          </section>
        )}

        {!isHospice && !isCanada && (
          <>
            <section className="px-5 py-4 border-b border-gray-100">
              <h3 className="text-sm font-semibold text-gray-900 mb-2">License</h3>
              <dl>
                <Row label="License status" value={d.licenseStatus ?? 'Unknown'} />
                <Row label="Licensed bed capacity" value={d.capacity ?? 'Not reported'} />
                {d.licensedSince && <Row label="First licensed" value={d.licensedSince} />}
                {property.operator && <Row label="Licensee" value={property.operator} />}
                {d.county && <Row label="County" value={d.county} />}
              </dl>
            </section>
            <section className="px-5 py-4 border-b border-gray-100">
              <h3 className="text-sm font-semibold text-gray-900 mb-2">State Inspection Record</h3>
              <dl>
                <Row label="Total inspection visits" value={d.visits?.total ?? 0} />
                <Row label="Routine inspections" value={d.visits?.inspection ?? 0} />
                <Row label="Complaint visits" value={d.visits?.complaint ?? 0} />
                <Row label="Substantiated complaint allegations" value={d.substantiated ?? 0} />
                <Row label="Type A citations (most serious)" value={d.citationsA ?? 0} />
                <Row label="Type B citations" value={d.citationsB ?? 0} />
                {d.lastVisit && <Row label="Last visit" value={d.lastVisit} />}
              </dl>
              <p className="text-xs text-gray-500 mt-2 leading-relaxed">
                Counts cover the period the state publishes on its transparency website. Read the
                official write-ups for dates and details.
              </p>
            </section>
          </>
        )}

        {isHospice && (
          <>
            <Measures
              title="Clinical Quality"
              items={d.quality ?? []}
              empty="This hospice has no published clinical quality scores yet."
            />
            <Measures
              title="Family Caregiver Survey"
              items={d.survey ?? []}
              empty="This hospice has no published family survey scores yet."
            />
            <section className="px-5 py-4 border-b border-gray-100">
              <h3 className="text-sm font-semibold text-gray-900 mb-2">About</h3>
              <dl>
                {property.operator && <Row label="Ownership" value={property.operator} />}
                {d.certified && <Row label="Medicare certified" value={d.certified} />}
                {d.county && <Row label="County" value={d.county} />}
              </dl>
            </section>
          </>
        )}

        {(d.links ?? []).length > 0 && (
          <section className="px-5 py-4 border-b border-gray-100 flex flex-col gap-2">
            {(d.links ?? []).map((l) => (
              <a
                key={l.url}
                href={l.url}
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 bg-[#2563EB] hover:bg-blue-700 text-white text-sm font-semibold px-4 py-3.5 rounded-xl transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2"
              >
                {l.label}
                <ExternalLink size={12} aria-hidden="true" />
                <span className="sr-only">(opens in a new tab)</span>
              </a>
            ))}
          </section>
        )}

        <p className="px-5 py-4 text-xs text-gray-500 leading-relaxed">
          {isCanada
            ? d.sourceNote ?? 'Source: Statistics Canada, Open Database of Healthcare Facilities, under the Open Government Licence - Canada. This list was released in August 2020, so newer homes may be missing and some listed homes may have closed or changed names.'
            : isHospice
            ? 'Source: Centers for Medicare & Medicaid Services Hospice Provider Data and the CAHPS Hospice Survey. The star color reflects family survey ratings only. It is not a record of violations.'
            : 'Source: California Department of Social Services, Community Care Licensing Division.'}{' '}
          {!isCanada && 'Our copy of this data is refreshed once a month.'}
        </p>
      </div>
    </div>
  );
}
