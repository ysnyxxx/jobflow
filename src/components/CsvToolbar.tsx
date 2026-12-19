'use client';

import { Download, Upload } from 'lucide-react';
import { useRef, useState, type ChangeEvent } from 'react';
import { parseJobsCsv, toCsv } from '@/lib/csv';
import { btnSecondary } from './ui';
import { useJobs } from './Providers';
import { useToast } from './Toast';

export default function CsvToolbar() {
  const { jobs, importJobs } = useJobs();
  const { notify } = useToast();
  const inputRef = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);

  const exportCsv = () => {
    const blob = new Blob([toCsv(jobs)], { type: 'text/csv;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'jobflow-export.csv';
    a.click();
    URL.revokeObjectURL(url);
    notify(`Exported ${jobs.length} application${jobs.length === 1 ? '' : 's'}.`);
  };

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = ''; // allow re-importing the same file
    if (!file) return;
    setBusy(true);
    try {
      const { rows, invalid } = parseJobsCsv(await file.text());
      if (!rows.length) {
        notify('No rows imported. The CSV needs at least Company and Role columns.', 'error');
        return;
      }
      const result = await importJobs(rows);
      if (result) {
        const parts = [`${result.added} added`, `${result.updated} updated`];
        if (result.unchanged) parts.push(`${result.unchanged} unchanged`);
        if (invalid) parts.push(`${invalid} skipped (missing Company or Role)`);
        notify(`Import complete: ${parts.join(', ')}.`);
      }
    } catch (err) {
      console.error(err);
      notify('Could not read that file. Is it a valid CSV?', 'error');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex gap-2">
      <input ref={inputRef} type="file" accept=".csv,text/csv" className="sr-only" tabIndex={-1} aria-hidden onChange={onFile} data-testid="csv-input" />
      <button type="button" className={btnSecondary} onClick={() => inputRef.current?.click()} disabled={busy}>
        <Upload className="h-4 w-4" aria-hidden />
        {busy ? 'Importing…' : 'Import CSV'}
      </button>
      <button type="button" className={btnSecondary} onClick={exportCsv} disabled={!jobs.length}>
        <Download className="h-4 w-4" aria-hidden />
        Export CSV
      </button>
    </div>
  );
}
