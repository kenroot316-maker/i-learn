-- Give a blocked staff OUT scan an accurate, auditable result.
ALTER TYPE "ScanResult" ADD VALUE IF NOT EXISTS 'IN_REQUIRED';
