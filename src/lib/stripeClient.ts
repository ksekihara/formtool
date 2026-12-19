export interface StripePaymentElementInstance {
  mount(domElement: HTMLElement): void;
  unmount(): void;
  destroy(): void;
}

export interface StripeElementsInstance {
  create(type: 'payment', options?: Record<string, unknown>): StripePaymentElementInstance;
}

export interface StripeJsInstance {
  elements(options: {
    clientSecret: string;
    locale?: string;
    fonts?: Array<{ cssSrc: string }>;
    appearance?: Record<string, unknown>;
  }): StripeElementsInstance;
  confirmPayment(options: {
    elements: StripeElementsInstance;
    confirmParams: {
      return_url: string;
    };
    redirect?: 'if_required' | 'always';
  }): Promise<{
    error?: { message?: string; type?: string; code?: string };
    paymentIntent?: { id: string; status: string };
  }>;
}

declare global {
  interface Window {
    Stripe?: (publishableKey: string, options?: { locale?: string }) => StripeJsInstance;
  }
}

let stripeScriptPromise: Promise<void> | null = null;

export function loadStripeScript(): Promise<void> {
  if (typeof window === 'undefined') {
    return Promise.reject(new Error('Stripe.js is only available in browser environments.'));
  }
  if (typeof window.Stripe === 'function') {
    return Promise.resolve();
  }
  if (stripeScriptPromise) {
    return stripeScriptPromise;
  }

  stripeScriptPromise = new Promise<void>((resolve, reject) => {
    const existing = document.querySelector<HTMLScriptElement>('script[src="https://js.stripe.com/v3/"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(), { once: true });
      existing.addEventListener('error', () => reject(new Error('オンライン決済モジュールの読み込みに失敗しました。')), {
        once: true,
      });
      return;
    }

    const script = document.createElement('script');
    script.src = 'https://js.stripe.com/v3/';
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      stripeScriptPromise = null;
      reject(new Error('オンライン決済モジュールの読み込みに失敗しました。通信環境をご確認ください。'));
    };
    document.head.appendChild(script);
  });

  return stripeScriptPromise;
}

export async function createStripeClient(publishableKey: string): Promise<StripeJsInstance> {
  await loadStripeScript();
  if (typeof window.Stripe !== 'function') {
    throw new Error('オンライン決済モジュールの初期化に失敗しました。');
  }
  return window.Stripe(publishableKey, { locale: 'ja' });
}
