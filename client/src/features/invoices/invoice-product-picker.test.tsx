import { describe, expect, it, vi } from 'vitest';
import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { renderWithProviders } from '@/test/render';
import { InvoiceProductPicker } from './invoice-product-picker';
import type { ProductOption } from '@/features/stock/product-options';

const BAG = '77777777-7777-4777-8777-777777777777';
const CTN = '88888888-8888-4888-8888-888888888888';

const rice: ProductOption = {
  id: '55555555-5555-4555-8555-555555555555',
  name: 'Basmati Rice 5kg',
  sku: 'RICE-5KG',
  barcode: '111',
  baseUnitId: BAG,
  unit: 'bag',
  units: [{ id: 'pu1', unitId: CTN, unitName: 'ctn', conversion: '10', sellingPrice: '1200.00', wholesalePrice: null, barcode: '222' }],
  currentStock: '100',
  sellingPrice: '125.50',
  imagePath: null,
};

const flour: ProductOption = {
  id: '66666666-6666-4666-8666-666666666666',
  name: 'Wheat Flour 10kg',
  sku: 'FLOUR-10KG',
  barcode: null,
  baseUnitId: BAG,
  unit: 'bag',
  units: [],
  currentStock: '50',
  sellingPrice: '49.25',
  imagePath: null,
};

function renderPicker(onPick = vi.fn(), onClose = vi.fn()) {
  renderWithProviders(
    <InvoiceProductPicker open onClose={onClose} products={[rice, flour]} currency="PKR" onPick={onPick} />,
    { withSession: false },
  );
  return { onPick, onClose };
}

describe('InvoiceProductPicker', () => {
  it('focuses the search box and lists every product with stock and units', async () => {
    renderPicker();

    expect(screen.getByRole('combobox', { name: /search products/i })).toHaveFocus();
    expect(screen.getByRole('option', { name: /basmati rice/i })).toHaveTextContent('100 bag available');
    expect(screen.getByRole('option', { name: /basmati rice/i })).toHaveTextContent('bag / ctn');
    expect(screen.getByRole('option', { name: /wheat flour/i })).toBeInTheDocument();
  });

  it('searches by name, SKU or any barcode', async () => {
    renderPicker();
    const search = screen.getByRole('combobox', { name: /search products/i });

    await userEvent.type(search, 'flour');
    expect(screen.getAllByRole('option')).toHaveLength(1);

    await userEvent.clear(search);
    await userEvent.type(search, '222');
    expect(screen.getByRole('option', { name: /basmati rice/i })).toBeInTheDocument();
    expect(screen.queryByRole('option', { name: /wheat flour/i })).not.toBeInTheDocument();
  });

  it('adds a single-unit product on Enter and keeps the picker open for the next one', async () => {
    const { onPick, onClose } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'flour{Enter}');

    expect(onPick).toHaveBeenCalledWith(flour, expect.objectContaining({ unitId: BAG, isBase: true }));
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByRole('status')).toHaveTextContent(/added wheat flour 10kg · bag/i);
    expect(screen.getByRole('combobox', { name: /search products/i })).toHaveValue('');
  });

  it('asks for the unit when a product has several, navigable by keyboard', async () => {
    const { onPick } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'rice{Enter}');

    const units = screen.getByRole('listbox', { name: /units for basmati rice/i });
    expect(units).toHaveFocus();
    expect(screen.getByRole('option', { name: /^ctn/i })).toHaveTextContent('10 ctn available');

    await userEvent.keyboard('{ArrowDown}{Enter}');
    expect(onPick).toHaveBeenCalledWith(rice, expect.objectContaining({ unitId: CTN, unitName: 'ctn' }));
  });

  it('moves the highlight with the arrow keys before Enter', async () => {
    const { onPick } = renderPicker();

    await userEvent.keyboard('{ArrowDown}{Enter}');

    expect(onPick).toHaveBeenCalledWith(flour, expect.anything());
  });

  it('Esc steps back from the unit list, and closes from the search', async () => {
    const { onClose } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'rice{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByRole('listbox', { name: /units for/i })).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
