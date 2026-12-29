import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ChevronUp, Plus } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Card, CardHeader } from '@/components/ui/card';
import { FormAlert } from '@/components/ui/field';
import { SegmentedControl } from '@/components/ui/segmented-control';
import { ErrorState, LoadingState } from '@/components/ui/states';
import { Switch } from '@/components/ui/switch';
import { fetchProducts, productsQueryKey } from '@/features/products/products.api';
import type { ProductsQuery } from '@/features/products/products.api';
import { ApiError, PICKER_PAGE_SIZE } from '@/lib/api';
import { businessQueryKey, fetchBusiness } from '@/features/business/business.api';
import { cn } from '@/lib/cn';
import { ItemForm, LineForm, LookForm } from './design-forms';
import { OWN_LOOK, newItem, paletteOf, problemsOf, sellsWhat, stateOf, withLook } from './design-rules';
import { fetchShopDesign, publishShopDesign, shopDesignQueryKey } from './shop-design.api';
import type { DesignItem, PublishedShopDesign, ShopDesign } from './shop-design.api';
import { ShopPreview } from './shop-preview';

type Lists = 'banners' | 'posters';
type Part = 'look' | 'line' | Lists;

const LISTS = {
  banners: { most: 5, one: 'banner', none: 'No banners yet.', hint: 'Up to 5. With more than one, they change every 7 seconds.' },
  posters: { most: 3, one: 'poster', none: 'No offer posters yet.', hint: 'Up to 3. They sit under the banner, side by side.' },
};
const PARTS = [
  { value: 'line' as const, label: 'Top line' },
  { value: 'banners' as const, label: 'Banners' },
  { value: 'posters' as const, label: 'Offer posters' },
  { value: 'look' as const, label: 'Colours and footer' },
];
const IN_SHOP: ProductsQuery = { search: '', status: 'active', categoryId: 'all', online: 'true', page: 1, pageSize: PICKER_PAGE_SIZE };

const isUnfinished = (item: DesignItem) => Object.keys(problemsOf(item)).length > 0;

/** Shop banners: the top line, the banners and the offers customers see on the online shop. */
export function ShopBannersSection() {
  const design = useQuery({ queryKey: shopDesignQueryKey, queryFn: ({ signal }) => fetchShopDesign(signal) });

  if (design.isPending) return <LoadingState label="Loading shop banners…" />;
  if (design.isError) return <ErrorState message={design.error.message} onRetry={() => void design.refetch()} />;
  return <Editor published={design.data} />;
}

/** What is being changed, and the version it was started from: somebody else may publish meanwhile. */
interface Work {
  version: number;
  from: ShopDesign;
  content: ShopDesign;
}

/** Where the work waits while another page of the POS is open. Signing out empties it. */
const workKey = ['shop-banners-work'];

/** A server from before the shop had colours of its own does not send any. */
const complete = (content: ShopDesign): ShopDesign => ({ ...content, look: content.look ?? OWN_LOOK });

