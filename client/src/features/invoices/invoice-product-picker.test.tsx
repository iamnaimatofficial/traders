import { describe, expect, it, vi } from 'vitest';
import { screen, within } from '@testing-library/react';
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

function renderPicker(products: ProductOption[] = [rice, flour], onPick = vi.fn(), onClose = vi.fn()) {
  renderWithProviders(
    <InvoiceProductPicker open onClose={onClose} products={products} currency="PKR" onPick={onPick} />,
    { withSession: false },
  );
  return { onPick, onClose };
}

describe('InvoiceProductPicker', () => {
  it('lists products by name and price alone, with the clutter left out', async () => {
    renderPicker();

    expect(screen.getByRole('combobox', { name: /search products/i })).toHaveFocus();

    const row = screen.getByRole('option', { name: /basmati rice/i });
    // Kept: the name, the units it can be sold in, and what it costs.
    expect(row).toHaveTextContent('bag / ctn');
    expect(row).toHaveTextContent('125.50');
    // Dropped: a wall of small grey text that had to be read past to find a
    // name. All of it is still what the box searches on.
    expect(row).not.toHaveTextContent('RICE-5KG');
    expect(row).not.toHaveTextContent(/available/i);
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

  it('scrolls the highlighted row into view as the arrow keys move it', async () => {
    // The highlight used to move without the list following it, so past the
    // visible rows the selection walked off the bottom and the list looked
    // frozen. `nearest` scrolls only when the row is actually out of sight.
    const many = Array.from({ length: 30 }, (_, index) => ({
      ...flour,
      id: `product-${index}`,
      name: `Product ${index}`,
      barcode: null,
    }));
    const scrollIntoView = vi.spyOn(Element.prototype, 'scrollIntoView');
    renderPicker(many);

    await userEvent.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');

    expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  });

  it('takes the quantity and the discount at the moment the product is chosen', async () => {
    const { onPick } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'flour{Enter}');

    // Focus lands in the quantity box with its value selected, so typing a
    // number replaces the 1 instead of appending to it.
    const quantity = screen.getByLabelText('Quantity');
    expect(quantity).toHaveFocus();
    await userEvent.keyboard('5');
    await userEvent.type(screen.getByLabelText('Discount'), '25');

    // 5 × 49.25 = 246.25, less 25.
    expect(screen.getByLabelText('Line total')).toHaveTextContent('221.25');

    await userEvent.keyboard('{Enter}');

    expect(onPick).toHaveBeenCalledWith(
      flour,
      expect.objectContaining({ unitId: BAG, isBase: true }),
      { quantity: '5', discountType: 'AMOUNT', discountValue: '25' },
    );
    expect(screen.getByRole('status')).toHaveTextContent(/added 5 × wheat flour 10kg · bag/i);
    expect(screen.getByRole('combobox', { name: /search products/i })).toHaveValue('');
  });

  it('adds at a quantity of one when nothing is typed', async () => {
    const { onPick, onClose } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'flour{Enter}');
    await userEvent.keyboard('{Enter}');

    expect(onPick).toHaveBeenCalledWith(flour, expect.anything(), expect.objectContaining({ quantity: '1' }));
    // The dialog stays open for the next item.
    expect(onClose).not.toHaveBeenCalled();
  });

  it('changes the unit with the arrow keys without leaving the quantity box', async () => {
    const { onPick } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'rice{Enter}');

    const units = screen.getByRole('listbox', { name: /units for basmati rice/i });
    expect(within(units).getByRole('option', { name: /^bag/i })).toHaveAttribute('aria-selected', 'true');
    // Stock is shown here, counted in the unit about to be sold.
    expect(screen.getByText('100 bag available')).toBeInTheDocument();

    await userEvent.keyboard('{ArrowDown}');

    expect(screen.getByLabelText('Quantity')).toHaveFocus();
    expect(within(units).getByRole('option', { name: /^ctn/i })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByText('10 ctn available')).toBeInTheDocument();

    await userEvent.keyboard('{Enter}');
    expect(onPick).toHaveBeenCalledWith(
      rice,
      expect.objectContaining({ unitId: CTN, unitName: 'ctn' }),
      expect.anything(),
    );
  });

  it('takes a percentage discount when one is chosen', async () => {
    const { onPick } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'flour{Enter}');
    await userEvent.type(screen.getByLabelText('Discount'), '10');
    await userEvent.selectOptions(screen.getByLabelText('Discount type'), 'PERCENT');
    await userEvent.click(screen.getByRole('button', { name: /add to sale/i }));

    expect(onPick).toHaveBeenCalledWith(
      flour,
      expect.anything(),
      expect.objectContaining({ discountType: 'PERCENT', discountValue: '10' }),
    );
  });

  it('moves the highlight with the arrow keys before Enter', async () => {
    const { onPick } = renderPicker();

    await userEvent.keyboard('{ArrowDown}{Enter}');
    await userEvent.keyboard('{Enter}');

    expect(onPick).toHaveBeenCalledWith(flour, expect.anything(), expect.anything());
  });

  it('Esc steps back from the quantity, and closes from the search', async () => {
    const { onClose } = renderPicker();

    await userEvent.type(screen.getByRole('combobox', { name: /search products/i }), 'rice{Enter}');
    await userEvent.keyboard('{Escape}');
    expect(screen.queryByLabelText('Quantity')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();

    await userEvent.keyboard('{Escape}');
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
