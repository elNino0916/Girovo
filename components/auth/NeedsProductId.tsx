'use client';

// The login of a source build without a FinTS product ID of its own
// (docs/source-builds.md): Girovo's IDs are not in the repository, and a bank
// takes no unregistered program. So it says how to get one, and the demo is
// what there is to see until then. The server refuses a login all the same
// (app/api/connect/route.ts).

import { rich, useT } from '@/lib/i18n/react';
import { PRODUCT_ID_URL } from '@/lib/links';
import { startDemo } from '../demo/demo-mode';
import { ExternalIcon } from '../icons';
import { Button } from '../ui';

export function NeedsProductId() {
  const t = useT();
  const words = t.source.needsId;
  const mono = (s: string) => <span className="font-mono text-[0.92em] text-ink">{s}</span>;
  return (
    <div data-needs-product-id>
      <h1 className="text-[28px] leading-tight font-medium text-headline sm:text-[32px]">{words.title}</h1>
      <p className="mt-3 max-w-[60ch] text-[16px] leading-6 text-ink-2">{words.text}</p>
      <ol className="mt-6 flex list-decimal flex-col gap-2.5 pl-6 text-[16px] leading-6 text-ink marker:text-ink-2">
        {words.steps(mono('config.json'), mono('productId')).map((step, i) => <li key={i} className="pl-1.5">{rich(step)}</li>)}
      </ol>
      <p className="mt-5">
        <a
          href={PRODUCT_ID_URL}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex min-h-10 items-center gap-2 rounded-sm text-[15px] leading-5 font-medium text-accent underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--md-primary)]"
        >
          {words.request}
          <ExternalIcon size={16} />
          <span className="sr-only"> {t.shell.opensExternally}</span>
        </a>
      </p>
      <div className="mt-6">
        <Button variant="primary" data-autofocus onClick={startDemo}>{t.auth.demo.start}</Button>
        <p className="mt-2 text-[14px] leading-5 text-ink-2">{t.auth.demo.startHint}</p>
      </div>
    </div>
  );
}