function Editor({ published }: { published: PublishedShopDesign }) {
  const queryClient = useQueryClient();
  const [work, setWork] = useState(() => queryClient.getQueryData<Work>(workKey) ?? null);
  const [part, setPart] = useState<Part>('banners');
  const [openId, setOpenId] = useState<string | null>(null);
  const [phone, setPhone] = useState(() => window.innerWidth < 640);
  // What is unfinished is pointed out once Publish was tried, not while it is being written.
  const [checked, setChecked] = useState(false);

  const products = useQuery({ queryKey: productsQueryKey(IN_SHOP), queryFn: ({ signal }) => fetchProducts(IN_SHOP, signal) });
  const business = useQuery({ queryKey: businessQueryKey, queryFn: ({ signal }) => fetchBusiness(signal) });
  const publish = useMutation({
    mutationFn: publishShopDesign,
    onSuccess: (saved, sent) => {
      queryClient.setQueryData(shopDesignQueryKey, saved);
      // What was written while it was being sent is still to publish.
      setWork((now) => (now && now.content !== sent.content ? { version: saved.version, from: complete(saved.content), content: now.content } : null));
      setChecked(false);
    },
  });

  const content = work?.content ?? complete(published.content);
  const dirty = work !== null && JSON.stringify(work.content) !== JSON.stringify(work.from);
  // From what is there now, not from what was on the screen: a picture may arrive long after it was chosen.
  const change = (next: (now: ShopDesign, from: ShopDesign) => Partial<ShopDesign>) =>
    setWork((now) => {
      const { version, content: saved } = queryClient.getQueryData<PublishedShopDesign>(shopDesignQueryKey) ?? published;
      const from = complete(saved);
      const base = now ?? { version, from, content: from };
      return { ...base, content: { ...base.content, ...next(base.content, base.from) } };
    });
  const changeLine = (next: Partial<ShopDesign['line']>) => change(({ line }) => ({ line: { ...line, ...next } }));
  const startAgain = () => {
    setWork(null);
    setChecked(false);
    publish.reset();
  };

  useEffect(() => {
    queryClient.setQueryDefaults(workKey, { gcTime: Infinity });
    queryClient.setQueryData(workKey, work);
  }, [queryClient, work]);
  useEffect(() => {
    if (!dirty) return undefined;
    const warn = (event: BeforeUnloadEvent) => event.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const palette = paletteOf(content.look);
  const sells = sellsWhat(products.data?.data ?? []);
  const list = part === 'line' || part === 'look' ? null : part;
  const items = list ? content[list] : [];
  const current = items.find(({ id }) => id === openId) ?? items[0];
  const setItems = (next: (now: DesignItem[]) => DesignItem[]) => list && change((now) => ({ [list]: next(now[list]) }));
  const changeItem = (id: string, next: Partial<DesignItem>) => setItems((now) => now.map((item) => (item.id === id ? { ...item, ...next } : item)));

  const tryPublish = () => {
    setChecked(true);
    if (content.line.on && !content.line.text.trim()) return setPart('line');
    for (const each of ['banners', 'posters'] as const) {
      const unfinished = content[each].find(isUnfinished);
      if (unfinished) {
        setPart(each);
        return setOpenId(unfinished.id);
      }
    }
    publish.mutate({ version: work?.version ?? published.version, content });
  };

  const status = publish.isPending ? 'Publishing…' : dirty ? 'Not published yet' : published.version === 0 ? 'Nothing published yet' : 'All changes published';

  return (
    <div className="grid gap-6">
      <Card role="region" aria-label="Preview of your shop">
        <CardHeader
          title="Preview of your shop"
          description="Customers see changes only after you press Publish."
          actions={
            <SegmentedControl
              label="Preview size"
              value={phone ? 'phone' : 'computer'}
              options={[
                { value: 'computer', label: 'Computer' },
                { value: 'phone', label: 'Phone' },
              ]}
              onChange={(size) => setPhone(size === 'phone')}
            />
          }
        />
        <div className="rounded-b-panel bg-surface-sunken p-4 sm:p-5">
          <ShopPreview design={content} business={business.data} sells={sells} products={products.data?.data ?? []} today={published.today} phone={phone} editing={current?.id ?? null} />
        </div>
      </Card>

      <Card>
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line-subtle px-5 py-4">
          <SegmentedControl label="What to change" size="md" value={part} options={PARTS} onChange={setPart} className="max-w-full overflow-x-auto" />
          {part === 'line' && (
            <span className="flex items-center gap-3 text-body-sm font-semibold">
              Show it
              <Switch label="Show the top line" checked={content.line.on} onChange={(on) => changeLine({ on })} />
            </span>
          )}
        </div>

        {part === 'look' && (
          <div className="p-5">
            <LookForm look={content.look} sells={sells} onChange={(next) => change((now, from) => withLook(now, from, next))} />
          </div>
        )}
        {part === 'line' && (
          <div className="p-5">
            <LineForm line={content.line} palette={palette} unfinished={checked} onChange={changeLine} />
          </div>
        )}
        {list && (
          <div className="grid lg:grid-cols-[17rem_minmax(0,1fr)]">
            <div className="grid content-start gap-2 bg-surface-sunken p-4">
              {items.length === 0 && <p className="text-body-sm text-ink-muted">{LISTS[list].none}</p>}
              <ul className="grid gap-2">
                {items.map((item, index) => {
                  const name = item.heading || item.alt || 'No heading';
                  return (
                    <li
                      key={item.id}
                      aria-label={name}
                      className={cn('flex items-center gap-1 rounded-control border bg-surface py-1.5 pl-3 pr-3', item === current ? 'border-ink ring-1 ring-ink' : 'border-line')}
                    >
                      <button type="button" aria-pressed={item === current} onClick={() => setOpenId(item.id)} className="flex min-w-0 flex-1 items-center gap-2.5 py-1 text-left">
                        <span aria-hidden className="h-9 w-7 shrink-0 rounded border border-line" style={{ background: item.bg }} />
                        <span className="min-w-0">
                          <span dir="auto" className="line-clamp-2 break-words text-body-sm font-semibold">
                            {name}
                          </span>
                          {checked && isUnfinished(item) ? (
                            <span className="block text-caption font-medium text-danger">Not finished</span>
                          ) : (
                            <span className="block text-caption text-ink-muted">{stateOf(item, published.today)}</span>
                          )}
                        </span>
                      </button>
                      <Button
                        variant="ghost"
                        size="sm"
                        className="px-2"
                        aria-label={`Move up: ${name}`}
                        disabled={index === 0}
                        onClick={() => setItems(() => [...items.slice(0, index - 1), item, items[index - 1]!, ...items.slice(index + 1)])}
                      >
                        <ChevronUp aria-hidden className="h-4 w-4" />
                      </Button>
                      <Switch label={`Show in the shop: ${name}`} checked={item.on} onChange={(on) => changeItem(item.id, { on })} />
                    </li>
                  );
                })}
              </ul>
              <Button
                variant="secondary"
                disabled={items.length >= LISTS[list].most}
                onClick={() => {
                  const added = newItem();
                  setItems((now) => [...now, added]);
                  setOpenId(added.id);
                }}
              >
                <Plus aria-hidden className="h-4 w-4" />
                Add a {LISTS[list].one}
              </Button>
              <p className="text-caption text-ink-muted">{LISTS[list].hint}</p>
            </div>
            {current && (
              <ItemForm
                key={current.id}
                item={current}
                palette={palette}
                kind={LISTS[list].one}
                products={products.data?.data}
                productsError={products.error?.message}
                uploadsEnabled={published.uploadsEnabled}
                problems={checked ? problemsOf(current) : {}}
                onChange={(next) => changeItem(current.id, next)}
                onRemove={() => setItems((now) => now.filter(({ id }) => id !== current.id))}
              />
            )}
          </div>
        )}

        {publish.isError && (
          <div className="grid justify-items-start gap-3 px-5 pb-4">
            <FormAlert>{publish.error.message}</FormAlert>
            {publish.error instanceof ApiError && publish.error.status === 409 && (
              <Button
                variant="secondary"
                onClick={async () => {
                  await queryClient.refetchQueries({ queryKey: shopDesignQueryKey });
                  startAgain();
                }}
              >
                Show theirs
              </Button>
            )}
          </div>
        )}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-b-panel border-t border-line-subtle bg-surface-sunken px-5 py-3">
          <p role="status" className={cn('text-body-sm font-medium', dirty ? 'text-warning' : 'text-ink-muted')}>
            {status}
          </p>
          <div className="flex gap-2">
            <Button variant="secondary" disabled={!dirty || publish.isPending} onClick={startAgain}>
              Discard
            </Button>
            <Button disabled={!dirty} loading={publish.isPending} onClick={tryPublish}>
              Publish
            </Button>
          </div>
        </div>
      </Card>
    </div>
  );
}
