import type { Metadata } from 'next';
import 'mapbox-gl/dist/mapbox-gl.css';
import './globals.css';
import { DataScheduler } from '@/lib/scheduler/DataScheduler';

export const metadata: Metadata = {
  title: 'LAGOON — Global Intelligence Platform',
  description:
    'Real-time OSINT dashboard monitoring global conflicts, disasters, flights, markets, cyber alerts, and infrastructure risk.',
  metadataBase: new URL(process.env.NEXT_PUBLIC_SITE_URL || 'https://lagoon.app'),
  manifest: '/manifest.webmanifest',
  openGraph: {
    title: 'LAGOON — Global Intelligence Platform',
    description:
      'Real-time OSINT dashboard monitoring 30+ global data sources. Signal from the noise.',
    images: [{ url: '/opengraph-image', width: 1200, height: 630 }],
    type: 'website',
  },
  twitter: {
    card: 'summary_large_image',
    title: 'LAGOON — Global Intelligence Platform',
    description: 'Signal from the noise.',
    images: ['/opengraph-image'],
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" className="dark">
      <body className="bg-bg-primary text-text-primary antialiased">
        <DataScheduler />
        {children}
      </body>
    </html>
  );
}
