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

type UiToMainMessage =
  | { type: 'ui-ready' }
  | { type: 'close-plugin' }
  | { type: 'create-product'; product: ProductInput }
  | { type: 'delete-product'; id: string }
  | { type: 'import-csv'; csv: string }
  | { type: 'set-product-image'; id: string; bytes: Uint8Array }
  | { type: 'remove-product-image'; id: string }
  | { type: 'set-layer-mapping'; field: TemplateField; nodeId: string | null }
  | { type: 'generate-cards'; templateId: string; productIds: string[] };

type MainToUiMessage =
  | { type: 'plugin-ready' }
  | { type: 'catalog-updated'; products: Product[] }
  | { type: 'catalog-error'; message: string }
  | { type: 'import-result'; imported: number; skipped: SkippedCsvRow[]; error?: string }
  | { type: 'product-image'; id: string; bytes: Uint8Array | null }
  | { type: 'image-error'; id: string; message: string }
  | { type: 'template-state'; state: TemplateState }
  | { type: 'generate-result'; created: number; error?: string };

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
const GRID_COLUMNS = 3;
const CARD_OFFSET = 80;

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

  if (value.type === 'set-layer-mapping') {
    return isTemplateField(value.field) && (value.nodeId === null || typeof value.nodeId === 'string');
  }

  if (value.type === 'generate-cards') {
    return typeof value.templateId === 'string' && isStringList(value.productIds);
  }

  return false;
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
    if (node.type === 'TEXT') {
      layers.push({ id: node.id, name: node.name, path, kind: 'text', hidden: !node.visible });
    } else if (isImageLayer(node)) {
      layers.push({ id: node.id, name: node.name, path, kind: 'image', hidden: !node.visible });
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

function verifyCardGrid(container: FrameNode, count: number): void {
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
    const column = index % GRID_COLUMNS;
    const row = Math.floor(index / GRID_COLUMNS);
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

async function createCards(prepared: PreparedCards): Promise<{ created: number; error?: string }> {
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
    const columns = Math.min(GRID_COLUMNS, container.children.length);
    const width = columns * firstCard.width + (columns - 1) * CARD_GAP;
    container.resize(width, container.height);
    container.primaryAxisSizingMode = 'FIXED';
    container.counterAxisSizingMode = 'AUTO';
    for (const card of container.children) {
      card.visible = true;
    }
    container.visible = true;
    verifyCardGrid(container, prepared.products.length);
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

async function generateCards(templateId: string, productIds: string[]): Promise<void> {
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
    const result = await createCards(prepared);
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

  if (message.type === 'set-layer-mapping') {
    void setLayerMapping(message.field, message.nodeId);
    return;
  }

  if (message.type === 'generate-cards') {
    void generateCards(message.templateId, message.productIds);
    return;
  }

  void deleteProduct(message.id);
};
