/** The short reference a customer is given for a request (and can quote on a call): C- plus the last 6 of the case id. */
export const customerRef = (flagId: string) => `C-${flagId.slice(-6).toUpperCase()}`;
/** Every customer request gets an update within this many hours. */
export const CUSTOMER_PROMISE_H = 48;
