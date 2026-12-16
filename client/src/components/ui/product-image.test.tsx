import { describe, expect, it } from 'vitest';
import { fireEvent, render } from '@testing-library/react';
import { ImageWithFallback, ProductImage } from './product-image';

/**
 * A picture is either one of the API's own files (`/uploads/…`) or, once the shop
 * keeps them in R2, an address on the media domain. The second kind is asked for
 * with CORS, so the service worker can read it and keep a copy for offline use —
 * but a bucket that has not been given its CORS rule must not blank every picture
 * in the shop, so a refused request is retried the plain way before giving up.
 *
 * The CORS request has an address of its own. A browser that saved a picture before
 * the bucket had its rule holds an answer without the CORS header, for a year, and
 * would go on refusing it at the plain address.
 */

const REMOTE = 'https://media.example.test/products/p1/0db79337cbab.webp';
const LOCAL = '/uploads/products/rice.png';
const REMOTE_CORS = `${REMOTE}?cors=1`;

const imageOf = (container: HTMLElement) => container.querySelector('img');

describe('ProductImage', () => {
  it('asks for a picture on the media domain with CORS, at the address kept for that', () => {
    const { container } = render(<ProductImage src={REMOTE} alt="Rice" />);

    expect(imageOf(container)?.getAttribute('crossorigin')).toBe('anonymous');
    expect(imageOf(container)?.getAttribute('src')).toBe(REMOTE_CORS);
  });

  it("leaves the API's own pictures exactly as they were", () => {
    const { container } = render(<ProductImage src={LOCAL} alt="Rice" />);

    expect(imageOf(container)?.hasAttribute('crossorigin')).toBe(false);
    expect(imageOf(container)?.getAttribute('src')).toBe(LOCAL);
  });

  it('tries the plain way once when the media domain refuses CORS, and still shows the picture', () => {
    const { container } = render(<ProductImage src={REMOTE} alt="Rice" />);

    fireEvent.error(imageOf(container)!);

    const retry = imageOf(container);
    expect(retry).not.toBeNull();
    expect(retry?.hasAttribute('crossorigin')).toBe(false);
    expect(retry?.getAttribute('src')).toBe(REMOTE);
  });

  it('shows the package icon when the picture cannot be loaded either way', () => {
    const { container } = render(<ProductImage src={REMOTE} alt="Rice" />);

    fireEvent.error(imageOf(container)!);
    fireEvent.error(imageOf(container)!);

    expect(imageOf(container)).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('goes straight to the icon when one of its own files is missing', () => {
    const { container } = render(<ProductImage src={LOCAL} alt="Rice" />);

    fireEvent.error(imageOf(container)!);

    expect(imageOf(container)).toBeNull();
    expect(container.querySelector('svg')).not.toBeNull();
  });

  it('gives a new address a fresh attempt, with CORS again', () => {
    const { container, rerender } = render(<ProductImage src={REMOTE} alt="Rice" />);
    fireEvent.error(imageOf(container)!);
    fireEvent.error(imageOf(container)!);

    const next = 'https://media.example.test/products/p1/aaaaaaaaaaaa.webp';
    rerender(<ProductImage src={next} alt="Rice" />);

    expect(imageOf(container)?.getAttribute('src')).toBe(`${next}?cors=1`);
    expect(imageOf(container)?.getAttribute('crossorigin')).toBe('anonymous');
  });
});

describe('ImageWithFallback', () => {
  const fallback = <span data-testid="none">No picture</span>;

  it('asks for a picture on the media domain with CORS, and retries the plain way before the fallback', () => {
    const { container, queryByTestId } = render(<ImageWithFallback src={REMOTE} alt="Rice" fallback={fallback} />);
    expect(imageOf(container)?.getAttribute('crossorigin')).toBe('anonymous');

    fireEvent.error(imageOf(container)!);
    expect(imageOf(container)?.hasAttribute('crossorigin')).toBe(false);
    expect(queryByTestId('none')).toBeNull();

    fireEvent.error(imageOf(container)!);
    expect(imageOf(container)).toBeNull();
    expect(queryByTestId('none')).not.toBeNull();
  });

  it('shows the fallback at once for one of its own files that is missing', () => {
    const { container, queryByTestId } = render(<ImageWithFallback src={LOCAL} alt="Rice" fallback={fallback} />);

    fireEvent.error(imageOf(container)!);

    expect(queryByTestId('none')).not.toBeNull();
  });
});
