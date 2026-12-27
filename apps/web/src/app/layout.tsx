import type { ReactNode } from 'react';
import type { Metadata } from 'next';
import './global.css';
import { Providers } from './providers';

const isStatic = process.env.STATIC_EXPORT === '1';

export const metadata: Metadata = {
  title: 'LYL Map',
  description:
    'Love Your Longevity care map: official records for skilled nursing homes, hospices and California care homes, plus care home locations in other states.',
  icons: {
    icon: `${process.env.NEXT_PUBLIC_BASE_PATH ?? ''}/favicon.png`,
  },
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <head>
        {/* The icon font is loaded through a server rewrite, which a plain-file host does not have. */}
        {!isStatic && (
          <link
            rel="stylesheet"
            href="/fontawesome/releases/v6.3.0/css/pro.min.css?token=2c15cc0cc7"
          />
        )}
      </head>
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
