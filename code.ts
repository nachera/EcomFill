// EcomFill main thread. This file is the only code with access to the Figma document.
// The UI iframe in ui.html talks to this thread through plugin messages.

type StoredProduct = {
  id: string;
  name: string;
  price: string;
  category: string;
  description: string;
  imageHash?: unknown;
};

type Product = {
  id: string;
  name: string;
  price: string;
  category: string;
  description: string;
  imageHash: string | null;
};

type TemplateField = 'name' | 'price' | 'category' | 'description' | 'image';

type TemplateLayerKind = 'text' | 'image';

type TemplateLayer = {
  id: string;
  name: string;
  path: string;
  kind: TemplateLayerKind;
  hidden: boolean;
};

type LayerRef = {
  nodeId: string;
  layerName: string;
};

type LayerMapping = Record<TemplateField, LayerRef | null>;

type ResolvedLayerRef = LayerRef & {
  status: 'ok' | 'missing';
};

type TemplateState = {
  requestId: number;
  status: 'empty' | 'invalid' | 'remote' | 'ready';
  message: string;
  notice: string;
  template: { id: string; name: string; kind: 'component' | 'frame' } | null;
  layers: TemplateLayer[];
  mapping: Record<TemplateField, ResolvedLayerRef | null>;
};

type ProductInput = {
  name: string;
  price: string;
  category: string;
  description: string;
};

type SkippedCsvRow = {
  row: number;
  reason: string;
};

type CsvDelimiter = ',' | ';';

type CsvRecord = {
  startLine: number;
  fields: string[];
};

type CsvParseResult = { records: CsvRecord[] } | { error: string };

type NormalizedImportRecord = {
  row: number;
  name: string;
  price: string;
  category: string;
  description: string;
  imageUrl: string | null;
};

type ImportedProductLink = {
  id: string;
  row: number;
  imageUrl: string | null;
};

type CatalogImportEntry =
  | { kind: 'skip'; row: number; reason: string }
  | { kind: 'product'; record: NormalizedImportRecord };

type UiToMainMessage =
  | { type: 'ui-ready' }
  | { type: 'close-plugin' }
  | { type: 'create-product'; product: ProductInput; image?: Uint8Array }
  | { type: 'delete-product'; id: string }
  | { type: 'clear-catalog' }
  | { type: 'import-csv'; csv: string }
  | { type: 'import-excel'; error: string }
  | { type: 'import-excel'; entries: CatalogImportEntry[] }
  | { type: 'set-product-image'; id: string; bytes: Uint8Array }
  | { type: 'remove-product-image'; id: string }
  | { type: 'set-layer-mapping'; field: TemplateField; nodeId: string | null }
  | { type: 'generate-cards'; templateId: string; productIds: string[]; columns?: number }
  | { type: 'resized-downloaded-image'; requestId: number; bytes: Uint8Array | null };

type MainToUiMessage =
  | { type: 'plugin-ready' }
  | { type: 'catalog-updated'; products: Product[] }
  | { type: 'catalog-error'; message: string }
  | { type: 'clear-catalog-result'; cleared: boolean; message?: string }
  | { type: 'create-product-error'; message: string }
  | { type: 'import-result'; imported: number; skipped: SkippedCsvRow[]; error?: string }
  | { type: 'product-image'; id: string; bytes: Uint8Array | null }
  | { type: 'image-error'; id: string; message: string }
  | { type: 'template-state'; state: TemplateState }
  | { type: 'generate-result'; created: number; error?: string }
  | { type: 'import-image-result'; downloaded: number; failed: number; withoutUrl: number; failures: SkippedCsvRow[] }
  | { type: 'import-idle' }
  | { type: 'resize-downloaded-image'; requestId: number; bytes: Uint8Array };

const UI_WIDTH = 360;
const UI_HEIGHT = 640;
const CATALOG_KEY = 'catalog';
const IMAGE_LIBRARY_KEY = 'imageLibraryNodeId';
const IMAGE_LIBRARY_ROLE = 'image-library';
const PRODUCT_ID_KEY = 'productId';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAPPING_KEY = 'layerMapping';
const TEMPLATE_FIELDS: TemplateField[] = ['name', 'price', 'category', 'description', 'image'];
const TEXT_TEMPLATE_FIELDS = ['name', 'price', 'category', 'description'] as const;
const GENERATED_CARD_ROLE = 'generated-card';
const GENERATED_TEMPLATE_KEY = 'templateId';
const CARD_GAP = 24;
const CARD_OFFSET = 80;

type GridColumns = 2 | 3 | 4;

function gridColumns(value: unknown): GridColumns {
  return value === 2 || value === 3 || value === 4 ? value : 2;
}

declare const SHEETJS_SOURCE: string;

const SHEETJS_MARKER = '<!-- ECOM_FILL_XLSX -->';

function pluginHtml(): string {
  const html = __html__;
  if (typeof SHEETJS_SOURCE !== 'string' || html.indexOf(SHEETJS_MARKER) === -1) {
    return html;
  }
  return html.split(SHEETJS_MARKER).join('<script>\n' + SHEETJS_SOURCE + '\n</script>');
}

figma.showUI(pluginHtml(), {
  width: UI_WIDTH,
  height: UI_HEIGHT,
  themeColors: false,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isStoredProduct(value: unknown): value is StoredProduct {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.id === 'string' &&
    typeof value.name === 'string' &&
    typeof value.price === 'string' &&
    typeof value.category === 'string' &&
    typeof value.description === 'string'
  );
}

function isProductInput(value: unknown): value is ProductInput {
  if (!isRecord(value)) {
    return false;
  }

  return (
    typeof value.name === 'string' &&
    typeof value.price === 'string' &&
    typeof value.category === 'string' &&
    typeof value.description === 'string'
  );
}

function isUiMessage(value: unknown): value is UiToMainMessage {
  if (!isRecord(value) || typeof value.type !== 'string') {
    return false;
  }

  if (value.type === 'ui-ready' || value.type === 'close-plugin') {
    return true;
  }

  if (value.type === 'create-product') {
    return isProductInput(value.product) && (!('image' in value) || value.image instanceof Uint8Array);
  }

  if (value.type === 'delete-product') {
    return typeof value.id === 'string';
  }

  if (value.type === 'clear-catalog') {
    return true;
  }

  if (value.type === 'import-csv') {
    return typeof value.csv === 'string';
  }

  if (value.type === 'import-excel') {
    if (typeof value.error === 'string') {
      return value.error.trim() !== '' && !('entries' in value);
    }
    return Array.isArray(value.entries) && value.entries.every(isExcelImportEntry);
  }

  if (value.type === 'set-product-image') {
    return typeof value.id === 'string' && value.bytes instanceof Uint8Array;
  }

  if (value.type === 'remove-product-image') {
    return typeof value.id === 'string';
  }

  if (value.type === 'set-layer-mapping') {
    return isTemplateField(value.field) && (value.nodeId === null || typeof value.nodeId === 'string');
  }

  if (value.type === 'generate-cards') {
    return typeof value.templateId === 'string' && isStringList(value.productIds);
  }

  if (value.type === 'resized-downloaded-image') {
    return typeof value.requestId === 'number' && (value.bytes === null || value.bytes instanceof Uint8Array);
  }

  return false;
}

function isPositiveInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value > 0;
}

function isExcelImportRecord(value: unknown): value is NormalizedImportRecord {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isPositiveInteger(value.row) &&
    typeof value.name === 'string' &&
    typeof value.price === 'string' &&
    typeof value.category === 'string' &&
    typeof value.description === 'string' &&
    (value.imageUrl === null || typeof value.imageUrl === 'string')
  );
}

function isExcelImportEntry(value: unknown): value is CatalogImportEntry {
  if (!isRecord(value)) {
    return false;
  }

  if (value.kind === 'skip') {
    return isPositiveInteger(value.row) && typeof value.reason === 'string' && value.reason.trim() !== '';
  }

  return value.kind === 'product' && isExcelImportRecord(value.record);
}

function isStringList(value: unknown): value is string[] {
  return Array.isArray(value) && value.every((item) => typeof item === 'string');
}

function isTemplateField(value: unknown): value is TemplateField {
  return (
    value === 'name' ||
    value === 'price' ||
    value === 'category' ||
    value === 'description' ||
    value === 'image'
  );
}

function normalizeImageHash(value: unknown): string | null {
  if (typeof value !== 'string') {
    return null;
  }

  const hash = value.trim();
  return hash === '' ? null : hash;
}

function readCatalog(): Product[] {
  const raw = figma.root.getPluginData(CATALOG_KEY);
  if (!raw) {
    return [];
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) {
      return [];
    }

    return parsed.filter(isStoredProduct).map((product) => ({
      id: product.id,
      name: product.name,
      price: product.price,
      category: product.category,
      description: product.description,
      imageHash: normalizeImageHash(product.imageHash),
    }));
  } catch {
    return [];
  }
}

const CATALOG_BYTE_BUDGET = 90 * 1024;
const CATALOG_FULL_IMPORT_MESSAGE = 'The catalog is full. Remove some products before importing more.';
const CATALOG_FULL_CREATE_MESSAGE = 'The catalog is full. Remove some products before adding a product.';
const CATALOG_FULL_IMAGE_MESSAGE = 'The catalog is full. Remove some products before adding an image.';

class CatalogCapacityError extends Error {
  constructor() {
    super('CatalogCapacityError');
    this.name = 'CatalogCapacityError';
  }
}

function isCatalogCapacityError(error: unknown): error is CatalogCapacityError {
  return error instanceof CatalogCapacityError;
}

function utf8ByteLength(value: string): number {
  let bytes = 0;
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x7f) {
      bytes += 1;
    } else if (code <= 0x7ff) {
      bytes += 2;
    } else if (code >= 0xd800 && code <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        bytes += 4;
        index += 1;
      } else {
        bytes += 3;
      }
    } else {
      bytes += 3;
    }
  }
  return bytes;
}

