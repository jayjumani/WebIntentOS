'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import type { Cell, Column } from '@/lib/imports/generic-csv';
import { setActiveDataset, useActiveDataset } from '@/lib/datasets/active';

type Dataset = {
  id: string;
  name: string;
  createdAt: string;
  columns: Column[];
  rowCount: number;
  duplicateRows: number;
  rows: Cell[][];
};
type Preview = Omit<Dataset, 'id' | 'name' | 'createdAt'> & { importId: string };

function DataTable({ columns, rows }: { columns: Column[]; rows: Cell[][] }) {
  return (
    <div className="dataset-table-wrap">
      <table className="dataset-table">
        <thead>
          <tr>
            {columns.map((column, index) => (
              <th key={index}>
                {column.name}
                <br />
                <small>
                  {column.type} · {column.missing} missing
                </small>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, index) => (
            <tr key={index}>
              {row.map((cell, cellIndex) => (
                <td key={cellIndex}>{cell === null ? <em>NULL</em> : cell}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function GenericDatasetManager({
  compact = false,
  onUploadVisibilityChange,
}: {
  compact?: boolean;
  onUploadVisibilityChange?: (visible: boolean) => void;
}) {
  const [datasets, setDatasets] = useState<Dataset[]>([]);
  const selected = useActiveDataset() ?? 'commerce';
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [preview, setPreview] = useState<Preview | null>(null);
  const [message, setMessage] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [showUpload, setShowUpload] = useState(false);
  const [dragging, setDragging] = useState(false);
  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/generic-datasets');
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? 'Unable to load datasets.');
      const data = body.datasets as Dataset[];
      setLoadFailed(false);
      setDatasets(data);
      return data;
    } catch (error) {
      setLoadFailed(true);
      setMessage(error instanceof Error ? error.message : 'Unable to load datasets.');
      return null;
    } finally {
      setLoading(false);
    }
  }, []);
  useEffect(() => {
    void Promise.resolve().then(() => load());
  }, [load]);
  function choose(next: File | null) {
    setFile(next);
    setPreview(null);
    setMessage('');
    if (next) setName(next.name.slice(0, 120));
  }
  function upload(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!file || !file.name.toLowerCase().endsWith('.csv')) {
      setMessage('Choose a .csv file.');
      return;
    }
    if (!file.size || file.size > 1024 * 1024) {
      setMessage('Choose a non-empty CSV up to 1 MiB.');
      return;
    }
    setBusy(true);
    setProgress(0);
    setMessage('');
    setPreview(null);
    const xhr = new XMLHttpRequest();
    xhr.open('POST', '/api/generic-datasets/preview');
    xhr.timeout = 30000;
    xhr.setRequestHeader('Content-Type', 'text/csv');
    xhr.setRequestHeader('X-File-Name', encodeURIComponent(file.name));
    xhr.setRequestHeader('X-Dataset-Name', encodeURIComponent(name));
    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable) setProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      try {
        const body = JSON.parse(xhr.responseText);
        if (xhr.status === 200) setPreview(body);
        else setMessage(body.error?.message ?? 'Unable to validate the file.');
      } catch {
        setMessage('Unable to validate the file.');
      }
      setBusy(false);
    };
    xhr.onerror = xhr.ontimeout = () => {
      setMessage('Upload interrupted. Please try again.');
      setBusy(false);
    };
    xhr.send(file);
  }
  async function confirm() {
    if (!preview) return;
    setBusy(true);
    setMessage('');
    try {
      const response = await fetch('/api/generic-datasets/confirm', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ importId: preview.importId }),
        signal: AbortSignal.timeout(35000),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error?.message ?? 'Import could not be completed.');
      const data = await load();
      if (!data?.some((d) => d.id === body.datasetId)) {
        setMessage('Import was confirmed but could not be verified. Refresh before retrying.');
        return;
      }
      setActiveDataset(body.datasetId);
      setPreview(null);
      setFile(null);
      setShowUpload(false);
      onUploadVisibilityChange?.(false);
      setMessage('Import complete. Your dataset is saved.');
    } catch (error) {
      setMessage(
        error instanceof Error && error.name !== 'TimeoutError'
          ? error.message
          : 'The outcome is uncertain. Retry confirmation or refresh to check.',
      );
    } finally {
      setBusy(false);
    }
  }
  const active = datasets.find((d) => d.id === selected);
  if (loading) return <p role="status">Loading datasets…</p>;
  if (loadFailed)
    return (
      <div className={compact ? undefined : 'dataset-panel'}>
        <p role="alert">{message}</p>
        <button
          type="button"
          onClick={() => {
            setLoading(true);
            void load();
          }}
        >
          Retry loading datasets
        </button>
        {selected !== 'commerce' && (
          <button type="button" onClick={() => setActiveDataset('commerce')}>
            Use commerce dataset
          </button>
        )}
      </div>
    );
  if (compact)
    return (
      <div>
        <h3>Saved datasets</h3>
        {message ? <p role="alert">{message}</p> : null}
        <>
          <label>
            Active dataset{' '}
            <select
              aria-label="Active dataset"
              value={selected}
              onChange={(event) => {
                setActiveDataset(event.target.value);
              }}
            >
              <option value="commerce">Commerce dataset</option>
              {selected !== 'commerce' && !active && (
                <option value={selected}>Selected dataset unavailable</option>
              )}
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          {active && (
            <p>
              {active.rowCount.toLocaleString()} rows · {active.columns.length} columns ·{' '}
              {new Date(active.createdAt).toLocaleDateString()}
            </p>
          )}
          {!datasets.length && <p>No general-purpose datasets yet.</p>}
        </>
      </div>
    );
  return (
    <section className="dataset-panel" aria-labelledby="generic-data-title">
      <h2 id="generic-data-title">Your datasets</h2>
      <p>
        Upload a UTF-8 CSV with any unique column names. Up to 1 MiB, 10,000 rows and 100 columns.
      </p>
      {datasets.length === 50 && <p>Showing the 50 most recently uploaded datasets.</p>}
      {message && (
        <p className="dataset-message" role="status">
          {message}
        </p>
      )}
      {datasets.length > 0 && !showUpload && (
        <>
          <label>
            Active dataset{' '}
            <select
              aria-label="Active dataset"
              value={selected}
              onChange={(event) => {
                setActiveDataset(event.target.value);
              }}
            >
              <option value="commerce">Commerce dataset</option>
              {datasets.map((d) => (
                <option key={d.id} value={d.id}>
                  {d.name}
                </option>
              ))}
            </select>
          </label>
          {active && !showUpload && (
            <>
              <p>
                {active.name} · {active.rowCount.toLocaleString()} rows · {active.columns.length}{' '}
                columns · Uploaded {new Date(active.createdAt).toLocaleDateString()}
              </p>
              <h3>Data preview</h3>
              <DataTable columns={active.columns} rows={active.rows} />
            </>
          )}
        </>
      )}
      {!datasets.length && <p>No general-purpose datasets yet.</p>}
      <button
        className="intent-submit"
        type="button"
        onClick={() => {
          const next = !showUpload;
          setShowUpload(next);
          onUploadVisibilityChange?.(next);
        }}
      >
        {showUpload ? 'Close upload' : 'Upload a dataset'}
      </button>
      {showUpload && (
        <>
          <form className="dataset-form" onSubmit={upload}>
            <label>
              Dataset name
              <input
                value={name}
                maxLength={120}
                required
                onChange={(event) => {
                  setName(event.target.value);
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
                choose(event.dataTransfer.files[0] ?? null);
              }}
            >
              <strong>{file ? file.name : 'Drag and drop a CSV here'}</strong>
              <span>{file ? `${file.size.toLocaleString()} bytes` : 'or choose a file'}</span>
              <input
                type="file"
                aria-label="General CSV file"
                accept=".csv,text/csv"
                onChange={(event) => choose(event.target.files?.[0] ?? null)}
              />
            </label>
            <button className="intent-submit" disabled={busy} type="submit">
              {busy ? 'Working…' : 'Upload and preview'}
            </button>
          </form>
          {busy && (
            <p role="status">
              {preview ? 'Confirming import…' : `Uploading and validating… ${progress}%`}
            </p>
          )}
          {preview && (
            <>
              <h3>Review before importing dataset</h3>
              <p>
                {preview.rowCount.toLocaleString()} rows · {preview.columns.length} columns ·{' '}
                {preview.duplicateRows} duplicate rows · Showing up to 20 rows. Unquoted empty
                fields are NULL; quoted empty fields are empty text.
              </p>
              <DataTable columns={preview.columns} rows={preview.rows} />
              <button className="intent-submit" disabled={busy} onClick={confirm}>
                Confirm dataset import
              </button>
            </>
          )}
        </>
      )}
    </section>
  );
}
