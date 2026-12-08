'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { z } from 'zod';
import { useActiveDataset } from '@/lib/datasets/active';
import { AnalyticsOverview } from './analytics-overview';
import { CommercePlanner } from './commerce-planner';
import { GenericPlanner } from './generic-planner';
import {
  CategoryDonut,
  GroupTotals,
  NumericRelationship,
  categoryColors,
} from './generic-visualizations';

const column = z.object({
  name: z.string(),
  type: z.string(),
  missing: z.number().int().nonnegative(),
  count: z.number().optional(),
  uniqueValues: z.number().optional(),
  firstDate: z.string().nullable().optional(),
  lastDate: z.string().nullable().optional(),
  sum: z.string().optional(),
  average: z.string().optional(),
  min: z.string().optional(),
  max: z.string().optional(),
  median: z.string().optional(),
  unavailable: z.boolean().optional(),
  categories: z.array(z.object({ value: z.string(), count: z.number() })).optional(),
  months: z.array(z.object({ period: z.string(), count: z.number() })).optional(),
});
const profileSchema = z.object({
  id: z.uuid(),
  name: z.string(),
  rowCount: z.number().int().nonnegative(),
  duplicateRows: z.number().int().nonnegative(),
  columns: z.array(column),
});
type Profile = z.infer<typeof profileSchema>;

function GenericOverview({ id }: { id: string }) {
  const [profile, setProfile] = useState<Profile | null>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    const controller = new AbortController();
    async function load() {
      try {
        const response = await fetch(`/api/generic-datasets/profile?id=${encodeURIComponent(id)}`, {
          signal: controller.signal,
          cache: 'no-store',
        });
        const body: unknown = await response.json();
        if (!response.ok)
          throw new Error(
            'Dataset analytics are unavailable. Check the dataset and database setup.',
          );
        const parsed = profileSchema.parse(body);
        if (parsed.id !== id)
          throw new Error('The returned dataset does not match your selection.');
        if (!controller.signal.aborted) setProfile(parsed);
      } catch {
        if (!controller.signal.aborted)
          setError('Dataset analytics are unavailable. Check the dataset and database setup.');
      }
    }
    void load();
    return () => controller.abort();
  }, [id]);
  if (error) return <div role="alert">{error}</div>;
  if (!profile) return <p role="status">Loading selected dataset analytics…</p>;
  return (
    <section className="analytics-overview" aria-label="Selected dataset analytics">
      <GenericPlanner datasetId={profile.id} datasetName={profile.name} columns={profile.columns} />
      <div className="overview-heading">
        <div>
          <span className="section-kicker">SELECTED DATASET</span>
          <h2>{profile.name}</h2>
        </div>
        <span>
          {profile.rowCount.toLocaleString()} rows · {profile.columns.length} columns
        </span>
      </div>
      <p>
        {profile.duplicateRows} duplicate rows. Values are calculated from the full saved dataset;
        inferred types do not alter source values.
      </p>
      <div className="overview-grid">
        <GroupTotals id={profile.id} columns={profile.columns} />
        <NumericRelationship id={profile.id} columns={profile.columns} />
        {profile.columns.map((item, index) => (
          <article className="overview-panel" key={index}>
            <h3>{item.name}</h3>
            <p>
              {item.type} · {item.missing} missing
            </p>
            {item.sum !== undefined && (
              <dl>
                <dt>Count</dt>
                <dd>{item.count}</dd>
                <dt>Sum</dt>
                <dd>{item.sum}</dd>
                <dt>Average</dt>
                <dd>{item.average}</dd>
                <dt>Minimum</dt>
                <dd>{item.min}</dd>
                <dt>Maximum</dt>
                <dd>{item.max}</dd>
                <dt>Median</dt>
                <dd>{item.median}</dd>
              </dl>
            )}
            {item.unavailable && (
              <p>Numeric statistics are unavailable for values outside the supported range.</p>
            )}
            {item.categories && (
              <>
                <p>{item.uniqueValues} unique values · Most frequent (up to 10)</p>
                <CategoryDonut column={item} />
                <ul>
                  {item.categories.map((category, n) => (
                    <li key={n}>
                      {item.uniqueValues !== undefined &&
                        item.uniqueValues <= 10 &&
                        item.uniqueValues > 1 &&
                        item.categories?.length === item.uniqueValues && (
                          <span
                            aria-hidden="true"
                            style={{
                              display: 'inline-block',
                              width: 10,
                              height: 10,
                              marginRight: 6,
                              background: categoryColors[n],
                            }}
                          />
                        )}
                      {category.value || '(empty string)'}: {category.count}{' '}
                      <meter
                        min={0}
                        max={profile.rowCount || 1}
                        value={category.count}
                        aria-label={`${category.value || 'Empty string'} frequency`}
                      />
                    </li>
                  ))}
                </ul>
              </>
            )}
            {item.months && (
              <>
                <p>
                  Records by calendar month (up to 120) · {item.firstDate} to {item.lastDate}
                </p>
                <div className="region-list">
                  {item.months.map((month) => (
                    <div className="region-row" key={month.period}>
                      <span>{month.period}</span>
                      <strong>{month.count}</strong>
                      <meter
                        min={0}
                        max={profile.rowCount || 1}
                        value={month.count}
                        aria-label={`${month.period} record count`}
                      />
                    </div>
                  ))}
                </div>
              </>
            )}
          </article>
        ))}
      </div>
    </section>
  );
}

export function SelectedAnalytics() {
  const active = useActiveDataset();
  if (!active) return <p role="status">Loading dataset selection…</p>;
  if (active === 'commerce')
    return (
      <>
        <CommercePlanner />
        <AnalyticsOverview />
      </>
    );
  return <GenericOverview key={active} id={active} />;
}

export function CommerceOnly({ children }: { children: ReactNode }) {
  const active = useActiveDataset();
  return active === 'commerce' ? children : null;
}
