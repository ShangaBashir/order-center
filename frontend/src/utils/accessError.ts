// Show an order-access error from the server in the visitor's language.
// The server sends a `code` (SIGN_IN_REQUIRED, NOT_CUSTOMER, ORDER_NOT_LINKED, CLAIM_NOT_FOUND, CLAIM_EMPTY);
// unknown codes fall back to the server's English message.
export const accessErrorText = (err: any, t: (key: string) => string, fallback = ''): string => {
  const code = err?.code;
  if (code) {
    const key = `access.${code}`;
    const text = t(key);
    if (text && text !== key) return text;
  }
  return err?.message || fallback;
};

// True when the visitor should be pointed to My Account (connect Customer ID / add order by Order ID)
export const isAccountFixable = (err: any) => err?.code === 'ORDER_NOT_LINKED' || err?.code === 'NOT_CUSTOMER';
