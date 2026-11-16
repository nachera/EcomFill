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

type UiToMainMessage =
  | { type: 'ui-ready' }
  | { type: 'close-plugin' }
  | { type: 'create-product'; product: ProductInput }
  | { type: 'delete-product'; id: string }
  | { type: 'import-csv'; csv: string }
  | { type: 'set-product-image'; id: string; bytes: Uint8Array }
  | { type: 'remove-product-image'; id: string };

type MainToUiMessage =
  | { type: 'plugin-ready' }
  | { type: 'catalog-updated'; products: Product[] }
  | { type: 'catalog-error'; message: string }
  | { type: 'import-result'; imported: number; skipped: SkippedCsvRow[]; error?: string }
  | { type: 'product-image'; id: string; bytes: Uint8Array | null }
  | { type: 'image-error'; id: string; message: string };

const UI_WIDTH = 360;
const UI_HEIGHT = 640;
const CATALOG_KEY = 'catalog';
const IMAGE_LIBRARY_KEY = 'imageLibraryNodeId';
const IMAGE_LIBRARY_ROLE = 'image-library';
const PRODUCT_ID_KEY = 'productId';
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;

figma.showUI(__html__, {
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
    return isProductInput(value.product);
  }

  if (value.type === 'delete-product') {
    return typeof value.id === 'string';
  }

  if (value.type === 'import-csv') {
    return typeof value.csv === 'string';
  }

  if (value.type === 'set-product-image') {
    return typeof value.id === 'string' && value.bytes instanceof Uint8Array;
  }

  if (value.type === 'remove-product-image') {
    return typeof value.id === 'string';
  }

  return false;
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

function writeCatalog(products: Product[]): void {
  figma.root.setPluginData(CATALOG_KEY, JSON.stringify(products));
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

function importCsv(csv: string): void {
  const parsed = parseCsvDocument(csv);
  if ('error' in parsed) {
    postImportResult(0, [], parsed.error);
    return;
  }

  const headerIndex = parsed.records.findIndex((record) => !isBlankRecord(record.fields));
  if (headerIndex === -1) {
    postImportResult(0, [], 'The file is empty.');
    return;
  }

  const header = parsed.records[headerIndex];
  const nameIndex = columnIndex(header.fields, 'name');
  if (nameIndex === -1) {
    postImportResult(0, [], 'The file needs a header row with a name column.');
    return;
  }

  const priceIndex = columnIndex(header.fields, 'price');
  const categoryIndex = columnIndex(header.fields, 'category');
  const descriptionIndex = columnIndex(header.fields, 'description');
  const columnCount = header.fields.length;
  const skipped: SkippedCsvRow[] = [];
  const inputs: ProductInput[] = [];

  for (const record of parsed.records.slice(headerIndex + 1)) {
    if (isBlankRecord(record.fields)) {
      continue;
    }

    const hasExtraValue = record.fields.slice(columnCount).some((field) => field.trim() !== '');
    if (hasExtraValue) {
      skipped.push({
        row: record.startLine,
        reason: 'The number of columns does not match the header.',
      });
      continue;
    }

    const name = fieldAt(record.fields, nameIndex).trim();
    if (!name) {
      skipped.push({ row: record.startLine, reason: 'Name is required.' });
      continue;
    }

    inputs.push({
      name,
      price: fieldAt(record.fields, priceIndex).trim(),
      category: fieldAt(record.fields, categoryIndex).trim(),
      description: fieldAt(record.fields, descriptionIndex).trim(),
    });
  }

  if (inputs.length === 0) {
    const error = skipped.length === 0 ? 'The file has no products to import.' : undefined;
    postImportResult(0, skipped, error);
    return;
  }

  const existingProducts = readCatalog();
  const importedProducts = inputs.map((input, index) => ({
    id: createImportedProductId(index),
    name: input.name,
    price: input.price,
    category: input.category,
    description: input.description,
    imageHash: null,
  }));
  const nextProducts = [...importedProducts, ...existingProducts];

  try {
    writeCatalog(nextProducts);
  } catch {
    postImportResult(0, [], 'Could not save the catalog.');
    return;
  }

  postImportResult(importedProducts.length, skipped);
  postToUi({ type: 'catalog-updated', products: nextProducts });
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
    const parent = rect.parent;
    if (parent && parent.type === 'FRAME') {
      parent.locked = false;
    }
    rect.locked = false;
    rect.remove();
    if (parent && parent.type === 'FRAME') {
      parent.locked = true;
    }
    return;
  }

  paintAnchor(rect, previousHash);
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
  let anchor: { rect: RectangleNode; created: boolean } | null = null;
  try {
    anchor = await attachImage(productId, image.hash);
  } catch {
    postToUi({ type: 'image-error', id: productId, message: 'Could not save the image.' });
    return;
  }

  const nextProducts = products.map((item) => {
    if (item.id !== productId) {
      return item;
    }
    return { ...item, imageHash: image.hash };
  });

  try {
    writeCatalog(nextProducts);
  } catch {
    restoreAnchor(anchor.rect, previousHash, anchor.created);
    postToUi({ type: 'image-error', id: productId, message: 'Could not save the catalog.' });
    return;
  }

  postToUi({ type: 'product-image', id: productId, bytes });
  postToUi({ type: 'catalog-updated', products: nextProducts });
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

  const nextProducts = products.map((item) => {
    if (item.id !== productId) {
      return item;
    }
    return { ...item, imageHash: null };
  });

  try {
    writeCatalog(nextProducts);
  } catch {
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
  } catch {
    postToUi({ type: 'catalog-error', message: 'Could not save the catalog.' });
    return;
  }

  postToUi({ type: 'catalog-updated', products });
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
    postToUi({ type: 'catalog-error', message: 'Could not save the catalog.' });
    return;
  }

  if (removed.imageHash) {
    try {
      await removeAnchor(id);
    } catch {
      // The product is already gone from the catalog. A leftover hidden anchor can be cleaned up later.
    }
  }

  postToUi({ type: 'catalog-updated', products: nextProducts });
}

figma.ui.onmessage = (message: unknown) => {
  if (!isUiMessage(message)) {
    return;
  }

  if (message.type === 'ui-ready') {
    const products = readCatalog();
    postToUi({ type: 'plugin-ready' });
    postToUi({ type: 'catalog-updated', products });
    void publishImagePreviews(products);
    return;
  }

  if (message.type === 'close-plugin') {
    figma.closePlugin();
    return;
  }

  if (message.type === 'create-product') {
    createProduct(message.product);
    return;
  }

  if (message.type === 'import-csv') {
    importCsv(message.csv);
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

  void deleteProduct(message.id);
};
