# EcomFill

EcomFill manages a product catalog and generates product cards in Figma from a frame, component, or instance you already use as a template.

## Features

- Manual product creation.
- CSV catalog import.
- Excel `.xlsx` import.
- Product images downloaded from HTTPS URLs included in imported files.
- Manual image upload.
- Image previews and product catalog management.
- Generate product cards from Figma frames, components, and instances.
- Arrange generated cards in a three-column grid.

## Import limits

- CSV and Excel files: maximum 5 MB.
- Excel: first worksheet only.
- Excel: maximum 2,000 rows and 32 columns.
- Catalog storage: approximately 90 KB.
- Images must use HTTPS URLs when imported from a file.

Products without an image can still be imported.

The `price` column is free text. It keeps the value as written in the file, including a currency symbol or code such as `$29.99`, `USD 29.99`, `UYU 1.250`, or `€45.00`.

## Installation and development

After EcomFill is published, open Figma Community, search for EcomFill, and install it. Run it from the Plugins menu in the Figma desktop app.

To work on the plugin locally:

1. Install Node.js.
2. Run `npm install`.
3. Run `npm run build`.
4. In the Figma desktop app, import `manifest.json` through Plugins > Development > Import plugin from manifest.

## Network access

EcomFill downloads product images from the HTTPS URLs included in an imported CSV or Excel file.

## Third-party software

Excel import uses SheetJS Community Edition 0.20.3, licensed under the Apache License, Version 2.0. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).

## Support

SUPPORT_EMAIL_HERE
