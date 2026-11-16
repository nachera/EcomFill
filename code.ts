// EcomFill main thread. This file is the only code with access to the Figma document.
// The UI iframe in ui.html talks to this thread through plugin messages.

type Product = {
  id: string;
  name: string;
  price: string;
  category: string;
  description: string;
};

type ProductInput = {
  name: string;
  price: string;
  category: string;
  description: string;
};

type UiToMainMessage =
  | { type: 'ui-ready' }
  | { type: 'close-plugin' }
  | { type: 'create-product'; product: ProductInput }
  | { type: 'delete-product'; id: string };

type MainToUiMessage =
  | { type: 'plugin-ready' }
  | { type: 'catalog-updated'; products: Product[] }
  | { type: 'catalog-error'; message: string };

const UI_WIDTH = 360;
const UI_HEIGHT = 640;
const CATALOG_KEY = 'catalog';

figma.showUI(__html__, {
  width: UI_WIDTH,
  height: UI_HEIGHT,
  themeColors: false,
});

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isProduct(value: unknown): value is Product {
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

  return false;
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

    return parsed.filter(isProduct).map((product) => ({
      id: product.id,
      name: product.name,
      price: product.price,
      category: product.category,
      description: product.description,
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

function deleteProduct(id: string): void {
  const products = readCatalog();
  const nextProducts = products.filter((product) => product.id !== id);

  if (nextProducts.length === products.length) {
    postToUi({ type: 'catalog-updated', products });
    return;
  }

  try {
    writeCatalog(nextProducts);
  } catch {
    postToUi({ type: 'catalog-error', message: 'Could not save the catalog.' });
    return;
  }

  postToUi({ type: 'catalog-updated', products: nextProducts });
}

figma.ui.onmessage = (message: unknown) => {
  if (!isUiMessage(message)) {
    return;
  }

  if (message.type === 'ui-ready') {
    postToUi({ type: 'plugin-ready' });
    postToUi({ type: 'catalog-updated', products: readCatalog() });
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

  deleteProduct(message.id);
};
