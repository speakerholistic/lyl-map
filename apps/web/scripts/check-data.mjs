/**
 * Safety check run before the site is published: makes sure every layer's
 * saved data is present and looks complete. If anything is missing or far
 * smaller than expected, the publish stops and the previous site stays online.
 */
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'public', 'data');
const read = async (rel) => JSON.parse(await readFile(path.join(root, rel), 'utf8'));

/** layer folder, the least number of records we expect, and one file to open */
const LAYERS = [
  { folder: 'cms', label: 'Skilled nursing', min: 12000, sample: 'GA.json', list: 'rows', sampleMin: 200 },
  { folder: 'carehomes', label: 'California care homes', min: 8000, sample: 'CA.json', list: 'facilities', sampleMin: 8000 },
  { folder: 'carehomes-2021', label: 'Care home locations (2021 list)', min: 30000, sample: 'TX.json', list: 'facilities', sampleMin: 1500 },
  { folder: 'hospice', label: 'Hospice', min: 3000, sample: 'CA.json', list: 'facilities', sampleMin: 500 },
];

const problems = [];
for (const layer of LAYERS) {
  try {
    const meta = await read(`${layer.folder}/meta.json`);
    const total = Number(meta.total ?? 0);
    const sample = await read(`${layer.folder}/${layer.sample}`);
    const count = Array.isArray(sample[layer.list]) ? sample[layer.list].length : 0;
    console.log(`${layer.label}: ${total.toLocaleString()} records, ${layer.sample} has ${count.toLocaleString()}`);
    if (total < layer.min) problems.push(`${layer.label}: only ${total} records (expected at least ${layer.min})`);
    if (count < layer.sampleMin)
      problems.push(`${layer.label}: ${layer.sample} has only ${count} records (expected at least ${layer.sampleMin})`);
  } catch (err) {
    problems.push(`${layer.label}: could not read saved data (${err.message})`);
  }
}

if (problems.length) {
  console.error('\nThe saved data failed its check, so the site will not be published:');
  for (const p of problems) console.error(`  - ${p}`);
  process.exit(1);
}
console.log('Saved data looks complete.');
