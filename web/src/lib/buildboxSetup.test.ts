import { describe, expect, it } from 'vitest';
import { buildBoxUrls } from './buildboxSetup';

describe('buildBoxUrls', () => {
  it('puts the version of the page on both addresses', () => {
    expect(buildBoxUrls('abc123')).toEqual({ frameUrl: '/buildbox.html?v=abc123', preludeUrl: '/buildbox-prelude.js?v=abc123' });
  });
  it('encodes it', () => {
    expect(buildBoxUrls('a b&c').frameUrl).toBe('/buildbox.html?v=a%20b%26c');
  });
  it('leaves it out when there is none, or only the server\'s placeholder', () => {
    expect(buildBoxUrls('')).toEqual({ frameUrl: '/buildbox.html', preludeUrl: '/buildbox-prelude.js' });
    expect(buildBoxUrls('__ASSET_VERSION__')).toEqual({ frameUrl: '/buildbox.html', preludeUrl: '/buildbox-prelude.js' });
  });
});
