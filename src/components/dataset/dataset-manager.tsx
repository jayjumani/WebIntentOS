'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { UploadCloud } from 'lucide-react';
import { fields, type Field, type Mapping } from '@/lib/imports/commerce-csv';
import { matchesConfirmedImport } from '@/lib/imports/verification';

type Row = Record<string, string | null>;
type Dataset = {
  id: string;
  name: string;
  createdAt: string;
  status: string;
  rowCount: number;
  metadata: { currency: string; mapping: Mapping };
  rows: Row[];
};
type Preview = {
  importId?: string;
  headers?: string[];
  mapping?: Mapping;
  rowCount?: number;
  rows?: Row[];
  errors?: string[];
  error?: { message: string };
};
type PendingConfirmation = { id: unknown; rowCount: number | undefined };
const verificationWarning =
  'The import was confirmed, but the saved dataset could not be verified. Refresh the page to check your data before trying again.';

function Table({ rows }: { rows: Row[] }) {
  if (!rows.length) return null;
  const keys = [
    'order_id',
    'order_date',
    'customer_name',
    'product_name',
    'region',
    'quantity',
    'unit_price',
  ];
  return (
    <div className="dataset-table-wrap">
      <table className="dataset-table">
        <thead>
          <tr>
            {keys.map((key) => (
              <th key={key}>{key.replaceAll('_', ' ')}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, i) => (
            <tr key={i}>
              {keys.map((key) => (
                <td key={key}>{row[key] ?? '—'}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function DatasetManager() {
  const [dataset, setDataset] = useState<Dataset | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [needsSignIn, setNeedsSignIn] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('Commerce data');
  const [currency, setCurrency] = useState('');
  const [mapping, setMapping] = useState<Mapping>({});
  const [preview, setPreview] = useState<Preview | null>(null);
  const [pendingConfirmation, setPendingConfirmation] = useState<PendingConfirmation | null>(null);
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [dragging, setDragging] = useState(false);
  function chooseFile(next: File | null) {
    setFile(next);
    setMapping({});
    setPreview(null);
    setMessage('');
  }
  const load = useCallback(async (expected?: PendingConfirmation) => {
    try {
      const response = await fetch('/api/dataset');
      const body = await response.json();
      if (!response.ok) {
        setLoadFailed(true);
        setNeedsSignIn(response.status === 401);
        setMessage(
          expected ? verificationWarning : (body.error?.message ?? 'Unable to load your dataset.'),
        );
        return;
      }
      setLoadFailed(false);
      setNeedsSignIn(false);
      setDataset(body.dataset);
      if (expected) {
        if (matchesConfirmedImport(body.dataset, expected.id, expected.rowCount)) {
          setPendingConfirmation(null);
          setPreview(null);
          setMessage('Import complete. Your data is ready.');
        } else setMessage(verificationWarning);
      }
    } catch {
      setLoadFailed(true);
      setMessage(expected ? verificationWarning : 'Unable to load your dataset.');
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);

  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !file.name.toLowerCase().endsWith('.csv')) {
      setMessage('Choose a .csv file.');
      return;
    }
    if (file.size > 1024 * 1024) {
      setMessage('The file exceeds the 1 MiB limit.');
      return;
    }
    setBusy(true);
    setProgress(0);
    setMessage('');
    setPreview(null);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/imports/preview');
    xhr.setRequestHeader('Content-Type', 'text/csv');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Dataset-Name', encodeURIComponent(name));
    xhr.setRequestHeader('X-Dataset-Currency', currency.toUpperCase());
    xhr.setRequestHeader('X-Column-Mapping', encodeURIComponent(JSON.stringify(mapping)));
    xhr.upload.onprogress = (e) => {
      if (e.lengthComputable) setProgress(Math.round((e.loaded / e.total) * 100));
    };
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText) as Preview;
        if (xhr.status === 200 || xhr.status === 422) {
          setPreview(body);
          setMapping(body.mapping ?? {});
        } else setMessage(body.error?.message ?? 'Unable to validate the file.');
      } catch {
        setMessage('Unable to validate the file.');
      }
      setBusy(false);
    };
    xhr.onerror = () => {
      setMessage('Upload interrupted. Please try again.');
      setBusy(false);
    };
    xhr.send(file);
  }

  async function confirm() {
    if (!preview?.importId) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/imports/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ importId: preview.importId }),
      });
      const body = await response.json();
      if (!response.ok) {
        setMessage(body.error?.message ?? 'Import could not be completed.');
        return;
      }
      const expected = { id: body.datasetId, rowCount: preview.rowCount };
      setPendingConfirmation(expected);
      await load(expected);
    } catch {
      setMessage('The connection was interrupted. Check your dataset or retry this confirmation.');
    } finally {
      setBusy(false);
    }
  }

  if (loading) return <p role="status">Loading your dataset…</p>;
  if (loadFailed)
    return (
      <div className="dataset-panel">
        <p className="dataset-message" role="alert">
          {message}
        </p>
        {needsSignIn ? (
          <Link className="auth-back" href="/sign-in">
            Sign in
          </Link>
        ) : (
          <button
            className="intent-submit"
            onClick={() => {
              setLoading(true);
              void load(pendingConfirmation ?? undefined);
            }}
          >
            Try again
          </button>
        )}
      </div>
    );
  return (
    <div className="dataset-panel">
      {message && (
        <p className="dataset-message" role="status">
          {message}
        </p>
      )}
      {dataset ? (
        <>
          <div className="dataset-title">
            <div>
              <span className="dataset-eyebrow">ACTIVE DATASET</span>
              <h2>{dataset.name}</h2>
              <p>
                Imported {new Date(dataset.createdAt).toLocaleDateString()} ·{' '}
                {dataset.rowCount.toLocaleString()} rows · {dataset.metadata.currency}
              </p>
            </div>
            <span className="dataset-badge">{dataset.status}</span>
          </div>
          <h3>Column mapping</h3>
          <p className="dataset-columns">
            {Object.entries(dataset.metadata.mapping)
              .map(([key, value]) => `${key.replaceAll('_', ' ')}: ${value}`)
              .join(' · ')}
          </p>
          <h3>Data preview</h3>
          <p>Showing up to 20 order items.</p>
          <Table rows={dataset.rows} />
          <Link className="auth-back" href="/#commerce-planner-title">
            Analyze this data
          </Link>
        </>
      ) : (
        <>
          <h2>Import order items</h2>
          <p>
            Upload one UTF-8 CSV, up to 1 MiB and 10,000 rows. Each row represents one order item.
            All prices must use one currency.
          </p>
          <form className="dataset-form" onSubmit={upload}>
            <label>
              Dataset name
              <input
                value={name}
                maxLength={120}
                required
                onChange={(e) => {
                  setName(e.target.value);
                  setPreview(null);
                }}
              />
            </label>
            <label>
              Currency code
              <input
                value={currency}
                maxLength={3}
                required
                pattern="[A-Za-z]{3}"
                placeholder="e.g. USD"
                onChange={(e) => {
                  setCurrency(e.target.value.toUpperCase());
                  setPreview(null);
                }}
              />
            </label>
            <label
              className={`dataset-dropzone${dragging ? ' is-dragging' : ''}`}
              onDragOver={(event) => {
                event.preventDefault();
                setDragging(true);
              }}
              onDragLeave={() => setDragging(false)}
              onDrop={(event) => {
                event.preventDefault();
                setDragging(false);
                chooseFile(event.dataTransfer.files[0] ?? null);
              }}
            >
              <UploadCloud size={29} aria-hidden="true" />
              <strong>{file ? file.name : 'Drag and drop your CSV here'}</strong>
              <span>or choose a file</span>
              <small>UTF-8 CSV · up to 1 MiB</small>
              <input
                type="file"
                aria-label="CSV file"
                accept=".csv,text/csv"
                required={!file}
                onChange={(e) => {
                  chooseFile(e.target.files?.[0] ?? null);
                }}
              />
            </label>
            {preview?.headers && (
              <fieldset>
                <legend>Column mappings</legend>
                <p>Review detected matches and select corrections if needed.</p>
                <div className="dataset-mappings">
                  {fields.map((field: Field) => (
                    <label key={field}>
                      {field.replaceAll('_', ' ')}
                      {['customer_id', 'product_id', 'currency'].includes(field)
                        ? ' (optional)'
                        : ''}
                      <select
                        value={mapping[field] ?? ''}
                        onChange={(e) => {
                          setMapping({ ...mapping, [field]: e.target.value });
                          setPreview({ ...preview, importId: undefined });
                        }}
                      >
                        <option value="">Not mapped</option>
                        {preview.headers!.map((header) => (
                          <option key={header} value={header}>
                            {header}
                          </option>
                        ))}
                      </select>
                    </label>
                  ))}
                </div>
              </fieldset>
            )}
            <button className="intent-submit" type="submit" disabled={busy}>
              {busy ? 'Working…' : preview ? 'Validate again' : 'Upload and preview'}
            </button>
          </form>
          {busy && (
            <p role="status">
              {preview?.importId
                ? 'Confirming your import…'
                : `Uploading and validating… ${progress}%`}
            </p>
          )}
          {preview?.errors?.length ? (
            <div role="alert">
              <h3>Check your file</h3>
              <ul>
                {preview.errors.map((error, i) => (
                  <li key={i}>{error}</li>
                ))}
              </ul>
            </div>
          ) : null}
          {preview?.importId && (
            <>
              <h3>Review before import</h3>
              <p>
                {preview.rowCount?.toLocaleString()} rows · {currency} · Showing up to 20 rows.
                Unmapped columns are not imported.
              </p>
              <Table rows={preview.rows ?? []} />
              <button className="intent-submit dataset-confirm" onClick={confirm} disabled={busy}>
                Confirm import
              </button>
            </>
          )}
        </>
      )}
    </div>
  );
}