function writeCatalog(products: Product[]): void {
  const serialized = JSON.stringify(products);
  const nextBytes = utf8ByteLength(serialized);
  if (nextBytes > CATALOG_BYTE_BUDGET) {
    const storedBytes = utf8ByteLength(figma.root.getPluginData(CATALOG_KEY));
    if (nextBytes >= storedBytes) {
      throw new CatalogCapacityError();
    }
  }

  figma.root.setPluginData(CATALOG_KEY, serialized);
}

function updateCatalog(change: (products: Product[]) => Product[] | null): Product[] | null {
  const products = readCatalog();
  const nextProducts = change(products);
  if (!nextProducts) {
    return null;
  }

  writeCatalog(nextProducts);
  return nextProducts;
}

function postToUi(message: MainToUiMessage): void {
  figma.ui.postMessage(message);
}

function createProductId(): string {
  return `product-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function createImportedProductId(index: number): string {
  const time = Date.now().toString(36);
  const random = Math.random().toString(36).slice(2, 8);
  return `product-${time}-${index.toString(36)}-${random}`;
}

function normalizeCsvText(text: string): string {
  return text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
}

function isBlankRecord(fields: string[]): boolean {
  return fields.every((field) => field.trim() === '');
}

function headerHasName(fields: string[]): boolean {
  return fields.some((field) => field.trim().toLowerCase() === 'name');
}

function fieldAt(fields: string[], index: number): string {
  if (index < 0 || index >= fields.length) {
    return '';
  }

  return fields[index];
}

function parseRecords(text: string, delimiter: CsvDelimiter): CsvParseResult {
  const records: CsvRecord[] = [];
  let fields: string[] = [];
  let field = '';
  let inQuotes = false;
  let line = 1;
  let startLine = 1;
  let index = 0;

  const finishRecord = () => {
    fields.push(field);
    records.push({ startLine, fields });
    fields = [];
    field = '';
    startLine = line;
  };

  while (index < text.length) {
    const char = text[index];

    if (inQuotes) {
      if (char === '"') {
        if (text[index + 1] === '"') {
          field += '"';
          index += 2;
          continue;
        }

        inQuotes = false;
        index += 1;
        continue;
      }

      if (char === '\n') {
        field += '\n';
        line += 1;
        index += 1;
        continue;
      }

      field += char;
      index += 1;
      continue;
    }

    if (char === '"') {
      if (field.trim() === '') {
        field = '';
        inQuotes = true;
        index += 1;
        continue;
      }

      field += char;
      index += 1;
      continue;
    }

    if (char === delimiter) {
      fields.push(field);
      field = '';
      index += 1;
      continue;
    }

    if (char === '\n') {
      line += 1;
      index += 1;
      finishRecord();
      continue;
    }

    field += char;
    index += 1;
  }

  if (inQuotes) {
    return { error: 'A quoted value was left open.' };
  }

  if (field.length > 0 || fields.length > 0) {
    finishRecord();
  }

  return { records };
}

function parseCsvDocument(text: string): CsvParseResult {
  const source = normalizeCsvText(text);
  if (source.trim() === '') {
    return { error: 'The file is empty.' };
  }

  const commaParsed = parseRecords(source, ',');
  if ('error' in commaParsed) {
    return commaParsed;
  }

  const commaHeader = commaParsed.records.find((record) => !isBlankRecord(record.fields));
  if (commaHeader && headerHasName(commaHeader.fields)) {
    return commaParsed;
  }

  const semicolonParsed = parseRecords(source, ';');
  if ('error' in semicolonParsed) {
    return semicolonParsed;
  }

  const semicolonHeader = semicolonParsed.records.find((record) => !isBlankRecord(record.fields));
  if (semicolonHeader && headerHasName(semicolonHeader.fields)) {
    return semicolonParsed;
  }

  return { error: 'The file needs a header row with a name column.' };
}

function columnIndex(fields: string[], column: string): number {
  return fields.findIndex((field) => field.trim().toLowerCase() === column);
}

function postImportResult(imported: number, skipped: SkippedCsvRow[], error?: string): void {
  postToUi({ type: 'import-result', imported, skipped, error });
}

function normalizedImageUrl(value: string | null): string | null {
  if (!value) {
    return null;
  }
  const url = value.trim();
  return url === '' ? null : url;
}

function importCatalogEntries(entries: CatalogImportEntry[]): ImportedProductLink[] {
  const skipped: SkippedCsvRow[] = [];
  const accepted: { input: ProductInput; row: number; imageUrl: string | null }[] = [];

  for (const entry of entries) {
    if (entry.kind === 'skip') {
      skipped.push({ row: entry.row, reason: entry.reason });
      continue;
    }

    const name = entry.record.name.trim();
    if (!name) {
      skipped.push({ row: entry.record.row, reason: 'Name is required.' });
      continue;
    }

    accepted.push({
      input: {
        name,
        price: entry.record.price.trim(),
        category: entry.record.category.trim(),
        description: entry.record.description.trim(),
      },
      row: entry.record.row,
      imageUrl: normalizedImageUrl(entry.record.imageUrl),
    });
  }

  if (accepted.length === 0) {
    const error = skipped.length === 0 ? 'The file has no products to import.' : undefined;
    postImportResult(0, skipped, error);
    return [];
  }

  const existingProducts = readCatalog();
  const importedProducts = accepted.map((item, index) => ({
    id: createImportedProductId(index),
    name: item.input.name,
    price: item.input.price,
    category: item.input.category,
    description: item.input.description,
    imageHash: null,
  }));
  const links = importedProducts.map((product, index) => ({
    id: product.id,
    row: accepted[index].row,
    imageUrl: accepted[index].imageUrl,
  }));
  const nextProducts = [...importedProducts, ...existingProducts];

  try {
    writeCatalog(nextProducts);
  } catch (error) {
    postImportResult(0, [], isCatalogCapacityError(error) ? CATALOG_FULL_IMPORT_MESSAGE : 'Could not save the catalog.');
    return [];
  }

  postImportResult(importedProducts.length, skipped);
  postToUi({ type: 'catalog-updated', products: nextProducts });
  return links;
}

function importCsv(csv: string): ImportedProductLink[] {
  const parsed = parseCsvDocument(csv);
  if ('error' in parsed) {
    postImportResult(0, [], parsed.error);
    return [];
  }

  const headerIndex = parsed.records.findIndex((record) => !isBlankRecord(record.fields));
  if (headerIndex === -1) {
    postImportResult(0, [], 'The file is empty.');
    return [];
  }

  const header = parsed.records[headerIndex];
  const nameIndex = columnIndex(header.fields, 'name');
  if (nameIndex === -1) {
    postImportResult(0, [], 'The file needs a header row with a name column.');
    return [];
  }

  const priceIndex = columnIndex(header.fields, 'price');
  const categoryIndex = columnIndex(header.fields, 'category');
  const descriptionIndex = columnIndex(header.fields, 'description');
  const imageUrlIndex = columnIndex(header.fields, 'image url');
  const columnCount = header.fields.length;
  const entries: CatalogImportEntry[] = [];

  for (const record of parsed.records.slice(headerIndex + 1)) {
    if (isBlankRecord(record.fields)) {
      continue;
    }

    const hasExtraValue = record.fields.slice(columnCount).some((field) => field.trim() !== '');
    if (hasExtraValue) {
      entries.push({
        kind: 'skip',
        row: record.startLine,
        reason: 'The number of columns does not match the header.',
      });
      continue;
    }

    entries.push({
      kind: 'product',
      record: {
        row: record.startLine,
        name: fieldAt(record.fields, nameIndex),
        price: fieldAt(record.fields, priceIndex),
        category: fieldAt(record.fields, categoryIndex),
        description: fieldAt(record.fields, descriptionIndex),
        imageUrl: imageUrlIndex === -1 ? null : fieldAt(record.fields, imageUrlIndex),
      },
    });
  }

  return importCatalogEntries(entries);
}

const IMPORT_IN_PROGRESS_MESSAGE = 'An import is already in progress.';
const MAX_DOWNLOAD_EDGE = 1600;
const DOWNLOAD_RESIZE_TIMEOUT_MS = 30000;
// Source files above this size are rejected before they are sent to the UI canvas.
const MAX_DOWNLOAD_SOURCE_BYTES = 20 * 1024 * 1024;

declare function setTimeout(callback: () => void, delay: number): number;
declare function clearTimeout(timeoutId: number): void;

let importInFlight = false;
let clearInFlight = false;
let downloadResizeRequestId = 0;
let pendingDownloadResize: {
  requestId: number;
  resolve: (bytes: Uint8Array | null) => void;
  timer: number;
} | null = null;

function settleDownloadResize(requestId: number, bytes: Uint8Array | null): void {
  const pending = pendingDownloadResize;
  if (!pending || pending.requestId !== requestId) {
    return;
  }

  pendingDownloadResize = null;
  clearTimeout(pending.timer);
  pending.resolve(bytes);
}

function requestDownloadedResize(bytes: Uint8Array): Promise<Uint8Array | null> {
  const requestId = downloadResizeRequestId + 1;
  downloadResizeRequestId = requestId;
  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      settleDownloadResize(requestId, null);
    }, DOWNLOAD_RESIZE_TIMEOUT_MS);
    pendingDownloadResize = { requestId, resolve, timer };
    try {
      postToUi({ type: 'resize-downloaded-image', requestId, bytes });
    } catch {
      settleDownloadResize(requestId, null);
    }
  });
}

const UNSUPPORTED_IMAGE_TYPE_MESSAGE = 'Image type is unsupported';

function isWebpBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 12
    && bytes[0] === 0x52
    && bytes[1] === 0x49
    && bytes[2] === 0x46
    && bytes[3] === 0x46
    && bytes[8] === 0x57
    && bytes[9] === 0x45
    && bytes[10] === 0x42
    && bytes[11] === 0x50;
}

function declaredContentLength(headers: { [name: string]: string }): number {
  const value = headers['content-length'] ?? headers['Content-Length'];
  return Number(value);
}

async function downloadImageBytes(url: string): Promise<Uint8Array | { reason: string }> {
  let response: FetchResponse;
  try {
    response = await fetch(url);
  } catch {
    return { reason: 'Could not download the image.' };
  }

  if (!response.ok) {
    return { reason: 'Could not download the image.' };
  }

  const declaredLength = declaredContentLength(response.headersObject ?? {});
  if (Number.isFinite(declaredLength) && declaredLength > MAX_DOWNLOAD_SOURCE_BYTES) {
    return { reason: 'The image is too large.' };
  }

  let bytes: Uint8Array;
  try {
    bytes = new Uint8Array(await response.arrayBuffer());
  } catch {
    return { reason: 'Could not download the image.' };
  }

  if (bytes.byteLength > MAX_DOWNLOAD_SOURCE_BYTES) {
    return { reason: 'The image is too large.' };
  }

  return bytes;
}

function downloadErrorMessage(error: unknown): string {
  if (typeof error === 'string' && error.trim() !== '') {
    return error.trim();
  }

  if (isRecord(error) && typeof error.message === 'string' && error.message.trim() !== '') {
    return error.message.trim();
  }

  return 'Could not download the image.';
}

async function prepareDownloadedImage(image: Image): Promise<
  | { image: Image; bytes: Uint8Array; originalWidth: number; originalHeight: number; originalBytes: number; usedCanvas: false }
  | { resized: Uint8Array; originalWidth: number; originalHeight: number; originalBytes: number; usedCanvas: true }
  | { reason: string }
> {
  let size: { width: number; height: number };
  let bytes: Uint8Array;
  try {
    size = await image.getSizeAsync();
    bytes = await image.getBytesAsync();
  } catch (error) {
    return { reason: downloadErrorMessage(error) };
  }

  const largestEdge = Math.max(size.width, size.height);
  if (largestEdge <= MAX_DOWNLOAD_EDGE && bytes.byteLength <= MAX_IMAGE_BYTES) {
    return {
      image,
      bytes,
      originalWidth: size.width,
      originalHeight: size.height,
      originalBytes: bytes.byteLength,
      usedCanvas: false,
    };
  }

  if (bytes.byteLength > MAX_DOWNLOAD_SOURCE_BYTES) {
    return { reason: 'The image is too large.' };
  }

  const resized = await requestDownloadedResize(bytes);
  if (!resized || resized.byteLength === 0) {
    return { reason: 'Could not download the image.' };
  }
  if (resized.byteLength > MAX_IMAGE_BYTES) {
    return { reason: 'The image is too large.' };
  }

  return {
    resized,
    originalWidth: size.width,
    originalHeight: size.height,
    originalBytes: bytes.byteLength,
    usedCanvas: true,
  };
}

function imageUrlFailure(value: string): string | null {
  if (/\s/.test(value)) {
    return 'The image URL is not valid.';
  }

  const scheme = /^([a-z][a-z0-9+.-]*):/i.exec(value);
  if (!scheme) {
    return 'The image URL is not valid.';
  }

  if (scheme[1].toLowerCase() !== 'https') {
    return 'The image URL must use HTTPS.';
  }

  const remainder = value.slice(scheme[0].length);
  const host = remainder.startsWith('//') ? remainder.slice(2).split(/[/?#]/)[0] : '';
  if (!host) {
    return 'The image URL is not valid.';
  }

  return null;
}

const MANUAL_IMAGE_CHANGED_MESSAGE = 'The image was changed manually.';
let manualImageSerial = 0;
const manualImageEdits = new Map<string, number>();
const productImageWork = new Map<string, Promise<void>>();

function beginManualImageEdit(productId: string): { serial: number; previous: number } {
  const previous = manualImageEdits.get(productId) ?? 0;
  manualImageSerial += 1;
  manualImageEdits.set(productId, manualImageSerial);
  return { serial: manualImageSerial, previous };
}

function manualImageEditIsCurrent(productId: string, serial: number): boolean {
  return manualImageEdits.get(productId) === serial;
}

function restoreManualImageEdit(productId: string, serial: number, previous: number): void {
  if (manualImageEdits.get(productId) !== serial) {
    return;
  }
  if (previous === 0) {
    manualImageEdits.delete(productId);
    return;
  }
  manualImageEdits.set(productId, previous);
}

function clearManualImageEdit(productId: string): void {
  manualImageEdits.delete(productId);
}

function enqueueProductImageWork(productId: string, work: () => Promise<void>): Promise<void> {
  const previous = productImageWork.get(productId) ?? Promise.resolve();
  const run = previous.then(work, work);
  const settled = run.then(
    () => undefined,
    () => undefined,
  );
  productImageWork.set(productId, settled);
  void settled.then(() => {
    if (productImageWork.get(productId) === settled) {
      productImageWork.delete(productId);
    }
  });
  return run;
}

async function storeDownloadedImage(productId: string, image: Image): Promise<'saved' | { reason: string; stop: boolean }> {
  const manualSerialAtStart = manualImageEdits.get(productId) ?? 0;
  const before = readCatalog();
  const existing = before.find((item) => item.id === productId);
  if (!existing) {
    return { reason: 'The product is no longer in the catalog.', stop: false };
  }
  if (existing.imageHash !== null) {
    return { reason: 'The product already has an image.', stop: false };
  }

  const prepared = await prepareDownloadedImage(image);
  if ('reason' in prepared) {
    return { reason: prepared.reason, stop: false };
  }
  if ((manualImageEdits.get(productId) ?? 0) !== manualSerialAtStart) {
    return { reason: MANUAL_IMAGE_CHANGED_MESSAGE, stop: false };
  }

  const preparedCatalog = readCatalog();
  const preparedProduct = preparedCatalog.find((item) => item.id === productId);
  if (!preparedProduct) {
    return { reason: 'The product is no longer in the catalog.', stop: false };
  }
  if (preparedProduct.imageHash !== null) {
    return { reason: 'The product already has an image.', stop: false };
  }

  let finalImage: Image;
  let finalBytes: Uint8Array;
  if ('resized' in prepared) {
    try {
      finalImage = figma.createImage(prepared.resized);
      finalBytes = prepared.resized;
    } catch (error) {
      return { reason: downloadErrorMessage(error), stop: false };
    }
  } else {
    finalImage = prepared.image;
    finalBytes = prepared.bytes;
  }

  let outcome: 'saved' | { reason: string; stop: boolean } = {
    reason: 'Could not download the image.',
    stop: false,
  };
  await enqueueProductImageWork(productId, async () => {
    if ((manualImageEdits.get(productId) ?? 0) !== manualSerialAtStart) {
      outcome = { reason: MANUAL_IMAGE_CHANGED_MESSAGE, stop: false };
      return;
    }

    const readyProduct = readCatalog().find((item) => item.id === productId);
    if (!readyProduct) {
      outcome = { reason: 'The product is no longer in the catalog.', stop: false };
      return;
    }
    if (readyProduct.imageHash !== null) {
      outcome = { reason: 'The product already has an image.', stop: false };
      return;
    }

    let anchor: { rect: RectangleNode; created: boolean };
    try {
      anchor = await attachImage(productId, finalImage.hash);
    } catch (error) {
      outcome = { reason: downloadErrorMessage(error), stop: false };
      return;
    }

    let nextProducts: Product[] | null;
    try {
      nextProducts = updateCatalog((products) => {
        if ((manualImageEdits.get(productId) ?? 0) !== manualSerialAtStart) {
          return null;
        }
        const current = products.find((item) => item.id === productId);
        if (!current || current.imageHash !== null) {
          return null;
        }
        return products.map((item) => {
          if (item.id !== productId) {
            return item;
          }
          return { ...item, imageHash: finalImage.hash };
        });
      });
    } catch (error) {
      restoreAnchor(anchor.rect, null, anchor.created);
      outcome = {
        reason: isCatalogCapacityError(error) ? CATALOG_FULL_IMAGE_MESSAGE : 'Could not save the catalog.',
        stop: true,
      };
      return;
    }

    if (!nextProducts) {
      settleUnsavedAnchor(anchor.rect, anchor.created, productId);
      const saved = readCatalog().find((item) => item.id === productId);
      if (!saved) {
        outcome = { reason: 'The product is no longer in the catalog.', stop: false };
        return;
      }
      outcome = {
        reason: (manualImageEdits.get(productId) ?? 0) !== manualSerialAtStart
          ? MANUAL_IMAGE_CHANGED_MESSAGE
          : 'The product already has an image.',
        stop: false,
      };
      return;
    }

    postToUi({ type: 'catalog-updated', products: nextProducts });
    postToUi({ type: 'product-image', id: productId, bytes: finalBytes });
    outcome = 'saved';
  });

  return outcome;
}

async function storeDownloadedWebp(productId: string, imageUrl: string): Promise<'saved' | { reason: string; stop: boolean }> {
  const downloaded = await downloadImageBytes(imageUrl);
  if ('reason' in downloaded) {
    return { reason: downloaded.reason, stop: false };
  }
  if (!isWebpBytes(downloaded)) {
    return { reason: UNSUPPORTED_IMAGE_TYPE_MESSAGE, stop: false };
  }

  const converted = await requestDownloadedResize(downloaded);
  if (!converted || converted.byteLength === 0) {
    return { reason: 'Could not download the image.', stop: false };
  }
  if (converted.byteLength > MAX_IMAGE_BYTES) {
    return { reason: 'The image is too large.', stop: false };
  }

  let image: Image;
  try {
    image = figma.createImage(converted);
  } catch (error) {
    return { reason: downloadErrorMessage(error), stop: false };
  }

  return storeDownloadedImage(productId, image);
}

async function downloadImportedImages(links: ImportedProductLink[]): Promise<void> {
  const pending = links.filter((link) => link.imageUrl);
  if (pending.length === 0) {
    return;
  }

  const withoutUrl = links.length - pending.length;
  const failures: SkippedCsvRow[] = [];
  let downloaded = 0;
  let failed = 0;
  let stop = false;

  for (const link of pending) {
    const imageUrl = link.imageUrl;
    if (!imageUrl || stop) {
      failed += 1;
      failures.push({
        row: link.row,
        reason: stop ? 'Could not save the catalog.' : 'The image URL is not valid.',
      });
      continue;
    }

    const reason = imageUrlFailure(imageUrl);
    if (reason) {
      failed += 1;
      failures.push({ row: link.row, reason });
      continue;
    }

    try {
      const image = await figma.createImageAsync(imageUrl);
      const outcome = await storeDownloadedImage(link.id, image);
      if (outcome === 'saved') {
        downloaded += 1;
        continue;
      }
      failed += 1;
      failures.push({ row: link.row, reason: outcome.reason });
      stop = outcome.stop;
    } catch (error) {
      const message = downloadErrorMessage(error);
      if (message === UNSUPPORTED_IMAGE_TYPE_MESSAGE) {
        try {
          const outcome = await storeDownloadedWebp(link.id, imageUrl);
          if (outcome === 'saved') {
            downloaded += 1;
            continue;
          }
          failed += 1;
          failures.push({ row: link.row, reason: outcome.reason });
          stop = outcome.stop;
        } catch {
          failed += 1;
          failures.push({ row: link.row, reason: 'Could not download the image.' });
        }
        continue;
      }
      failed += 1;
      failures.push({ row: link.row, reason: message });
    }
  }

  postToUi({
    type: 'import-image-result',
    downloaded,
    failed,
    withoutUrl,
    failures,
  });
}

async function runCatalogImport(loadLinks: () => ImportedProductLink[]): Promise<void> {
  if (clearInFlight) {
    postImportResult(0, [], IMPORT_IN_PROGRESS_MESSAGE);
    postToUi({ type: 'import-idle' });
    return;
  }

  if (importInFlight) {
    postImportResult(0, [], IMPORT_IN_PROGRESS_MESSAGE);
    return;
  }

  importInFlight = true;
  try {
    const links = loadLinks();
    if (links.length > 0) {
      await downloadImportedImages(links);
    }
  } finally {
    importInFlight = false;
    postToUi({ type: 'import-idle' });
  }
}

async function importCsvWithImages(csv: string): Promise<void> {
  await runCatalogImport(() => importCsv(csv));
}

async function importExcelWithImages(payload: { error: string } | { entries: CatalogImportEntry[] }): Promise<void> {
  await runCatalogImport(() => {
    if ('error' in payload) {
      postImportResult(0, [], payload.error);
      return [];
    }

    return importCatalogEntries(payload.entries);
  });
}

function imageFill(hash: string): ImagePaint {
  return { type: 'IMAGE', imageHash: hash, scaleMode: 'FILL' };
}

async function findLibrary(): Promise<FrameNode | null> {
  const storedId = figma.root.getPluginData(IMAGE_LIBRARY_KEY);
  if (!storedId) {
    return null;
  }

  const node = await figma.getNodeByIdAsync(storedId);
  if (!node || node.type !== 'FRAME' || node.getPluginData('role') !== IMAGE_LIBRARY_ROLE) {
    return null;
  }

  const parent = node.parent;
  if (parent && parent.type === 'PAGE') {
    await parent.loadAsync();
  }

  return node;
}

async function ensureLibrary(): Promise<FrameNode> {
  const existing = await findLibrary();
  if (existing) {
    return existing;
  }

  const frame = figma.createFrame();
  frame.name = 'EcomFill images';
  frame.resize(1, 1);
  frame.x = 0;
  frame.y = 0;
  frame.fills = [];
  frame.clipsContent = true;
  frame.visible = false;
  frame.expanded = false;
  frame.setPluginData('role', IMAGE_LIBRARY_ROLE);

  try {
    figma.currentPage.insertChild(0, frame);
    figma.root.setPluginData(IMAGE_LIBRARY_KEY, frame.id);
  } catch (error) {
    frame.remove();
    throw error;
  }

  frame.locked = true;
  return frame;
}

function findAnchor(library: FrameNode, productId: string): RectangleNode | null {
  const anchor = library.children.find((child) => {
    return child.type === 'RECTANGLE' && child.getPluginData(PRODUCT_ID_KEY) === productId;
  });

  return anchor && anchor.type === 'RECTANGLE' ? anchor : null;
}

function paintAnchor(rect: RectangleNode, hash: string): void {
  const wasLocked = rect.locked;
  rect.locked = false;
  rect.fills = [imageFill(hash)];
  rect.locked = wasLocked;
}

async function removeAnchor(productId: string): Promise<void> {
  const library = await findLibrary();
  if (!library) {
    return;
  }

  const anchor = findAnchor(library, productId);
  if (!anchor) {
    return;
  }

  const libraryWasLocked = library.locked;
  library.locked = false;
  anchor.locked = false;
  anchor.remove();
  library.locked = libraryWasLocked;
}

async function removeLibraryAnchors(): Promise<boolean> {
  const library = await findLibrary();
  if (!library) {
    return true;
  }

  const anchors = library.children.filter((child) => {
    return child.type === 'RECTANGLE' && child.getPluginData(PRODUCT_ID_KEY) !== '';
  });
  if (anchors.length === 0) {
    return true;
  }

  const libraryWasLocked = library.locked;
  library.locked = false;
  let removedAll = true;
  for (const anchor of anchors) {
    if (anchor.removed) {
      continue;
    }
    try {
      anchor.locked = false;
      anchor.remove();
    } catch {
      removedAll = false;
    }
  }
  if (!library.removed) {
    library.locked = libraryWasLocked;
  }
  return removedAll;
}

async function attachImage(productId: string, hash: string): Promise<{ rect: RectangleNode; created: boolean }> {
  const library = await ensureLibrary();
  const existing = findAnchor(library, productId);
  if (existing) {
    paintAnchor(existing, hash);
    return { rect: existing, created: false };
  }

  const rect = figma.createRectangle();
  rect.name = 'EcomFill image';
  rect.visible = false;
  rect.resize(1, 1);
  rect.fills = [imageFill(hash)];
  rect.setPluginData(PRODUCT_ID_KEY, productId);

  const libraryWasLocked = library.locked;
  try {
    library.locked = false;
    library.appendChild(rect);
    rect.locked = true;
  } catch (error) {
    rect.remove();
    throw error;
  } finally {
    library.locked = libraryWasLocked;
  }

  return { rect, created: true };
}

function restoreAnchor(rect: RectangleNode, previousHash: string | null, created: boolean): void {
  if (created || !previousHash) {
    discardAnchorRect(rect);
    return;
  }

  paintAnchor(rect, previousHash);
}

function discardAnchorRect(rect: RectangleNode): void {
  if (rect.removed) {
    return;
  }

  const parent = rect.parent;
  const library = parent && parent.type === 'FRAME' ? parent : null;
  if (library) {
    library.locked = false;
  }
  rect.locked = false;
  rect.remove();
  if (library && !library.removed) {
    library.locked = true;
  }
}

function settleUnsavedAnchor(rect: RectangleNode, created: boolean, productId: string): void {
  if (rect.removed) {
    return;
  }

  const saved = readCatalog().find((item) => item.id === productId);
  const parent = rect.parent;
  const library = parent && parent.type === 'FRAME' ? parent : null;
  const live = library ? findAnchor(library, productId) : null;
  if (saved && saved.imageHash) {
    const keeper = live && !live.removed ? live : rect;
    if (created && live && live.id !== rect.id) {
      discardAnchorRect(rect);
    }
    if (!keeper.removed) {
      paintAnchor(keeper, saved.imageHash);
    }
    return;
  }

  if (!saved && !created) {
    return;
  }

  discardAnchorRect(rect);
}

async function setProductImage(productId: string, bytes: Uint8Array): Promise<void> {
  const products = readCatalog();
  const product = products.find((item) => item.id === productId);
  if (!product) {
    postToUi({ type: 'image-error', id: productId, message: 'Could not find that product.' });
    return;
  }

  if (bytes.byteLength === 0) {
    postToUi({ type: 'image-error', id: productId, message: 'Use a PNG, JPEG, or GIF.' });
    return;
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    postToUi({ type: 'image-error', id: productId, message: 'The image is too large.' });
    return;
  }

  let image: Image;
  try {
    image = figma.createImage(bytes);
  } catch {
    postToUi({ type: 'image-error', id: productId, message: 'Use a PNG, JPEG, or GIF.' });
    return;
  }

  const previousHash = product.imageHash;
  const claim = beginManualImageEdit(productId);
  await enqueueProductImageWork(productId, async () => {
    if (!manualImageEditIsCurrent(productId, claim.serial)) {
      return;
    }

    let anchor: { rect: RectangleNode; created: boolean };
    try {
      anchor = await attachImage(productId, image.hash);
    } catch {
      restoreManualImageEdit(productId, claim.serial, claim.previous);
      postToUi({ type: 'image-error', id: productId, message: 'Could not save the image.' });
      return;
    }

    if (!manualImageEditIsCurrent(productId, claim.serial)) {
      settleUnsavedAnchor(anchor.rect, anchor.created, productId);
      return;
    }

    let nextProducts: Product[] | null;
    try {
      nextProducts = updateCatalog((latest) => {
        if (!manualImageEditIsCurrent(productId, claim.serial)) {
          return null;
        }
        const current = latest.find((item) => item.id === productId);
        if (!current) {
          return null;
        }
        return latest.map((item) => {
          if (item.id !== productId) {
            return item;
          }
          return { ...item, imageHash: image.hash };
        });
      });
    } catch (error) {
      restoreManualImageEdit(productId, claim.serial, claim.previous);
      const savedHash = readCatalog().find((item) => item.id === productId)?.imageHash ?? previousHash;
      restoreAnchor(anchor.rect, savedHash, anchor.created);
      postToUi({
        type: 'image-error',
        id: productId,
        message: isCatalogCapacityError(error) ? CATALOG_FULL_IMAGE_MESSAGE : 'Could not save the catalog.',
      });
      return;
    }

    if (!nextProducts) {
      if (!manualImageEditIsCurrent(productId, claim.serial)) {
        settleUnsavedAnchor(anchor.rect, anchor.created, productId);
        return;
      }
      clearManualImageEdit(productId);
      settleUnsavedAnchor(anchor.rect, anchor.created, productId);
      postToUi({ type: 'image-error', id: productId, message: 'Could not find that product.' });
      return;
    }

    postToUi({ type: 'product-image', id: productId, bytes });
    postToUi({ type: 'catalog-updated', products: nextProducts });
  });
}

async function removeProductImage(productId: string): Promise<void> {
  const products = readCatalog();
  const product = products.find((item) => item.id === productId);
  if (!product) {
    postToUi({ type: 'image-error', id: productId, message: 'Could not find that product.' });
    return;
  }

  if (!product.imageHash) {
    postToUi({ type: 'product-image', id: productId, bytes: null });
    return;
  }

  const claim = beginManualImageEdit(productId);
  const nextProducts = products.map((item) => {
    if (item.id !== productId) {
      return item;
    }
    return { ...item, imageHash: null };
  });

  try {
    writeCatalog(nextProducts);
  } catch {
    restoreManualImageEdit(productId, claim.serial, claim.previous);
    postToUi({ type: 'image-error', id: productId, message: 'Could not save the catalog.' });
    return;
  }

  try {
    await removeAnchor(productId);
  } catch {
    // The catalog already has no image. The hidden anchor can be removed later.
  }

  postToUi({ type: 'product-image', id: productId, bytes: null });
  postToUi({ type: 'catalog-updated', products: nextProducts });
}

async function publishImagePreviews(products: Product[]): Promise<void> {
  const missingIds: string[] = [];

  for (const product of products) {
    if (!product.imageHash) {
      continue;
    }

    const image = figma.getImageByHash(product.imageHash);
    if (!image) {
      missingIds.push(product.id);
      postToUi({ type: 'product-image', id: product.id, bytes: null });
      continue;
    }

    try {
      const bytes = await image.getBytesAsync();
      postToUi({ type: 'product-image', id: product.id, bytes });
    } catch {
      postToUi({ type: 'image-error', id: product.id, message: 'Could not load the image.' });
    }
  }

  if (missingIds.length === 0) {
    return;
  }

  const latestProducts = readCatalog();
  const nextProducts = latestProducts.map((product) => {
    if (!missingIds.includes(product.id)) {
      return product;
    }

    const original = products.find((item) => item.id === product.id);
    if (!original || product.imageHash !== original.imageHash) {
      return product;
    }

    return { ...product, imageHash: null };
  });

  try {
    writeCatalog(nextProducts);
  } catch {
    return;
  }
}

function createProduct(input: ProductInput): void {
  const name = input.name.trim();
  if (!name) {
    postToUi({ type: 'catalog-error', message: 'Name is required.' });
    return;
  }

  if (clearInFlight) {
    postToUi({ type: 'catalog-error', message: 'Could not save the catalog.' });
    return;
  }

  const product: Product = {
    id: createProductId(),
    name,
    price: input.price.trim(),
    category: input.category.trim(),
    description: input.description.trim(),
    imageHash: null,
  };
  const products = [product, ...readCatalog()];

  try {
    writeCatalog(products);
  } catch (error) {
    postToUi({
      type: 'catalog-error',
      message: isCatalogCapacityError(error) ? CATALOG_FULL_CREATE_MESSAGE : 'Could not save the catalog.',
    });
    return;
  }

  postToUi({ type: 'catalog-updated', products });
}

async function createProductWithImage(input: ProductInput, bytes: Uint8Array): Promise<void> {
  const name = input.name.trim();
  if (!name) {
    postToUi({ type: 'catalog-error', message: 'Name is required.' });
    return;
  }

  if (bytes.byteLength === 0) {
    postToUi({ type: 'create-product-error', message: 'Use a PNG, JPEG, GIF, or WebP.' });
    return;
  }

  if (bytes.byteLength > MAX_IMAGE_BYTES) {
    postToUi({ type: 'create-product-error', message: 'The image is too large.' });
    return;
  }

  const productId = createProductId();
  let image: Image;
  try {
    image = figma.createImage(bytes);
  } catch {
    postToUi({ type: 'create-product-error', message: 'Could not save the image.' });
    return;
  }

  let anchor: { rect: RectangleNode; created: boolean };
  try {
    anchor = await attachImage(productId, image.hash);
  } catch {
    postToUi({ type: 'create-product-error', message: 'Could not save the image.' });
    return;
  }

  if (clearInFlight) {
    try {
      restoreAnchor(anchor.rect, null, anchor.created);
    } catch {
      try {
        discardAnchorRect(anchor.rect);
      } catch {
        // The catalog clear owns the saved state. This new anchor could not be removed.
      }
    }
    postToUi({ type: 'catalog-error', message: 'Could not save the catalog.' });
    return;
  }

  const product: Product = {
    id: productId,
    name,
    price: input.price.trim(),
    category: input.category.trim(),
    description: input.description.trim(),
    imageHash: image.hash,
  };
  const products = [product, ...readCatalog()];

  try {
    writeCatalog(products);
  } catch (error) {
    try {
      restoreAnchor(anchor.rect, null, anchor.created);
    } catch {
      try {
        discardAnchorRect(anchor.rect);
      } catch {
        // The catalog write was rejected. The anchor could not be removed.
      }
    }
    postToUi({
      type: 'catalog-error',
      message: isCatalogCapacityError(error) ? CATALOG_FULL_CREATE_MESSAGE : 'Could not save the catalog.',
    });
    return;
  }

  postToUi({ type: 'catalog-updated', products });
  postToUi({ type: 'product-image', id: productId, bytes });
}

async function deleteProduct(id: string): Promise<void> {
  const products = readCatalog();
  const removed = products.find((product) => product.id === id);
  const nextProducts = products.filter((product) => product.id !== id);

  if (!removed) {
    postToUi({ type: 'catalog-updated', products });
    return;
  }

  try {
    writeCatalog(nextProducts);
  } catch {
    postToUi({ type: 'image-error', id, message: 'Could not save the catalog.' });
    return;
  }

  clearManualImageEdit(id);

  if (removed.imageHash) {
    try {
      await removeAnchor(id);
    } catch {
      // The product is already gone from the catalog. A leftover hidden anchor can be cleaned up later.
    }
  }

  postToUi({ type: 'catalog-updated', products: nextProducts });
}

const CLEAR_ANCHOR_WARNING = 'The catalog was cleared, but some image anchors could not be removed.';

async function clearCatalog(): Promise<void> {
  if (importInFlight || clearInFlight) {
    postToUi({ type: 'clear-catalog-result', cleared: false });
    return;
  }

  clearInFlight = true;
  try {
    const products = readCatalog();
    try {
      writeCatalog([]);
    } catch {
      postToUi({ type: 'clear-catalog-result', cleared: false, message: 'Could not save the catalog.' });
      return;
    }

    for (const product of products) {
      clearManualImageEdit(product.id);
    }

    let anchorsCleared = true;
    try {
      anchorsCleared = await removeLibraryAnchors();
    } catch {
      anchorsCleared = false;
    }

    postToUi({ type: 'catalog-updated', products: [] });
    if (anchorsCleared) {
      postToUi({ type: 'clear-catalog-result', cleared: true });
      return;
    }
    postToUi({ type: 'clear-catalog-result', cleared: true, message: CLEAR_ANCHOR_WARNING });
  } finally {
    clearInFlight = false;
  }
}

let templateRequestId = 0;

function nextTemplateRequest(): number {
  templateRequestId += 1;
  return templateRequestId;
}

function isCurrentTemplateRequest(requestId: number): boolean {
  return requestId === templateRequestId;
}

function emptyMapping(): LayerMapping {
  return { name: null, price: null, category: null, description: null, image: null };
}

function emptyResolvedMapping(): Record<TemplateField, ResolvedLayerRef | null> {
  return { name: null, price: null, category: null, description: null, image: null };
}

function isLayerRef(value: unknown): value is LayerRef {
  if (!isRecord(value)) {
    return false;
  }
  return typeof value.nodeId === 'string' && typeof value.layerName === 'string';
}

function readStoredMapping(node: BaseNode & PluginDataMixin): LayerMapping {
  const mapping = emptyMapping();
  const raw = node.getPluginData(MAPPING_KEY);
  if (!raw) {
    return mapping;
  }

  try {
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed)) {
      return mapping;
    }
    for (const field of TEMPLATE_FIELDS) {
      const ref: unknown = parsed[field];
      mapping[field] = isLayerRef(ref) ? { nodeId: ref.nodeId, layerName: ref.layerName } : null;
    }
  } catch {
    return emptyMapping();
  }

  return mapping;
}

function isImageLayer(node: SceneNode): boolean {
  return (
    node.type === 'RECTANGLE' ||
    node.type === 'ELLIPSE' ||
    node.type === 'POLYGON' ||
    node.type === 'STAR' ||
    node.type === 'VECTOR' ||
    node.type === 'BOOLEAN_OPERATION' ||
    node.type === 'FRAME' ||
    node.type === 'COMPONENT' ||
    node.type === 'INSTANCE'
  );
}

function collectLayers(root: SceneNode): TemplateLayer[] {
  const layers: TemplateLayer[] = [];

  const visit = (node: SceneNode, ancestors: string[]) => {
    const path = [...ancestors, node.name].join(' / ');
    const hasChildren = 'children' in node && node.children.length > 0;
    const isStructuralContainer =
      (node.type === 'FRAME' || node.type === 'COMPONENT') && hasChildren;
    if (node !== root && !isStructuralContainer) {
      if (node.type === 'TEXT') {
        layers.push({ id: node.id, name: node.name, path, kind: 'text', hidden: !node.visible });
      } else if (isImageLayer(node)) {
        layers.push({ id: node.id, name: node.name, path, kind: 'image', hidden: !node.visible });
      }
    }

    if (!('children' in node) || (node !== root && node.type === 'INSTANCE')) {
      return;
    }

    for (const child of node.children) {
      visit(child, [...ancestors, node.name]);
    }
  };

  visit(root, []);
  return layers;
}

async function loadOwningPage(node: BaseNode): Promise<void> {
  let current: BaseNode | null = node;
  while (current && current.type !== 'PAGE') {
    current = current.parent;
  }
  if (current && current.type === 'PAGE') {
    await current.loadAsync();
  }
}

type SelectedTemplate =
  | { status: 'empty' | 'invalid' | 'remote'; message: string }
  | { status: 'ready'; template: ComponentNode | FrameNode; kind: 'component' | 'frame' };

async function resolveSelection(): Promise<SelectedTemplate> {
  const selection = figma.currentPage.selection;
  if (selection.length === 0) {
    return { status: 'empty', message: 'Select a component or a frame.' };
  }
  if (selection.length > 1) {
    return { status: 'invalid', message: 'Select a single component or frame.' };
  }

  const node = selection[0];
  if (node.type === 'COMPONENT_SET') {
    return { status: 'invalid', message: 'Select one component variant or one frame.' };
  }

  if (node.type === 'INSTANCE') {
    const component = await node.getMainComponentAsync();
    if (!component) {
      return { status: 'invalid', message: 'This instance has no component to map.' };
    }
    if (component.remote) {
      return {
        status: 'remote',
        message: 'This component comes from a library. Map its layers in the source file.',
      };
    }
    await loadOwningPage(component);
    return { status: 'ready', template: component, kind: 'component' };
  }

  if (node.type === 'COMPONENT') {
    if (node.remote) {
      return {
        status: 'remote',
        message: 'This component comes from a library. Map its layers in the source file.',
      };
    }
    await loadOwningPage(node);
    return { status: 'ready', template: node, kind: 'component' };
  }

  if (node.type === 'FRAME') {
    if (node.getPluginData('role') === IMAGE_LIBRARY_ROLE) {
      return { status: 'invalid', message: 'Select a product component or frame.' };
    }
    await loadOwningPage(node);
    return { status: 'ready', template: node, kind: 'frame' };
  }

  return { status: 'invalid', message: 'Select a component or a frame.' };
}

function expectedLayerKind(field: TemplateField): TemplateLayerKind {
  return field === 'image' ? 'image' : 'text';
}

function reconcileMapping(stored: LayerMapping, layers: TemplateLayer[]): {
  mapping: LayerMapping;
  resolved: Record<TemplateField, ResolvedLayerRef | null>;
  changed: boolean;
} {
  const mapping = emptyMapping();
  const resolved = emptyResolvedMapping();
  const usedNodeIds = new Set<string>();
  let changed = false;

  for (const field of TEMPLATE_FIELDS) {
    const ref = stored[field];
    if (!ref) {
      continue;
    }

    const kind = expectedLayerKind(field);
    const byId = layers.find((layer) => layer.id === ref.nodeId && layer.kind === kind);
    if (byId && !usedNodeIds.has(byId.id)) {
      mapping[field] = { nodeId: byId.id, layerName: byId.name };
      resolved[field] = { nodeId: byId.id, layerName: byId.name, status: 'ok' };
      usedNodeIds.add(byId.id);
      if (byId.name !== ref.layerName) {
        changed = true;
      }
      continue;
    }

    const byName = layers.filter((layer) => {
      return layer.name === ref.layerName && layer.kind === kind && !usedNodeIds.has(layer.id);
    });
    if (byName.length === 1) {
      mapping[field] = { nodeId: byName[0].id, layerName: byName[0].name };
      resolved[field] = { nodeId: byName[0].id, layerName: byName[0].name, status: 'ok' };
      usedNodeIds.add(byName[0].id);
      changed = true;
      continue;
    }

    mapping[field] = { nodeId: ref.nodeId, layerName: ref.layerName };
    resolved[field] = { nodeId: ref.nodeId, layerName: ref.layerName, status: 'missing' };
  }

  return { mapping, resolved, changed };
}

function assignMapping(
  stored: LayerMapping,
  field: TemplateField,
  nodeId: string | null,
  layers: TemplateLayer[],
): { mapping: LayerMapping } | { error: string } {
  const mapping = emptyMapping();
  for (const key of TEMPLATE_FIELDS) {
    const ref = stored[key];
    mapping[key] = ref ? { nodeId: ref.nodeId, layerName: ref.layerName } : null;
  }

  if (nodeId === null) {
    mapping[field] = null;
    return { mapping };
  }

  const layer = layers.find((item) => item.id === nodeId);
  if (!layer) {
    return { error: 'That layer is no longer in the selection.' };
  }
  if (layer.kind !== expectedLayerKind(field)) {
    return { error: 'That layer cannot be used for this field.' };
  }

  for (const key of TEMPLATE_FIELDS) {
    const ref = mapping[key];
    if (ref && ref.nodeId === nodeId) {
      mapping[key] = null;
    }
  }
  mapping[field] = { nodeId: layer.id, layerName: layer.name };
  return { mapping };
}

function templateStateFrom(
  requestId: number,
  resolved: SelectedTemplate,
  layers: TemplateLayer[],
  mapping: Record<TemplateField, ResolvedLayerRef | null>,
  notice: string,
): TemplateState {
  if (resolved.status !== 'ready') {
    return {
      requestId,
      status: resolved.status,
      message: resolved.message,
      notice: '',
      template: null,
      layers: [],
      mapping: emptyResolvedMapping(),
    };
  }

  return {
    requestId,
    status: 'ready',
    message: '',
    notice,
    template: { id: resolved.template.id, name: resolved.template.name, kind: resolved.kind },
    layers,
    mapping,
  };
}

function postTemplateState(state: TemplateState): void {
  postToUi({ type: 'template-state', state });
}

async function postResolvedTemplate(requestId: number, notice = ''): Promise<void> {
  const resolved = await resolveSelection();
  if (!isCurrentTemplateRequest(requestId)) {
    return;
  }
  if (resolved.status !== 'ready') {
    postTemplateState(templateStateFrom(requestId, resolved, [], emptyResolvedMapping(), ''));
    return;
  }

  const layers = collectLayers(resolved.template);
  const reconciled = reconcileMapping(readStoredMapping(resolved.template), layers);
  if (reconciled.changed && isCurrentTemplateRequest(requestId)) {
    try {
      resolved.template.setPluginData(MAPPING_KEY, JSON.stringify(reconciled.mapping));
    } catch {
      // The repaired ids stay visible for this session. The previous plugin data remains if the write fails.
    }
  }
  if (!isCurrentTemplateRequest(requestId)) {
    return;
  }

  postTemplateState(templateStateFrom(requestId, resolved, layers, reconciled.resolved, notice));
}

function publishTemplateState(): void {
  const requestId = nextTemplateRequest();
  void postResolvedTemplate(requestId);
}

async function setLayerMapping(field: TemplateField, nodeId: string | null): Promise<void> {
  const requestId = nextTemplateRequest();
  const resolved = await resolveSelection();
  if (!isCurrentTemplateRequest(requestId)) {
    return;
  }
  if (resolved.status !== 'ready') {
    postTemplateState(templateStateFrom(requestId, resolved, [], emptyResolvedMapping(), ''));
    return;
  }

  const layers = collectLayers(resolved.template);
  const stored = readStoredMapping(resolved.template);
  const assigned = assignMapping(stored, field, nodeId, layers);
  if ('error' in assigned) {
    if (!isCurrentTemplateRequest(requestId)) {
      return;
    }
    const reconciled = reconcileMapping(stored, layers);
    postTemplateState(templateStateFrom(requestId, resolved, layers, reconciled.resolved, assigned.error));
    return;
  }

  const latest = await resolveSelection();
  if (!isCurrentTemplateRequest(requestId) || latest.status !== 'ready' || latest.template.id !== resolved.template.id) {
    return;
  }

  try {
    latest.template.setPluginData(MAPPING_KEY, JSON.stringify(assigned.mapping));
  } catch {
    if (!isCurrentTemplateRequest(requestId)) {
      return;
    }
    const reconciled = reconcileMapping(readStoredMapping(latest.template), collectLayers(latest.template));
    postTemplateState(
      templateStateFrom(requestId, latest, collectLayers(latest.template), reconciled.resolved, 'Could not save the layer mapping.'),
    );
    return;
  }

  if (!isCurrentTemplateRequest(requestId)) {
    return;
  }
  const savedLayers = collectLayers(latest.template);
  const saved = reconcileMapping(assigned.mapping, savedLayers);
  postTemplateState(templateStateFrom(requestId, latest, savedLayers, saved.resolved, ''));
}

type TextTemplateField = (typeof TEXT_TEMPLATE_FIELDS)[number];

type TextTarget = {
  field: TextTemplateField;
  path: number[];
  layerName: string;
  nodeId: string;
};

type CardTemplate = FrameNode | ComponentNode;

type CardCopy = FrameNode | InstanceNode;

type ImageTarget = {
  path: number[];
  layerName: string;
  nodeId: string;
};

type PreparedCards = {
  template: CardTemplate;
  templateId: string;
  selectionId: string;
  products: Product[];
  targets: TextTarget[];
  image: ImageTarget | null;
};

const SELECTION_CHANGED = 'The selection changed. Review the template and try again.';

const TEXT_FIELD_LABELS: Record<TextTemplateField, string> = {
  name: 'Name',
  price: 'Price',
  category: 'Category',
  description: 'Description',
};

let generationInFlight = false;

function textFieldLabel(field: TextTemplateField): string {
  return TEXT_FIELD_LABELS[field];
}

function indexPath(root: SceneNode, targetId: string): number[] | null {
  const visit = (node: SceneNode, path: number[]): number[] | null => {
    if (node.id === targetId) {
      return path;
    }
    if (!('children' in node) || (node !== root && node.type === 'INSTANCE')) {
      return null;
    }
    for (let index = 0; index < node.children.length; index += 1) {
      const found = visit(node.children[index], path.concat(index));
      if (found) {
        return found;
      }
    }
    return null;
  };

  return visit(root, []);
}

function nodeAtPath(root: SceneNode, path: number[], unlock: boolean): SceneNode | null {
  let current = root;
  if (unlock && current.locked) {
    current.locked = false;
  }
  for (const index of path) {
    if (!('children' in current) || index < 0 || index >= current.children.length) {
      return null;
    }
    current = current.children[index];
    if (unlock && current.locked) {
      current.locked = false;
    }
  }
  return current;
}

function textTargets(template: CardTemplate): { targets: TextTarget[] } | { error: string } {
  const reconciled = reconcileMapping(readStoredMapping(template), collectLayers(template));
  const targets: TextTarget[] = [];
  const missing: string[] = [];

  for (const field of TEXT_TEMPLATE_FIELDS) {
    const ref = reconciled.resolved[field];
    if (!ref) {
      continue;
    }
    const path = indexPath(template, ref.nodeId);
    const node = path ? nodeAtPath(template, path, false) : null;
    if (ref.status !== 'ok' || !path || !node || node.type !== 'TEXT' || node.id !== ref.nodeId) {
      missing.push(textFieldLabel(field));
      continue;
    }
    targets.push({ field, path, layerName: node.name, nodeId: node.id });
  }

  if (missing.length === 1) {
    return { error: `The ${missing[0]} layer is missing.` };
  }
  if (missing.length > 1) {
    return { error: `These layers are missing: ${missing.join(', ')}.` };
  }
  if (targets.length === 0) {
    return { error: 'Map at least one text field.' };
  }
  return { targets };
}

function imageTarget(template: CardTemplate): { target: ImageTarget | null } | { error: string } {
  const ref = reconcileMapping(readStoredMapping(template), collectLayers(template)).resolved.image;
  if (!ref) {
    return { target: null };
  }

  const path = indexPath(template, ref.nodeId);
  const node = path ? nodeAtPath(template, path, false) : null;
  if (ref.status !== 'ok' || !path || !node || !isImageLayer(node) || node.id !== ref.nodeId) {
    return { error: 'The Image layer is missing.' };
  }

  return { target: { path, layerName: node.name, nodeId: node.id } };
}

function confirmImageTarget(template: CardTemplate, target: ImageTarget | null): ImageTarget | null {
  if (!target) {
    return null;
  }

  const node = nodeAtPath(template, target.path, false);
  if (!node || !isImageLayer(node) || node.id !== target.nodeId || node.name !== target.layerName) {
    throw new Error('Could not match the Image layer.');
  }
  return target;
}

function rememberFont(fonts: FontName[], seen: Set<string>, font: FontName): void {
  const key = `${font.family}\n${font.style}`;
  if (seen.has(key)) {
    return;
  }
  seen.add(key);
  fonts.push(font);
}

async function loadTargetFonts(template: CardTemplate, targets: TextTarget[]): Promise<void> {
  const fonts: FontName[] = [];
  const seen = new Set<string>();
  for (const target of targets) {
    const node = nodeAtPath(template, target.path, false);
    if (!node || node.type !== 'TEXT' || node.id !== target.nodeId) {
      throw new Error(`Could not match the ${textFieldLabel(target.field)} layer.`);
    }
    if (node.fontName === figma.mixed) {
      const segments = node.getStyledTextSegments(['fontName']);
      if (segments.length === 0) {
        throw new Error('Could not load the fonts for this template.');
      }
      for (const segment of segments) {
        rememberFont(fonts, seen, segment.fontName);
      }
      continue;
    }
    rememberFont(fonts, seen, node.fontName);
  }
  for (const font of fonts) {
    await figma.loadFontAsync(font);
  }
}

function confirmTargets(template: CardTemplate, targets: TextTarget[]): TextTarget[] {
  return targets.map((target) => {
    const node = nodeAtPath(template, target.path, false);
    if (!node || node.type !== 'TEXT' || node.id !== target.nodeId || node.name !== target.layerName) {
      throw new Error(`Could not match the ${textFieldLabel(target.field)} layer.`);
    }
    return target;
  });
}

function readSelectionId(): string | null {
  const selection = figma.currentPage.selection;
  if (selection.length !== 1) {
    return null;
  }
  return selection[0].id;
}

function selectionMatches(selectionId: string): boolean {
  return readSelectionId() === selectionId;
}

function acceptedTemplate(
  resolved: SelectedTemplate,
  templateId: string,
  selectionId: string,
): { template: CardTemplate } | { error: string } {
  if (!selectionMatches(selectionId)) {
    return { error: SELECTION_CHANGED };
  }
  if (resolved.status !== 'ready') {
    return { error: resolved.message };
  }
  if (resolved.template.type !== 'FRAME' && resolved.template.type !== 'COMPONENT') {
    return { error: 'Select a frame or a component to generate cards.' };
  }
  if (resolved.template.id !== templateId) {
    return { error: SELECTION_CHANGED };
  }
  return { template: resolved.template };
}

async function prepareCards(templateId: string, productIds: string[]): Promise<PreparedCards | { error: string }> {
  const selectionId = readSelectionId();
  if (!selectionId) {
    return { error: 'Select a frame or a component to generate cards.' };
  }

  const resolved = await resolveSelection();
  const accepted = acceptedTemplate(resolved, templateId, selectionId);
  if ('error' in accepted) {
    return accepted;
  }
  if (readCatalog().length === 0) {
    return { error: 'Add a product before generating cards.' };
  }
  if (productIds.length === 0) {
    return { error: 'Select a product before generating cards.' };
  }

  const located = textTargets(accepted.template);
  if ('error' in located) {
    return located;
  }

  try {
    await loadTargetFonts(accepted.template, located.targets);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return { error: message || 'Could not load the fonts for this template.' };
  }
  if (!selectionMatches(selectionId)) {
    return { error: SELECTION_CHANGED };
  }

  const latest = await resolveSelection();
  const confirmed = acceptedTemplate(latest, templateId, selectionId);
  if ('error' in confirmed) {
    return confirmed;
  }

  const catalog = readCatalog();
  if (catalog.length === 0) {
    return { error: 'Add a product before generating cards.' };
  }
  const requestedIds = new Set(productIds);
  const products = catalog.filter((product) => requestedIds.has(product.id));
  if (products.length === 0) {
    return { error: 'Select a product before generating cards.' };
  }

  const picture = imageTarget(confirmed.template);
  if ('error' in picture) {
    return picture;
  }

  return {
    template: confirmed.template,
    templateId: confirmed.template.id,
    selectionId,
    products,
    targets: located.targets,
    image: picture.target,
  };
}

const PLACEHOLDER_GRAY: RGB = { r: 243 / 255, g: 244 / 255, b: 246 / 255 };

function usableImageHash(product: Product): string | null {
  if (!product.imageHash) {
    return null;
  }
  return figma.getImageByHash(product.imageHash) ? product.imageHash : null;
}

function copiedImagePaint(paint: ImagePaint, hash: string): ImagePaint {
  return { ...paint, imageHash: hash };
}

function applyImageHash(node: SceneNode, hash: string): void {
  if (!('fills' in node) || node.fills === figma.mixed) {
    throw new Error('Could not apply the image.');
  }

  let found = false;
  const fills = node.fills.map((paint) => {
    if (paint.type !== 'IMAGE') {
      return paint;
    }
    found = true;
    return copiedImagePaint(paint, hash);
  });
  if (!found) {
    fills.push({ type: 'IMAGE', imageHash: hash, scaleMode: 'FIT' });
  }
  node.fills = fills;
}

function applyPlaceholder(node: SceneNode, icon: Image): void {
  if (!('fills' in node) || node.fills === figma.mixed) {
    throw new Error('Could not apply the image.');
  }

  node.fills = [
    { type: 'SOLID', color: PLACEHOLDER_GRAY },
    { type: 'IMAGE', imageHash: icon.hash, scaleMode: 'FIT' },
  ];
}

function applyProductImage(card: CardCopy, product: Product, target: ImageTarget, placeholder: Image | null): void {
  const node = nodeAtPath(card, target.path, true);
  if (!node || !isImageLayer(node) || node.name !== target.layerName) {
    throw new Error('Could not match the Image layer in the copy.');
  }

  const hash = usableImageHash(product);
  if (!hash) {
    if (!placeholder) {
      throw new Error('Could not create the image placeholder.');
    }
    applyPlaceholder(node, placeholder);
    return;
  }
  applyImageHash(node, hash);
}

async function createPlaceholderIcon(): Promise<Image> {
  const svg = [
    '<svg xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 96 96" width="96" height="96">',
    '<g transform="translate(24 24)">',
    '<rect x="5" y="8" width="38" height="32" rx="4" stroke="#B0B7C3" stroke-width="2.5"/>',
    '<circle cx="17" cy="19" r="3.5" stroke="#B0B7C3" stroke-width="2.5"/>',
    '<path d="M7 34l11-10 7 7 6-6 10 11" stroke="#B0B7C3" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"/>',
    '</g>',
    '</svg>',
  ].join('');
  const frame = figma.createNodeFromSvg(svg);
  frame.visible = false;
  try {
    frame.visible = true;
    frame.x = -10000;
    const bytes = await frame.exportAsync({ format: 'PNG', constraint: { type: 'WIDTH', value: 256 } });
    return figma.createImage(bytes);
  } finally {
    if (!frame.removed) {
      frame.remove();
    }
  }
}

function applyProductText(card: CardCopy, product: Product, targets: TextTarget[]): void {
  for (const target of targets) {
    const node = nodeAtPath(card, target.path, true);
    if (!node || node.type !== 'TEXT' || node.name !== target.layerName) {
      throw new Error(`Could not match the ${textFieldLabel(target.field)} layer in the copy.`);
    }
    node.characters = product[target.field];
  }
}

function verifyCardGrid(container: FrameNode, count: number, columns: GridColumns): void {
  if (container.children.length !== count || count === 0) {
    throw new Error('Could not generate the cards.');
  }
  const first = container.children[0];
  const cardWidth = first.width;
  const cardHeight = first.height;
  for (let index = 0; index < container.children.length; index += 1) {
    const card = container.children[index];
    if (card.parent !== container || !card.visible) {
      throw new Error('Could not generate the cards.');
    }
    if (Math.abs(card.width - cardWidth) > 0.5 || Math.abs(card.height - cardHeight) > 0.5) {
      throw new Error('The cards could not be arranged in a grid.');
    }
    const column = index % columns;
    const row = Math.floor(index / columns);
    const expectedX = first.x + column * (cardWidth + CARD_GAP);
    const expectedY = first.y + row * (cardHeight + CARD_GAP);
    if (Math.abs(card.x - expectedX) > 0.5 || Math.abs(card.y - expectedY) > 0.5) {
      throw new Error('The cards could not be arranged in a grid.');
    }
  }
}

function discardGenerated(container: FrameNode, loose: SceneNode[]): void {
  for (const card of loose) {
    if (!card.removed && card.parent !== container) {
      card.remove();
    }
  }
  if (!container.removed) {
    container.remove();
  }
}

function placeCardRow(container: FrameNode, anchor: FrameNode | ComponentNode | InstanceNode): void {
  const bounds = anchor.absoluteBoundingBox;
  if (bounds) {
    container.x = bounds.x + bounds.width + CARD_OFFSET;
    container.y = bounds.y;
    return;
  }
  container.x = anchor.x + anchor.width + CARD_OFFSET;
  container.y = anchor.y;
}

function selectedTemplateMatches(node: SceneNode, prepared: PreparedCards): boolean {
  if (prepared.template.id !== prepared.templateId) {
    return false;
  }
  if (node.type === 'FRAME' || node.type === 'COMPONENT') {
    return node.id === prepared.templateId;
  }
  return node.type === 'INSTANCE' && prepared.template.type === 'COMPONENT';
}

async function createCards(prepared: PreparedCards, columns: GridColumns): Promise<{ created: number; error?: string }> {
  const selection = figma.currentPage.selection;
  const anchor = selection.length === 1 ? selection[0] : null;
  if (!anchor || anchor.id !== prepared.selectionId || !selectedTemplateMatches(anchor, prepared)) {
    return { created: 0, error: SELECTION_CHANGED };
  }
  if (anchor.type !== 'FRAME' && anchor.type !== 'COMPONENT' && anchor.type !== 'INSTANCE') {
    return { created: 0, error: SELECTION_CHANGED };
  }

  let targets: TextTarget[];
  let image: ImageTarget | null;
  try {
    targets = confirmTargets(prepared.template, prepared.targets);
    image = confirmImageTarget(prepared.template, prepared.image);
  } catch (error) {
    const message = error instanceof Error ? error.message : '';
    return { created: 0, error: message || 'Could not match the mapped layers.' };
  }

  let placeholder: Image | null = null;
  if (image && prepared.products.some((product) => usableImageHash(product) === null)) {
    try {
      placeholder = await createPlaceholderIcon();
    } catch {
      return { created: 0, error: 'Could not create the image placeholder.' };
    }
    const current = figma.currentPage.selection;
    const currentAnchor = current.length === 1 ? current[0] : null;
    if (!currentAnchor || currentAnchor.id !== prepared.selectionId || !selectedTemplateMatches(currentAnchor, prepared)) {
      return { created: 0, error: SELECTION_CHANGED };
    }
  }

  const container = figma.createFrame();
  container.visible = false;
  container.name = `EcomFill · ${prepared.template.name}`;
  container.fills = [];
  container.clipsContent = false;
  container.layoutMode = 'HORIZONTAL';
  container.layoutWrap = 'WRAP';
  container.primaryAxisSizingMode = 'FIXED';
  container.counterAxisSizingMode = 'AUTO';
  container.primaryAxisAlignItems = 'MIN';
  container.counterAxisAlignItems = 'MIN';
  container.itemSpacing = CARD_GAP;
  container.counterAxisSpacing = CARD_GAP;
  container.paddingLeft = 0;
  container.paddingRight = 0;
  container.paddingTop = 0;
  container.paddingBottom = 0;

  const loose: CardCopy[] = [];
  try {
    for (const product of prepared.products) {
      const card = prepared.template.type === 'FRAME' ? prepared.template.clone() : prepared.template.createInstance();
      card.visible = false;
      loose.push(card);
      container.appendChild(card);
      card.layoutSizingHorizontal = 'FIXED';
      card.layoutSizingVertical = 'FIXED';
      applyProductText(card, product, targets);
      if (image) {
        applyProductImage(card, product, image, placeholder);
      }
      card.name = product.name;
    }
    const firstCard = container.children[0];
    if (!firstCard) {
      throw new Error('Could not generate the cards.');
    }
    const usedColumns = Math.min(columns, container.children.length);
    const width = usedColumns * firstCard.width + (usedColumns - 1) * CARD_GAP;
    container.resize(width, container.height);
    container.primaryAxisSizingMode = 'FIXED';
    container.counterAxisSizingMode = 'AUTO';
    for (const card of container.children) {
      card.visible = true;
    }
    container.visible = true;
    verifyCardGrid(container, prepared.products.length, columns);
    prepared.products.forEach((product, index) => {
      const card = container.children[index];
      try {
        card.setPluginData(MAPPING_KEY, '');
        card.setPluginData('role', GENERATED_CARD_ROLE);
        card.setPluginData(PRODUCT_ID_KEY, product.id);
        card.setPluginData(GENERATED_TEMPLATE_KEY, prepared.template.id);
      } catch {
        throw new Error('Could not save the generated cards.');
      }
    });
    placeCardRow(container, anchor);
    for (const card of container.children) {
      card.visible = true;
    }
    container.visible = true;
    figma.viewport.scrollAndZoomIntoView([container]);
    return { created: prepared.products.length };
  } catch (error) {
    discardGenerated(container, loose);
    const message = error instanceof Error ? error.message : '';
    return { created: 0, error: message || 'Could not generate the cards.' };
  }
}

async function generateCards(templateId: string, productIds: string[], columns: GridColumns): Promise<void> {
  if (generationInFlight) {
    return;
  }
  generationInFlight = true;
  try {
    const prepared = await prepareCards(templateId, productIds);
    if ('error' in prepared) {
      postToUi({ type: 'generate-result', created: 0, error: prepared.error });
      return;
    }
    const result = await createCards(prepared, columns);
    postToUi({ type: 'generate-result', created: result.created, error: result.error });
  } catch {
    postToUi({ type: 'generate-result', created: 0, error: 'Could not generate the cards.' });
  } finally {
    generationInFlight = false;
  }
}

figma.on('selectionchange', () => {
  publishTemplateState();
});

figma.ui.onmessage = (message: unknown) => {
  if (!isUiMessage(message)) {
    return;
  }

  if (message.type === 'ui-ready') {
    const products = readCatalog();
    postToUi({ type: 'plugin-ready' });
    postToUi({ type: 'catalog-updated', products });
    void publishImagePreviews(products);
    publishTemplateState();
    return;
  }

  if (message.type === 'close-plugin') {
    figma.closePlugin();
    return;
  }

  if (message.type === 'create-product') {
    if (message.image instanceof Uint8Array) {
      void createProductWithImage(message.product, message.image);
      return;
    }
    createProduct(message.product);
    return;
  }

  if (message.type === 'import-csv') {
    void importCsvWithImages(message.csv);
    return;
  }

  if (message.type === 'import-excel') {
    void importExcelWithImages(message);
    return;
  }

  if (message.type === 'resized-downloaded-image') {
    settleDownloadResize(message.requestId, message.bytes);
    return;
  }

  if (message.type === 'set-product-image') {
    void setProductImage(message.id, message.bytes);
    return;
  }

  if (message.type === 'remove-product-image') {
    void removeProductImage(message.id);
    return;
  }

  if (message.type === 'set-layer-mapping') {
    void setLayerMapping(message.field, message.nodeId);
    return;
  }

  if (message.type === 'generate-cards') {
    void generateCards(message.templateId, message.productIds, gridColumns(message.columns));
    return;
  }

  if (message.type === 'clear-catalog') {
    void clearCatalog();
    return;
  }

  void deleteProduct(message.id);
};
