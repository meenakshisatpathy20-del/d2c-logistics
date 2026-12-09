import { fullLink } from './alerts.service.js';

describe('message links', () => {
  afterEach(() => {
    delete process.env.PUBLIC_URL;
  });
  it('uses the public address so links open from WhatsApp', () => {
    process.env.PUBLIC_URL = 'https://ship.d2cecommerce.in/';
    expect(fullLink('/v')).toBe('https://ship.d2cecommerce.in/v');
    expect(fullLink('/orders/1')).toBe('https://ship.d2cecommerce.in/orders/1');
  });
});
