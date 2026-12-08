'use client';

import { useState } from 'react';
import { useActiveDataset } from '@/lib/datasets/active';
import { DatasetManager } from './dataset-manager';
import { GenericDatasetManager } from './generic-dataset-manager';

export function DatasetWorkspace() {
  const active = useActiveDataset();
  const [uploading, setUploading] = useState(false);
  return (
    <>
      <GenericDatasetManager onUploadVisibilityChange={setUploading} />
      {active === 'commerce' && !uploading && <DatasetManager />}
    </>
  );
}
