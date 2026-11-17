import type { Metadata } from 'next';
import type { ReactNode } from 'react';
import './globals.css';

export const metadata: Metadata = {
  title: 'I-LEARN — I-LEARN School Management System',
  description:
    'Cloud-based, multi-tenant school management for Philippine JHS, SHS, and College — Catholic and non-Catholic, one platform.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body className="min-h-screen bg-white font-sans text-ink antialiased">{children}</body>
    </html>
  );
}
