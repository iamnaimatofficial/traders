# Product import

Add or update many products at once from an Excel or CSV file. Found on **Products →
Import**, for anyone with the *Manage products* permission.

Choosing **Import** opens the instructions first: how the file must be set out, every
column it may have (which are required, what goes in them, the other headings each one
answers to), and the shop's own categories and units. A template can be downloaded from
the same screen.

## The file

- Excel (`.xlsx`) or CSV (`.csv`, UTF-8; comma, semicolon or tab separated). An old
  `.xls` must be saved as `.xlsx` first.
- The **first row is the column headings**. Headings are matched ignoring capitals,
  spaces and punctuation, and each column also answers to a few other names
  (`Price` for `Selling Price`, `Code` for `SKU`, and so on). Columns can be in any
  order; columns the importer does not use are ignored and mentioned.
- One product per row. At most **2,000 products** and **5 MB** per file. Only the first
  sheet of a workbook is read.
- Prices may be written `1,200.50`. Barcodes and SKUs should be text, so Excel does not
  turn them into numbers; the template's columns are already formatted that way.

## Columns

| Column | Required | Notes |
| --- | --- | --- |
| Name | yes | 2 to 150 characters |
| SKU | yes | Letters, numbers, `. - _ /`; stored in capitals; identifies an existing product |
| Category | yes | Must exist in Settings → Categories |
| Unit | no | A unit from Settings → Units; blank means `pcs` |
| Purchase Price | yes | Cost of one unit |
| Selling Price | yes | Price of one unit |
| Wholesale Price | no | |
| Barcode | no | Unique across all products and pack barcodes |
| Minimum Stock | no | Blank means 0 (the shop-wide level applies) |
| Opening Stock | no | New products only; recorded as one `OPENING` movement; needs *Record stock movements* |
| Description | no | Up to 1,000 characters |
| Active | no | Yes / No; blank means Yes |
| Pack Unit, Pack Quantity, Pack Price, Pack Barcode | no | A second selling unit (a carton). All of Unit, Quantity and Price, or none |

The column list lives in `server/src/modules/products/product-import.columns.ts`. The
importer, the template and the instructions screen are all built from it, so they cannot
disagree.

## Checking, then importing

Choosing a file **checks it straight away and saves nothing**, and shows what would be
added, updated or skipped, plus every mistake with its **row and column**. **Import** is
only available when the check is clean.

- **All or nothing.** One bad row imports nothing, and every bad row is reported at
  once. The whole import is a single database transaction.
- Rows are checked by the same rules as the product form. Duplicate SKUs or barcodes in
  the file, and barcodes already used in the catalogue, are reported.
- The template's two example rows (SKU `SAMPLE-…`) are refused, so they cannot become
  products by accident.

## Options

- **If the SKU already exists:** *Leave it as it is* (default), or *Update it from the
  file*. When updating, only the SKU column is required; a blank cell leaves the stored
  value alone; Unit, Pack columns and Opening Stock are never changed on an existing
  product (a product's base unit cannot change once it has history).
- **Add categories and units that do not exist yet.** Off by default, so a misspelt
  category is reported instead of becoming a new one. A category or unit that was
  switched off in Settings is never switched back on.

## Endpoints

| | |
| --- | --- |
| `GET /api/products/import/spec` | The columns, limits, and the shop's categories and units |
| `GET /api/products/import/template?format=xlsx\|csv` | The template file |
| `POST /api/products/import` | Multipart: `file`, `mode` (`skip`\|`update`), `createMissing`, `dryRun` |

All need `products.manage`. A file that cannot be read at all (unreadable, no headings,
missing required column, too many rows) is a `422`; mistakes in rows are an ordinary
`200` with `imported: false` and the list.

## Stock

Opening stock is written through the stock service (`postOpeningStockBatch`): the cached
quantity and the movement that explains it, in two statements for the whole file, so a
large import is a handful of database round trips rather than a few per product.
