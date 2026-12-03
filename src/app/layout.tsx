import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: 'WebIntentOS | NovaMart',
  description: 'A clearer way to manage your business.',
};

export default function RootLayout({ children }: Readonly<{ children: React.ReactNode }>) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
