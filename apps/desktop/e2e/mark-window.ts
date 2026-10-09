import type { Page } from 'playwright';

const TITLE = 'frequencIA — prueba automática (no usar)';

/**
 * La ventana de un e2e es igual a la app: se marca para que nadie la use por error (pasó: se
 * pidió un tema en la ventana del e2e y el cleanup lo frenó). No intercepta clics.
 */
export async function markTestWindow(page: Page): Promise<void> {
  await page.waitForLoadState('domcontentloaded');
  await page.evaluate((title) => {
    const apply = (): void => {
      document.title = title;
      if (document.getElementById('e2e-banner') !== null) return;
      const banner = document.createElement('div');
      banner.id = 'e2e-banner';
      banner.textContent = 'Prueba automática en curso: no uses esta ventana';
      banner.style.cssText =
        'position:fixed;top:0;left:50%;transform:translateX(-50%);z-index:99999;' +
        'pointer-events:none;padding:4px 12px;background:#b91c1c;color:#fff;' +
        'font:600 12px system-ui;border-radius:0 0 6px 6px';
      document.body.appendChild(banner);
    };
    apply();
    // El renderer puede cambiar el título más tarde.
    new MutationObserver(apply).observe(document.head, { childList: true, subtree: true });
  }, TITLE);
}
