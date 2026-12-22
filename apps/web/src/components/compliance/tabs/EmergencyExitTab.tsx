'use client';

import { countCritical } from '@/lib/clientData';
import { zipToState } from '@/lib/zipState';
import { STATE_NAMES } from '@/data/stateBounds';
import { useState } from 'react';
import { AlertTriangle, ArrowRight, Shield, Loader2 } from 'lucide-react';
import LocationAutocomplete, { extractState } from '@/components/LocationAutocomplete';
import { SHOP_URL } from '@/lib/kajabi';

const careOptions = [
  { value: 'Assisted Living', label: 'Assisted Living — help with daily tasks' },
  { value: 'Memory Care', label: "Memory Care — for dementia or Alzheimer's" },
  {
    value: 'Advanced Mobility Support',
    label: 'Advanced Mobility Support — wheelchair or bed care',
  },
];

export default function EmergencyExitTab() {
  const [location, setLocation] = useState('');
  const [careLevel, setCareLevel] = useState('');
  const [searched, setSearched] = useState(false);
  const [loading, setLoading] = useState(false);
  const [violationCount, setViolationCount] = useState(0);
  const [pickedState, setPickedState] = useState('');

  const handleSearch = async () => {
    if (!location.trim()) return;
    setLoading(true);
    try {
      // Zip code → state, then count from our saved monthly file (no server call)
      const zip = location.replace(/\D/g, '').slice(0, 5);
      const state = pickedState || (zip.length === 5 ? zipToState(zip) : null) || extractState(location);
      setViolationCount(state ? await countCritical(state) : 0);
    } catch {
      setViolationCount(0);
    } finally {
      setLoading(false);
      setSearched(true);
    }
  };

  return (
    <div className="flex flex-col gap-5">
      <div className="bg-red-600 rounded-xl p-4">
        <div className="flex items-start gap-2">
          <AlertTriangle size={16} className="text-white mt-0.5 flex-shrink-0" />
          <div>
            <p className="text-xs font-bold text-white uppercase tracking-wide mb-1">
              Urgent: Don't Rush This Decision
            </p>
            <p className="text-xs text-red-100 leading-relaxed">
              Is a hospital staff member pressuring you to choose a care home right now? Stop. You
              have the right to take time. Rushed choices often lead to bad placements.
            </p>
          </div>
        </div>
      </div>

      <div>
        <h3 className="text-base font-semibold text-gray-900">Find a Safe Placement Fast</h3>
        <p className="text-sm text-gray-500 mt-1">
          Enter the city where your loved one is right now. We'll check which care homes nearby have
          safety problems.
        </p>
      </div>

      <div className="flex flex-col gap-3">
        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1.5">
            State or ZIP code where you are right now
          </label>
          <LocationAutocomplete
            value={location}
            onChange={setLocation}
            onSelect={setLocation}
            onStateDetected={(st) => {
              setPickedState(st);
              setLocation(STATE_NAMES[st] ?? st);
            }}
            placeholder="Type your state or ZIP code"
            label="City or location search"
            className="w-full pr-3 py-3 text-base md:text-sm text-gray-900 bg-white border border-gray-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          />
        </div>

        <div>
          <label className="block text-xs font-medium text-gray-500 mb-1.5">
            What kind of care is needed?
          </label>
          <select
            value={careLevel}
            onChange={(e) => setCareLevel(e.target.value)}
            className="w-full px-3 py-3 md:py-2.5 text-base md:text-sm text-gray-900 bg-white border border-gray-200 rounded-lg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600"
          >
            <option value="">Choose the type of care needed...</option>
            {careOptions.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>

        <button
          onClick={handleSearch}
          disabled={!location.trim() || loading}
          className="w-full bg-red-600 text-white text-sm font-semibold py-3 rounded-lg hover:bg-red-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-red-600 focus-visible:ring-offset-2 flex items-center justify-center gap-2"
        >
          {loading ? (
            <>
              <Loader2 size={14} className="animate-spin" />
              Checking safety records...
            </>
          ) : (
            'Check Safety Records in This Area'
          )}
        </button>
      </div>

      {searched && (
        <div className="bg-red-50 border border-red-200 rounded-xl p-4">
          <p className="text-xs font-semibold text-red-700 mb-2">⚠ Safety Alert — {location}</p>
          <p className="text-sm text-gray-700 leading-relaxed mb-4">
            {violationCount > 0 ? (
              <>
                In this state, <strong>{violationCount} skilled nursing homes</strong> currently
                carry a serious-violations flag in federal records (a one-star rating or repeated
                penalties). Check any home on the map above before you agree to a placement.
              </>
            ) : (
              <>
                Check any home you are offered on the map above before you agree to a placement.
                Look for penalties, low star ratings and recent inspection findings.
              </>
            )}
          </p>
          <a
            href={SHOP_URL}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 bg-red-600 text-white text-xs font-semibold px-4 py-2.5 rounded-lg hover:bg-red-700 transition-colors"
          >
            Get Emergency Placement Support Now — Instant Download
            <ArrowRight size={12} />
          </a>
        </div>
      )}

      <div className="flex items-center gap-2 bg-gray-50 border border-gray-200 rounded-lg px-3 py-2">
        <Shield size={13} className="text-gray-500" />
        <span className="text-xs text-gray-500">
          Includes post-discharge and transition support tools
        </span>
      </div>
    </div>
  );
}
