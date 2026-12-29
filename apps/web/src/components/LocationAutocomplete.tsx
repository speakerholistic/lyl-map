'use client';

/**
 * LocationAutocomplete
 * A search box with suggestions. Suggestions come from this site's own data
 * (state and province names, plus the cities and homes passed in by the page),
 * so no outside service or key is involved.
 */

import { useState, useRef, useEffect, useMemo } from 'react';
import { Search, MapPin, X } from 'lucide-react';
import { PROVINCE_NAMES, STATE_NAMES } from '@/data/stateBounds';

export interface LocationOption {
  /** Main line, for example a city or a home's name */
  label: string;
  /** Smaller second line, for example "Georgia · 12 homes" */
  detail?: string;
  /** Two-letter state or province code to select when this option is picked */
  state?: string;
  /** What to put in the search box when picked (defaults to the label) */
  value?: string;
}

const STATE_OPTIONS: LocationOption[] = Object.entries(STATE_NAMES).map(([code, name]) => ({
  label: name,
  detail: 'State',
  state: code,
  value: '',
}));
const PROVINCE_OPTIONS: LocationOption[] = Object.entries(PROVINCE_NAMES).map(([code, name]) => ({
  label: name,
  detail: 'Province or territory',
  state: code,
  value: '',
}));

/** Finds a US state in free text such as "Portland, Oregon" or "Atlanta GA". */
export function extractState(text: string): string | null {
  if (!text) return null;
  const lower = text.toLowerCase();
  const names = Object.entries(STATE_NAMES).sort((a, b) => b[1].length - a[1].length);
  for (const [code, name] of names) if (lower.includes(name.toLowerCase())) return code;
  for (const part of text.split(/[\s,]+/)) {
    if (/^[A-Z]{2}$/.test(part) && STATE_NAMES[part]) return part;
  }
  return null;
}

interface LocationAutocompleteProps {
  value: string;
  onChange: (value: string) => void;
  onSelect?: (value: string) => void;
  /** Fired with the two-letter code when a state or province is picked */
  onStateDetected?: (state: string) => void;
  /** Extra suggestions from the page, for example cities in the chosen state */
  options?: LocationOption[];
  /** Which place names to suggest: US states (default) or Canadian provinces */
  region?: 'us' | 'canada';
  placeholder?: string;
  className?: string;
  showIcon?: boolean;
  /** aria-label for the input */
  label?: string;
}

const MAX_SUGGESTIONS = 7;

export default function LocationAutocomplete({
  value,
  onChange,
  onSelect,
  onStateDetected,
  options,
  region = 'us',
  placeholder = 'Start typing a city or state...',
  className = '',
  showIcon = true,
  label = 'Location search',
}: LocationAutocompleteProps) {
  const [open, setOpen] = useState(false);
  const [activeIdx, setActiveIdx] = useState(-1);
  const containerRef = useRef<HTMLDivElement>(null);

  // Close on outside click
  useEffect(() => {
    const handler = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', handler);
    return () => document.removeEventListener('mousedown', handler);
  }, []);

  const suggestions = useMemo(() => {
    const q = value.trim().toLowerCase();
    if (q.length < 2) return [];
    const places = region === 'canada' ? PROVINCE_OPTIONS : STATE_OPTIONS;
    const starts: LocationOption[] = [];
    const contains: LocationOption[] = [];
    for (const option of [...places, ...(options ?? [])]) {
      const text = option.label.toLowerCase();
      if (text.startsWith(q)) starts.push(option);
      else if (text.includes(q)) contains.push(option);
      if (starts.length >= MAX_SUGGESTIONS) break;
    }
    return [...starts, ...contains].slice(0, MAX_SUGGESTIONS);
  }, [value, options, region]);

  const handleSelect = (option: LocationOption) => {
    const text = option.value ?? option.label;
    onChange(text);
    if (option.state && onStateDetected) onStateDetected(option.state);
    if (text) onSelect?.(text);
    setOpen(false);
    setActiveIdx(-1);
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (!open || suggestions.length === 0) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIdx((i) => Math.min(i + 1, suggestions.length - 1));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIdx((i) => Math.max(i - 1, 0));
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      handleSelect(suggestions[activeIdx]);
    } else if (e.key === 'Escape') {
      setOpen(false);
    }
  };

  return (
    <div ref={containerRef} className="relative w-full">
      <div className="relative">
        {showIcon && (
          <span className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none">
            <Search size={15} />
          </span>
        )}
        <input
          type="text"
          value={value}
          onChange={(e) => {
            onChange(e.target.value);
            setOpen(true);
            setActiveIdx(-1);
          }}
          onKeyDown={handleKeyDown}
          onFocus={() => setOpen(true)}
          placeholder={placeholder}
          aria-label={label}
          role="combobox"
          aria-autocomplete="list"
          aria-expanded={open && suggestions.length > 0}
          aria-controls="location-suggestions"
          aria-haspopup="listbox"
          autoComplete="off"
          spellCheck={false}
          className={`${className} ${showIcon ? 'pl-9' : ''} ${value ? 'pr-9' : ''}`}
        />
        {value && (
          <button
            type="button"
            onClick={() => {
              onChange('');
              setOpen(false);
            }}
            aria-label="Clear search"
            className="absolute right-2 top-1/2 -translate-y-1/2 p-1.5 text-gray-500 hover:text-gray-700 transition-colors"
          >
            <X size={15} />
          </button>
        )}
      </div>

      {open && suggestions.length > 0 && (
        <div
          id="location-suggestions"
          role="listbox"
          aria-label="Suggestions"
          className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border border-gray-200 rounded-xl shadow-lg overflow-hidden"
        >
          {suggestions.map((s, i) => (
            <button
              key={`${s.label}|${s.detail ?? ''}|${s.state ?? ''}`}
              type="button"
              role="option"
              aria-selected={i === activeIdx}
              onMouseDown={(e) => {
                e.preventDefault(); // keep focus so the click registers
                handleSelect(s);
              }}
              className={`w-full flex items-center gap-3 px-3 py-3 text-left transition-colors ${
                i === activeIdx ? 'bg-blue-50' : 'hover:bg-gray-50'
              } ${i > 0 ? 'border-t border-gray-100' : ''}`}
            >
              <MapPin size={15} className="text-gray-500 flex-shrink-0" />
              <div className="min-w-0">
                <p className="text-sm font-medium text-gray-900 truncate">{s.label}</p>
                {s.detail && <p className="text-xs text-gray-600 truncate">{s.detail}</p>}
              </div>
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
