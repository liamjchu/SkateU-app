import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { createInterface } from 'node:readline';

const DEFAULT_CSV_PATH = 'osm_skateparks.csv';
const DEFAULT_BATCH_SIZE = 100;
const REQUIRED_COLUMNS = ['external_id', 'name', 'latitude', 'longitude'];
const NAME_MAX = 100;
const DESCRIPTION =
  'Skatepark listed on OpenStreetMap. Add a photo or tip to help other skaters.';

const args = parseArgs(process.argv.slice(2));
const csvPath = args.csv ?? DEFAULT_CSV_PATH;
const batchSize = Number(args.batchSize ?? DEFAULT_BATCH_SIZE);
const dryRun = args.dryRun === true;
const supabaseUrl = process.env.SUPABASE_URL;
const supabaseKey =
  process.env.SUPABASE_SERVICE_ROLE_KEY ?? process.env.SUPABASE_ANON_KEY;

if (!supabaseUrl || !supabaseKey) {
  throw new Error(
    'Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY before running this script.'
  );
}

if (!Number.isInteger(batchSize) || batchSize < 1 || batchSize > 1000) {
  throw new Error('--batch-size must be an integer between 1 and 1000.');
}

await assertReadable(csvPath);

let upsertedCount = 0;
let skippedCount = 0;
let failedCount = 0;
let invalidCount = 0;
let batch = [];
const samples = [];

for await (const row of readCsv(csvPath)) {
  const park = mapRowToSkatepark(row);
  if (!park) {
    invalidCount += 1;
    continue;
  }

  batch.push(park);
  if (batch.length >= batchSize) {
    const result = await upsertBatch(batch);
    upsertedCount += result.inserted;
    skippedCount += result.skipped;
    failedCount += result.failed;
    maybeSample(samples, batch);
    console.log(
      `${dryRun ? 'Would process' : 'Processed'} ${(
        upsertedCount +
        skippedCount +
        failedCount
      ).toLocaleString()} rows ` +
        `(inserted ${upsertedCount.toLocaleString()}, skipped ${skippedCount.toLocaleString()}, failed ${failedCount.toLocaleString()})…`
    );
    batch = [];
  }
}

if (batch.length > 0) {
  const result = await upsertBatch(batch);
  upsertedCount += result.inserted;
  skippedCount += result.skipped;
  failedCount += result.failed;
  maybeSample(samples, batch);
}

console.log(
  `Done. Inserted ${upsertedCount.toLocaleString()}. ` +
    `Skipped ${skippedCount.toLocaleString()} existing. ` +
    `Failed ${failedCount.toLocaleString()} (no nearby school). ` +
    `Invalid CSV rows ${invalidCount.toLocaleString()}.`
);

if (samples.length > 0) {
  console.log('Sample rows:');
  for (const sample of samples) {
    console.log(
      `  ${sample.external_id}  ${sample.name}  (${sample.latitude}, ${sample.longitude})`
    );
  }
}

console.log('Data © OpenStreetMap contributors (ODbL).');

function parseArgs(values) {
  const parsed = { dryRun: false };

  for (let index = 0; index < values.length; index += 1) {
    const value = values[index];

    if (value === '--csv') {
      parsed.csv = values[index + 1];
      index += 1;
    } else if (value === '--batch-size') {
      parsed.batchSize = values[index + 1];
      index += 1;
    } else if (value === '--dry-run') {
      parsed.dryRun = true;
    }
  }

  return parsed;
}

async function assertReadable(path) {
  try {
    await stat(path);
  } catch {
    throw new Error(`CSV file not found: ${path}`);
  }
}

async function* readCsv(path) {
  const lines = createInterface({
    input: createReadStream(path, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  let headers = null;

  for await (const line of lines) {
    if (!line.trim()) {
      continue;
    }

    if (!headers) {
      headers = parseCsvLine(line).map((header) => header.trim().toLowerCase());
      validateHeaders(headers);
      continue;
    }

    const values = parseCsvLine(line);
    const row = {};
    headers.forEach((header, index) => {
      row[header] = values[index]?.trim() ?? '';
    });
    yield row;
  }
}

function validateHeaders(headers) {
  const missing = REQUIRED_COLUMNS.filter((column) => !headers.includes(column));
  if (missing.length > 0) {
    throw new Error(`CSV is missing required columns: ${missing.join(', ')}.`);
  }
}

function parseCsvLine(line) {
  const values = [];
  let current = '';
  let isQuoted = false;

  for (let index = 0; index < line.length; index += 1) {
    const char = line[index];
    const nextChar = line[index + 1];

    if (char === '"' && isQuoted && nextChar === '"') {
      current += '"';
      index += 1;
    } else if (char === '"') {
      isQuoted = !isQuoted;
    } else if (char === ',' && !isQuoted) {
      values.push(current);
      current = '';
    } else {
      current += char;
    }
  }

  values.push(current);
  return values;
}

function mapRowToSkatepark(row) {
  const externalId = row.external_id?.trim();
  const nameRaw = row.name?.trim() || 'Unnamed skatepark';
  const name = nameRaw.slice(0, NAME_MAX);
  const latitude = Number(row.latitude);
  const longitude = Number(row.longitude);

  if (
    !externalId ||
    !name ||
    !Number.isFinite(latitude) ||
    !Number.isFinite(longitude) ||
    latitude < -90 ||
    latitude > 90 ||
    longitude < -180 ||
    longitude > 180
  ) {
    return null;
  }

  return {
    external_id: externalId,
    name,
    latitude,
    longitude,
    description: DESCRIPTION,
  };
}

function maybeSample(samples, rows) {
  if (samples.length >= 5) {
    return;
  }
  for (const row of rows) {
    if (samples.length >= 5) {
      break;
    }
    samples.push(row);
  }
}

async function upsertBatch(rows) {
  if (dryRun) {
    return { inserted: rows.length, skipped: 0, failed: 0 };
  }

  const response = await fetch(
    `${supabaseUrl}/rest/v1/rpc/import_osm_skateparks`,
    {
      method: 'POST',
      headers: {
        apikey: supabaseKey,
        Authorization: `Bearer ${supabaseKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ p_rows: rows }),
    }
  );

  const text = await response.text();
  if (!response.ok) {
    throw new Error(`Failed to import batch: ${response.status} ${text}`);
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    throw new Error(`Import RPC returned non-JSON: ${text}`);
  }

  if (!parsed?.ok) {
    throw new Error(`Import RPC failed: ${text}`);
  }

  return {
    inserted: Number(parsed.inserted) || 0,
    skipped: Number(parsed.skipped) || 0,
    failed: Number(parsed.failed) || 0,
  };
}
