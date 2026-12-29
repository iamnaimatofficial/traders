import { afterEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { PERMISSIONS } from '@/features/auth/permissions';
import { SETTINGS_GROUPS } from '@/features/settings/settings-sections';
import { dataResponse, errorResponse, stubFetch } from '@/test/api-mock';
import type { FetchStub, RouteMap } from '@/test/api-mock';
import { renderWithProviders } from '@/test/render';
import { staffUser } from '@/test/session';
import { newItem } from './design-rules';
import { ShopBannersSection } from './shop-banners-section';

let stub: FetchStub | undefined;
afterEach(() => {
  stub?.restore();
  stub = undefined;
});

const line = { on: true, text: 'Cash on delivery', pos: 'left', bg: '#10273A', ink: 'auto' };
const item = (overrides: object = {}) => ({ ...newItem(), on: true, ...overrides });
const answer = (content: object = {}, overrides: object = {}) => ({
  version: 3, updatedAt: '2026-12-28T09:00:00.000Z', updatedBy: 'Naimat', today: '2026-12-28', uploadsEnabled: true,
  content: { look: { main: '#10273A', second: '#F5C542', about: '' }, line, banners: [item({ heading: 'Eid offer' }), item({ heading: 'Jam by the carton', until: '2026-12-01' })], posters: [], ...content },
  ...overrides,
});
const product = (id: string, name: string, overrides: object = {}) => ({
  id, name, sku: id.toUpperCase(), unit: 'pcs', units: [{ id: `${id}-u`, conversion: '60', sellingPrice: '5700' }], sellingPrice: '100', imagePath: '/uploads/a.webp',
  active: true, showOnline: true, featured: false, categoryId: 'c1', category: { id: 'c1', name: 'Snacks', active: true }, ...overrides,
});
const PRODUCTS = [product('nimko', 'Spicy Nimko'), product('chips', 'Slim Chips'), product('jam', 'Mix Jam', { imagePath: null, categoryId: 'c2', category: { id: 'c2', name: 'Jams', active: true } })];

const BUSINESS = { id: 'b1', name: 'Madina Cloth House', logoPath: null, address: 'Main Bazaar, Multan', phones: [{ id: 'p1', label: 'Office', number: '061 4512345' }] };

function open(shown = answer(), routes: RouteMap = {}) {
  stub = stubFetch({
    'GET /api/shop-design': dataResponse(shown),
    'GET /api/products': { body: { data: PRODUCTS, meta: { total: 3, page: 1, pageSize: 2000, pageCount: 1 } } },
    'GET /api/business': dataResponse(BUSINESS),
    'PUT /api/shop-design': () => dataResponse({ ...shown, version: shown.version + 1, content: (stub?.calls.at(-1)?.body as { content: typeof shown.content }).content }),
    ...routes,
  });
  return renderWithProviders(<ShopBannersSection />, { user: staffUser({ id: 'u1', name: 'Owner', email: 'owner@naimat.test', permissions: [PERMISSIONS.BUSINESS_MANAGE] }) });
}
const sent = () => stub?.calls.filter(({ key }) => key === 'PUT /api/shop-design').map(({ body }) => body as { version: number; content: { look: object; line: object; banners: Record<string, unknown>[]; posters: Record<string, unknown>[] } });
const preview = async () => within(await screen.findByRole('region', { name: 'Preview of your shop' }));
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const publish = () => userEvent.click(button('Publish'));
const type = async (label: string, value: string) => {
  const field = screen.getByLabelText(label);
  await userEvent.clear(field);
  if (value) await userEvent.type(field, value);
};

describe('Settings, Shop banners', () => {
  it('is in Your business after Online shop, for who manages the business', () => {
    const sections = SETTINGS_GROUPS.find(({ id }) => id === 'business')!.sections;
    const at = sections.findIndex(({ slug }) => slug === 'shop-banners');
    expect(sections[at - 1]?.slug).toBe('online-shop');
    expect(sections[at]?.allowed((...asked) => asked.includes(PERMISSIONS.BUSINESS_MANAGE))).toBe(true);
    expect(sections[at]?.allowed((...asked) => asked.includes(PERMISSIONS.PRODUCTS_MANAGE))).toBe(false);
  });

  it('shows a change in the preview at once, and to customers only after Publish', async () => {
    open();
    expect((await preview()).getByText('Eid offer')).toBeInTheDocument();
    expect(screen.getByText('All changes published')).toBeInTheDocument();
    expect(button('Publish')).toBeDisabled();

    await type('Heading', 'Ramzan offer');
    expect((await preview()).getByText('Ramzan offer')).toBeInTheDocument();
    expect(screen.getByText('Not published yet')).toBeInTheDocument();
    expect(sent()).toEqual([]);

    await publish();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()![0]).toMatchObject({ version: 3, content: { line, banners: [{ heading: 'Ramzan offer' }, { heading: 'Jam by the carton' }], posters: [] } });
    expect(await screen.findByText('All changes published')).toBeInTheDocument();
  });

  it('opens on the phone preview on a phone, where a computer page does not fit', async () => {
    const width = window.innerWidth;
    window.innerWidth = 390;
    try {
      open();
      await preview();
      expect(button('Phone')).toHaveAttribute('aria-pressed', 'true');
    } finally {
      window.innerWidth = width;
    }
  });

  it('Discard puts back what is published', async () => {
    open();
    await preview();
    await type('Heading', 'Oops');
    await userEvent.click(button('Discard'));
    expect(screen.getByLabelText('Heading')).toHaveValue('Eid offer');
    expect(button('Discard')).toBeDisabled();
  });

  it('says which banners are on, and puts them in another order', async () => {
    open();
    await preview();
    const second = within(screen.getByRole('listitem', { name: 'Jam by the carton' }));
    expect(second.getByText('Ended')).toBeInTheDocument();
    expect(button('Move up: Eid offer')).toBeDisabled();
    await userEvent.click(button('Move up: Jam by the carton'));
    await userEvent.click(second.getByRole('switch', { name: 'Show in the shop: Jam by the carton' }));
    expect(second.getByText('Off')).toBeInTheDocument();
    await publish();
    await waitFor(() => expect(sent()).toHaveLength(1));
    expect(sent()![0]!.content.banners.map(({ heading, on }) => [heading, on])).toEqual([['Jam by the carton', false], ['Eid offer', true]]);
  });

  it('adds a poster, off at first, and at most three', async () => {
    open();
    await preview();
    await userEvent.click(button('Offer posters'));
    expect(screen.getByText('No offer posters yet.')).toBeInTheDocument();
    for (let count = 0; count < 3; count += 1) await userEvent.click(button('Add a poster'));
    expect(button('Add a poster')).toBeDisabled();
    expect(screen.getAllByText('Off')).toHaveLength(3);
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    await userEvent.click(button('Remove this poster'));
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  it('shows chosen products with their price, up to five', async () => {
    open(answer({ banners: [item({ style: 'products', products: ['nimko', 'gone'] })] }));
    const shop = await preview();
    expect(await shop.findByText('Rs 5,700')).toBeInTheDocument();
    expect(button('Spicy Nimko')).toHaveAttribute('aria-pressed', 'true');
    // Taken out of the shop since: still listed, so it can be taken off the banner.
    await userEvent.click(button('No longer in the shop'));
    await userEvent.click(button('Slim Chips'));
    await publish();
    await waitFor(() => expect(sent()![0]!.content.banners[0]!.products).toEqual(['nimko', 'chips']));
  });

  it('opens a category or one product', async () => {
    open();
    await preview();
    await waitFor(() => expect(screen.getByRole('option', { name: 'Jams' })).toBeInTheDocument());
    await userEvent.selectOptions(screen.getByLabelText('Button opens'), 'Jams');
    await publish();
    await waitFor(() => expect(sent()![0]!.content.banners[0]!.opens).toEqual({ to: 'category', id: 'c2' }));
    await userEvent.selectOptions(screen.getByLabelText('Button opens'), 'One product');
    await publish();
    expect(screen.getByText('Choose the product it opens.')).toBeInTheDocument();
    expect(sent()).toHaveLength(1);
  });

  it('changes colours, and warns when the words cannot be read', async () => {
    open();
    await preview();
    await userEvent.click(button('Yellow'));
    expect(screen.queryByText(/hard to read/i)).not.toBeInTheDocument();
    await userEvent.click(within(screen.getByRole('group', { name: 'Text colour' })).getByRole('button', { name: 'White' }));
    expect(screen.getByText('Hard to read. Choose Automatic, or another colour.')).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText('Any colour'), { target: { value: '#112233' } });
    expect(screen.queryByText(/hard to read/i)).not.toBeInTheDocument();
    await userEvent.click(button('Right'));
    await publish();
    await waitFor(() => expect(sent()![0]!.content.banners[0]).toMatchObject({ bg: '#112233', ink: 'white', pos: 'right' }));
  });

  it('changes the line at the top, or hides it', async () => {
    open();
    await preview();
    await userEvent.click(button('Top line'));
    await type('Text', 'Free delivery in Saddar');
    expect((await preview()).getByText('Free delivery in Saddar')).toBeInTheDocument();
    await userEvent.click(screen.getByRole('switch', { name: 'Show the top line' }));
    expect((await preview()).queryByText('Free delivery in Saddar')).not.toBeInTheDocument();
    await publish();
    await waitFor(() => expect(sent()![0]!.content.line).toMatchObject({ on: false, text: 'Free delivery in Saddar' }));
  });

  it('sends a picture when it is chosen, and asks what it says', async () => {
    open(answer(), { 'POST /api/shop-design/pictures': dataResponse({ url: '/uploads/banners/eid.webp' }) });
    await preview();
    await userEvent.click(button('My own picture'));
    await type('Heading', '');
    await publish();
    expect(screen.getByText('Choose a picture.')).toBeInTheDocument();
    expect(screen.getByText('Write what the picture says.')).toBeInTheDocument();

    fireEvent.change(screen.getByTestId('Computer picture'), { target: { files: [new File(['x'], 'x.gif', { type: 'image/gif' })] } });
    expect(screen.getByText('Choose a PNG, JPEG or WebP picture.')).toBeInTheDocument();
    fireEvent.change(screen.getByTestId('Computer picture'), { target: { files: [new File(['x'], 'eid.png', { type: 'image/png' })] } });
    await type('What the picture says', 'Eid offer, 10% off');
    expect((await preview()).getByRole('img', { name: 'Eid offer, 10% off' })).toBeInTheDocument();
    await publish();
    await waitFor(() => expect(sent()![0]!.content.banners[0]).toMatchObject({ style: 'picture', picture: '/uploads/banners/eid.webp', phonePicture: null, heading: '' }));
  });

  it('a slow picture changes only its own banner, and nothing written meanwhile', async () => {
    let arrive = () => {};
    const until = new Promise<void>((resolve) => (arrive = resolve));
    open(answer({ banners: [item({ heading: 'With a photo', style: 'picture' }), item({ heading: 'Jam by the carton' })] }), {
      'POST /api/shop-design/pictures': { ...dataResponse({ url: '/uploads/banners/eid.webp' }), until },
    });
    await preview();
    fireEvent.change(screen.getByTestId('Computer picture'), { target: { files: [new File(['x'], 'eid.png', { type: 'image/png' })] } });
    await userEvent.click(within(screen.getByRole('listitem', { name: 'Jam by the carton' })).getByRole('button', { name: /^Jam by the carton/ }));
    await type('Heading', 'Achar by the carton');
    await userEvent.click(button('Add a banner'));
    arrive();
    await userEvent.click(within(screen.getByRole('listitem', { name: 'With a photo' })).getByRole('button', { name: /^With a photo/ }));
    expect(await screen.findByRole('button', { name: 'Remove computer picture' })).toBeInTheDocument();
    expect(screen.getByRole('listitem', { name: 'Achar by the carton' })).toBeInTheDocument();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
  });

  it('keeps what is written while it publishes, for the next time', async () => {
    let arrive = () => {};
    const until = new Promise<void>((resolve) => (arrive = resolve));
    let version = 3;
    const body = () => stub!.calls.at(-1)!.body as { content: ReturnType<typeof answer>['content'] };
    open(answer(), { 'PUT /api/shop-design': () => ({ ...dataResponse(answer(body().content, { version: (version += 1) })), until }) });
    await preview();
    await type('Heading', 'Ramzan');
    await publish();
    await userEvent.type(screen.getByLabelText('Heading'), ' offer');
    arrive();
    expect(await screen.findByText('Not published yet')).toBeInTheDocument();
    expect(screen.getByLabelText('Heading')).toHaveValue('Ramzan offer');
    await publish();
    await waitFor(() => expect(sent()).toHaveLength(2));
    expect(sent()![1]).toMatchObject({ version: 4, content: { banners: [{ heading: 'Ramzan offer' }, {}] } });
  });

  it('keeps unpublished changes when another settings page is opened', async () => {
    const { rerender } = open();
    await preview();
    await type('Heading', 'Half done');
    rerender(<p>Another page</p>);
    rerender(<ShopBannersSection />);
    await preview();
    expect(screen.getByLabelText('Heading')).toHaveValue('Half done');
    expect(screen.getByText('Not published yet')).toBeInTheDocument();
  });

  it('goes to what is unfinished, wherever it is', async () => {
    open(answer({ posters: [item({ heading: 'First' }), item({ heading: '' })] }));
    await preview();
    await type('Heading', 'Changed');
    await publish();
    expect(screen.getByText('Write a heading.')).toBeInTheDocument();
    expect(button('Offer posters')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByLabelText('Heading')).toHaveValue('');
    expect(sent()).toEqual([]);
  });

  it('keeps the changes when somebody else published first, and can show theirs', async () => {
    const theirs = answer({ banners: [item({ heading: 'Theirs' })] }, { version: 4 });
    let shown = answer();
    open(answer(), { 'GET /api/shop-design': () => dataResponse(shown), 'PUT /api/shop-design': errorResponse(409, 'CONFLICT', 'Somebody else published the shop banners.') });
    await preview();
    await type('Heading', 'Mine');
    shown = theirs;
    await publish();
    expect(await screen.findByText('Somebody else published the shop banners.')).toBeInTheDocument();
    expect(screen.getByLabelText('Heading')).toHaveValue('Mine');
    await userEvent.click(button('Show theirs'));
    await waitFor(() => expect(screen.getByLabelText('Heading')).toHaveValue('Theirs'));
  });

  it('changes the colours of the shop and the words at the bottom', async () => {
    open();
    await preview();
    await userEvent.click(button('Colours and footer'));
    const main = within(screen.getByRole('group', { name: 'Main colour' }));
    await userEvent.click(main.getByRole('button', { name: 'Green' }));
    expect((await preview()).getByText('MC')).toHaveStyle({ background: '#176B42' });
    expect(screen.queryByText(/too light/i)).not.toBeInTheDocument();
    fireEvent.change(main.getByLabelText('Any colour'), { target: { value: '#ffee00' } });
    expect(screen.getByText(/too light for white words/i)).toBeInTheDocument();
    await userEvent.click(main.getByRole('button', { name: 'Green' }));
    fireEvent.change(within(screen.getByRole('group', { name: 'Second colour' })).getByLabelText('Any colour'), { target: { value: '#ffd84d' } });
    await type('About your shop', 'Cloth by the metre.');
    expect((await preview()).getByText('Cloth by the metre.')).toBeInTheDocument();
    await publish();
    await waitFor(() => expect(sent()![0]!.content).toMatchObject({ look: { main: '#176B42', second: '#ffd84d', about: 'Cloth by the metre.' }, line: { bg: '#176B42' } }));
  });

  it('shows whose shop it is, from Business details', async () => {
    open();
    const shop = await preview();
    expect(await shop.findAllByText('Madina Cloth House')).toHaveLength(2);
    expect(shop.getByText('061 4512345')).toBeInTheDocument();
    expect(shop.getByText('Main Bazaar, Multan')).toBeInTheDocument();
    expect(shop.getByText('Snacks and Jams, with live prices and stock.')).toBeInTheDocument();
    await userEvent.click(button('Colours and footer'));
    expect(screen.getByRole('link', { name: 'Business details' })).toHaveAttribute('href', '/settings/business');
  });

  it('works with a server that does not know of colours yet', async () => {
    const old = answer();
    open({ ...old, content: { ...old.content, look: undefined } } as unknown as typeof old);
    await preview();
    await userEvent.click(button('Colours and footer'));
    expect(within(screen.getByRole('group', { name: 'Main colour' })).getByRole('button', { name: 'Navy' })).toHaveAttribute('aria-pressed', 'true');
  });

  it('says so when nothing was published, and shows the shop’s own banner', async () => {
    open(answer({ banners: [] }, { version: 0, updatedAt: null, updatedBy: null }));
    const shop = await preview();
    expect(shop.getByText('Order online, pay when it arrives')).toBeInTheDocument();
    expect(shop.getByText(/no banner is on/i)).toBeInTheDocument();
    expect(screen.getByText('Nothing published yet')).toBeInTheDocument();
  });

  it('without file storage, says why a picture cannot be added', async () => {
    open(answer({}, { uploadsEnabled: false }));
    await preview();
    await userEvent.click(button('My own picture'));
    expect(screen.getByText(/does not store uploaded files/i)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose picture' })).not.toBeInTheDocument();
  });
});
